import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { EnvCheckResponse, VerifyProjectResponse } from '../types';

export function VerificationView() {
  const [env, setEnv] = useState<EnvCheckResponse | null>(null);
  const [verify, setVerify] = useState<VerifyProjectResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const runChecks = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [envRes, verRes] = await Promise.all([
        fetch('/api/env-check'),
        fetch('/api/verify-project'),
      ]);
      if (!envRes.ok || !verRes.ok) {
        throw new Error('Verification endpoint failed');
      }
      setEnv((await envRes.json()) as EnvCheckResponse);
      setVerify((await verRes.json()) as VerifyProjectResponse);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to execute checks');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    runChecks();
  }, [runChecks]);

  return (
    <div className="space-y-10">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-100">Honest Build & Static Verification</h2>
          <p className="mt-1 text-sm text-slate-400">
            Live checks executed directly against the repository and host toolchain in this container.
          </p>
        </div>
        <button
          type="button"
          onClick={runChecks}
          disabled={loading}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-200 border border-slate-700 rounded-md hover:bg-slate-800 transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Re-run Checks
        </button>
      </div>

      {error && (
        <div className="p-4 border border-red-900/60 rounded-lg bg-red-950/30 text-sm text-red-300">
          {error}
        </div>
      )}

      {/* Static Verification Results */}
      <section className="space-y-3">
        <h3 className="text-sm font-semibold text-slate-200">Automated Checks</h3>
        <div className="border border-slate-800 rounded-lg overflow-hidden bg-[#0f1623] divide-y divide-slate-800/70">
          {loading && !verify && (
            <div className="p-4 text-sm text-slate-400">Running verification checks...</div>
          )}
          {verify?.checks.map((check) => {
            const label =
              check.status === 'pass'
                ? 'Passed'
                : check.status === 'blocked'
                  ? 'Not Run (Missing Toolchain)'
                  : 'Failed';
            const colorClass =
              check.status === 'pass'
                ? 'text-emerald-400'
                : check.status === 'blocked'
                  ? 'text-amber-400'
                  : 'text-red-400';

            return (
              <div key={check.name} className="px-4 py-3.5 flex flex-col sm:flex-row sm:items-start gap-2 sm:gap-6">
                <div className="sm:w-64 shrink-0">
                  <div className="text-sm font-medium text-slate-100">{check.name}</div>
                  <div className={`text-xs font-medium mt-0.5 ${colorClass}`}>{label}</div>
                </div>
                <div className="text-xs text-slate-300 leading-5 flex-1">{check.detail}</div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Container Toolchain Inventory */}
      <section className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-200">Host Container Toolchain</h3>
          {env && (
            <span className="text-xs text-slate-400 font-mono">
              {env.platform} · {env.arch} · ANDROID_HOME={env.androidHome || 'unset'} · ANDROID_NDK_HOME={env.androidNdkHome || 'unset'}
            </span>
          )}
        </div>

        <div className="overflow-x-auto border border-slate-800 rounded-lg bg-[#0f1623]">
          <table className="w-full text-sm text-left">
            <thead className="border-b border-slate-800 text-xs text-slate-400">
              <tr>
                <th className="py-2.5 px-4 font-medium">Tool</th>
                <th className="py-2.5 px-4 font-medium">Status</th>
                <th className="py-2.5 px-4 font-medium">Detected Version / Path</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 font-mono text-xs">
              {env?.tools.map((tool) => (
                <tr key={tool.name}>
                  <td className="py-2.5 px-4 text-slate-200">{tool.name}</td>
                  <td className={`py-2.5 px-4 font-sans font-medium ${tool.available ? 'text-emerald-400' : 'text-amber-400'}`}>
                    {tool.available ? 'Installed' : 'Missing'}
                  </td>
                  <td className="py-2.5 px-4 text-slate-400">{tool.version || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
