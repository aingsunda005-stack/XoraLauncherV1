import org.gradle.api.GradleException

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
}

val requestedAbis: List<String> = (project.findProperty("nexoraTargetAbis") as String?)
    ?.split(",")
    ?.map { it.trim() }
    ?.filter { it.isNotEmpty() }
    ?: listOf("armeabi-v7a", "arm64-v8a")

val allowedAbis = setOf("armeabi-v7a", "arm64-v8a")
val invalidAbis = requestedAbis.filter { it !in allowedAbis }
if (invalidAbis.isNotEmpty()) {
    throw GradleException("Unsupported ABI requested: $invalidAbis. Allowed: $allowedAbis")
}

val buildRustEnabled: Boolean = (project.findProperty("nexoraBuildRust") as String?)
    ?.toBooleanStrictOrNull() ?: true

val abiVersionCodes = mapOf(
    "armeabi-v7a" to 1000,
    "arm64-v8a" to 2000,
)

android {
    namespace = "com.nexora.launcher"
    compileSdk = 35
    ndkVersion = "27.2.12479018"

    defaultConfig {
        applicationId = "com.nexora.launcher"
        minSdk = 24
        targetSdk = 35
        versionCode = 100
        versionName = "1.0.0"

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"

        externalNativeBuild {
            cmake {
                cppFlags += listOf("-std=c++17", "-Wall", "-Wextra", "-Werror=return-type")
                arguments += listOf(
                    "-DANDROID_STL=c++_shared",
                    "-DANDROID_TOOLCHAIN=clang"
                )
            }
        }

        // Strict ABI scoping for native CMake builds when filtering via -PnexoraTargetAbis
        ndk {
            abiFilters += requestedAbis
        }
    }

    // Separate per-ABI APK outputs; universal APK intentionally disabled so
    // 32-bit (armeabi-v7a) and 64-bit (arm64-v8a) native libraries are never mixed.
    splits {
        abi {
            isEnable = true
            reset()
            include(*requestedAbis.toTypedArray())
            isUniversalApk = false
        }
    }

    applicationVariants.all {
        val variant = this
        variant.outputs.all {
            val output = this as com.android.build.gradle.internal.api.BaseVariantOutputImpl
            val abiFilter = output.getFilter(com.android.build.OutputFile.ABI)
            if (abiFilter != null) {
                val abiOffset = abiVersionCodes[abiFilter]
                    ?: throw GradleException("No versionCode offset defined for ABI: $abiFilter")
                output.versionCodeOverride = abiOffset + (variant.versionCode)
                output.outputFileName = "nexora-launcher-${variant.buildType.name}-${abiFilter}.apk"
            }
        }
    }

    signingConfigs {
        val ksPath = System.getenv("NEXORA_KEYSTORE_PATH")
        val ksPass = System.getenv("NEXORA_KEYSTORE_PASSWORD")
        val keyAliasEnv = System.getenv("NEXORA_KEY_ALIAS")
        val keyPass = System.getenv("NEXORA_KEY_PASSWORD")
        if (!ksPath.isNullOrBlank() && !ksPass.isNullOrBlank() && !keyAliasEnv.isNullOrBlank() && !keyPass.isNullOrBlank()) {
            create("release") {
                storeFile = file(ksPath)
                storePassword = ksPass
                keyAlias = keyAliasEnv
                keyPassword = keyPass
                enableV1Signing = true
                enableV2Signing = true
                enableV3Signing = true
            }
        }
    }

    buildTypes {
        debug {
            isDebuggable = true
            isMinifyEnabled = false
            applicationIdSuffix = ".debug"
            buildConfigField("boolean", "NEXORA_DEBUG", "true")
            buildConfigField("int", "NEXORA_BUILD_NUMBER", "100")
        }
        release {
            isDebuggable = false
            isMinifyEnabled = true
            isShrinkResources = true
            buildConfigField("boolean", "NEXORA_DEBUG", "false")
            buildConfigField("int", "NEXORA_BUILD_NUMBER", "100")
            signingConfigs.findByName("release")?.let { signingConfig = it }
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    buildFeatures {
        viewBinding = true
        buildConfig = true
    }

    externalNativeBuild {
        cmake {
            path = file("../native-graphics/CMakeLists.txt")
            version = "3.22.1"
        }
    }

    sourceSets {
        getByName("main") {
            jniLibs.srcDirs("src/main/jniLibs")
        }
    }

    packaging {
        jniLibs {
            useLegacyPackaging = true
            pickFirsts += listOf("**/libc++_shared.so")
        }
        resources {
            excludes += listOf(
                "META-INF/LICENSE*",
                "META-INF/NOTICE*",
                "META-INF/AL2.0",
                "META-INF/LGPL2.1"
            )
        }
    }
}

val buildRustCore by tasks.registering(Exec::class) {
    group = "nexora"
    description = "Cross-compiles rust-core into ABI-isolated libnexora_core.so using cargo-ndk"
    enabled = buildRustEnabled
    workingDir = file("..")
    val abiArg = requestedAbis.joinToString(",")
    commandLine("bash", "scripts/build-rust-android.sh", abiArg)
}

val verifyAbiIsolation by tasks.registering(Exec::class) {
    group = "verification"
    description = "Verifies packaged debug APKs contain strictly matching ABI native libraries"
    workingDir = file("..")
    commandLine("bash", "scripts/verify-abi.sh", "app/build/outputs/apk/debug")
}

val verifyReleaseAbiIsolation by tasks.registering(Exec::class) {
    group = "verification"
    description = "Verifies packaged release APKs contain strictly matching ABI native libraries and emits SHA-256 checksums"
    workingDir = file("..")
    commandLine("bash", "scripts/verify-abi.sh", "app/build/outputs/apk/release")
}

tasks.named("preBuild") {
    if (buildRustEnabled) {
        dependsOn(buildRustCore)
    }
}

dependencies {
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.appcompat)
    implementation(libs.material)
    implementation(libs.androidx.activity.ktx)
    implementation(libs.androidx.lifecycle.runtime.ktx)
    implementation(libs.androidx.lifecycle.viewmodel.ktx)
    implementation(libs.androidx.constraintlayout)
    implementation(libs.androidx.recyclerview)
    implementation(libs.androidx.documentfile)
    implementation(libs.kotlinx.coroutines.core)
    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.kotlinx.serialization.json)

    testImplementation(libs.junit)
    androidTestImplementation(libs.androidx.junit)
    androidTestImplementation(libs.androidx.espresso.core)
}
