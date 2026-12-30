#ifndef NEXORA_JVM_HOST_H
#define NEXORA_JVM_HOST_H

#include <stdbool.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef enum NexoraProcessState {
    NEXORA_PROC_IDLE = 0,
    NEXORA_PROC_PREPARING = 1,
    NEXORA_PROC_STARTING_JVM = 2,
    NEXORA_PROC_RUNNING = 3,
    NEXORA_PROC_STOPPING = 4,
    NEXORA_PROC_EXITED = 5,
    NEXORA_PROC_CRASHED = 6
} NexoraProcessState;

typedef struct NexoraJvmBootResult {
    bool success;
    char java_version[64];
    char java_vendor[128];
    char vm_name[128];
    char os_arch[64];
    int64_t max_memory_bytes;
    char error[512];
} NexoraJvmBootResult;

typedef struct NexoraEnvPair {
    const char* key;
    const char* value;
} NexoraEnvPair;

typedef struct NexoraLaunchConfig {
    const char* instance_id;
    const char* version_id;
    const char* libjvm_path;
    const char* java_home;
    const char* ld_library_path;
    const char* game_dir;
    const char* main_class;
    const char* classpath;
    const char* natives_dir;
    const char* lwjgl_libname;
    const char* openal_libname;
    const char* const* jvm_args;
    int32_t jvm_arg_count;
    const char* const* game_args;
    int32_t game_arg_count;
    const NexoraEnvPair* env_vars;
    int32_t env_var_count;
    int32_t width;
    int32_t height;
} NexoraLaunchConfig;

typedef struct NexoraProcessSnapshot {
    NexoraProcessState state;
    int32_t exit_code;
    bool crash_detected;
    bool jvm_alive;
    bool stdout_pipe_active;
    bool stderr_pipe_active;
    int64_t started_at_ms;
    int64_t ended_at_ms;
    int64_t log_lines_total;
    char instance_id[128];
    char version_id[64];
    char main_class[256];
    char crash_reason[512];
    char last_error[512];
} NexoraProcessSnapshot;

typedef enum NexoraInputEventType {
    NEXORA_INPUT_KEY = 1,
    NEXORA_INPUT_CHAR = 2,
    NEXORA_INPUT_MOUSE_MOVE = 3,
    NEXORA_INPUT_MOUSE_BUTTON = 4,
    NEXORA_INPUT_SCROLL = 5,
    NEXORA_INPUT_TOUCH = 6
} NexoraInputEventType;

typedef struct NexoraInputEvent {
    NexoraInputEventType type;
    int32_t code;       // GLFW keycode / mouse button / pointer id
    int32_t action;     // 0=release, 1=press, 2=repeat, 3=move
    int32_t mods;       // GLFW modifier bitmask
    double x;
    double y;
    int64_t timestamp_ms;
} NexoraInputEvent;

/**
 * Dynamically loads an OpenJDK runtime's libjvm.so using POSIX dlopen/dlsym,
 * creates a real JavaVM instance via JNI_CreateJavaVM, verifies live JNI calls
 * against java.lang.System and java.lang.Runtime, and populates out_result.
 */
bool nexora_jvm_host_probe(
    const char* libjvm_path,
    const char* java_home,
    const char* ld_library_path,
    const char* const* jvm_args,
    int32_t jvm_arg_count,
    NexoraJvmBootResult* out_result
);

/**
 * Launches a real Minecraft Java Edition process in-process on a dedicated
 * worker thread via dlopen(libjvm.so), JNI_CreateJavaVM, FindClass(main_class),
 * and CallStaticVoidMethod(main, String[]). Redirects stdout/stderr pipes into
 * an internal ring buffer and tracks lifecycle, exit code, and crash status.
 *
 * Returns true if the launch worker started; poll nexora_jvm_get_status() and
 * nexora_jvm_read_logs() for execution progress and real errors.
 */
bool nexora_jvm_launch_minecraft(
    const NexoraLaunchConfig* config,
    char* out_error,
    int32_t out_error_size
);

/**
 * Requests graceful termination by calling java.lang.System.exit(0) over JNI
 * when a live JavaVM is attached.
 */
bool nexora_jvm_stop(void);

/**
 * Forces immediate termination of the active launch host when graceful stop
 * does not complete. Sends SIGTERM (and SIGKILL fallback on subprocess hosts).
 */
bool nexora_jvm_force_stop(void);

/**
 * Copies the current process state, exit code, crash flag, and error details.
 */
void nexora_jvm_get_status(NexoraProcessSnapshot* out_snapshot);

/**
 * Reads captured stdout/stderr log lines starting from since_line into a
 * UTF-8 newline-delimited buffer. Returns the number of bytes written.
 */
int32_t nexora_jvm_read_logs(
    int64_t since_line,
    char* out_buf,
    int32_t out_buf_size,
    int64_t* out_next_line
);

/**
 * Thread-safe LWJGL/GLFW input bridge queue. Forwarded Android KeyEvent,
 * MotionEvent, mouse, scroll, and touch-overlay actions are queued for
 * consumption by the GLFW compatibility layer.
 */
bool nexora_input_enqueue(const NexoraInputEvent* event);
bool nexora_input_poll(NexoraInputEvent* out_event);
int32_t nexora_input_pending_count(void);
void nexora_input_clear(void);

#ifdef __cplusplus
}
#endif

#endif // NEXORA_JVM_HOST_H
