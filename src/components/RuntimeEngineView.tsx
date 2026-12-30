import { useEffect, useState } from 'react';
import type { RuntimeResolveResponse } from '../types';

interface RuntimeEngineViewProps {
  onOpenFile: (path: string) => void;
}

const RUNTIME_SLOTS = [
  {
    id: 'internal-8',
    label: 'OpenJDK 8u (LTS)',
    arm64: 'Supported',
    armv7: 'Supported',
    mcRange: '<= 1.16.5, Beta/Alpha',
    source: 'PojavLauncherTeam/android-openjdk-build-multiarch',
    license: 'GPLv2+CPE',
  },
  {
    id: 'internal-17',
    label: 'OpenJDK 17 (LTS)',
    arm64: 'Supported',
    armv7: 'Supported (<= 1536 MB heap)',
    mcRange: '1.17.x – 1.20.4',
    source: 'PojavLauncherTeam/android-openjdk-build-multiarch',
    license: 'GPLv2+CPE',
  },
  {
    id: 'internal-21',
    label: 'OpenJDK 21 (LTS)',
    arm64: 'Supported',
    armv7: 'Unsupported',
    mcRange: '1.20.5 – 1.21.4',
    source: 'PojavLauncherTeam/android-openjdk-build-multiarch',
    license: 'GPLv2+CPE',
  },
  {
    id: 'internal-25',
    label: 'OpenJDK 25 (Experimental)',
    arm64: 'Experimental (custom build / import)',
    armv7: 'Unsupported',
    mcRange: 'Opt-in only (not forced for 1.21.4)',
    source: 'adoptium/temurin25-binaries (Android bionic patches required)',
    license: 'GPLv2+CPE',
  },
];

const QUICK_VERSIONS = ['1.12.2', '1.16.5', '1.18.2', '1.20.4', '1.20.5', '1.21.4'];

export function RuntimeEngineView({ onOpenFile }: RuntimeEngineViewProps) {
  const [mcVersion, setMcVersion] = useState('1.21.4');
  const [abi, setAbi] = useState<'arm64-v8a' | 'armeabi-v7a'>('arm64-v8a');
  const [heapMaxMb, setHeapMaxMb] = useState(2048);
  const [experimental25, setExperimental25] = useState(false);
  const [resolved, setResolved] = useState<RuntimeResolveResponse | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    const qs = new URLSearchParams({
      version: mcVersion,
      abi,
      heapMaxMb: String(heapMaxMb),
      experimental25: experimental25 ? '1' : '0',
    });
    fetch(`/api/runtime-resolve?${qs.toString()}`)
      .then((res) => res.json() as Promise<RuntimeResolveResponse>)
      .then((data) => {
        if (active) setResolved(data);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [mcVersion, abi, heapMaxMb, experimental25]);

  return (
    <div className="space-y-10">
      {/* Legal Runtime Matrix */}
      <section className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-slate-100">Legal OpenJDK Android Runtime Slots</h2>
            <p className="mt-1 text-sm text-slate-400">
              Each runtime is extracted into an isolated folder and validated for ELF architecture, JNI libraries, and SHA-256 before execution.
            </p>
          </div>

          <div className="flex items-center gap-3 text-xs">
            <button
              type="button"
              onClick={() => onOpenFile('rust-core/src/modules/java_runtime.rs')}
              className="text-emerald-400 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              java_runtime.rs
            </button>
            <span className="text-slate-700" aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => onOpenFile('native-graphics/src/nexora_jvm_host.cpp')}
              className="text-emerald-400 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              nexora_jvm_host.cpp
            </button>
            <span className="text-slate-700" aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => onOpenFile('app/src/main/java/com/nexora/launcher/runtime/RuntimeManager.kt')}
              className="text-emerald-400 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              RuntimeManager.kt
            </button>
            <span className="text-slate-700" aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => onOpenFile('docs/RUNTIME_ENGINE.md')}
              className="text-emerald-400 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              RUNTIME_ENGINE.md
            </button>
          </div>
        </div>

        <div className="overflow-x-auto border border-slate-800 rounded-lg bg-[#0f1623]">
          <table className="w-full text-sm text-left">
            <thead className="border-b border-slate-800 text-xs text-slate-400">
              <tr>
                <th className="py-3 px-4 font-medium">Slot</th>
                <th className="py-3 px-4 font-medium">Distribution</th>
                <th className="py-3 px-4 font-medium">arm64-v8a</th>
                <th className="py-3 px-4 font-medium">armeabi-v7a</th>
                <th className="py-3 px-4 font-medium">Minecraft Rule</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 text-xs">
              {RUNTIME_SLOTS.map((slot) => (
                <tr key={slot.id} className="hover:bg-slate-800/30">
                  <td className="py-3 px-4 font-mono text-emerald-300 whitespace-nowrap">{slot.id}</td>
                  <td className="py-3 px-4">
                    <div className="text-slate-100 font-medium">{slot.label}</div>
                    <div className="text-slate-500 mt-0.5">{slot.source} · {slot.license}</div>
                  </td>
                  <td className={`py-3 px-4 ${slot.arm64.startsWith('Experimental') ? 'text-amber-400' : 'text-emerald-400'}`}>
                    {slot.arm64}
                  </td>
                  <td className={`py-3 px-4 ${slot.armv7 === 'Unsupported' ? 'text-red-400' : 'text-slate-200'}`}>
                    {slot.armv7}
                  </td>
                  <td className="py-3 px-4 text-slate-300">{slot.mcRange}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Interactive Compatibility & Launch Spec Evaluator */}
      <section className="space-y-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-100">Compatibility &amp; JVM Launch Spec Resolver</h2>
          <p className="mt-1 text-sm text-slate-400">
            Mirrors the exact selection, ABI guardrails, JAVA_HOME, LD_LIBRARY_PATH, and heap limits enforced by Rust java_runtime.rs.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 p-5 border border-slate-800 rounded-lg bg-[#0f1623] space-y-5">
            <div className="space-y-2">
              <label htmlFor="mc-version-input" className="block text-xs font-medium text-slate-300">
                Minecraft Version
              </label>
              <input
                id="mc-version-input"
                type="text"
                value={mcVersion}
                onChange={(e) => setMcVersion(e.target.value)}
                className="w-full bg-[#0b0f17] border border-slate-800 rounded-md px-3 py-2 text-sm font-mono text-slate-100 focus:outline-none focus:border-emerald-500/70"
              />
              <div className="flex flex-wrap gap-1.5 pt-1">
                {QUICK_VERSIONS.map((ver) => (
                  <button
                    key={ver}
                    type="button"
                    onClick={() => setMcVersion(ver)}
                    className={`px-2.5 py-1 text-xs font-mono rounded-md transition-colors cursor-pointer ${
                      mcVersion === ver
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'bg-slate-800/60 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {ver}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <span className="block text-xs font-medium text-slate-300">Target Device ABI</span>
              <div className="grid grid-cols-2 gap-1 p-1 bg-[#0b0f17] border border-slate-800 rounded-lg">
                {(['arm64-v8a', 'armeabi-v7a'] as const).map((option) => (
                  <button
                    key={option}
                    type="button"
                    onClick={() => setAbi(option)}
                    className={`py-1.5 text-xs font-mono font-medium rounded-md transition-colors cursor-pointer ${
                      abi === option
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {option}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="heap-slider" className="font-medium text-slate-300">Requested Max Heap (-Xmx)</label>
                <span className="font-mono text-slate-100 tabular-nums">{heapMaxMb} MB</span>
              </div>
              <input
                id="heap-slider"
                type="range"
                min={256}
                max={4096}
                step={128}
                value={heapMaxMb}
                onChange={(e) => setHeapMaxMb(Number(e.target.value))}
                className="w-full accent-emerald-400 cursor-pointer"
              />
            </div>

            <label className="flex items-start gap-2.5 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={experimental25}
                onChange={(e) => setExperimental25(e.target.checked)}
                className="mt-0.5 accent-emerald-400"
              />
              <span>Opt in to experimental Java 25 (internal-25). Disabled by default so Minecraft 1.21.4 stays on Java 21.</span>
            </label>
          </div>

          <div className="lg:col-span-7 p-5 border border-slate-800 rounded-lg bg-[#0b0f17] space-y-4">
            {loading && !resolved && <div className="text-sm text-slate-400">Resolving compatibility...</div>}
            {resolved && (
              <>
                <div className="flex flex-wrap items-baseline justify-between gap-2 pb-3 border-b border-slate-800">
                  <div>
                    <div className="text-xs text-slate-400">Recommended Slot</div>
                    <div className="text-xl font-mono font-semibold text-emerald-300 mt-0.5">
                      {resolved.recommendedRuntimeId}
                    </div>
                  </div>
                  <div className={`text-xs font-medium ${resolved.abiSupported ? 'text-emerald-400' : 'text-red-400'}`}>
                    {resolved.abiSupported
                      ? `Compatible with ${resolved.deviceAbi}`
                      : `Incompatible with ${resolved.deviceAbi}`}
                  </div>
                </div>

                <p className="text-xs text-slate-300 leading-5">{resolved.reason}</p>

                <dl className="space-y-2.5 text-xs font-mono">
                  <div>
                    <dt className="font-sans text-slate-500">JAVA_HOME</dt>
                    <dd className="text-slate-200 break-all mt-0.5">{resolved.javaHome}</dd>
                  </div>
                  <div>
                    <dt className="font-sans text-slate-500">LD_LIBRARY_PATH</dt>
                    <dd className="text-slate-200 break-all mt-0.5">{resolved.ldLibraryPath}</dd>
                  </div>
                  <div>
                    <dt className="font-sans text-slate-500">Clamped Heap (ABI Limit: {resolved.heapCapMb} MB)</dt>
                    <dd className="text-slate-200 tabular-nums mt-0.5">
                      -Xms{resolved.heapMinMb}M · -Xmx{resolved.heapMaxMb}M
                    </dd>
                  </div>
                  <div>
                    <dt className="font-sans text-slate-500">JVM Arguments</dt>
                    <dd className="mt-1 p-3 rounded border border-slate-800 bg-[#0f1623] text-slate-200 leading-5 overflow-x-auto whitespace-pre-wrap">
                      {resolved.jvmArgs.join('\n')}
                    </dd>
                  </div>
                </dl>
              </>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
