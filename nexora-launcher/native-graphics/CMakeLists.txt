cmake_minimum_required(VERSION 3.22.1)
project(nexora_renderer LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_POSITION_INDEPENDENT_CODE ON)

# Enforce strict per-ABI optimization flags without cross-ABI mixing
if(ANDROID_ABI STREQUAL "armeabi-v7a")
    message(STATUS "Configuring nexora_renderer for ARMv7 32-bit (armeabi-v7a)")
    add_compile_options(-marm -mfpu=neon -mfloat-abi=softfp)
    add_compile_definitions(NEXORA_ABI_NAME="armeabi-v7a" NEXORA_POINTER_BITS=32 _FILE_OFFSET_BITS=64)
elseif(ANDROID_ABI STREQUAL "arm64-v8a")
    message(STATUS "Configuring nexora_renderer for ARM64 64-bit (arm64-v8a)")
    add_compile_options(-march=armv8-a)
    add_compile_definitions(NEXORA_ABI_NAME="arm64-v8a" NEXORA_POINTER_BITS=64)
else()
    message(FATAL_ERROR "Unsupported Android ABI for Nexora Launcher: ${ANDROID_ABI}")
endif()

# Enforce 16KB ELF page-size alignment for Android 15+ compatibility
add_link_options(-Wl,-z,max-page-size=16384)

add_library(nexora_renderer SHARED
    src/nexora_renderer.cpp
    src/nexora_renderer_jni.cpp
    src/nexora_jvm_host.cpp
)

target_include_directories(nexora_renderer
    PUBLIC
        ${CMAKE_CURRENT_SOURCE_DIR}/include
)

find_library(ANDROID_LIB android REQUIRED)
find_library(LOG_LIB log REQUIRED)
find_library(EGL_LIB EGL REQUIRED)
find_library(GLESV2_LIB GLESv2 REQUIRED)
find_library(DL_LIB dl REQUIRED)

target_link_libraries(nexora_renderer
    PRIVATE
        ${ANDROID_LIB}
        ${LOG_LIB}
        ${EGL_LIB}
        ${GLESV2_LIB}
        ${DL_LIB}
)
