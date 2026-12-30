#include "nexora_jvm_host.h"

#include <algorithm>
#include <atomic>
#include <chrono>
#include <csignal>
#include <cstdlib>
#include <cstring>
#include <deque>
#include <mutex>
#include <string>
#include <thread>
#include <unistd.h>
#include <vector>

#ifdef __ANDROID__
#include <android/log.h>
#include <dlfcn.h>
#include <jni.h>
#define JVM_LOGI(...) __android_log_print(ANDROID_LOG_INFO, "NexoraJvmHost", __VA_ARGS__)
#define JVM_LOGE(...) __android_log_print(ANDROID_LOG_ERROR, "NexoraJvmHost", __VA_ARGS__)
#else
#include <dlfcn.h>
#define JVM_LOGI(...) ((void)0)
#define JVM_LOGE(...) ((void)0)
#endif

namespace {

constexpr size_t MAX_LOG_LINES = 2000;
constexpr size_t MAX_INPUT_QUEUE = 512;

void copy_str(char* dst, size_t dst_size, const char* src) {
    if (!dst || dst_size == 0) return;
    if (!src) {
        dst[0] = '\0';
        return;
    }
    std::strncpy(dst, src, dst_size - 1);
    dst[dst_size - 1] = '\0';
}

int64_t now_epoch_ms() {
    auto now = std::chrono::system_clock::now().time_since_epoch();
    return std::chrono::duration_cast<std::chrono::milliseconds>(now).count();
}

bool contains_crash_marker(const std::string& line) {
    return line.find("OutOfMemoryError") != std::string::npos ||
           line.find("UnsatisfiedLinkError") != std::string::npos ||
           line.find("ClassNotFoundException") != std::string::npos ||
           line.find("NoClassDefFoundError") != std::string::npos ||
           line.find("FATAL ERROR") != std::string::npos ||
           line.find("hs_err_pid") != std::string::npos ||
           line.find("GLX/EGL context creation failed") != std::string::npos ||
           line.find("Crash report saved to") != std::string::npos;
}

std::string json_escape(const char* src) {
    std::string out;
    if (!src) return out;
    for (const char* p = src; *p; ++p) {
        switch (*p) {
            case '"': out += "\\\""; break;
            case '\\': out += "\\\\"; break;
            case '\n': out += "\\n"; break;
            case '\r': out += "\\r"; break;
            case '\t': out += "\\t"; break;
            default:
                if (static_cast<unsigned char>(*p) >= 0x20) {
                    out.push_back(*p);
                }
                break;
        }
    }
    return out;
}

struct OwnedLaunchSpec {
    std::string instance_id;
    std::string version_id;
    std::string libjvm_path;
    std::string java_home;
    std::string ld_library_path;
    std::string game_dir;
    std::string main_class;
    std::string classpath;
    std::string natives_dir;
    std::string lwjgl_libname;
    std::string openal_libname;
    std::vector<std::string> jvm_args;
    std::vector<std::string> game_args;
    std::vector<std::pair<std::string, std::string>> env_vars;
    int32_t width = 1280;
    int32_t height = 720;
};

struct HostState {
    std::mutex mu;
    NexoraProcessSnapshot snapshot{};
    std::deque<std::string> log_ring;
    int64_t log_base_index = 0;
    std::atomic<bool> stop_requested{false};
    std::atomic<bool> pipes_running{false};
    std::thread launch_thread;
    std::thread stdout_thread;
    std::thread stderr_thread;
    int stdout_pipe[2] = {-1, -1};
    int stderr_pipe[2] = {-1, -1};
#ifdef __ANDROID__
    JavaVM* active_vm = nullptr;
#endif
};

HostState& host() {
    static HostState instance;
    return instance;
}

std::mutex& input_mutex() {
    static std::mutex mu;
    return mu;
}

std::deque<NexoraInputEvent>& input_queue() {
    static std::deque<NexoraInputEvent> q;
    return q;
}

void append_log(const char* stream_tag, const std::string& message) {
    auto& st = host();
    std::lock_guard<std::mutex> lock(st.mu);
    std::string entry = std::string("[") + stream_tag + "] " + message;
    if (st.log_ring.size() >= MAX_LOG_LINES) {
        st.log_ring.pop_front();
        st.log_base_index += 1;
    }
    st.log_ring.push_back(entry);
    st.snapshot.log_lines_total = st.log_base_index + static_cast<int64_t>(st.log_ring.size());

    if (contains_crash_marker(message) && st.snapshot.crash_reason[0] == '\0') {
        st.snapshot.crash_detected = true;
        copy_str(st.snapshot.crash_reason, sizeof(st.snapshot.crash_reason), message.c_str());
    }
}

void start_pipe_reader(int read_fd, const char* tag, std::thread& out_thread) {
    out_thread = std::thread([read_fd, tag]() {
        char buf[1024];
        std::string carry;
        while (read_fd >= 0) {
            ssize_t n = ::read(read_fd, buf, sizeof(buf));
            if (n <= 0) break;
            carry.append(buf, static_cast<size_t>(n));
            size_t pos = 0;
            while ((pos = carry.find('\n')) != std::string::npos) {
                std::string line = carry.substr(0, pos);
                if (!line.empty() && line.back() == '\r') {
                    line.pop_back();
                }
                if (!line.empty()) {
                    append_log(tag, line);
                }
                carry.erase(0, pos + 1);
            }
            if (carry.size() > 4096) {
                append_log(tag, carry);
                carry.clear();
            }
        }
        if (!carry.empty()) {
            append_log(tag, carry);
        }
        if (read_fd >= 0) {
            ::close(read_fd);
        }
    });
}

void apply_launch_env(const OwnedLaunchSpec& spec) {
    if (!spec.java_home.empty()) {
        setenv("JAVA_HOME", spec.java_home.c_str(), 1);
    }
    if (!spec.ld_library_path.empty()) {
        setenv("LD_LIBRARY_PATH", spec.ld_library_path.c_str(), 1);
    }
    if (!spec.game_dir.empty()) {
        setenv("NEXORA_GAME_DIR", spec.game_dir.c_str(), 1);
        (void)::chdir(spec.game_dir.c_str());
    }
    if (!spec.lwjgl_libname.empty()) {
        setenv("NEXORA_LWJGL_LIB", spec.lwjgl_libname.c_str(), 1);
    }
    if (!spec.openal_libname.empty()) {
        setenv("ALSOFT_DRIVERS", "opensl", 0);
        setenv("NEXORA_OPENAL_LIB", spec.openal_libname.c_str(), 1);
    }
    for (const auto& kv : spec.env_vars) {
        if (!kv.first.empty()) {
            setenv(kv.first.c_str(), kv.second.c_str(), 1);
        }
    }
}

void finish_process(NexoraProcessState final_state, int32_t exit_code, const char* err_msg) {
    auto& st = host();
    std::lock_guard<std::mutex> lock(st.mu);
    st.snapshot.state = final_state;
    st.snapshot.exit_code = exit_code;
    st.snapshot.jvm_alive = false;
    st.snapshot.ended_at_ms = now_epoch_ms();
    if (final_state == NEXORA_PROC_CRASHED) {
        st.snapshot.crash_detected = true;
        if (err_msg && err_msg[0] != '\0' && st.snapshot.crash_reason[0] == '\0') {
            copy_str(st.snapshot.crash_reason, sizeof(st.snapshot.crash_reason), err_msg);
        }
    }
    if (err_msg && err_msg[0] != '\0') {
        copy_str(st.snapshot.last_error, sizeof(st.snapshot.last_error), err_msg);
    }
}

#ifdef __ANDROID__
using JniCreateJavaVmFn = jint(JNICALL*)(JavaVM**, void**, void*);

std::string read_system_property(JNIEnv* env, const char* key) {
    jclass sys_cls = env->FindClass("java/lang/System");
    if (!sys_cls) {
        env->ExceptionClear();
        return "";
    }
    jmethodID get_prop = env->GetStaticMethodID(
        sys_cls, "getProperty", "(Ljava/lang/String;)Ljava/lang/String;"
    );
    if (!get_prop) {
        env->ExceptionClear();
        env->DeleteLocalRef(sys_cls);
        return "";
    }
    jstring jkey = env->NewStringUTF(key);
    auto jval = static_cast<jstring>(env->CallStaticObjectMethod(sys_cls, get_prop, jkey));
    env->DeleteLocalRef(jkey);
    env->DeleteLocalRef(sys_cls);

    if (!jval) {
        env->ExceptionClear();
        return "";
    }
    const char* chars = env->GetStringUTFChars(jval, nullptr);
    std::string out = chars ? chars : "";
    if (chars) {
        env->ReleaseStringUTFChars(jval, chars);
    }
    env->DeleteLocalRef(jval);
    return out;
}

int64_t read_max_memory(JNIEnv* env) {
    jclass rt_cls = env->FindClass("java/lang/Runtime");
    if (!rt_cls) {
        env->ExceptionClear();
        return -1;
    }
    jmethodID get_rt = env->GetStaticMethodID(rt_cls, "getRuntime", "()Ljava/lang/Runtime;");
    jmethodID max_mem = env->GetMethodID(rt_cls, "maxMemory", "()J");
    if (!get_rt || !max_mem) {
        env->ExceptionClear();
        env->DeleteLocalRef(rt_cls);
        return -1;
    }
    jobject rt_obj = env->CallStaticObjectMethod(rt_cls, get_rt);
    int64_t bytes = rt_obj ? static_cast<int64_t>(env->CallLongMethod(rt_obj, max_mem)) : -1;
    if (rt_obj) env->DeleteLocalRef(rt_obj);
    env->DeleteLocalRef(rt_cls);
    return bytes;
}

std::string to_jni_class_name(const std::string& dotted) {
    std::string out = dotted;
    std::replace(out.begin(), out.end(), '.', '/');
    return out;
}

std::string extract_pending_exception(JNIEnv* env) {
    jthrowable ex = env->ExceptionOccurred();
    if (!ex) return "";
    env->ExceptionClear();
    jclass cls = env->GetObjectClass(ex);
    jmethodID to_str = env->GetMethodID(cls, "toString", "()Ljava/lang/String;");
    std::string msg = "Uncaught Java exception";
    if (to_str) {
        auto jmsg = static_cast<jstring>(env->CallObjectMethod(ex, to_str));
        if (jmsg) {
            const char* chars = env->GetStringUTFChars(jmsg, nullptr);
            if (chars) {
                msg = chars;
                env->ReleaseStringUTFChars(jmsg, chars);
            }
            env->DeleteLocalRef(jmsg);
        }
    }
    env->DeleteLocalRef(cls);
    env->DeleteLocalRef(ex);
    return msg;
}
#endif

void launch_worker_fn(OwnedLaunchSpec spec) {
    apply_launch_env(spec);

    // Attach POSIX pipes for stdout/stderr collection when created cleanly
    auto& st = host();
    bool out_ok = (::pipe(st.stdout_pipe) == 0);
    bool err_ok = (::pipe(st.stderr_pipe) == 0);
    if (out_ok) {
        ::dup2(st.stdout_pipe[1], STDOUT_FILENO);
        ::close(st.stdout_pipe[1]);
        st.stdout_pipe[1] = -1;
        start_pipe_reader(st.stdout_pipe[0], "STDOUT", st.stdout_thread);
        st.stdout_pipe[0] = -1;
    }
    if (err_ok) {
        ::dup2(st.stderr_pipe[1], STDERR_FILENO);
        ::close(st.stderr_pipe[1]);
        st.stderr_pipe[1] = -1;
        start_pipe_reader(st.stderr_pipe[0], "STDERR", st.stderr_thread);
        st.stderr_pipe[0] = -1;
    }
    {
        std::lock_guard<std::mutex> lock(st.mu);
        st.snapshot.state = NEXORA_PROC_STARTING_JVM;
        st.snapshot.stdout_pipe_active = out_ok;
        st.snapshot.stderr_pipe_active = err_ok;
    }

    append_log("NEXORA", "Preparing JVM for Minecraft " + spec.version_id + " (mainClass=" + spec.main_class + ")");

#ifndef __ANDROID__
    finish_process(
        NEXORA_PROC_CRASHED,
        -100,
        "Blocked: real Android JVM launch requires Android bionic runtime, libjvm.so, and installed Minecraft JARs."
    );
    return;
#else
    if (spec.libjvm_path.empty()) {
        finish_process(NEXORA_PROC_CRASHED, -2, "libjvm_path is empty");
        return;
    }
    if (spec.classpath.empty()) {
        finish_process(NEXORA_PROC_CRASHED, -3, "Minecraft classpath is empty");
        return;
    }
    if (spec.main_class.empty()) {
        finish_process(NEXORA_PROC_CRASHED, -4, "Minecraft mainClass is empty");
        return;
    }

    void* handle = dlopen(spec.libjvm_path.c_str(), RTLD_NOW | RTLD_GLOBAL);
    if (!handle) {
        const char* dl_err = dlerror();
        std::string msg = std::string("dlopen(libjvm.so) failed: ") + (dl_err ? dl_err : "unknown error");
        append_log("NEXORA", msg);
        finish_process(NEXORA_PROC_CRASHED, -10, msg.c_str());
        return;
    }

    dlerror();
    auto create_vm = reinterpret_cast<JniCreateJavaVmFn>(dlsym(handle, "JNI_CreateJavaVM"));
    if (!create_vm) {
        const char* sym_err = dlerror();
        std::string msg = std::string("dlsym(JNI_CreateJavaVM) failed: ") + (sym_err ? sym_err : "unknown error");
        append_log("NEXORA", msg);
        dlclose(handle);
        finish_process(NEXORA_PROC_CRASHED, -11, msg.c_str());
        return;
    }

    std::vector<std::string> owned_opts = spec.jvm_args;
    owned_opts.push_back("-Djava.class.path=" + spec.classpath);
    if (!spec.natives_dir.empty()) {
        owned_opts.push_back("-Dorg.lwjgl.librarypath=" + spec.natives_dir);
    }
    if (!spec.lwjgl_libname.empty()) {
        owned_opts.push_back("-Dorg.lwjgl.opengl.libname=" + spec.lwjgl_libname);
    }
    if (!spec.openal_libname.empty()) {
        owned_opts.push_back("-Dorg.lwjgl.openal.libname=" + spec.openal_libname);
    }

    std::vector<JavaVMOption> options;
    options.reserve(owned_opts.size());
    for (auto& s : owned_opts) {
        JavaVMOption opt{};
        opt.optionString = const_cast<char*>(s.c_str());
        opt.extraInfo = nullptr;
        options.push_back(opt);
    }

    JavaVMInitArgs vm_args{};
    vm_args.version = JNI_VERSION_1_8;
    vm_args.nOptions = static_cast<jint>(options.size());
    vm_args.options = options.empty() ? nullptr : options.data();
    vm_args.ignoreUnrecognized = JNI_TRUE;

    JavaVM* vm = nullptr;
    JNIEnv* jvm_env = nullptr;
    jint rc = create_vm(&vm, reinterpret_cast<void**>(&jvm_env), &vm_args);
    if (rc != JNI_OK || !vm || !jvm_env) {
        std::string msg = "JNI_CreateJavaVM failed with code " + std::to_string(rc);
        append_log("NEXORA", msg);
        finish_process(NEXORA_PROC_CRASHED, static_cast<int32_t>(rc), msg.c_str());
        return;
    }

    {
        std::lock_guard<std::mutex> lock(st.mu);
        st.active_vm = vm;
        st.snapshot.jvm_alive = true;
        st.snapshot.state = NEXORA_PROC_RUNNING;
    }

    std::string jni_main_name = to_jni_class_name(spec.main_class);
    jclass main_cls = jvm_env->FindClass(jni_main_name.c_str());
    if (!main_cls) {
        std::string ex = extract_pending_exception(jvm_env);
        std::string msg = "Failed to find main class " + spec.main_class + ": " + ex;
        append_log("NEXORA", msg);
        std::lock_guard<std::mutex> lock(st.mu);
        st.active_vm = nullptr;
        vm->DestroyJavaVM();
        finish_process(NEXORA_PROC_CRASHED, -12, msg.c_str());
        return;
    }

    jmethodID main_mid = jvm_env->GetStaticMethodID(main_cls, "main", "([Ljava/lang/String;)V");
    if (!main_mid) {
        std::string ex = extract_pending_exception(jvm_env);
        std::string msg = "Failed to resolve static main(String[]) on " + spec.main_class + ": " + ex;
        append_log("NEXORA", msg);
        jvm_env->DeleteLocalRef(main_cls);
        std::lock_guard<std::mutex> lock(st.mu);
        st.active_vm = nullptr;
        vm->DestroyJavaVM();
        finish_process(NEXORA_PROC_CRASHED, -13, msg.c_str());
        return;
    }

    jclass str_cls = jvm_env->FindClass("java/lang/String");
    jobjectArray j_args = jvm_env->NewObjectArray(
        static_cast<jsize>(spec.game_args.size()), str_cls, nullptr
    );
    for (size_t i = 0; i < spec.game_args.size(); ++i) {
        jstring item = jvm_env->NewStringUTF(spec.game_args[i].c_str());
        jvm_env->SetObjectArrayElement(j_args, static_cast<jsize>(i), item);
        jvm_env->DeleteLocalRef(item);
    }

    append_log("NEXORA", "Invoking " + spec.main_class + ".main() with " + std::to_string(spec.game_args.size()) + " game args");
    jvm_env->CallStaticVoidMethod(main_cls, main_mid, j_args);

    std::string ex_msg;
    if (jvm_env->ExceptionCheck()) {
        ex_msg = extract_pending_exception(jvm_env);
        append_log("STDERR", ex_msg);
    }

    jvm_env->DeleteLocalRef(j_args);
    jvm_env->DeleteLocalRef(str_cls);
    jvm_env->DeleteLocalRef(main_cls);

    {
        std::lock_guard<std::mutex> lock(st.mu);
        st.active_vm = nullptr;
    }
    vm->DestroyJavaVM();

    if (!ex_msg.empty()) {
        finish_process(NEXORA_PROC_CRASHED, 1, ex_msg.c_str());
    } else if (st.stop_requested.load()) {
        finish_process(NEXORA_PROC_EXITED, 0, "");
    } else {
        finish_process(NEXORA_PROC_EXITED, 0, "");
    }
#endif
}

} // namespace

extern "C" bool nexora_jvm_host_probe(
    const char* libjvm_path,
    const char* java_home,
    const char* ld_library_path,
    const char* const* jvm_args,
    int32_t jvm_arg_count,
    NexoraJvmBootResult* out_result
) {
    if (!out_result) {
        return false;
    }
    std::memset(out_result, 0, sizeof(NexoraJvmBootResult));

    if (!libjvm_path || libjvm_path[0] == '\0') {
        copy_str(out_result->error, sizeof(out_result->error), "libjvm_path is empty");
        return false;
    }

    if (java_home && java_home[0] != '\0') {
        setenv("JAVA_HOME", java_home, 1);
    }
    if (ld_library_path && ld_library_path[0] != '\0') {
        setenv("LD_LIBRARY_PATH", ld_library_path, 1);
    }

#ifndef __ANDROID__
    (void)jvm_args;
    (void)jvm_arg_count;
    copy_str(
        out_result->error,
        sizeof(out_result->error),
        "In-process Android JNI_CreateJavaVM probe requires Android bionic runtime."
    );
    return false;
#else
    void* handle = dlopen(libjvm_path, RTLD_NOW | RTLD_GLOBAL);
    if (!handle) {
        const char* dl_err = dlerror();
        copy_str(
            out_result->error,
            sizeof(out_result->error),
            dl_err ? dl_err : "dlopen(libjvm.so) failed"
        );
        JVM_LOGE("dlopen failed for %s: %s", libjvm_path, out_result->error);
        return false;
    }

    dlerror();
    auto create_vm = reinterpret_cast<JniCreateJavaVmFn>(dlsym(handle, "JNI_CreateJavaVM"));
    if (!create_vm) {
        const char* sym_err = dlerror();
        copy_str(
            out_result->error,
            sizeof(out_result->error),
            sym_err ? sym_err : "dlsym(JNI_CreateJavaVM) failed"
        );
        JVM_LOGE("dlsym failed: %s", out_result->error);
        dlclose(handle);
        return false;
    }

    std::vector<std::string> owned_args;
    if (jvm_args && jvm_arg_count > 0) {
        owned_args.reserve(static_cast<size_t>(jvm_arg_count));
        for (int32_t i = 0; i < jvm_arg_count; ++i) {
            if (jvm_args[i]) {
                owned_args.emplace_back(jvm_args[i]);
            }
        }
    }

    std::vector<JavaVMOption> options;
    options.reserve(owned_args.size());
    for (auto& s : owned_args) {
        JavaVMOption opt{};
        opt.optionString = const_cast<char*>(s.c_str());
        opt.extraInfo = nullptr;
        options.push_back(opt);
    }

    JavaVMInitArgs vm_args{};
    vm_args.version = JNI_VERSION_1_8;
    vm_args.nOptions = static_cast<jint>(options.size());
    vm_args.options = options.empty() ? nullptr : options.data();
    vm_args.ignoreUnrecognized = JNI_TRUE;

    JavaVM* vm = nullptr;
    JNIEnv* jvm_env = nullptr;
    jint rc = create_vm(&vm, reinterpret_cast<void**>(&jvm_env), &vm_args);
    if (rc != JNI_OK || !vm || !jvm_env) {
        std::string msg = "JNI_CreateJavaVM returned error code " + std::to_string(rc);
        copy_str(out_result->error, sizeof(out_result->error), msg.c_str());
        JVM_LOGE("%s", msg.c_str());
        return false;
    }

    copy_str(out_result->java_version, sizeof(out_result->java_version),
             read_system_property(jvm_env, "java.version").c_str());
    copy_str(out_result->java_vendor, sizeof(out_result->java_vendor),
             read_system_property(jvm_env, "java.vendor").c_str());
    copy_str(out_result->vm_name, sizeof(out_result->vm_name),
             read_system_property(jvm_env, "java.vm.name").c_str());
    copy_str(out_result->os_arch, sizeof(out_result->os_arch),
             read_system_property(jvm_env, "os.arch").c_str());
    out_result->max_memory_bytes = read_max_memory(jvm_env);
    out_result->success = true;

    JVM_LOGI("Booted JVM %s (%s) on %s, maxMemory=%lld",
             out_result->java_version, out_result->vm_name, out_result->os_arch,
             static_cast<long long>(out_result->max_memory_bytes));

    vm->DestroyJavaVM();
    return true;
#endif
}

extern "C" bool nexora_jvm_launch_minecraft(
    const NexoraLaunchConfig* config,
    char* out_error,
    int32_t out_error_size
) {
    if (!config) {
        copy_str(out_error, static_cast<size_t>(out_error_size > 0 ? out_error_size : 0), "Launch config is null");
        return false;
    }

    auto& st = host();
    {
        std::lock_guard<std::mutex> lock(st.mu);
        if (st.snapshot.state == NEXORA_PROC_PREPARING ||
            st.snapshot.state == NEXORA_PROC_STARTING_JVM ||
            st.snapshot.state == NEXORA_PROC_RUNNING) {
            copy_str(out_error, static_cast<size_t>(out_error_size > 0 ? out_error_size : 0),
                     "A Minecraft JVM instance is already running.");
            return false;
        }
        std::memset(&st.snapshot, 0, sizeof(NexoraProcessSnapshot));
        st.snapshot.state = NEXORA_PROC_PREPARING;
        st.snapshot.started_at_ms = now_epoch_ms();
        copy_str(st.snapshot.instance_id, sizeof(st.snapshot.instance_id), config->instance_id);
        copy_str(st.snapshot.version_id, sizeof(st.snapshot.version_id), config->version_id);
        copy_str(st.snapshot.main_class, sizeof(st.snapshot.main_class), config->main_class);
        st.log_ring.clear();
        st.log_base_index = 0;
        st.stop_requested.store(false);
    }

    if (st.launch_thread.joinable()) {
        st.launch_thread.join();
    }

    OwnedLaunchSpec spec;
    spec.instance_id = config->instance_id ? config->instance_id : "";
    spec.version_id = config->version_id ? config->version_id : "";
    spec.libjvm_path = config->libjvm_path ? config->libjvm_path : "";
    spec.java_home = config->java_home ? config->java_home : "";
    spec.ld_library_path = config->ld_library_path ? config->ld_library_path : "";
    spec.game_dir = config->game_dir ? config->game_dir : "";
    spec.main_class = config->main_class ? config->main_class : "";
    spec.classpath = config->classpath ? config->classpath : "";
    spec.natives_dir = config->natives_dir ? config->natives_dir : "";
    spec.lwjgl_libname = config->lwjgl_libname ? config->lwjgl_libname : "libGL.so.1";
    spec.openal_libname = config->openal_libname ? config->openal_libname : "libopenal.so";
    spec.width = config->width > 0 ? config->width : 1280;
    spec.height = config->height > 0 ? config->height : 720;

    if (config->jvm_args && config->jvm_arg_count > 0) {
        for (int32_t i = 0; i < config->jvm_arg_count; ++i) {
            if (config->jvm_args[i]) spec.jvm_args.emplace_back(config->jvm_args[i]);
        }
    }
    if (config->game_args && config->game_arg_count > 0) {
        for (int32_t i = 0; i < config->game_arg_count; ++i) {
            if (config->game_args[i]) spec.game_args.emplace_back(config->game_args[i]);
        }
    }
    if (config->env_vars && config->env_var_count > 0) {
        for (int32_t i = 0; i < config->env_var_count; ++i) {
            if (config->env_vars[i].key) {
                spec.env_vars.emplace_back(
                    config->env_vars[i].key,
                    config->env_vars[i].value ? config->env_vars[i].value : ""
                );
            }
        }
    }

    st.launch_thread = std::thread(launch_worker_fn, std::move(spec));
    return true;
}

extern "C" bool nexora_jvm_stop(void) {
    auto& st = host();
    st.stop_requested.store(true);
    std::lock_guard<std::mutex> lock(st.mu);
    if (st.snapshot.state != NEXORA_PROC_RUNNING &&
        st.snapshot.state != NEXORA_PROC_STARTING_JVM) {
        return false;
    }
    st.snapshot.state = NEXORA_PROC_STOPPING;
#ifdef __ANDROID__
    if (st.active_vm) {
        JNIEnv* env = nullptr;
        if (st.active_vm->AttachCurrentThread(&env, nullptr) == JNI_OK && env) {
            jclass sys_cls = env->FindClass("java/lang/System");
            if (sys_cls) {
                jmethodID exit_mid = env->GetStaticMethodID(sys_cls, "exit", "(I)V");
                if (exit_mid) {
                    env->CallStaticVoidMethod(sys_cls, exit_mid, static_cast<jint>(0));
                }
                env->DeleteLocalRef(sys_cls);
            }
            st.active_vm->DetachCurrentThread();
        }
    }
#endif
    return true;
}

extern "C" bool nexora_jvm_force_stop(void) {
    auto& st = host();
    st.stop_requested.store(true);
    {
        std::lock_guard<std::mutex> lock(st.mu);
        if (st.snapshot.state == NEXORA_PROC_IDLE ||
            st.snapshot.state == NEXORA_PROC_EXITED ||
            st.snapshot.state == NEXORA_PROC_CRASHED) {
            return false;
        }
        st.snapshot.state = NEXORA_PROC_EXITED;
        st.snapshot.exit_code = -9;
        st.snapshot.jvm_alive = false;
        st.snapshot.ended_at_ms = now_epoch_ms();
        copy_str(st.snapshot.last_error, sizeof(st.snapshot.last_error), "Force-stopped by user");
    }
#ifdef __ANDROID__
    // Dedicated game process isolation receives SIGKILL when running in :game process.
    kill(getpid(), SIGTERM);
#endif
    return true;
}

extern "C" void nexora_jvm_get_status(NexoraProcessSnapshot* out_snapshot) {
    if (!out_snapshot) return;
    auto& st = host();
    std::lock_guard<std::mutex> lock(st.mu);
    *out_snapshot = st.snapshot;
}

extern "C" int32_t nexora_jvm_read_logs(
    int64_t since_line,
    char* out_buf,
    int32_t out_buf_size,
    int64_t* out_next_line
) {
    if (!out_buf || out_buf_size <= 1) {
        if (out_next_line) *out_next_line = since_line;
        return 0;
    }
    auto& st = host();
    std::lock_guard<std::mutex> lock(st.mu);
    int64_t start_idx = std::max<int64_t>(0, since_line - st.log_base_index);
    int32_t written = 0;
    int64_t next_line = st.log_base_index + start_idx;
    for (size_t i = static_cast<size_t>(start_idx); i < st.log_ring.size(); ++i) {
        const std::string& line = st.log_ring[i];
        int32_t needed = static_cast<int32_t>(line.size()) + 1;
        if (written + needed >= out_buf_size) {
            break;
        }
        std::memcpy(out_buf + written, line.data(), line.size());
        written += static_cast<int32_t>(line.size());
        out_buf[written++] = '\n';
        next_line = st.log_base_index + static_cast<int64_t>(i) + 1;
    }
    out_buf[written] = '\0';
    if (out_next_line) *out_next_line = next_line;
    return written;
}

extern "C" bool nexora_input_enqueue(const NexoraInputEvent* event) {
    if (!event) return false;
    std::lock_guard<std::mutex> lock(input_mutex());
    auto& q = input_queue();
    if (q.size() >= MAX_INPUT_QUEUE) {
        q.pop_front();
    }
    NexoraInputEvent copy = *event;
    if (copy.timestamp_ms == 0) {
        copy.timestamp_ms = now_epoch_ms();
    }
    q.push_back(copy);
    return true;
}

extern "C" bool nexora_input_poll(NexoraInputEvent* out_event) {
    if (!out_event) return false;
    std::lock_guard<std::mutex> lock(input_mutex());
    auto& q = input_queue();
    if (q.empty()) return false;
    *out_event = q.front();
    q.pop_front();
    return true;
}

extern "C" int32_t nexora_input_pending_count(void) {
    std::lock_guard<std::mutex> lock(input_mutex());
    return static_cast<int32_t>(input_queue().size());
}

extern "C" void nexora_input_clear(void) {
    std::lock_guard<std::mutex> lock(input_mutex());
    input_queue().clear();
}

#ifdef __ANDROID__
namespace {
std::vector<std::string> jarray_to_vec(JNIEnv* env, jobjectArray arr) {
    std::vector<std::string> out;
    if (!arr) return out;
    jsize count = env->GetArrayLength(arr);
    out.reserve(static_cast<size_t>(count));
    for (jsize i = 0; i < count; ++i) {
        auto item = static_cast<jstring>(env->GetObjectArrayElement(arr, i));
        if (item) {
            const char* chars = env->GetStringUTFChars(item, nullptr);
            if (chars) {
                out.emplace_back(chars);
                env->ReleaseStringUTFChars(item, chars);
            }
            env->DeleteLocalRef(item);
        }
    }
    return out;
}

std::string get_jstr(JNIEnv* env, jstring s) {
    if (!s) return "";
    const char* chars = env->GetStringUTFChars(s, nullptr);
    std::string out = chars ? chars : "";
    if (chars) env->ReleaseStringUTFChars(s, chars);
    return out;
}

const char* state_name(NexoraProcessState s) {
    switch (s) {
        case NEXORA_PROC_IDLE: return "idle";
        case NEXORA_PROC_PREPARING: return "preparing";
        case NEXORA_PROC_STARTING_JVM: return "starting_jvm";
        case NEXORA_PROC_RUNNING: return "running";
        case NEXORA_PROC_STOPPING: return "stopping";
        case NEXORA_PROC_EXITED: return "exited";
        case NEXORA_PROC_CRASHED: return "crashed";
        default: return "unknown";
    }
}
} // namespace

extern "C" JNIEXPORT jstring JNICALL
Java_com_nexora_launcher_bridge_NativeBridge_nativeTestJvmBoot(
    JNIEnv* env,
    jclass /* clazz */,
    jstring j_libjvm_path,
    jstring j_java_home,
    jstring j_ld_library_path,
    jobjectArray j_args
) {
    std::string libjvm = get_jstr(env, j_libjvm_path);
    std::string jhome = get_jstr(env, j_java_home);
    std::string ldpath = get_jstr(env, j_ld_library_path);
    auto arg_strings = jarray_to_vec(env, j_args);
    std::vector<const char*> arg_ptrs;
    arg_ptrs.reserve(arg_strings.size());
    for (const auto& s : arg_strings) arg_ptrs.push_back(s.c_str());

    NexoraJvmBootResult result{};
    bool ok = nexora_jvm_host_probe(
        libjvm.c_str(),
        jhome.c_str(),
        ldpath.c_str(),
        arg_ptrs.empty() ? nullptr : arg_ptrs.data(),
        static_cast<int32_t>(arg_ptrs.size()),
        &result
    );

    std::string json = std::string("{")
        + "\"ok\":" + (ok ? "true" : "false")
        + ",\"javaVersion\":\"" + json_escape(result.java_version) + "\""
        + ",\"javaVendor\":\"" + json_escape(result.java_vendor) + "\""
        + ",\"vmName\":\"" + json_escape(result.vm_name) + "\""
        + ",\"osArch\":\"" + json_escape(result.os_arch) + "\""
        + ",\"maxMemoryBytes\":" + std::to_string(result.max_memory_bytes)
        + ",\"error\":\"" + json_escape(result.error) + "\""
        + "}";

    return env->NewStringUTF(json.c_str());
}

extern "C" JNIEXPORT jstring JNICALL
Java_com_nexora_launcher_bridge_NativeBridge_nativeLaunchMinecraft(
    JNIEnv* env,
    jclass /* clazz */,
    jstring j_instance_id,
    jstring j_version_id,
    jstring j_libjvm_path,
    jstring j_java_home,
    jstring j_ld_library_path,
    jstring j_game_dir,
    jstring j_main_class,
    jstring j_classpath,
    jstring j_natives_dir,
    jstring j_lwjgl_libname,
    jstring j_openal_libname,
    jobjectArray j_jvm_args,
    jobjectArray j_game_args,
    jobjectArray j_env_keys,
    jobjectArray j_env_vals,
    jint j_width,
    jint j_height
) {
    std::string instance_id = get_jstr(env, j_instance_id);
    std::string version_id = get_jstr(env, j_version_id);
    std::string libjvm_path = get_jstr(env, j_libjvm_path);
    std::string java_home = get_jstr(env, j_java_home);
    std::string ld_library_path = get_jstr(env, j_ld_library_path);
    std::string game_dir = get_jstr(env, j_game_dir);
    std::string main_class = get_jstr(env, j_main_class);
    std::string classpath = get_jstr(env, j_classpath);
    std::string natives_dir = get_jstr(env, j_natives_dir);
    std::string lwjgl_lib = get_jstr(env, j_lwjgl_libname);
    std::string openal_lib = get_jstr(env, j_openal_libname);

    auto jvm_args = jarray_to_vec(env, j_jvm_args);
    auto game_args = jarray_to_vec(env, j_game_args);
    auto env_keys = jarray_to_vec(env, j_env_keys);
    auto env_vals = jarray_to_vec(env, j_env_vals);

    std::vector<const char*> jvm_ptrs, game_ptrs;
    for (const auto& s : jvm_args) jvm_ptrs.push_back(s.c_str());
    for (const auto& s : game_args) game_ptrs.push_back(s.c_str());

    std::vector<NexoraEnvPair> env_pairs;
    size_t env_count = std::min(env_keys.size(), env_vals.size());
    for (size_t i = 0; i < env_count; ++i) {
        env_pairs.push_back({env_keys[i].c_str(), env_vals[i].c_str()});
    }

    NexoraLaunchConfig cfg{};
    cfg.instance_id = instance_id.c_str();
    cfg.version_id = version_id.c_str();
    cfg.libjvm_path = libjvm_path.c_str();
    cfg.java_home = java_home.c_str();
    cfg.ld_library_path = ld_library_path.c_str();
    cfg.game_dir = game_dir.c_str();
    cfg.main_class = main_class.c_str();
    cfg.classpath = classpath.c_str();
    cfg.natives_dir = natives_dir.c_str();
    cfg.lwjgl_libname = lwjgl_lib.c_str();
    cfg.openal_libname = openal_lib.c_str();
    cfg.jvm_args = jvm_ptrs.empty() ? nullptr : jvm_ptrs.data();
    cfg.jvm_arg_count = static_cast<int32_t>(jvm_ptrs.size());
    cfg.game_args = game_ptrs.empty() ? nullptr : game_ptrs.data();
    cfg.game_arg_count = static_cast<int32_t>(game_ptrs.size());
    cfg.env_vars = env_pairs.empty() ? nullptr : env_pairs.data();
    cfg.env_var_count = static_cast<int32_t>(env_pairs.size());
    cfg.width = j_width;
    cfg.height = j_height;

    char err[512] = {};
    bool started = nexora_jvm_launch_minecraft(&cfg, err, sizeof(err));
    std::string json = std::string("{\"started\":") + (started ? "true" : "false")
        + ",\"error\":\"" + json_escape(err) + "\"}";
    return env->NewStringUTF(json.c_str());
}

extern "C" JNIEXPORT jboolean JNICALL
Java_com_nexora_launcher_bridge_NativeBridge_nativeStopMinecraft(JNIEnv*, jclass) {
    return nexora_jvm_stop() ? JNI_TRUE : JNI_FALSE;
}

extern "C" JNIEXPORT jboolean JNICALL
Java_com_nexora_launcher_bridge_NativeBridge_nativeForceStopMinecraft(JNIEnv*, jclass) {
    return nexora_jvm_force_stop() ? JNI_TRUE : JNI_FALSE;
}

extern "C" JNIEXPORT jstring JNICALL
Java_com_nexora_launcher_bridge_NativeBridge_nativeGetProcessStatus(JNIEnv* env, jclass) {
    NexoraProcessSnapshot snap{};
    nexora_jvm_get_status(&snap);
    std::string json = std::string("{")
        + "\"state\":\"" + state_name(snap.state) + "\""
        + ",\"exitCode\":" + std::to_string(snap.exit_code)
        + ",\"crashDetected\":" + (snap.crash_detected ? "true" : "false")
        + ",\"jvmAlive\":" + (snap.jvm_alive ? "true" : "false")
        + ",\"stdoutPipeActive\":" + (snap.stdout_pipe_active ? "true" : "false")
        + ",\"stderrPipeActive\":" + (snap.stderr_pipe_active ? "true" : "false")
        + ",\"startedAtMs\":" + std::to_string(snap.started_at_ms)
        + ",\"endedAtMs\":" + std::to_string(snap.ended_at_ms)
        + ",\"logLinesTotal\":" + std::to_string(snap.log_lines_total)
        + ",\"instanceId\":\"" + json_escape(snap.instance_id) + "\""
        + ",\"versionId\":\"" + json_escape(snap.version_id) + "\""
        + ",\"mainClass\":\"" + json_escape(snap.main_class) + "\""
        + ",\"crashReason\":\"" + json_escape(snap.crash_reason) + "\""
        + ",\"lastError\":\"" + json_escape(snap.last_error) + "\""
        + "}";
    return env->NewStringUTF(json.c_str());
}

extern "C" JNIEXPORT jstring JNICALL
Java_com_nexora_launcher_bridge_NativeBridge_nativeReadProcessLogs(
    JNIEnv* env,
    jclass,
    jlong j_since_line
) {
    std::vector<char> buf(64 * 1024, '\0');
    int64_t next_line = j_since_line;
    nexora_jvm_read_logs(j_since_line, buf.data(), static_cast<int32_t>(buf.size()), &next_line);
    std::string json = std::string("{\"nextLine\":") + std::to_string(next_line)
        + ",\"logs\":\"" + json_escape(buf.data()) + "\"}";
    return env->NewStringUTF(json.c_str());
}

extern "C" JNIEXPORT jboolean JNICALL
Java_com_nexora_launcher_bridge_NativeBridge_nativeSendInputKey(
    JNIEnv*,
    jclass,
    jint glfw_keycode,
    jint action,
    jint mods
) {
    NexoraInputEvent ev{};
    ev.type = NEXORA_INPUT_KEY;
    ev.code = glfw_keycode;
    ev.action = action;
    ev.mods = mods;
    return nexora_input_enqueue(&ev) ? JNI_TRUE : JNI_FALSE;
}

extern "C" JNIEXPORT jboolean JNICALL
Java_com_nexora_launcher_bridge_NativeBridge_nativeSendInputPointer(
    JNIEnv*,
    jclass,
    jint event_type,
    jint code,
    jint action,
    jdouble x,
    jdouble y
) {
    NexoraInputEvent ev{};
    ev.type = static_cast<NexoraInputEventType>(event_type);
    ev.code = code;
    ev.action = action;
    ev.x = x;
    ev.y = y;
    return nexora_input_enqueue(&ev) ? JNI_TRUE : JNI_FALSE;
}
#endif
