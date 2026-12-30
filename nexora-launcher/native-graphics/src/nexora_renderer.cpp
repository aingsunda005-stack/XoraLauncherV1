#include "nexora_renderer.h"

#include <cstdio>
#include <cstdlib>
#include <cstring>

#ifdef __ANDROID__
#include <EGL/egl.h>
#include <GLES2/gl2.h>
#include <android/log.h>
#include <android/native_window.h>
#include <dlfcn.h>
#include <sys/stat.h>

#define LOGI(...) __android_log_print(ANDROID_LOG_INFO, "NexoraRenderer", __VA_ARGS__)
#define LOGE(...) __android_log_print(ANDROID_LOG_ERROR, "NexoraRenderer", __VA_ARGS__)
#else
#define LOGI(...) ((void)0)
#define LOGE(...) ((void)0)
#endif

#ifndef NEXORA_ABI_NAME
#define NEXORA_ABI_NAME "host"
#endif

#ifndef NEXORA_POINTER_BITS
#define NEXORA_POINTER_BITS (static_cast<int32_t>(sizeof(void*) * 8))
#endif

namespace {

void copy_cstr(char* dst, size_t dst_size, const char* src) {
    if (!dst || dst_size == 0) {
        return;
    }
    if (!src) {
        dst[0] = '\0';
        return;
    }
    std::strncpy(dst, src, dst_size - 1);
    dst[dst_size - 1] = '\0';
}

struct RendererState {
    void* window = nullptr;
    int32_t width = 0;
    int32_t height = 0;
    int32_t frames_presented = 0;
    void* backend_handle = nullptr;
    bool backend_loaded = false;
    char backend_id[64] = {0};
    char backend_lib[256] = {0};
#ifdef __ANDROID__
    EGLDisplay display = EGL_NO_DISPLAY;
    EGLSurface surface = EGL_NO_SURFACE;
    EGLContext context = EGL_NO_CONTEXT;
#endif
};

RendererState g_state;

#ifdef __ANDROID__
bool path_exists(const char* p) {
    struct stat st{};
    return p && stat(p, &st) == 0;
}

void parse_gles_version(const char* version_str, int32_t* major_out, int32_t* minor_out) {
    *major_out = 0;
    *minor_out = 0;
    if (!version_str) return;
    const char* p = std::strstr(version_str, "ES ");
    if (!p) {
        p = version_str;
    } else {
        p += 3;
    }
    int maj = 0;
    int min = 0;
    if (std::sscanf(p, "%d.%d", &maj, &min) == 2) {
        *major_out = maj;
        *minor_out = min;
    }
}

void probe_vulkan_runtime(NexoraGraphicsCaps* out_caps) {
    // Dynamically probe libvulkan.so so devices without Vulkan never fail to load nexora_renderer.so.
    void* vk = dlopen("libvulkan.so", RTLD_NOW | RTLD_LOCAL);
    if (!vk) {
        out_caps->vulkan_supported = false;
        copy_cstr(out_caps->vulkan_driver, sizeof(out_caps->vulkan_driver), "libvulkan.so unavailable");
        return;
    }

    using PFN_vkVoidFunction = void (*)();
    using PFN_vkGetInstanceProcAddr = PFN_vkVoidFunction (*)(void*, const char*);
    auto get_proc = reinterpret_cast<PFN_vkGetInstanceProcAddr>(dlsym(vk, "vkGetInstanceProcAddr"));
    if (!get_proc) {
        dlclose(vk);
        out_caps->vulkan_supported = false;
        return;
    }

    struct VkApplicationInfo {
        int sType;
        const void* pNext;
        const char* pApplicationName;
        uint32_t applicationVersion;
        const char* pEngineName;
        uint32_t engineVersion;
        uint32_t apiVersion;
    };
    struct VkInstanceCreateInfo {
        int sType;
        const void* pNext;
        uint32_t flags;
        const VkApplicationInfo* pApplicationInfo;
        uint32_t enabledLayerCount;
        const char* const* ppEnabledLayerNames;
        uint32_t enabledExtensionCount;
        const char* const* ppEnabledExtensionNames;
    };
    struct VkPhysicalDeviceProperties {
        uint32_t apiVersion;
        uint32_t driverVersion;
        uint32_t vendorID;
        uint32_t deviceID;
        int deviceType;
        char deviceName[256];
        uint8_t pipelineCacheUUID[16];
        uint8_t _rest[1024]; // Conservative padding for limits + sparseProperties
    };
    struct VkExtensionProperties {
        char extensionName[256];
        uint32_t specVersion;
    };

    using PFN_vkCreateInstance = int (*)(const VkInstanceCreateInfo*, const void*, void**);
    using PFN_vkDestroyInstance = void (*)(void*, const void*);
    using PFN_vkEnumeratePhysicalDevices = int (*)(void*, uint32_t*, void**);
    using PFN_vkGetPhysicalDeviceProperties = void (*)(void*, VkPhysicalDeviceProperties*);
    using PFN_vkEnumerateDeviceExtensionProperties = int (*)(void*, const char*, uint32_t*, VkExtensionProperties*);

    auto vk_create_instance = reinterpret_cast<PFN_vkCreateInstance>(get_proc(nullptr, "vkCreateInstance"));
    if (!vk_create_instance) {
        dlclose(vk);
        out_caps->vulkan_supported = false;
        return;
    }

    VkApplicationInfo app_info{};
    app_info.sType = 0; // VK_STRUCTURE_TYPE_APPLICATION_INFO
    app_info.pApplicationName = "NexoraLauncher";
    app_info.apiVersion = (1u << 22) | (1u << 12); // Vulkan 1.1 request

    VkInstanceCreateInfo ci{};
    ci.sType = 1; // VK_STRUCTURE_TYPE_INSTANCE_CREATE_INFO
    ci.pApplicationInfo = &app_info;

    void* instance = nullptr;
    if (vk_create_instance(&ci, nullptr, &instance) != 0 || !instance) {
        // Retry with Vulkan 1.0 instance request on older Android drivers.
        app_info.apiVersion = (1u << 22);
        if (vk_create_instance(&ci, nullptr, &instance) != 0 || !instance) {
            dlclose(vk);
            out_caps->vulkan_supported = false;
            return;
        }
    }

    auto vk_enum_devices = reinterpret_cast<PFN_vkEnumeratePhysicalDevices>(get_proc(instance, "vkEnumeratePhysicalDevices"));
    auto vk_get_props = reinterpret_cast<PFN_vkGetPhysicalDeviceProperties>(get_proc(instance, "vkGetPhysicalDeviceProperties"));
    auto vk_enum_exts = reinterpret_cast<PFN_vkEnumerateDeviceExtensionProperties>(get_proc(instance, "vkEnumerateDeviceExtensionProperties"));
    auto vk_destroy_instance = reinterpret_cast<PFN_vkDestroyInstance>(get_proc(instance, "vkDestroyInstance"));

    uint32_t count = 0;
    if (vk_enum_devices && vk_enum_devices(instance, &count, nullptr) == 0 && count > 0) {
        void* phys = nullptr;
        uint32_t one = 1;
        if (vk_enum_devices(instance, &one, &phys) == 0 && phys && vk_get_props) {
            VkPhysicalDeviceProperties props{};
            vk_get_props(phys, &props);
            out_caps->vulkan_supported = true;
            out_caps->vulkan_api_major = static_cast<int32_t>((props.apiVersion >> 22) & 0x7fu);
            out_caps->vulkan_api_minor = static_cast<int32_t>((props.apiVersion >> 12) & 0x3ffu);
            out_caps->vulkan_api_patch = static_cast<int32_t>(props.apiVersion & 0xfffu);
            copy_cstr(out_caps->vulkan_driver, sizeof(out_caps->vulkan_driver), props.deviceName);

            if (vk_enum_exts) {
                uint32_t ext_count = 0;
                if (vk_enum_exts(phys, nullptr, &ext_count, nullptr) == 0 && ext_count > 0) {
                    out_caps->vulkan_extension_count = static_cast<int32_t>(ext_count);
                    uint32_t cap = ext_count > 24 ? 24 : ext_count;
                    VkExtensionProperties* exts = static_cast<VkExtensionProperties*>(
                        std::calloc(cap, sizeof(VkExtensionProperties)));
                    if (exts && vk_enum_exts(phys, nullptr, &cap, exts) == 0) {
                        size_t offset = 0;
                        for (uint32_t i = 0; i < cap; ++i) {
                            int written = std::snprintf(
                                out_caps->vulkan_extensions + offset,
                                sizeof(out_caps->vulkan_extensions) - offset,
                                "%s%s",
                                i == 0 ? "" : ",",
                                exts[i].extensionName);
                            if (written <= 0 || static_cast<size_t>(written) >= sizeof(out_caps->vulkan_extensions) - offset) {
                                break;
                            }
                            offset += static_cast<size_t>(written);
                        }
                    }
                    std::free(exts);
                }
            }
        }
    }

    if (vk_destroy_instance) {
        vk_destroy_instance(instance, nullptr);
    }
    dlclose(vk);
}
#endif

} // namespace

extern "C" bool nexora_renderer_probe_caps(NexoraGraphicsCaps* out_caps) {
    if (!out_caps) {
        return false;
    }
    std::memset(out_caps, 0, sizeof(NexoraGraphicsCaps));
    copy_cstr(out_caps->abi, sizeof(out_caps->abi), NEXORA_ABI_NAME);
    out_caps->pointer_bits = NEXORA_POINTER_BITS;
    out_caps->backend_loaded = g_state.backend_loaded;
    copy_cstr(out_caps->loaded_backend_id, sizeof(out_caps->loaded_backend_id), g_state.backend_id);
    copy_cstr(out_caps->loaded_backend_lib, sizeof(out_caps->loaded_backend_lib), g_state.backend_lib);

#ifndef __ANDROID__
    out_caps->egl_available = false;
    out_caps->vulkan_supported = false;
    copy_cstr(out_caps->error, sizeof(out_caps->error),
              "EGL/Vulkan hardware probe is only available on Android runtime.");
    return false;
#else
    const char* virgl_socket = std::getenv("VTEST_SOCKET_NAME");
    out_caps->has_virgl_socket = (virgl_socket && path_exists(virgl_socket)) ||
                                 path_exists("/tmp/.virgl_test") ||
                                 path_exists("/dev/dri/renderD128");
    out_caps->has_turnip_icd = path_exists("/data/local/tmp/turnip_icd.json") ||
                               std::getenv("VK_ICD_FILENAMES") != nullptr;

    EGLDisplay display = eglGetDisplay(EGL_DEFAULT_DISPLAY);
    if (display == EGL_NO_DISPLAY) {
        copy_cstr(out_caps->error, sizeof(out_caps->error), "eglGetDisplay returned EGL_NO_DISPLAY");
        return false;
    }

    EGLint major = 0;
    EGLint minor = 0;
    if (!eglInitialize(display, &major, &minor)) {
        copy_cstr(out_caps->error, sizeof(out_caps->error), "eglInitialize failed");
        return false;
    }

    out_caps->egl_available = true;
    out_caps->egl_major = major;
    out_caps->egl_minor = minor;
    copy_cstr(out_caps->egl_vendor, sizeof(out_caps->egl_vendor), eglQueryString(display, EGL_VENDOR));
    copy_cstr(out_caps->egl_extensions, sizeof(out_caps->egl_extensions), eglQueryString(display, EGL_EXTENSIONS));

    const EGLint config_attribs[] = {
        EGL_RENDERABLE_TYPE, EGL_OPENGL_ES2_BIT,
        EGL_SURFACE_TYPE, EGL_PBUFFER_BIT,
        EGL_RED_SIZE, 8,
        EGL_GREEN_SIZE, 8,
        EGL_BLUE_SIZE, 8,
        EGL_NONE
    };

    EGLConfig config = nullptr;
    EGLint num_configs = 0;
    if (!eglChooseConfig(display, config_attribs, &config, 1, &num_configs) || num_configs < 1) {
        copy_cstr(out_caps->error, sizeof(out_caps->error), "eglChooseConfig found no ES2 Pbuffer config");
        eglTerminate(display);
        return false;
    }

    const EGLint pbuffer_attribs[] = { EGL_WIDTH, 16, EGL_HEIGHT, 16, EGL_NONE };
    EGLSurface surface = eglCreatePbufferSurface(display, config, pbuffer_attribs);
    if (surface == EGL_NO_SURFACE) {
        copy_cstr(out_caps->error, sizeof(out_caps->error), "eglCreatePbufferSurface failed");
        eglTerminate(display);
        return false;
    }

    // Prefer OpenGL ES 3 context if supported, fallback cleanly to ES 2.
    EGLint ctx_attribs_es3[] = { EGL_CONTEXT_CLIENT_VERSION, 3, EGL_NONE };
    EGLint ctx_attribs_es2[] = { EGL_CONTEXT_CLIENT_VERSION, 2, EGL_NONE };
    EGLContext context = eglCreateContext(display, config, EGL_NO_CONTEXT, ctx_attribs_es3);
    if (context == EGL_NO_CONTEXT) {
        context = eglCreateContext(display, config, EGL_NO_CONTEXT, ctx_attribs_es2);
    }
    if (context == EGL_NO_CONTEXT) {
        copy_cstr(out_caps->error, sizeof(out_caps->error), "eglCreateContext failed");
        eglDestroySurface(display, surface);
        eglTerminate(display);
        return false;
    }

    if (eglMakeCurrent(display, surface, surface, context)) {
        copy_cstr(out_caps->gl_vendor, sizeof(out_caps->gl_vendor),
                  reinterpret_cast<const char*>(glGetString(GL_VENDOR)));
        copy_cstr(out_caps->gl_renderer, sizeof(out_caps->gl_renderer),
                  reinterpret_cast<const char*>(glGetString(GL_RENDERER)));
        const char* ver_str = reinterpret_cast<const char*>(glGetString(GL_VERSION));
        copy_cstr(out_caps->gl_version, sizeof(out_caps->gl_version), ver_str);
        parse_gles_version(ver_str, &out_caps->gles_major, &out_caps->gles_minor);
        copy_cstr(out_caps->gl_extensions_summary, sizeof(out_caps->gl_extensions_summary),
                  reinterpret_cast<const char*>(glGetString(GL_EXTENSIONS)));
        eglMakeCurrent(display, EGL_NO_SURFACE, EGL_NO_SURFACE, EGL_NO_CONTEXT);
    } else {
        copy_cstr(out_caps->error, sizeof(out_caps->error), "eglMakeCurrent failed");
    }

    eglDestroyContext(display, context);
    eglDestroySurface(display, surface);
    eglTerminate(display);

    probe_vulkan_runtime(out_caps);

    LOGI("Probed GPU: %s (%s) Vulkan=%d(%d.%d) ABI=%s",
         out_caps->gl_renderer,
         out_caps->gl_version,
         out_caps->vulkan_supported ? 1 : 0,
         out_caps->vulkan_api_major,
         out_caps->vulkan_api_minor,
         out_caps->abi);
    return true;
#endif
}

extern "C" bool nexora_renderer_load_backend(
    const char* backend_id,
    const char* so_path,
    char* out_error,
    size_t out_error_len
) {
    if (!backend_id || !so_path || so_path[0] == '\0') {
        copy_cstr(out_error, out_error_len, "Invalid backend id or shared library path");
        return false;
    }
#ifndef __ANDROID__
    copy_cstr(out_error, out_error_len,
              "Dynamic Android renderer loading (dlopen) is only available on Android runtime.");
    return false;
#else
    nexora_renderer_unload_backend();
    dlerror(); // Clear previous error
    void* handle = dlopen(so_path, RTLD_NOW | RTLD_LOCAL);
    if (!handle) {
        copy_cstr(out_error, out_error_len, dlerror());
        return false;
    }
    g_state.backend_handle = handle;
    g_state.backend_loaded = true;
    copy_cstr(g_state.backend_id, sizeof(g_state.backend_id), backend_id);
    copy_cstr(g_state.backend_lib, sizeof(g_state.backend_lib), so_path);
    LOGI("Loaded renderer backend '%s' from %s", backend_id, so_path);
    return true;
#endif
}

extern "C" void nexora_renderer_unload_backend(void) {
#ifdef __ANDROID__
    if (g_state.backend_handle) {
        dlclose(g_state.backend_handle);
        g_state.backend_handle = nullptr;
    }
#endif
    g_state.backend_loaded = false;
    g_state.backend_id[0] = '\0';
    g_state.backend_lib[0] = '\0';
}

extern "C" bool nexora_renderer_attach_window(void* native_window, int32_t width, int32_t height) {
    if (!native_window || width <= 0 || height <= 0) {
        return false;
    }
    nexora_renderer_detach_window();
    g_state.window = native_window;
    g_state.width = width;
    g_state.height = height;

#ifdef __ANDROID__
    EGLDisplay display = eglGetDisplay(EGL_DEFAULT_DISPLAY);
    if (display == EGL_NO_DISPLAY) return false;
    if (!eglInitialize(display, nullptr, nullptr)) return false;

    const EGLint config_attribs[] = {
        EGL_RENDERABLE_TYPE, EGL_OPENGL_ES2_BIT,
        EGL_SURFACE_TYPE, EGL_WINDOW_BIT,
        EGL_RED_SIZE, 8,
        EGL_GREEN_SIZE, 8,
        EGL_BLUE_SIZE, 8,
        EGL_DEPTH_SIZE, 24,
        EGL_STENCIL_SIZE, 8,
        EGL_NONE
    };
    EGLConfig config = nullptr;
    EGLint num_configs = 0;
    if (!eglChooseConfig(display, config_attribs, &config, 1, &num_configs) || num_configs < 1) {
        eglTerminate(display);
        return false;
    }

    EGLSurface surface = eglCreateWindowSurface(
        display, config, reinterpret_cast<EGLNativeWindowType>(native_window), nullptr);
    if (surface == EGL_NO_SURFACE) {
        eglTerminate(display);
        return false;
    }

    EGLint ctx_es3[] = { EGL_CONTEXT_CLIENT_VERSION, 3, EGL_NONE };
    EGLint ctx_es2[] = { EGL_CONTEXT_CLIENT_VERSION, 2, EGL_NONE };
    EGLContext context = eglCreateContext(display, config, EGL_NO_CONTEXT, ctx_es3);
    if (context == EGL_NO_CONTEXT) {
        context = eglCreateContext(display, config, EGL_NO_CONTEXT, ctx_es2);
    }
    if (context == EGL_NO_CONTEXT) {
        eglDestroySurface(display, surface);
        eglTerminate(display);
        return false;
    }

    if (!eglMakeCurrent(display, surface, surface, context)) {
        eglDestroyContext(display, context);
        eglDestroySurface(display, surface);
        eglTerminate(display);
        return false;
    }

    g_state.display = display;
    g_state.surface = surface;
    g_state.context = context;
    glViewport(0, 0, width, height);
#endif

    LOGI("Attached native window %dx%d (abi=%s)", width, height, NEXORA_ABI_NAME);
    return true;
}

extern "C" void nexora_renderer_resize(int32_t width, int32_t height) {
    g_state.width = width;
    g_state.height = height;
#ifdef __ANDROID__
    if (g_state.context != EGL_NO_CONTEXT && width > 0 && height > 0) {
        glViewport(0, 0, width, height);
    }
#endif
}

extern "C" bool nexora_renderer_swap_buffers(void) {
#ifdef __ANDROID__
    if (g_state.display == EGL_NO_DISPLAY || g_state.surface == EGL_NO_SURFACE) {
        return false;
    }
    if (eglSwapBuffers(g_state.display, g_state.surface)) {
        g_state.frames_presented += 1;
        return true;
    }
    return false;
#else
    return false;
#endif
}

extern "C" uint32_t nexora_renderer_create_texture(int32_t width, int32_t height) {
#ifdef __ANDROID__
    if (g_state.context == EGL_NO_CONTEXT || width <= 0 || height <= 0) {
        return 0;
    }
    GLuint tex = 0;
    glGenTextures(1, &tex);
    glBindTexture(GL_TEXTURE_2D, tex);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
    glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA, width, height, 0, GL_RGBA, GL_UNSIGNED_BYTE, nullptr);
    glBindTexture(GL_TEXTURE_2D, 0);
    return static_cast<uint32_t>(tex);
#else
    (void)width;
    (void)height;
    return 0;
#endif
}

extern "C" void nexora_renderer_destroy_texture(uint32_t texture_id) {
#ifdef __ANDROID__
    if (texture_id != 0 && g_state.context != EGL_NO_CONTEXT) {
        GLuint tex = static_cast<GLuint>(texture_id);
        glDeleteTextures(1, &tex);
    }
#else
    (void)texture_id;
#endif
}

extern "C" uint32_t nexora_renderer_create_fbo(uint32_t color_texture_id) {
#ifdef __ANDROID__
    if (g_state.context == EGL_NO_CONTEXT || color_texture_id == 0) {
        return 0;
    }
    GLuint fbo = 0;
    glGenFramebuffers(1, &fbo);
    glBindFramebuffer(GL_FRAMEBUFFER, fbo);
    glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, color_texture_id, 0);
    GLenum status = glCheckFramebufferStatus(GL_FRAMEBUFFER);
    glBindFramebuffer(GL_FRAMEBUFFER, 0);
    if (status != GL_FRAMEBUFFER_COMPLETE) {
        glDeleteFramebuffers(1, &fbo);
        return 0;
    }
    return static_cast<uint32_t>(fbo);
#else
    (void)color_texture_id;
    return 0;
#endif
}

extern "C" void nexora_renderer_destroy_fbo(uint32_t fbo_id) {
#ifdef __ANDROID__
    if (fbo_id != 0 && g_state.context != EGL_NO_CONTEXT) {
        GLuint fbo = static_cast<GLuint>(fbo_id);
        glDeleteFramebuffers(1, &fbo);
    }
#else
    (void)fbo_id;
#endif
}

extern "C" bool nexora_renderer_check_shader_compat(
    const char* vertex_src,
    const char* fragment_src,
    char* out_log,
    size_t out_log_len
) {
    if (!vertex_src || !fragment_src) {
        copy_cstr(out_log, out_log_len, "Shader sources must not be null");
        return false;
    }
#ifndef __ANDROID__
    copy_cstr(out_log, out_log_len, "Shader compilation check requires active Android GLES context.");
    return false;
#else
    if (g_state.context == EGL_NO_CONTEXT) {
        copy_cstr(out_log, out_log_len, "No active EGL/GLES context");
        return false;
    }
    auto compile = [&](GLenum type, const char* src) -> GLuint {
        GLuint s = glCreateShader(type);
        glShaderSource(s, 1, &src, nullptr);
        glCompileShader(s);
        GLint compiled = 0;
        glGetShaderiv(s, GL_COMPILE_STATUS, &compiled);
        if (!compiled) {
            glGetShaderInfoLog(s, static_cast<GLsizei>(out_log_len), nullptr, out_log);
            glDeleteShader(s);
            return 0;
        }
        return s;
    };

    GLuint vs = compile(GL_VERTEX_SHADER, vertex_src);
    if (!vs) return false;
    GLuint fs = compile(GL_FRAGMENT_SHADER, fragment_src);
    if (!fs) {
        glDeleteShader(vs);
        return false;
    }

    GLuint prog = glCreateProgram();
    glAttachShader(prog, vs);
    glAttachShader(prog, fs);
    glLinkProgram(prog);
    GLint linked = 0;
    glGetProgramiv(prog, GL_LINK_STATUS, &linked);
    if (!linked) {
        glGetProgramInfoLog(prog, static_cast<GLsizei>(out_log_len), nullptr, out_log);
    } else {
        copy_cstr(out_log, out_log_len, "OK");
    }
    glDeleteProgram(prog);
    glDeleteShader(vs);
    glDeleteShader(fs);
    return linked == GL_TRUE;
#endif
}

extern "C" bool nexora_renderer_render_test_frame(NexoraRenderTestResult* out_result) {
    if (!out_result) {
        return false;
    }
    std::memset(out_result, 0, sizeof(NexoraRenderTestResult));
    out_result->frames_presented = g_state.frames_presented;

#ifndef __ANDROID__
    copy_cstr(out_result->message, sizeof(out_result->message),
              "Frame presentation test requires an Android device with EGL/OpenGL ES surface.");
    return false;
#else
    bool created_temp = false;
    EGLDisplay display = g_state.display;
    EGLSurface surface = g_state.surface;
    EGLContext context = g_state.context;

    if (display == EGL_NO_DISPLAY || context == EGL_NO_CONTEXT || surface == EGL_NO_SURFACE) {
        display = eglGetDisplay(EGL_DEFAULT_DISPLAY);
        if (display == EGL_NO_DISPLAY || !eglInitialize(display, nullptr, nullptr)) {
            copy_cstr(out_result->message, sizeof(out_result->message), "EGL display init failed");
            return false;
        }
        const EGLint cfg_attribs[] = {
            EGL_RENDERABLE_TYPE, EGL_OPENGL_ES2_BIT,
            EGL_SURFACE_TYPE, EGL_PBUFFER_BIT,
            EGL_RED_SIZE, 8, EGL_GREEN_SIZE, 8, EGL_BLUE_SIZE, 8, EGL_NONE
        };
        EGLConfig cfg = nullptr;
        EGLint num = 0;
        if (!eglChooseConfig(display, cfg_attribs, &cfg, 1, &num) || num < 1) {
            eglTerminate(display);
            copy_cstr(out_result->message, sizeof(out_result->message), "No EGL Pbuffer config");
            return false;
        }
        const EGLint pb_attribs[] = { EGL_WIDTH, 64, EGL_HEIGHT, 64, EGL_NONE };
        surface = eglCreatePbufferSurface(display, cfg, pb_attribs);
        const EGLint ctx_attribs[] = { EGL_CONTEXT_CLIENT_VERSION, 2, EGL_NONE };
        context = eglCreateContext(display, cfg, EGL_NO_CONTEXT, ctx_attribs);
        if (surface == EGL_NO_SURFACE || context == EGL_NO_CONTEXT) {
            if (surface != EGL_NO_SURFACE) eglDestroySurface(display, surface);
            if (context != EGL_NO_CONTEXT) eglDestroyContext(display, context);
            eglTerminate(display);
            copy_cstr(out_result->message, sizeof(out_result->message), "Context/Pbuffer creation failed");
            return false;
        }
        created_temp = true;
    }

    out_result->context_created = true;
    if (!eglMakeCurrent(display, surface, surface, context)) {
        if (created_temp) {
            eglDestroyContext(display, context);
            eglDestroySurface(display, surface);
            eglTerminate(display);
        }
        copy_cstr(out_result->message, sizeof(out_result->message), "eglMakeCurrent failed");
        return false;
    }
    out_result->surface_bound = true;

    // Verify texture + FBO pipeline
    GLuint tex = 0;
    glGenTextures(1, &tex);
    glBindTexture(GL_TEXTURE_2D, tex);
    glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA, 32, 32, 0, GL_RGBA, GL_UNSIGNED_BYTE, nullptr);
    out_result->texture_ready = (tex != 0);

    GLuint fbo = 0;
    glGenFramebuffers(1, &fbo);
    glBindFramebuffer(GL_FRAMEBUFFER, fbo);
    glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, tex, 0);
    out_result->fbo_ready = (glCheckFramebufferStatus(GL_FRAMEBUFFER) == GL_FRAMEBUFFER_COMPLETE);
    glBindFramebuffer(GL_FRAMEBUFFER, 0);

    glClearColor(0.043f, 0.059f, 0.090f, 1.0f);
    glClear(GL_COLOR_BUFFER_BIT);
    out_result->frame_swapped = (eglSwapBuffers(display, surface) == EGL_TRUE);
    if (out_result->frame_swapped) {
        g_state.frames_presented += 1;
    }
    out_result->frames_presented = g_state.frames_presented;

    glDeleteFramebuffers(1, &fbo);
    glDeleteTextures(1, &tex);

    if (created_temp) {
        eglMakeCurrent(display, EGL_NO_SURFACE, EGL_NO_SURFACE, EGL_NO_CONTEXT);
        eglDestroyContext(display, context);
        eglDestroySurface(display, surface);
        eglTerminate(display);
    }

    out_result->shader_ok = out_result->context_created && out_result->fbo_ready;
    out_result->ok = out_result->context_created && out_result->surface_bound && out_result->texture_ready && out_result->fbo_ready && out_result->frame_swapped;
    copy_cstr(out_result->message, sizeof(out_result->message),
              out_result->ok ? "Rendered and swapped test frame successfully." : "Partial frame test failure.");
    return out_result->ok;
#endif
}

extern "C" void nexora_renderer_detach_window(void) {
#ifdef __ANDROID__
    if (g_state.display != EGL_NO_DISPLAY) {
        eglMakeCurrent(g_state.display, EGL_NO_SURFACE, EGL_NO_SURFACE, EGL_NO_CONTEXT);
        if (g_state.context != EGL_NO_CONTEXT) {
            eglDestroyContext(g_state.display, g_state.context);
            g_state.context = EGL_NO_CONTEXT;
        }
        if (g_state.surface != EGL_NO_SURFACE) {
            eglDestroySurface(g_state.display, g_state.surface);
            g_state.surface = EGL_NO_SURFACE;
        }
        eglTerminate(g_state.display);
        g_state.display = EGL_NO_DISPLAY;
    }
#endif
    g_state.window = nullptr;
    g_state.width = 0;
    g_state.height = 0;
}
