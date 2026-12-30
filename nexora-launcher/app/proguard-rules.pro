# Nexora Java Launcher — ProGuard / R8 Release Rules

# Keep JNI bridge methods and entry points intact for Rust and C++ native libraries
-keep class com.nexora.launcher.bridge.NativeBridge {
    native <methods>;
    public static <methods>;
    *;
}

-keepclasseswithmembernames,includedescriptorclasses class * {
    native <methods>;
}

# Preserve classes invoked from JNI callbacks, input hooks, and managers
-keep class com.nexora.launcher.input.** { *; }
-keep class com.nexora.launcher.launch.** { *; }
-keep class com.nexora.launcher.account.** { *; }
-keep class com.nexora.launcher.renderer.** { *; }
-keep class com.nexora.launcher.runtime.** { *; }
-keep class com.nexora.launcher.version.** { *; }
-keep class com.nexora.launcher.mods.** { *; }
-keep class com.nexora.launcher.packs.** { *; }
-keep class com.nexora.launcher.modpacks.** { *; }
-keep class com.nexora.launcher.storage.** { *; }

# Keep kotlinx.serialization serializers & metadata
-keepattributes *Annotation*, InnerClasses, Signature, EnclosingMethod
-dontnote kotlinx.serialization.AnnotationsKt
-keepclassmembers class kotlinx.serialization.json.** {
    *** Companion;
}
-keep,includedescriptorclasses class com.nexora.launcher.**$$serializer { *; }
-keepclassmembers class com.nexora.launcher.** {
    *** Companion;
}

# Preserve crash report stack traces with source file and line numbers
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile

# Safe coroutine/reflection guards
-dontwarn kotlinx.coroutines.**
-dontwarn org.slf4j.**
