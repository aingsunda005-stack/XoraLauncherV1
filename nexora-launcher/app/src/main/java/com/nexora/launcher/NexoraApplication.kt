package com.nexora.launcher

import android.app.Application
import com.nexora.launcher.bridge.NativeBridge
import com.nexora.launcher.storage.StorageManager

class NexoraApplication : Application() {
    lateinit var storageManager: StorageManager
        private set

    var engineInitResponse: String = ""
        private set

    override fun onCreate() {
        super.onCreate()
        storageManager = StorageManager(this)
        storageManager.ensureLayout()

        if (NativeBridge.isReady()) {
            engineInitResponse = NativeBridge.nativeInitEngine(
                baseDir = storageManager.baseDir.absolutePath,
                cacheDir = storageManager.cacheDir.absolutePath
            )
        }
    }

    override fun onTerminate() {
        if (NativeBridge.isReady()) {
            NativeBridge.nativeShutdownEngine()
        }
        super.onTerminate()
    }
}
