#!/usr/bin/env python3
"""Push the inject bundle into a desktop Chromium over the DevTools protocol (stdlib only).

Typical loop (SPEC §9.2):

    chromium --remote-debugging-port=9222 https://calendar.vimcal.com/home
    tools/dev-inject.py --port 9222 --phone --guard --watch

The tool attaches to the first tab on https://calendar.vimcal.com, registers
mock boot config + inject/dev/mock-native.js + dist/inject.js as a document-start
script (the same thing the APK does) and reloads. DevTools forgets document-start
scripts and emulation when the client detaches, so the tool stays attached until
Ctrl-C (use --once to inject a single reload and exit).

  --phone     emulate a Pixel-class phone (412x915 CSS px, DPR 2.625, touch, mobile)
  --guard     block every request that is not a read at the network layer, on every host:
              all PATCH/PUT/DELETE and every POST except Vimcal's known read-style POSTs
              (GUARD_READ_POSTS: event listing, search, sync, metrics). Prints method +
              path of what it blocks or lets through (never query strings or bodies)
  --watch     rebuild and re-inject when inject/ changes
  --selftest  run the bundle self-tests (inject/test) in a temporary tab on a private
              origin; every request is served locally or blocked, nothing reaches Vimcal

Console lines from the bundle ("[vau…") are echoed to stdout.
"""

import argparse
import base64
import json
import os
import socket
import struct
import subprocess
import sys
import time
import urllib.parse
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ORIGIN = "https://calendar.vimcal.com"
API_HOST = "prod.vimcal.com"
# The self-tests run on their own (never-resolving) origin so they cannot touch Vimcal's storage;
# every request of that tab is answered by this tool or blocked.
SELFTEST_ORIGIN = "https://vau-selftest.invalid"
SELFTEST_PREFIX = SELFTEST_ORIGIN + "/__vau_selftest/"
ORIGIN_GUARD = "location.origin !== '" + ORIGIN + "'"

PHONE = {
    "width": 412,
    "height": 915,
    "deviceScaleFactor": 2.625,
    "mobile": True,
    "screenWidth": 412,
    "screenHeight": 915,
}
PHONE_UA = (
    "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) "
    "Version/4.0 Chrome/{major}.0.0.0 Mobile Safari/537.36 Vimcalt/dev"
)


# --------------------------------------------------------------------------- websocket


class WebSocket:
    """Minimal RFC 6455 client: text frames, client masking, ping/pong, fragmentation."""

    def __init__(self, url, timeout=10):
        u = urllib.parse.urlparse(url)
        if u.scheme != "ws":
            raise ValueError("only ws:// is supported")
        self.sock = socket.create_connection((u.hostname, u.port or 80), timeout=timeout)
        key = base64.b64encode(os.urandom(16)).decode()
        path = u.path + ("?" + u.query if u.query else "")
        req = (
            f"GET {path} HTTP/1.1\r\nHost: {u.hostname}:{u.port}\r\nUpgrade: websocket\r\n"
            f"Connection: Upgrade\r\nSec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n"
        )
        self.sock.sendall(req.encode())
        buf = b""
        while b"\r\n\r\n" not in buf:
            chunk = self.sock.recv(4096)
            if not chunk:
                raise ConnectionError("websocket handshake failed")
            buf += chunk
        head, self.pending = buf.split(b"\r\n\r\n", 1)
        if b" 101 " not in head.split(b"\r\n", 1)[0]:
            raise ConnectionError("websocket handshake refused: " + head.split(b"\r\n", 1)[0].decode())

    def _read(self, n):
        while len(self.pending) < n:
            chunk = self.sock.recv(max(65536, n - len(self.pending)))
            if not chunk:
                raise ConnectionError("websocket closed")
            self.pending += chunk
        out, self.pending = self.pending[:n], self.pending[n:]
        return out

    def _send_frame(self, opcode, payload):
        header = bytes([0x80 | opcode])
        n = len(payload)
        if n < 126:
            header += bytes([0x80 | n])
        elif n < 65536:
            header += bytes([0x80 | 126]) + struct.pack(">H", n)
        else:
            header += bytes([0x80 | 127]) + struct.pack(">Q", n)
        mask = os.urandom(4)
        masked = bytes(b ^ mask[i % 4] for i, b in enumerate(payload)) if n < 4096 else _mask_fast(payload, mask)
        self.sock.sendall(header + mask + masked)

    def send(self, text):
        self._send_frame(0x1, text.encode())

    def recv(self, timeout=None):
        """Return the next text message, or None on timeout."""
        self.sock.settimeout(timeout)
        message = b""
        try:
            while True:
                b0, b1 = self._read(2)
                opcode, fin = b0 & 0x0F, b0 & 0x80
                n = b1 & 0x7F
                if n == 126:
                    n = struct.unpack(">H", self._read(2))[0]
                elif n == 127:
                    n = struct.unpack(">Q", self._read(8))[0]
                if b1 & 0x80:
                    mask = self._read(4)
                    data = _mask_fast(self._read(n), mask)
                else:
                    data = self._read(n)
                if opcode == 0x9:
                    self._send_frame(0xA, data)
                    continue
                if opcode == 0xA:
                    continue
                if opcode == 0x8:
                    raise ConnectionError("websocket closed by peer")
                message += data
                if fin:
                    return message.decode("utf-8", "replace")
        except socket.timeout:
            if message:
                raise
            return None

    def close(self):
        try:
            self._send_frame(0x8, b"")
            self.sock.close()
        except OSError:
            pass


def _mask_fast(data, mask):
    m = int.from_bytes((mask * (len(data) // 4 + 1))[: len(data)], "big")
    return (int.from_bytes(data, "big") ^ m).to_bytes(len(data), "big") if data else b""


# --------------------------------------------------------------------------- CDP


class CDP:
    """Browser-level DevTools connection with flattened target sessions."""

    def __init__(self, host, port):
        self.base = f"http://{host}:{port}"
        info = json.load(urllib.request.urlopen(self.base + "/json/version", timeout=5))
        self.browser_version = info.get("Browser", "")
        self.ws = WebSocket(info["webSocketDebuggerUrl"])
        self.next_id = 0
        self.events = []

    def send(self, method, params=None, session=None):
        self.next_id += 1
        msg = {"id": self.next_id, "method": method, "params": params or {}}
        if session:
            msg["sessionId"] = session
        self.ws.send(json.dumps(msg))
        return self.next_id

    def call(self, method, params=None, session=None, timeout=30):
        mid = self.send(method, params, session)
        deadline = time.time() + timeout
        while True:
            left = deadline - time.time()
            if left <= 0:
                raise TimeoutError(method)
            raw = self.ws.recv(left)
            if raw is None:
                continue
            msg = json.loads(raw)
            if msg.get("id") == mid:
                if "error" in msg:
                    raise RuntimeError(f"{method}: {msg['error'].get('message')}")
                return msg.get("result", {})
            if "method" in msg:
                self.events.append(msg)

    def poll(self, timeout):
        """Return buffered events, or wait up to `timeout` seconds for the next ones. Returns as
        soon as something has arrived (the guard holds every request until it is answered)."""
        out, self.events = self.events, []
        deadline = time.time() + timeout
        while True:
            left = 0.005 if out else deadline - time.time()
            if left <= 0:
                return out
            raw = self.ws.recv(left)
            if raw is None:
                return out
            msg = json.loads(raw)
            if "method" in msg:
                out.append(msg)

    def attach(self, target_id):
        return self.call("Target.attachToTarget", {"targetId": target_id, "flatten": True})["sessionId"]

    def evaluate(self, session, expression, timeout=30):
        r = self.call(
            "Runtime.evaluate",
            {"expression": expression, "returnByValue": True, "awaitPromise": True},
            session,
            timeout,
        )
        if "exceptionDetails" in r:
            d = r["exceptionDetails"]
            raise RuntimeError((d.get("exception") or {}).get("description") or d.get("text"))
        return r["result"].get("value")


def find_vimcal_tab(cdp):
    targets = cdp.call("Target.getTargets")["targetInfos"]
    for t in targets:
        if t["type"] == "page" and t["url"].startswith(ORIGIN + "/"):
            return t["targetId"]
    return None


# --------------------------------------------------------------------------- build + source


def build():
    subprocess.run([os.path.join(ROOT, "tools", "build-bundle.sh")], check=True)


def read(path):
    with open(path, encoding="utf-8") as f:
        return f.read()


def inject_source(boot):
    return "\n".join(
        [
            "window.__VAU_BOOT = " + json.dumps(boot) + ";",
            read(os.path.join(ROOT, "inject", "dev", "mock-native.js")),
            read(os.path.join(ROOT, "dist", "inject.js")),
        ]
    )


def watched_mtime():
    latest = 0
    for sub in ("inject/src", "inject/dev", "inject/VERSION", "inject/MIN_SHELL_API"):
        p = os.path.join(ROOT, sub)
        if os.path.isfile(p):
            latest = max(latest, os.path.getmtime(p))
            continue
        for dirpath, _, files in os.walk(p):
            for f in files:
                latest = max(latest, os.path.getmtime(os.path.join(dirpath, f)))
    return latest


# --------------------------------------------------------------------------- page setup


def emulate_phone(cdp, session):
    cdp.call("Emulation.setDeviceMetricsOverride", PHONE, session)
    cdp.call("Emulation.setTouchEmulationEnabled", {"enabled": True, "maxTouchPoints": 5}, session)
    cdp.call("Emulation.setEmitTouchEventsForMouse", {"enabled": True, "configuration": "mobile"}, session)
    major = (cdp.browser_version.split("/", 1)[-1].split(".", 1)[0]) or "130"
    cdp.call("Emulation.setUserAgentOverride", {"userAgent": PHONE_UA.format(major=major), "platform": "Linux armv8l"}, session)


# Requests the guard lets through although they are not GET/HEAD/OPTIONS: Vimcal's read-style POSTs
# (exact paths on the API host). Everything else that is not a read is blocked, on every host:
# creating an event is a POST and can email real guests.
GUARD_READ_POSTS = frozenset(
    [
        "/app/v2/calendars/events",  # event listing for a date range
        "/app/v2/calendars/fetch_temporary_events",  # other people's busy times (scheduling assistant)
        "/app/v2/calendars/fetch_temporary_preview_events",
        "/app/v2/events/search",
        "/app/v2/events/enriched_companies",
        "/app/v2/contacts/enriched",
        "/app/v2/initial_connected_users_sync",
        "/app/v2/users/start_webhooks",
        "/app/v2/users/user-metrics",
        "/app/v1/metrics",
        "/app/v1/metrics/e",
    ]
)
GUARD_READ_METHODS = ("GET", "HEAD", "OPTIONS")


def guard_allows(method, url):
    """True if the guard lets this request reach the network."""
    if method.upper() in GUARD_READ_METHODS:
        return True
    u = urllib.parse.urlparse(url)
    if u.scheme not in ("http", "https"):
        return True  # data:, blob: … never leave the browser
    return method.upper() == "POST" and u.hostname == API_HOST and u.path.rstrip("/") in GUARD_READ_POSTS


def enable_guard(cdp, session):
    cdp.call("Fetch.enable", {"patterns": [{"urlPattern": "*", "requestStage": "Request"}]}, session)


def _key_shape(body):
    """Key names (two levels) of a JSON body; never values."""
    if not body:
        return "-"
    try:
        obj = json.loads(body)
    except ValueError:
        return "(non-JSON)"
    if not isinstance(obj, dict):
        return type(obj).__name__
    return ", ".join(k + ("{" + ",".join(sorted(v)) + "}" if isinstance(v, dict) else "") for k, v in sorted(obj.items()))


def handle_guard_event(cdp, ev, session):
    p = ev["params"]
    req = p["request"]
    method = req["method"]
    u = urllib.parse.urlparse(req["url"])
    if not guard_allows(method, req["url"]):
        # Method, host and path only: never query strings, never bodies (key names at most).
        print(f"[guard] BLOCKED {method} {u.hostname}{u.path} body keys: {_key_shape(req.get('postData'))}", flush=True)
        cdp.send("Fetch.failRequest", {"requestId": p["requestId"], "errorReason": "BlockedByClient"}, session)
        return
    if method not in GUARD_READ_METHODS and u.scheme in ("http", "https"):
        print(f"[guard] passed {method} {u.path}", flush=True)
    cdp.send("Fetch.continueRequest", {"requestId": p["requestId"]}, session)


def print_console(ev):
    p = ev["params"]
    args = p.get("args") or []
    if not args or args[0].get("type") != "string":
        return
    first = args[0].get("value", "")
    if not first.startswith("[vau"):
        return
    parts = [first]
    for a in args[1:]:
        if "value" in a:
            parts.append(json.dumps(a["value"]) if not isinstance(a["value"], str) else a["value"])
        else:
            parts.append(a.get("description", a.get("type", "")))
    print(f"[console.{p.get('type')}] " + " ".join(parts), flush=True)


# --------------------------------------------------------------------------- modes


def run_dev(args):
    cdp = CDP(args.host, args.port)
    tid = find_vimcal_tab(cdp)
    if not tid:
        sys.exit(f"no tab on {ORIGIN} found; open {ORIGIN}/home first")
    session = cdp.attach(tid)
    cdp.call("Page.enable", None, session)
    cdp.call("Runtime.enable", None, session)
    if args.phone:
        emulate_phone(cdp, session)
        print("[dev-inject] emulating phone 412x915 @2.625, touch", flush=True)
    if args.guard:
        enable_guard(cdp, session)
        print("[dev-inject] guard on: every write blocked (POST allowlist: read-style API calls only)", flush=True)

    boot = {
        "shellApi": 1,
        "shellVersion": "dev",
        "bundleVersion": 0,
        "bundleSource": "dev",
        "authRelay": None,
        "notificationPermission": "default",
    }
    if args.boot:
        boot.update(json.loads(args.boot))

    script_id = None

    def inject():
        nonlocal script_id
        if not args.no_build:
            build()
        if script_id:
            cdp.call("Page.removeScriptToEvaluateOnNewDocument", {"identifier": script_id}, session)
        src = inject_source(boot)
        script_id = cdp.call("Page.addScriptToEvaluateOnNewDocument", {"source": src}, session)["identifier"]
        cdp.call("Page.reload", {"ignoreCache": False}, session)
        print(f"[dev-inject] injected {len(src)} bytes, reloaded", flush=True)

    if args.no_inject:
        if args.reload:
            cdp.call("Page.reload", {}, session)
    else:
        inject()
    if args.once:
        cdp.poll(3)
        return

    last = watched_mtime()
    last_emulate = time.time()
    print("[dev-inject] attached; Ctrl-C to detach", flush=True)
    try:
        while True:
            # Some shells drop device emulation when the window is resized or re-shown; re-assert it.
            if args.phone and time.time() - last_emulate > 2:
                last_emulate = time.time()
                emulate_phone(cdp, session)
            for ev in cdp.poll(0.5):
                if ev.get("sessionId") != session:
                    if ev["method"] == "Target.detachedFromTarget" and ev["params"].get("sessionId") == session:
                        sys.exit("[dev-inject] tab went away")
                    continue
                m = ev["method"]
                if m == "Fetch.requestPaused":
                    handle_guard_event(cdp, ev, session)
                elif m == "Runtime.consoleAPICalled":
                    print_console(ev)
            if args.watch and not args.no_inject:
                now = watched_mtime()
                if now != last:
                    last = now
                    time.sleep(0.2)
                    try:
                        inject()
                    except subprocess.CalledProcessError:
                        print("[dev-inject] build failed; keeping previous bundle", flush=True)
    except KeyboardInterrupt:
        pass
    finally:
        cdp.ws.close()


SELFTEST_FILES = {
    "harness.html": ("inject/test/harness.html", "text/html"),
    "harness.js": ("inject/test/harness.js", "text/javascript"),
    "cases.js": ("inject/test/cases.js", "text/javascript"),
    "inject.js": ("dist/inject.js", "text/javascript"),
    "mock-native.js": ("inject/dev/mock-native.js", "text/javascript"),
}


def run_selftest(args):
    if not args.no_build:
        build()
    cdp = CDP(args.host, args.port)
    tid, session, created = open_scratch_tab(cdp)
    failures = 0
    try:
        cdp.call("Page.enable", None, session)
        cdp.call("Runtime.enable", None, session)
        # Serve the harness on its private origin, block everything else: nothing reaches the network.
        cdp.call("Fetch.enable", {"patterns": [{"urlPattern": "*"}]}, session)

        def pump(timeout):
            for ev in cdp.poll(timeout):
                if ev.get("sessionId") != session:
                    continue
                if ev["method"] == "Fetch.requestPaused":
                    p = ev["params"]
                    url = p["request"]["url"].split("?", 1)[0].split("#", 1)[0]
                    name = url[len(SELFTEST_PREFIX):] if url.startswith(SELFTEST_PREFIX) else None
                    if name == "":
                        name = "harness.html"
                    if name in SELFTEST_FILES:
                        rel, ctype = SELFTEST_FILES[name]
                        text = read(os.path.join(ROOT, rel))
                        if name == "inject.js":
                            if ORIGIN_GUARD not in text:
                                sys.exit("[selftest] origin guard not found in dist/inject.js")
                            text = text.replace(ORIGIN_GUARD, "location.origin !== '" + SELFTEST_ORIGIN + "'", 1)
                        body = text.encode()
                        cdp.send(
                            "Fetch.fulfillRequest",
                            {
                                "requestId": p["requestId"],
                                "responseCode": 200,
                                "responseHeaders": [{"name": "Content-Type", "value": ctype + "; charset=utf-8"}],
                                "body": base64.b64encode(body).decode(),
                            },
                            session,
                        )
                    else:
                        cdp.send("Fetch.failRequest", {"requestId": p["requestId"], "errorReason": "BlockedByClient"}, session)
                elif ev["method"] == "Runtime.consoleAPICalled" and args.verbose:
                    print_console(ev)
                elif ev["method"] == "Runtime.exceptionThrown":
                    d = ev["params"]["exceptionDetails"]
                    text = (d.get("exception") or {}).get("description") or d.get("text", "")
                    if "chrome-extension://" not in text or args.verbose:  # browser extensions are noise here
                        print("  [exception] " + text[:300])

        def load(query, key):
            cdp.send("Page.navigate", {"url": SELFTEST_PREFIX + "harness.html?" + query}, session)
            deadline = time.time() + 20
            while time.time() < deadline:
                pump(0.2)
                try:
                    val = cdp.evaluate(session, f"window.{key} || null", timeout=5)
                except RuntimeError:
                    val = None
                if val is not None:
                    return val
            return None

        cases = load("list", "__vauCases")
        if not cases:
            sys.exit("[selftest] harness did not load")
        for name in cases:
            res = load("case=" + urllib.parse.quote(name), "__vauCaseResult")
            if res is None:
                res = {"ok": False, "checks": [], "error": "timeout"}
            mark = "PASS" if res.get("ok") else "FAIL"
            print(f"{mark} {name}")
            for c in res.get("checks", []):
                if not c["ok"] or args.verbose:
                    print(f"     {'ok ' if c['ok'] else 'NOT'} {c['msg']}")
            if res.get("error"):
                print(f"     error: {res['error']}")
            if not res.get("ok"):
                failures += 1
        print(f"[selftest] {len(cases) - failures}/{len(cases)} cases passed")
    finally:
        try:
            if created:
                cdp.call("Target.closeTarget", {"targetId": tid})
            else:
                cdp.call("Fetch.disable", None, session)
                cdp.call("Page.navigate", {"url": "about:blank"}, session)
        except Exception:
            pass
        cdp.ws.close()
    sys.exit(1 if failures else 0)


def open_scratch_tab(cdp):
    """A tab for the self-tests: a new one, or (some Chromium shells, e.g. Vivaldi, leave
    CDP-created tabs without a renderer) an existing about:blank tab, restored afterwards."""
    tid = cdp.call("Target.createTarget", {"url": "about:blank"})["targetId"]
    session = cdp.attach(tid)
    try:
        cdp.evaluate(session, "1", timeout=5)
        return tid, session, True
    except (TimeoutError, RuntimeError):
        cdp.call("Target.closeTarget", {"targetId": tid})
    for t in cdp.call("Target.getTargets")["targetInfos"]:
        if t["type"] == "page" and t["url"] == "about:blank":
            session = cdp.attach(t["targetId"])
            try:
                cdp.evaluate(session, "1", timeout=5)
                print("[selftest] using an existing about:blank tab", flush=True)
                return t["targetId"], session, False
            except (TimeoutError, RuntimeError):
                continue
    sys.exit("[selftest] no usable tab: open an about:blank tab and retry")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=9222)
    ap.add_argument("--phone", action="store_true", help="emulate a Pixel-class phone")
    ap.add_argument("--guard", action="store_true", help="block API writes at the network layer")
    ap.add_argument("--watch", action="store_true", help="rebuild + re-inject on change")
    ap.add_argument("--once", action="store_true", help="inject one reload and exit")
    ap.add_argument("--no-inject", action="store_true", help="only emulate/guard, do not inject")
    ap.add_argument("--reload", action="store_true", help="with --no-inject: reload the tab once")
    ap.add_argument("--no-build", action="store_true", help="use dist/inject.js as is")
    ap.add_argument("--boot", help="JSON merged into the mock boot config")
    ap.add_argument("--selftest", action="store_true", help="run inject/test in an isolated context")
    ap.add_argument("-v", "--verbose", action="store_true")
    args = ap.parse_args()
    if args.selftest:
        run_selftest(args)
    else:
        run_dev(args)


if __name__ == "__main__":
    main()
