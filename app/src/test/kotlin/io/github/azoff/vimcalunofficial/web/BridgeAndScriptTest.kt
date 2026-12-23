package io.github.azoff.vimcalunofficial.web

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class BridgeAndScriptTest {

    @Test fun parsesBridgeMessages() {
        val m = BridgeMessage.parse("""{"t":"notify.show","id":3,"nid":1,"title":"Example Event"}""")!!
        assertEquals("notify.show", m.type)
        assertEquals(3, m.id)
        assertEquals("Example Event", m.body.getString("title"))
        assertNull(BridgeMessage.parse("""{"t":"ready"}""")!!.id)
    }

    @Test fun rejectsMalformedMessages() {
        assertNull(BridgeMessage.parse(null))
        assertNull(BridgeMessage.parse("not json"))
        assertNull(BridgeMessage.parse("[1,2]"))
        assertNull(BridgeMessage.parse("""{"x":1}"""))
        assertNull(BridgeMessage.parse("""{"t":5}"""))
        assertNull(BridgeMessage.parse("""{"t":""}"""))
        assertNull(BridgeMessage.parse("""{"t":"log","msg":"${"a".repeat(BridgeMessage.MAX_BYTES)}"}"""))
    }

    @Test fun encodesWithType() {
        val json = JSONObject(BridgeMessage.encode("notify.permission", JSONObject().put("state", "granted")))
        assertEquals("notify.permission", json.getString("t"))
        assertEquals("granted", json.getString("state"))
        val overridden = JSONObject(BridgeMessage.encode("back", JSONObject().put("t", "evil")))
        assertEquals("back", overridden.getString("t"))
    }

    private val boot = BootConfig(1, "1.0", 7, "embedded", null, "default")

    @Test fun bootConfigJson() {
        val json = JSONObject(boot.toJson())
        assertEquals(1, json.getInt("shellApi"))
        assertEquals("1.0", json.getString("shellVersion"))
        assertEquals(7, json.getInt("bundleVersion"))
        assertEquals("embedded", json.getString("bundleSource"))
        assertTrue(json.isNull("authRelay"))
        assertEquals("default", json.getString("notificationPermission"))
        assertEquals("desktop", JSONObject(boot.copy(authRelay = "desktop").toJson()).getString("authRelay"))
    }

    @Test fun scriptOrder() {
        val s = InjectScript.assemble(boot, "/*BUNDLE*/", spike = true, probe = true)
        val probe = s.indexOf("E7 probe")
        val bootAt = s.indexOf("window.__VAU_BOOT = ")
        val spike = s.indexOf("__vauSpike")
        val bundle = s.indexOf("/*BUNDLE*/")
        assertTrue(probe in 0 until bootAt)
        assertTrue(bootAt < spike && spike < bundle)
        val plain = InjectScript.assemble(boot, "/*BUNDLE*/", spike = false, probe = false)
        assertFalse(plain.contains("__vauSpike"))
        assertFalse(plain.contains("E7 probe"))
        assertTrue(plain.startsWith("window.__VAU_BOOT = {"))
    }
}
