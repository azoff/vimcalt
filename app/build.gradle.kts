import java.util.Properties
import javax.inject.Inject

plugins {
    id("com.android.application")
}

// --- Versions (SPEC §8.1) -------------------------------------------------------------------
val versionProps = Properties().apply {
    rootProject.file("version.properties").inputStream().use { load(it) }
}
val shellVersionName: String = versionProps.getProperty("shellVersionName")
val shellApi: Int = versionProps.getProperty("shellApi").toInt()
val shellVersionCode: Int = shellVersionName.split(".").let { (major, minor) ->
    major.toInt() * 1000 + minor.toInt()
}

// --- Inject bundle (SPEC §4, §9.3) ----------------------------------------------------------
// The bundle is built from /inject by tools/build-bundle.sh (-> dist/inject.js) and packaged
// as the asset "inject.js" from a generated directory (never written into src/).
// If tools/build-bundle.sh does not exist yet the build fails, unless
// -Pvau.allowPlaceholderBundle=true is given, which packages a clearly marked placeholder.
// The M0 spike scripts are added when the placeholder is used or -Pvau.spike=true is given.
abstract class PrepareInjectBundle @Inject constructor(
    private val execOps: ExecOperations,
) : DefaultTask() {
    @get:InputFiles
    @get:PathSensitive(PathSensitivity.RELATIVE)
    abstract val sources: ConfigurableFileCollection

    @get:Internal
    abstract val projectRoot: DirectoryProperty

    @get:Input
    abstract val allowPlaceholder: Property<Boolean>

    @get:OutputDirectory
    abstract val outputDir: DirectoryProperty

    @TaskAction
    fun run() {
        val root = projectRoot.get().asFile
        val script = root.resolve("tools/build-bundle.sh")
        val out = outputDir.get().asFile.resolve("inject.js")
        out.parentFile.mkdirs()
        if (script.isFile) {
            execOps.exec {
                workingDir = root
                commandLine("bash", script.absolutePath)
            }
            val built = root.resolve("dist/inject.js")
            check(built.isFile) { "tools/build-bundle.sh ran but did not produce dist/inject.js" }
            built.copyTo(out, overwrite = true)
        } else if (allowPlaceholder.get()) {
            logger.warn("w: tools/build-bundle.sh not found; packaging a PLACEHOLDER inject bundle")
            out.writeText(
                "/* vimcalt inject bundle PLACEHOLDER (minShellApi 1) */\n" +
                    "/* Not a real bundle: tools/build-bundle.sh was missing at build time. */\n"
            )
        } else {
            throw GradleException(
                "tools/build-bundle.sh not found, so the inject bundle cannot be built.\n" +
                    "Build it first, or pass -Pvau.allowPlaceholderBundle=true for a spike build " +
                    "with a placeholder bundle."
            )
        }
    }
}

val allowPlaceholderBundle = providers.gradleProperty("vau.allowPlaceholderBundle")
    .map { it.toBoolean() }.orElse(false)
val bundleScriptExists = rootProject.file("tools/build-bundle.sh").isFile
val spikeScripts = providers.gradleProperty("vau.spike").map { it.toBoolean() }
    .getOrElse(!bundleScriptExists)

val prepareInjectBundle = tasks.register<PrepareInjectBundle>("prepareInjectBundle") {
    sources.from(rootProject.fileTree("inject") { exclude("test/**") })
    sources.from(rootProject.file("tools/build-bundle.sh").takeIf { it.isFile } ?: emptyList<File>())
    projectRoot.set(rootProject.layout.projectDirectory)
    allowPlaceholder.set(allowPlaceholderBundle)
    outputDir.set(layout.buildDirectory.dir("generated/injectBundle"))
}

android {
    namespace = "io.github.azoff.vimcalt"
    compileSdk = 37

    defaultConfig {
        applicationId = "io.github.azoff.vimcalt"
        minSdk = 31
        targetSdk = 37
        versionCode = shellVersionCode
        versionName = shellVersionName
        buildConfigField("int", "SHELL_API", shellApi.toString())
        buildConfigField("boolean", "SPIKE_SCRIPTS", spikeScripts.toString())
    }

    signingConfigs {
        // Release signing comes only from the environment (CI secrets, SPEC §10.2).
        val keystorePath = System.getenv("SIGNING_KEYSTORE_PATH")
        if (!keystorePath.isNullOrBlank()) {
            create("release") {
                storeFile = file(keystorePath)
                storePassword = System.getenv("SIGNING_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("SIGNING_KEY_ALIAS")
                keyPassword = System.getenv("SIGNING_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = signingConfigs.findByName("release")
        }
    }

    buildFeatures {
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    lint {
        abortOnError = true
        // The bundle asset is generated; target-SDK nags are handled by bumping deliberately.
        disable += setOf("OldTargetApi", "GradleDependency", "AndroidGradlePluginVersion")
    }
}

androidComponents {
    onVariants { variant ->
        variant.sources.assets?.addGeneratedSourceDirectory(prepareInjectBundle, PrepareInjectBundle::outputDir)
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.20.0")
    implementation("androidx.webkit:webkit:1.18.0")
    implementation("androidx.browser:browser:1.10.0")
    // Settings screen: the stock Android settings look.
    implementation("androidx.appcompat:appcompat:1.7.1")
    implementation("androidx.preference:preference-ktx:1.2.1")

    testImplementation("junit:junit:4.13.2")
    // The android.jar used by JVM unit tests only has stubs for org.json.
    testImplementation("org.json:json:20261213")
}
