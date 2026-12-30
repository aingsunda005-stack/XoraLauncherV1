#ifndef NEXORA_RENDERER_H
#define NEXORA_RENDERER_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct NexoraGraphicsCaps {
    char abi[32];
    int32_t pointer_bits;
    bool egl_available;
    int32_t egl_major;
    int32_t egl_minor;
    char egl_vendor[128];
    char egl_extensions[512];
    char gl_vendor[128];
    char gl_renderer[256];
    char gl_version[256];
    int32_t gles_major;
    int32_t gles_minor;
    char gl_extensions_summary[512];
    bool vulkan_supported;
    int32_t vulkan_api_major;
    int32_t vulkan_api_minor;
    int32_t vulkan_api_patch;
    char vulkan_driver[128];
    int32_t vulkan_extension_count;
    char vulkan_extensions[1024];
    bool has_turnip_icd;
    bool has_virgl_socket;
    bool backend_loaded;
    char loaded_backend_id[64];
    char loaded_backend_lib[256];
    char error[256];
} NexoraGraphicsCaps;

typedef struct NexoraRenderTestResult {
    bool ok;
    bool context_created;
    bool surface_bound;
    bool fbo_ready;
    bool texture_ready;
    bool shader_ok;
    bool frame_swapped;
    int32_t frames_presented;
    char message[256];
} NexoraRenderTestResult;

/**
 * Probes real Android EGL, OpenGL ES, and Vulkan (via dynamic dlopen of libvulkan.so)
 * driver capabilities so hardware details and extension support are reported honestly.
 */
bool nexora_renderer_probe_caps(NexoraGraphicsCaps* out_caps);

/**
 * Dynamically loads a verified renderer backend shared library (.so) via dlopen.
 * Never marks a backend as loaded unless dlopen succeeds with a non-null handle.
 */
bool nexora_renderer_load_backend(const char* backend_id, const char* so_path, char* out_error, size_t out_error_len);

/**
 * Unloads the currently loaded renderer backend library handle if any.
 */
void nexora_renderer_unload_backend(void);

/**
 * Attaches an ANativeWindow pointer and initializes EGL surface & ES context.
 */
bool nexora_renderer_attach_window(void* native_window, int32_t width, int32_t height);

/**
 * Updates surface dimensions after layout or immersive mode inset changes.
 */
void nexora_renderer_resize(int32_t width, int32_t height);

/**
 * Swaps the active EGL surface buffer to display the rendered frame.
 */
bool nexora_renderer_swap_buffers(void);

/**
 * Creates/destroys managed offscreen framebuffer & texture objects for compatibility testing.
 */
uint32_t nexora_renderer_create_texture(int32_t width, int32_t height);
void nexora_renderer_destroy_texture(uint32_t texture_id);
uint32_t nexora_renderer_create_fbo(uint32_t color_texture_id);
void nexora_renderer_destroy_fbo(uint32_t fbo_id);

/**
 * Verifies GLSL shader compilation on the active OpenGL ES context.
 */
bool nexora_renderer_check_shader_compat(const char* vertex_src, const char* fragment_src, char* out_log, size_t out_log_len);

/**
 * Creates a real rendering context (offscreen Pbuffer if no window attached),
 * verifies FBO + texture + shader + clear + swapBuffers frame presentation.
 */
bool nexora_renderer_render_test_frame(NexoraRenderTestResult* out_result);

/**
 * Releases any active EGL surface/context bindings.
 */
void nexora_renderer_detach_window(void);

#ifdef __cplusplus
}
#endif

#endif // NEXORA_RENDERER_H
