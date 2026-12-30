package com.nexora.launcher

import android.os.Bundle
import android.view.View
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.lifecycleScope
import com.nexora.launcher.databinding.ActivityMainBinding
import com.nexora.launcher.ui.LauncherSection
import com.nexora.launcher.ui.LauncherViewModel
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch

class MainActivity : AppCompatActivity() {

    private lateinit var binding: ActivityMainBinding
    private val viewModel: LauncherViewModel by viewModels()

    private val openDocumentLauncher = registerForActivityResult(
        ActivityResultContracts.OpenDocument()
    ) { uri ->
        if (uri != null) {
            val app = application as NexoraApplication
            viewModel.importFile(uri, app.storageManager)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableImmersiveFullscreen()

        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)

        val app = application as NexoraApplication
        viewModel.bootstrap(app.engineInitResponse)

        bindControls(app)
        observeState()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) {
            enableImmersiveFullscreen()
        }
    }

    private fun enableImmersiveFullscreen() {
        WindowCompat.setDecorFitsSystemWindows(window, false)
        val controller = WindowInsetsControllerCompat(window, window.decorView)
        controller.systemBarsBehavior =
            WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        controller.hide(WindowInsetsCompat.Type.systemBars())
    }

    private fun bindControls(app: NexoraApplication) {
        binding.navVersions.setOnClickListener { viewModel.selectSection(LauncherSection.VERSIONS) }
        binding.navRuntimes.setOnClickListener { viewModel.selectSection(LauncherSection.RUNTIMES) }
        binding.navDownloads.setOnClickListener { viewModel.selectSection(LauncherSection.DOWNLOADS) }
        binding.navContent.setOnClickListener { viewModel.selectSection(LauncherSection.CONTENT) }
        binding.navGraphics.setOnClickListener { viewModel.selectSection(LauncherSection.GRAPHICS) }
        binding.navAccounts.setOnClickListener { viewModel.selectSection(LauncherSection.ACCOUNTS) }
        binding.navLogs.setOnClickListener { viewModel.selectSection(LauncherSection.LOGS) }

        binding.btnRefresh.setOnClickListener {
            when (viewModel.state.value.activeSection) {
                LauncherSection.VERSIONS -> viewModel.loadVersions(forceRefresh = true, filter = "release")
                LauncherSection.RUNTIMES -> viewModel.loadRuntimeCatalog()
                LauncherSection.DOWNLOADS -> viewModel.refreshDownloads()
                LauncherSection.CONTENT -> viewModel.scanContent("mods")
                LauncherSection.GRAPHICS -> viewModel.probeGraphics()
                LauncherSection.ACCOUNTS -> viewModel.refreshAccounts()
                LauncherSection.LOGS -> viewModel.refreshLogs()
            }
        }

        binding.btnTestJvm.setOnClickListener {
            viewModel.testSelectedRuntimeJvm()
        }

        binding.btnImport.setOnClickListener {
            openDocumentLauncher.launch(arrayOf("*/*"))
        }

        binding.btnEnqueueManifest.setOnClickListener {
            viewModel.enqueueManifestCacheDownload(
                url = "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json",
                storageManager = app.storageManager
            )
        }

        binding.btnLoginMicrosoft.setOnClickListener {
            viewModel.startMicrosoftLogin(clientId = "")
        }

        binding.btnAddOffline.setOnClickListener {
            val username = binding.etOfflineUsername.text?.toString()?.trim().orEmpty()
            viewModel.addOfflineAccount(username)
        }
    }

    private fun observeState() {
        lifecycleScope.launch {
            viewModel.state.collectLatest { state ->
                binding.tvAbiInfo.text = "Engine: ${state.engineVersion} | Target ABI: ${state.engineAbi}"
                binding.tvStatus.text = state.statusText
                binding.tvOutput.text = state.outputText
                binding.progressBar.visibility = if (state.isBusy) View.VISIBLE else View.GONE
                binding.accountPanel.visibility =
                    if (state.activeSection == LauncherSection.ACCOUNTS) View.VISIBLE else View.GONE
            }
        }
    }
}
