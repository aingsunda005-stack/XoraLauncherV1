#include "nexora_renderer.h"

#include <jni.h>
#include <sstream>
#include <string>

#ifdef __ANDROID__
#include <android/native_window_jni.h>
#endif

namespace {

std::string json_escape(const char* input) {
    if (!input) {
        return "";
    }
    std::string out;
    for (const char* p = input; *p != '\0'; ++p) {
        switch (*p) {
            case '"': out += "\\\""; break;
            case '\\': out += "\\\\"; break;
            case '\n': out += "\\n"; break;
            case '\r': out += "\\r"; break;
            case '\t': out += "\\t"; break;
            default: out.push_back(*p); break;
        }
    }
    return out;
}

} // namespace

extern "C" JNIEXPORT jstring JNICALL
Java_com_nexora_launcher_bridge_NativeBridge_nativeProbeGraphicsCaps(
    JNIEnv* env,
    jclass /* clazz */
) {
    NexoraGraphicsCaps caps{};
    bool ok = nexora_renderer_probe_caps(&caps);

    std::ostringstream ss;
    ss << "{"
       << "\"ok\":" << (ok ? "true" : "false") << ","
       << "\"abi\":\"" << json_escape(caps.abi) << "\","
       << "\"pointerBits\":" << caps.pointer_bits << ","
       << "\"eglAvailable\":" << (caps.egl_available ? "true" : "false") << ","
       << "\"eglVersion\":\"" << caps.egl_major << "." << caps.egl_minor << "\","
       << "\"eglVendor\":\"" << json_escape(caps.egl_vendor) << "\","
       << "\"eglExtensions\":\"" << json_escape(caps.egl_extensions) << "\","
       << "\"glVendor\":\"" << json_escape(caps.gl_vendor) << "\","
       << "\"glRenderer\":\"" << json_escape(caps.gl_renderer) << "\","
       << "\"glVersion\":\"" << json_escape(caps.gl_version) << "\","
       << "\"glesMajor\":" << caps.gles_major << ","
       << "\"glesMinor\":" << caps.gles_minor << ","
       << "\"vulkanSupported\":" << (caps.vulkan_supported ? "true" : "false") << ","
       << "\"vulkanApiVersion\":\"" << caps.vulkan_api_major << "." << caps.vulkan_api_minor << "." << caps.vulkan_api_patch << "\","
       << "\"vulkanDriver\":\"" << json_escape(caps.vulkan_driver) << "\","
       << "\"vulkanExtensionCount\":" << caps.vulkan_extension_count << ","
       << "\"vulkanExtensions\":\"" << json_escape(caps.vulkan_extensions) << "\","
       << "\"hasTurnipIcd\":" << (caps.has_turnip_icd ? "true" : "false") << ","
       << "\"hasVirglSocket\":" << (caps.has_virgl_socket ? "true" : "false") << ","
       << "\"backendLoaded\":" << (caps.backend_loaded ? "true" : "false") << ","
       << "\"loadedBackendId\":\"" << json_escape(caps.loaded_backend_id) << "\","
       << "\"loadedBackendLib\":\"" << json_escape(caps.loaded_backend_lib) << "\","
       << "\"error\":\"" << json_escape(caps.error) << "\""
       << "}";

    return env->NewStringUTF(ss.str().c_str());
}

extern "C" JNIEXPORT jstring JNICALL
Java_com_nexora_launcher_bridge_NativeBridge_nativeLoadRendererBackend(
    JNIEnv* env,
    jclass /* clazz */,
    jstring backend_id,
    jstring so_path
) {
    const char* id_c = backend_id ? env->GetStringUTFChars(backend_id, nullptr) : nullptr;
    const char* path_c = so_path ? env->GetStringUTFChars(so_path, nullptr) : nullptr;
    char err_buf[256] = {0};
    bool ok = nexora_renderer_load_backend(id_c, path_c, err_buf, sizeof(err_buf));
    if (id_c) env->ReleaseStringUTFChars(backend_id, id_c);
    if (path_c) env->ReleaseStringUTFChars(so_path, path_c);

    std::ostringstream ss;
    ss << "{\"ok\":" << (ok ? "true" : "false")
       << ",\"error\":\"" << json_escape(err_buf) << "\"}";
    return env->NewStringUTF(ss.str().c_str());
}

extern "C" JNIEXPORT void JNICALL
Java_com_nexora_launcher_bridge_NativeBridge_nativeUnloadRendererBackend(
    JNIEnv* /* env */,
    jclass /* clazz */
) {
    nexora_renderer_unload_backend();
}

extern "C" JNIEXPORT jboolean JNICALL
Java_com_nexora_launcher_bridge_NativeBridge_nativeSwapBuffers(
    JNIEnv* /* env */,
    jclass /* clazz */
) {
    return nexora_renderer_swap_buffers() ? JNI_TRUE : JNI_FALSE;
}

extern "C" JNIEXPORT jstring JNICALL
Java_com_nexora_launcher_bridge_NativeBridge_nativeTestRenderFrame(
    JNIEnv* env,
    jclass /* clazz */
) {
    NexoraRenderTestResult res{};
    bool ok = nexora_renderer_render_test_frame(&res);
    std::ostringstream ss;
    ss << "{"
       << "\"ok\":" << (ok ? "true" : "false") << ","
       << "\"contextCreated\":" << (res.context_created ? "true" : "false") << ","
       << "\"surfaceBound\":" << (res.surface_bound ? "true" : "false") << ","
       << "\"fboReady\":" << (res.fbo_ready ? "true" : "false") << ","
       << "\"textureReady\":" << (res.texture_ready ? "true" : "false") << ","
       << "\"shaderOk\":" << (res.shader_ok ? "true" : "false") << ","
       << "\"frameSwapped\":" << (res.frame_swapped ? "true" : "false") << ","
       << "\"framesPresented\":" << res.frames_presented << ","
       << "\"message\":\"" << json_escape(res.message) << "\""
       << "}";
    return env->NewStringUTF(ss.str().c_str());
}

extern "C" JNIEXPORT jboolean JNICALL
Java_com_nexora_launcher_bridge_NativeBridge_nativeAttachSurface(
    JNIEnv* env,
    jclass /* clazz */,
    jobject surface,
    jint width,
    jint height
) {
#ifdef __ANDROID__
    if (!surface) {
        return JNI_FALSE;
    }
    ANativeWindow* window = ANativeWindow_fromSurface(env, surface);
    if (!window) {
        return JNI_FALSE;
    }
    bool attached = nexora_renderer_attach_window(window, width, height);
    if (!attached) {
        ANativeWindow_release(window);
    }
    return attached ? JNI_TRUE : JNI_FALSE;
#else
    (void)env;
    (void)surface;
    (void)width;
    (void)height;
    return JNI_FALSE;
#endif
}

extern "C" JNIEXPORT void JNICALL
Java_com_nexora_launcher_bridge_NativeBridge_nativeResizeSurface(
    JNIEnv* /* env */,
    jclass /* clazz */,
    jint width,
    jint height
) {
    nexora_renderer_resize(width, height);
}

extern "C" JNIEXPORT void JNICALL
Java_com_nexora_launcher_bridge_NativeBridge_nativeDetachSurface(
    JNIEnv* /* env */,
    jclass /* clazz */
) {
    nexora_renderer_detach_window();
}
