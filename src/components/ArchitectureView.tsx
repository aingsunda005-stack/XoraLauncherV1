import { useState } from 'react';
import { Check, Copy } from 'lucide-react';

interface ArchitectureViewProps {
  onOpenFile: (path: string) => void;
}

const RUST_MODULES = [
  { name: 'core_engine', path: 'rust-core/src/modules/core_engine.rs', role: 'Lifecycle, ABI detection, storage root layout, module registry' },
  { name: 'java_runtime', path: 'rust-core/src/modules/java_runtime.rs', role: 'JVM scanner with ELF machine header verification (EM_ARM vs EM_AARCH64)' },
  { name: 'minecraft_manager', path: 'rust-core/src/modules/minecraft_manager.rs', role: 'version.json parser, OS/arch rule filter, classpath assembler' },
  { name: 'version_manager', path: 'rust-core/src/modules/version_manager.rs', role: 'Official Mojang version_manifest_v2.json HTTPS client with cache' },
  { name: 'download_manager', path: 'rust-core/src/modules/download_manager.rs', role: 'HTTPS queue with progress, Range pause/resume, retry, SHA-1/256, cache, cancel' },
  { name: 'account_manager', path: 'rust-core/src/modules/account_manager.rs', role: 'Atomic account persistence and OfflinePlayer MD5 UUIDv3' },
  { name: 'auth_manager', path: 'rust-core/src/modules/auth_manager.rs', role: 'Microsoft OAuth2 Device Code, XBL, XSTS, Minecraft Services chain' },
  { name: 'renderer_manager', path: 'rust-core/src/modules/renderer_manager.rs', role: 'ABI-aware renderer catalog (gl4es, angle, zink) and env vars' },
  { name: 'mod_manager', path: 'rust-core/src/modules/mod_manager.rs', role: 'JAR scanner for fabric.mod.json, mods.toml, neoforge.mods.toml' },
  { name: 'resourcepack_manager', path: 'rust-core/src/modules/resourcepack_manager.rs', role: 'ZIP archive pack.mcmeta metadata reader' },
  { name: 'shader_manager', path: 'rust-core/src/modules/shader_manager.rs', role: 'Shader pack ZIP structure and shaders.properties validator' },
  { name: 'modpack_manager', path: 'rust-core/src/modules/modpack_manager.rs', role: 'Modrinth .mrpack and CurseForge manifest.json parser' },
  { name: 'input_manager', path: 'rust-core/src/modules/input_manager.rs', role: 'Landscape touch overlay & GLFW keybind profile store' },
  { name: 'config_manager', path: 'rust-core/src/modules/config_manager.rs', role: 'Atomic JSON config with 32-bit/64-bit RAM guardrails' },
  { name: 'log_manager', path: 'rust-core/src/modules/log_manager.rs', role: 'Thread-safe ring buffer and persistent rolling file log writer' },
];

const BUILD_COMMANDS = `bash scripts/build-rust-android.sh armeabi-v7a
gradle assembleDebug -PnexoraTargetAbis=armeabi-v7a -PnexoraBuildRust=false

bash scripts/build-rust-android.sh arm64-v8a
gradle assembleDebug -PnexoraTargetAbis=arm64-v8a -PnexoraBuildRust=false

bash scripts/verify-abi.sh app/build/outputs/apk/debug`;

export function ArchitectureView({ onOpenFile }: ArchitectureViewProps) {
  const [copiedCmd, setCopiedCmd] = useState(false);

  const handleCopyCommands = async () => {
    await navigator.clipboard.writeText(BUILD_COMMANDS);
    setCopiedCmd(true);
    setTimeout(() => setCopiedCmd(false), 1600);
  };

  return (
    <div className="space-y-10">
      {/* ABI Isolation Matrix */}
      <section className="space-y-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-100">ABI Isolation Matrix</h2>
          <p className="mt-1 text-sm text-slate-400">
            Universal APK packaging is disabled in Gradle so 32-bit and 64-bit native libraries never mix.
          </p>
        </div>

        <div className="overflow-x-auto border border-slate-800 rounded-lg bg-[#0f1623]">
          <table className="w-full text-sm text-left">
            <thead className="border-b border-slate-800 text-xs text-slate-400">
              <tr>
                <th className="py-3 px-4 font-medium">Property</th>
                <th className="py-3 px-4 font-medium">armeabi-v7a (ARMv7 32-bit)</th>
                <th className="py-3 px-4 font-medium">arm64-v8a (ARM64 64-bit)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 font-mono text-xs tabular-nums">
              <tr>
                <td className="py-3 px-4 font-sans text-slate-300">Rust Target Triple</td>
                <td className="py-3 px-4 text-slate-200">armv7-linux-androideabi</td>
                <td className="py-3 px-4 text-slate-200">aarch64-linux-android</td>
              </tr>
              <tr>
                <td className="py-3 px-4 font-sans text-slate-300">ELF e_machine</td>
                <td className="py-3 px-4 text-slate-200">40 (EM_ARM)</td>
                <td className="py-3 px-4 text-slate-200">183 (EM_AARCH64)</td>
              </tr>
              <tr>
                <td className="py-3 px-4 font-sans text-slate-300">versionCode Offset</td>
                <td className="py-3 px-4 text-slate-200">+1000</td>
                <td className="py-3 px-4 text-slate-200">+2000</td>
              </tr>
              <tr>
                <td className="py-3 px-4 font-sans text-slate-300">RAM Cap Guardrail</td>
                <td className="py-3 px-4 text-slate-200">1536 MB max</td>
                <td className="py-3 px-4 text-slate-200">8192 MB max</td>
              </tr>
              <tr>
                <td className="py-3 px-4 font-sans text-slate-300">CMake Flags</td>
                <td className="py-3 px-4 text-slate-200">-marm -mfpu=neon -mfloat-abi=softfp</td>
                <td className="py-3 px-4 text-slate-200">-march=armv8-a</td>
              </tr>
              <tr>
                <td className="py-3 px-4 font-sans text-slate-300">Compatible Renderers</td>
                <td className="py-3 px-4 text-slate-200">gl4es</td>
                <td className="py-3 px-4 text-slate-200">gl4es, angle, zink</td>
              </tr>
              <tr>
                <td className="py-3 px-4 font-sans text-slate-300">Page Size Alignment</td>
                <td className="py-3 px-4 text-slate-200">16384 bytes (-z max-page-size)</td>
                <td className="py-3 px-4 text-slate-200">16384 bytes (-z max-page-size)</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      {/* 15 Rust Core Modules */}
      <section className="space-y-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-100">Rust Core Engine Modules (15)</h2>
          <p className="mt-1 text-sm text-slate-400">
            Click any module to open its real Rust implementation in the file viewer.
          </p>
        </div>

        <div className="border border-slate-800 rounded-lg overflow-hidden bg-[#0f1623] divide-y divide-slate-800/70">
          {RUST_MODULES.map((mod, idx) => (
            <button
              key={mod.name}
              type="button"
              onClick={() => onOpenFile(mod.path)}
              className="w-full px-4 py-3 flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-6 text-left hover:bg-slate-800/40 transition-colors cursor-pointer"
            >
              <span className="font-mono text-xs text-slate-500 tabular-nums w-6 shrink-0">
                {String(idx + 1).padStart(2, '0')}
              </span>
              <span className="font-mono text-xs text-emerald-300 w-52 shrink-0">{mod.name}</span>
              <span className="text-xs text-slate-300 flex-1">{mod.role}</span>
            </button>
          ))}
        </div>
      </section>

      {/* Build Commands */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-4">
          <h2 className="text-lg font-semibold text-slate-100">Separate ABI Build Commands</h2>
          <button
            type="button"
            onClick={handleCopyCommands}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 border border-slate-700 rounded-md hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {copiedCmd ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            {copiedCmd ? 'Copied' : 'Copy Commands'}
          </button>
        </div>
        <pre className="p-4 border border-slate-800 rounded-lg bg-[#0b0f17] font-mono text-xs text-slate-200 overflow-x-auto leading-6">
          {BUILD_COMMANDS}
        </pre>
      </section>
    </div>
  );
}
