import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Check,
  Copy,
  Edit3,
  KeyRound,
  Lock,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import type {
  AccountsSnapshotResponse,
  AccountTestSuiteResponse,
  AccountView,
  PermissionDecision,
} from '../types';

interface AccountsViewProps {
  onOpenFile?: (path: string) => void;
}

const USERNAME_PATTERN = /^[A-Za-z0-9_]{3,16}$/;

function validateUsernameClient(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return 'Masukkan username terlebih dahulu.';
  if (trimmed.length < 3 || trimmed.length > 16) {
    return 'Username harus terdiri dari 3 hingga 16 karakter.';
  }
  if (!USERNAME_PATTERN.test(trimmed)) {
    return 'Hanya huruf (A-Z, a-z), angka (0-9), dan garis bawah (_) yang diizinkan.';
  }
  return null;
}

/**
 * Deterministic minimalist voxel avatar generated locally from username/UUID
 * with zero external image dependencies.
 */
function VoxelAvatar({ seed, official }: { seed: string; official: boolean }) {
  const palette = useMemo(() => {
    let hash = 0;
    for (let i = 0; i < seed.length; i++) {
      hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
    }
    const baseHue = official ? 198 + (hash % 24) : 145 + (hash % 36);
    const bg = `hsl(${baseHue}, 36%, 18%)`;
    const fg = `hsl(${baseHue}, 62%, 56%)`;
    const accent = `hsl(${(baseHue + 28) % 360}, 58%, 68%)`;
    const cells: boolean[] = [];
    for (let row = 0; row < 5; row++) {
      const half: boolean[] = [];
      for (let col = 0; col < 3; col++) {
        const bit = (hash >> ((row * 3 + col) % 24)) & 1;
        half.push(bit === 1);
      }
      cells.push(half[0], half[1], half[2], half[1], half[0]);
    }
    return { bg, fg, accent, cells };
  }, [seed, official]);

  return (
    <svg
      viewBox="0 0 7 7"
      className="w-12 h-12 rounded-lg shrink-0 border border-slate-700/80"
      role="img"
      aria-label={`Avatar profil ${seed}`}
      shapeRendering="crispEdges"
    >
      <rect width="7" height="7" fill={palette.bg} />
      {palette.cells.map((filled, idx) => {
        if (!filled) return null;
        const x = (idx % 5) + 1;
        const y = Math.floor(idx / 5) + 1;
        return (
          <rect
            key={idx}
            x={x}
            y={y}
            width="1"
            height="1"
            fill={(x + y) % 4 === 0 ? palette.accent : palette.fg}
          />
        );
      })}
    </svg>
  );
}

export function AccountsView({ onOpenFile }: AccountsViewProps) {
  const [snapshot, setSnapshot] = useState<AccountsSnapshotResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error' | 'info'; message: string } | null>(null);

  // Offline profile creation form
  const [newUsername, setNewUsername] = useState('');
  const [submittingOffline, setSubmittingOffline] = useState(false);

  // Inline edit state for offline accounts
  const [editingUuid, setEditingUuid] = useState<string | null>(null);
  const [editUsername, setEditUsername] = useState('');

  // Microsoft OAuth device-code state
  const [msLoading, setMsLoading] = useState(false);
  const [msChallenge, setMsChallenge] = useState<{
    user_code?: string;
    verification_uri?: string;
    message?: string;
  } | null>(null);

  // Permission / launch / server check state
  const [permCheck, setPermCheck] = useState<{ label: string; decision: PermissionDecision } | null>(null);

  // Automated 10-case test suite state
  const [testSuite, setTestSuite] = useState<AccountTestSuiteResponse | null>(null);
  const [runningTests, setRunningTests] = useState(false);

  // Copy feedback
  const [copiedUuid, setCopiedUuid] = useState<string | null>(null);

  const loadSnapshot = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/accounts');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as AccountsSnapshotResponse;
      setSnapshot(data);
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Gagal memuat daftar akun.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSnapshot();
  }, [loadSnapshot]);

  const usernameValidationError = useMemo(() => {
    if (!newUsername.trim()) return null;
    return validateUsernameClient(newUsername);
  }, [newUsername]);

  const handleCopyUuid = async (uuid: string) => {
    try {
      await navigator.clipboard.writeText(uuid);
      setCopiedUuid(uuid);
      window.setTimeout(() => setCopiedUuid(null), 1500);
    } catch {
      setFeedback({ kind: 'info', message: `UUID: ${uuid}` });
    }
  };

  const handleCreateOffline = async (e: FormEvent) => {
    e.preventDefault();
    const validationErr = validateUsernameClient(newUsername);
    if (validationErr) {
      setFeedback({ kind: 'error', message: validationErr });
      return;
    }

    setSubmittingOffline(true);
    setPermCheck(null);
    try {
      const res = await fetch('/api/accounts/offline', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: newUsername.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ kind: 'error', message: data.error || 'Gagal membuat profil offline.' });
        return;
      }
      setSnapshot(data.snapshot as AccountsSnapshotResponse);
      setNewUsername('');
      setFeedback({
        kind: 'success',
        message: `Profil offline '${data.account.username}' dibuat secara lokal dengan UUID deterministik ${data.account.uuid}.`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Gagal menghubungi server.',
      });
    } finally {
      setSubmittingOffline(false);
    }
  };

  const handleStartEdit = (acc: AccountView) => {
    setEditingUuid(acc.uuid);
    setEditUsername(acc.username);
    setFeedback(null);
  };

  const handleSaveEdit = async (uuid: string) => {
    const validationErr = validateUsernameClient(editUsername);
    if (validationErr) {
      setFeedback({ kind: 'error', message: validationErr });
      return;
    }
    try {
      const res = await fetch(`/api/accounts/offline/${encodeURIComponent(uuid)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: editUsername.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ kind: 'error', message: data.error || 'Gagal memperbarui nama profil.' });
        return;
      }
      setSnapshot(data.snapshot as AccountsSnapshotResponse);
      setEditingUuid(null);
      setPermCheck(null);
      setFeedback({
        kind: 'success',
        message: `Nama profil diperbarui menjadi '${data.account.username}' (UUID baru: ${data.account.uuid}).`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Gagal memperbarui profil.',
      });
    }
  };

  const handleSwitchAccount = async (uuid: string) => {
    setPermCheck(null);
    try {
      const res = await fetch('/api/accounts/switch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uuid }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ kind: 'error', message: data.error || 'Gagal berpindah akun.' });
        return;
      }
      setSnapshot(data.snapshot as AccountsSnapshotResponse);
      setFeedback({
        kind: 'info',
        message: `Akun aktif beralih ke '${data.account.username}' (${data.account.accountType}).`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Gagal berpindah akun.',
      });
    }
  };

  const handleRemoveAccount = async (acc: AccountView) => {
    setPermCheck(null);
    try {
      const res = await fetch(`/api/accounts/${encodeURIComponent(acc.uuid)}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ kind: 'error', message: data.error || 'Gagal menghapus akun.' });
        return;
      }
      setSnapshot(data.snapshot as AccountsSnapshotResponse);
      if (editingUuid === acc.uuid) setEditingUuid(null);
      setFeedback({
        kind: 'info',
        message: `Profil '${acc.username}' (${acc.accountType}) telah dihapus dari ${acc.storageBucket}.`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Gagal menghapus akun.',
      });
    }
  };

  const handleMicrosoftLogin = async () => {
    setMsLoading(true);
    setMsChallenge(null);
    setFeedback(null);
    try {
      const res = await fetch('/api/accounts/microsoft/device-code', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({
          kind: 'info',
          message:
            data.error ||
            'Login with Microsoft memerlukan NEXORA_MSA_CLIENT_ID pada server environment.',
        });
        return;
      }
      setMsChallenge(data.challenge);
      setFeedback({
        kind: 'success',
        message: 'Kode perangkat Microsoft OAuth berhasil dibuat. Selesaikan verifikasi di microsoft.com/link.',
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Gagal menghubungi Microsoft OAuth.',
      });
    } finally {
      setMsLoading(false);
    }
  };

  const handlePermissionCheck = async (
    kind: 'launch_official' | 'launch_offline' | 'server_online' | 'server_offline'
  ) => {
    const active = snapshot?.activeAccount;
    if (!active) {
      setFeedback({ kind: 'error', message: 'Pilih atau buat akun aktif terlebih dahulu.' });
      return;
    }

    const isLaunch = kind === 'launch_official' || kind === 'launch_offline';
    const url = isLaunch ? '/api/accounts/check-launch' : '/api/accounts/check-server';
    const body = isLaunch
      ? { uuid: active.uuid, requiresOfficialEntitlement: kind === 'launch_official' }
      : { uuid: active.uuid, onlineMode: kind === 'server_online' };

    const labelMap: Record<typeof kind, string> = {
      launch_official: 'Peluncuran Wajib Lisensi Resmi',
      launch_offline: 'Pengujian Lokal Offline',
      server_online: 'Server Online-Mode (Resmi)',
      server_offline: 'Server Offline-Mode (Lokal)',
    };

    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = (await res.json()) as PermissionDecision;
      setPermCheck({ label: labelMap[kind], decision: data });
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Gagal memeriksa izin akun.',
      });
    }
  };

  const handleRunTests = async () => {
    setRunningTests(true);
    try {
      const res = await fetch('/api/accounts/run-tests', { method: 'POST' });
      const data = (await res.json()) as AccountTestSuiteResponse;
      if (!res.ok) throw new Error('Pengujian gagal dijalankan.');
      setTestSuite(data);
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Gagal menjalankan pengujian akun.',
      });
    } finally {
      setRunningTests(false);
    }
  };

  const active = snapshot?.activeAccount || null;
  const offlineList = snapshot?.offlineAccounts || [];
  const msList = snapshot?.microsoftAccounts || [];

  return (
    <div className="space-y-8">
      {/* Header & Quick Source Links */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-lg font-semibold text-slate-100">Account Manager</h2>
          <p className="text-sm text-slate-400 max-w-2xl">
            Kelola akun Microsoft resmi dan profil Offline lokal secara terpisah. Identitas offline tidak pernah dikirim sebagai token Microsoft, Xbox, XSTS, atau Minecraft Services.
          </p>
        </div>

        {onOpenFile && (
          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-400 shrink-0">
            <button
              type="button"
              onClick={() => onOpenFile('rust-core/src/modules/account_manager.rs')}
              className="hover:text-emerald-300 transition-colors font-mono cursor-pointer whitespace-nowrap"
            >
              account_manager.rs
            </button>
            <button
              type="button"
              onClick={() => onOpenFile('rust-core/src/modules/auth_manager.rs')}
              className="hover:text-emerald-300 transition-colors font-mono cursor-pointer whitespace-nowrap"
            >
              auth_manager.rs
            </button>
            <button
              type="button"
              onClick={() => onOpenFile('app/src/main/java/com/nexora/launcher/account/AccountRepository.kt')}
              className="hover:text-emerald-300 transition-colors font-mono cursor-pointer whitespace-nowrap"
            >
              AccountRepository.kt
            </button>
          </div>
        )}
      </div>

      {/* Inline Feedback Banner */}
      {feedback && (
        <div
          role="status"
          className={`px-4 py-3 rounded-lg border text-xs leading-5 flex items-start justify-between gap-4 ${
            feedback.kind === 'error'
              ? 'border-red-900/70 bg-red-950/30 text-red-200'
              : feedback.kind === 'success'
                ? 'border-emerald-900/70 bg-emerald-950/30 text-emerald-200'
                : 'border-slate-700 bg-[#0f1623] text-slate-200'
          }`}
        >
          <span>{feedback.message}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-slate-400 hover:text-slate-200 shrink-0 cursor-pointer"
            aria-label="Tutup pesan"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Current Active Account Hero Panel (Landscape) */}
      <section className="border border-slate-800 rounded-xl bg-[#0f1623] p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="flex items-start gap-4 min-w-0">
            <VoxelAvatar seed={active?.username || 'NexoraGuest'} official={Boolean(active?.isOfficial)} />
            <div className="min-w-0 space-y-1.5">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400">
                <span>Current Account Information</span>
                <span aria-hidden="true">·</span>
                <span className={active?.accountType === 'MICROSOFT' ? 'text-sky-300 font-medium' : active ? 'text-amber-300 font-medium' : 'text-slate-500'}>
                  {active ? active.accountType : 'Belum Dipilih'}
                </span>
                {active && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className={active.isOfficial ? 'text-emerald-400' : 'text-slate-300'}>
                      {active.authenticationStatus}
                    </span>
                  </>
                )}
              </div>

              <div className="text-2xl font-semibold tracking-tight text-slate-100 truncate">
                {loading && !snapshot ? 'Memuat akun…' : active ? active.username : 'Tidak ada akun aktif'}
              </div>

              {active ? (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono text-slate-400 tabular-nums">
                  <span className="break-all">UUID: {active.uuid}</span>
                  <button
                    type="button"
                    onClick={() => handleCopyUuid(active.uuid)}
                    className="inline-flex items-center gap-1 text-slate-300 hover:text-emerald-300 cursor-pointer font-sans"
                    title="Salin UUID"
                  >
                    {copiedUuid === active.uuid ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                        <span>Disalin</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Salin</span>
                      </>
                    )}
                  </button>
                </div>
              ) : (
                <p className="text-xs text-slate-400">
                  Pilih <strong className="text-slate-200">Login with Microsoft</strong> untuk akses resmi, atau{' '}
                  <strong className="text-slate-200">Continue with Offline Account</strong> untuk profil pengujian lokal.
                </p>
              )}
            </div>
          </div>

          {active && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-6 gap-y-3 text-xs shrink-0">
              <div>
                <div className="text-slate-500">Account Type</div>
                <div className="mt-0.5 font-mono text-slate-100">{active.accountType}</div>
              </div>
              <div>
                <div className="text-slate-500">Auth Status</div>
                <div className="mt-0.5 text-slate-100">{active.authenticationStatus}</div>
              </div>
              <div>
                <div className="text-slate-500">Official License</div>
                <div className={`mt-0.5 font-medium ${active.hasOfficialEntitlement ? 'text-emerald-400' : 'text-amber-400'}`}>
                  {active.hasOfficialEntitlement ? 'Verified' : 'None (Offline)'}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Storage Bucket</div>
                <div className="mt-0.5 font-mono text-slate-200">{active.storageBucket}</div>
              </div>
            </div>
          )}
        </div>

        {/* Honest Offline Warning */}
        {active?.accountType === 'OFFLINE' && (
          <div className="pt-4 border-t border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-amber-200">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                <strong>Peringatan Akun Offline:</strong> Server online-mode memerlukan akun Minecraft Java Edition resmi melalui Login with Microsoft. Profil ini menggunakan token lokal non-Microsoft (<code className="font-mono text-amber-100">{active.accessTokenPreview}</code>) tanpa kepemilikan lisensi resmi.
              </span>
            </div>
          </div>
        )}

        {/* Interactive Launch & Server Access Policy Bar */}
        {active && (
          <div className="pt-4 border-t border-slate-800/80 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs font-medium text-slate-300">
                Uji Izin Peluncuran &amp; Server ({active.username})
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => handlePermissionCheck('launch_offline')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 border border-slate-700 rounded-md hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" aria-hidden="true" />
                  Uji Launch Lokal
                </button>
                <button
                  type="button"
                  onClick={() => handlePermissionCheck('launch_official')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 border border-slate-700 rounded-md hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                  Uji Launch Berlisensi
                </button>
                <button
                  type="button"
                  onClick={() => handlePermissionCheck('server_online')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 border border-slate-700 rounded-md hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                  Cek Server Online-Mode
                </button>
                <button
                  type="button"
                  onClick={() => handlePermissionCheck('server_offline')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 border border-slate-700 rounded-md hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <UserCheck className="w-3.5 h-3.5" aria-hidden="true" />
                  Cek Server Lokal
                </button>
              </div>
            </div>

            {permCheck && (
              <div
                className={`px-4 py-2.5 rounded-lg border text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                  permCheck.decision.allowed
                    ? 'border-emerald-900/70 bg-emerald-950/25 text-emerald-200'
                    : 'border-red-900/70 bg-red-950/25 text-red-200'
                }`}
              >
                <div>
                  <strong className="font-medium">{permCheck.label}:</strong> {permCheck.decision.reason}
                </div>
                <span className="font-mono shrink-0">
                  {permCheck.decision.allowed ? 'ALLOWED' : 'BLOCKED (403)'}
                </span>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Dual Landscape Login Cards (Microsoft vs Offline) */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
        {/* Card 1: Microsoft Account Card (Official) */}
        <div className="border border-slate-800 rounded-xl bg-[#0f1623] p-6 flex flex-col justify-between gap-6">
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="text-xs text-sky-400 font-medium">Official Authentication</div>
                <h3 className="text-lg font-semibold text-slate-100 mt-1">Microsoft Account</h3>
              </div>
              <span className="text-xs font-mono text-slate-400">microsoft_accounts.json</span>
            </div>

            <p className="text-xs leading-5 text-slate-400">
              Autentikasi resmi melalui alur <strong className="text-slate-200">Microsoft OAuth2 Device Code → Xbox Live → XSTS → Minecraft Services</strong> dengan verifikasi kepemilikan lisensi game. Nexora tidak pernah meminta atau menyimpan password Microsoft.
            </p>

            <button
              type="button"
              onClick={handleMicrosoftLogin}
              disabled={msLoading}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-slate-950 bg-sky-400 hover:bg-sky-300 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
            >
              <KeyRound className="w-4 h-4" aria-hidden="true" />
              {msLoading ? 'Meminta Kode Microsoft…' : 'Login with Microsoft'}
            </button>

            {msChallenge && (
              <div className="p-4 rounded-lg border border-sky-900/70 bg-sky-950/30 text-xs text-sky-100 space-y-1.5">
                <div className="font-medium">Verifikasi Perangkat Microsoft</div>
                <div className="font-mono text-base tracking-wider text-sky-300">
                  {msChallenge.user_code}
                </div>
                <div className="text-sky-200/80">{msChallenge.message || msChallenge.verification_uri}</div>
              </div>
            )}

            <div className="text-xs text-slate-500">
              Status OAuth server:{' '}
              <span className={snapshot?.microsoftOAuthConfigured ? 'text-emerald-400' : 'text-amber-400'}>
                {snapshot?.microsoftOAuthConfigured
                  ? 'NEXORA_MSA_CLIENT_ID aktif'
                  : 'NEXORA_MSA_CLIENT_ID belum dikonfigurasi'}
              </span>
            </div>
          </div>

          <div className="space-y-3 pt-4 border-t border-slate-800/80">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-300">Akun Microsoft Tersimpan</span>
              <span className="text-slate-500 tabular-nums">{msList.length} akun</span>
            </div>

            {msList.length === 0 ? (
              <div className="text-xs text-slate-500 py-3">
                Belum ada akun Microsoft yang masuk. Setelah OAuth Device Code selesai dan lisensi terverifikasi, akun resmi akan tersimpan di <code className="font-mono text-slate-400">microsoft_accounts.json</code>.
              </div>
            ) : (
              <div className="divide-y divide-slate-800/80">
                {msList.map((acc) => (
                  <div key={acc.uuid} className="py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-sm font-medium text-slate-100">
                        <span className="truncate">{acc.username}</span>
                        {acc.active && (
                          <span className="text-[11px] font-normal text-emerald-400">· Aktif</span>
                        )}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 truncate mt-0.5 tabular-nums">
                        {acc.uuid}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {!acc.active && (
                        <button
                          type="button"
                          onClick={() => handleSwitchAccount(acc.uuid)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs text-slate-200 border border-slate-700 rounded-md hover:bg-slate-800 cursor-pointer"
                        >
                          <ArrowRightLeft className="w-3 h-3" />
                          Switch
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleRemoveAccount(acc)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs text-red-300 border border-slate-800 rounded-md hover:border-red-900/70 hover:bg-red-950/30 cursor-pointer"
                        aria-label={`Hapus ${acc.username}`}
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Card 2: Offline Account Card (Local Profile) */}
        <div className="border border-slate-800 rounded-xl bg-[#0f1623] p-6 flex flex-col justify-between gap-6">
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="text-xs text-amber-400 font-medium">Local Profile · Non-Microsoft</div>
                <h3 className="text-lg font-semibold text-slate-100 mt-1">Offline Account</h3>
              </div>
              <span className="text-xs font-mono text-slate-400">offline_accounts.json</span>
            </div>

            <p className="text-xs leading-5 text-slate-400">
              Buat profil lokal tanpa akun Microsoft untuk pengujian offline. UUID dihitung secara deterministik menggunakan algoritma <code className="font-mono text-slate-300">MD5(&quot;OfflinePlayer:username&quot;)</code> versi 3 sesuai standar Minecraft Java Edition.
            </p>

            <form onSubmit={handleCreateOffline} className="space-y-3">
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={newUsername}
                  onChange={(e) => setNewUsername(e.target.value)}
                  maxLength={16}
                  placeholder="Username (3–16 karakter, A-Z, 0-9, _)"
                  aria-label="Username offline Minecraft"
                  className="flex-1 bg-[#0b0f17] border border-slate-700 rounded-lg px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-400 font-mono"
                />
                <button
                  type="submit"
                  disabled={submittingOffline || Boolean(usernameValidationError)}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-[#04130d] bg-emerald-400 hover:bg-emerald-300 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Plus className="w-4 h-4" aria-hidden="true" />
                  Continue with Offline Account
                </button>
              </div>
              {usernameValidationError ? (
                <div className="text-xs text-red-400">{usernameValidationError}</div>
              ) : (
                <div className="text-xs text-slate-500">
                  Batas aturan Minecraft Java: 3–16 karakter ASCII tanpa spasi atau simbol selain garis bawah (<code className="font-mono">_</code>).
                </div>
              )}
            </form>
          </div>

          <div className="space-y-3 pt-4 border-t border-slate-800/80">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-300">Profil Offline Tersimpan</span>
              <span className="text-slate-500 tabular-nums">{offlineList.length} profil</span>
            </div>

            {offlineList.length === 0 ? (
              <div className="text-xs text-slate-500 py-3">
                Belum ada profil offline. Tambahkan username di atas untuk membuat profil lokal pertama Anda.
              </div>
            ) : (
              <div className="divide-y divide-slate-800/80 max-h-64 overflow-y-auto">
                {offlineList.map((acc) => {
                  const isEditing = editingUuid === acc.uuid;
                  return (
                    <div key={acc.uuid} className="py-3 flex flex-col gap-2">
                      {isEditing ? (
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            value={editUsername}
                            onChange={(e) => setEditUsername(e.target.value)}
                            maxLength={16}
                            className="flex-1 bg-[#0b0f17] border border-emerald-500/70 rounded-md px-2.5 py-1.5 text-xs font-mono text-slate-100 focus:outline-none"
                            aria-label="Edit username profil offline"
                          />
                          <button
                            type="button"
                            onClick={() => handleSaveEdit(acc.uuid)}
                            className="px-2.5 py-1.5 text-xs font-medium bg-emerald-400 text-[#04130d] rounded-md cursor-pointer"
                          >
                            Simpan
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingUuid(null)}
                            className="px-2.5 py-1.5 text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
                          >
                            Batal
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-x-2 text-sm font-medium text-slate-100">
                              <span className="truncate font-mono">{acc.username}</span>
                              <span className="text-[11px] font-normal text-amber-400">Offline</span>
                              {acc.active && (
                                <span className="text-[11px] font-normal text-emerald-400">· Aktif</span>
                              )}
                            </div>
                            <div className="text-[11px] font-mono text-slate-500 truncate mt-0.5 tabular-nums">
                              {acc.uuid}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            {!acc.active && (
                              <button
                                type="button"
                                onClick={() => handleSwitchAccount(acc.uuid)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs text-slate-200 border border-slate-700 rounded-md hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                              >
                                <ArrowRightLeft className="w-3 h-3" />
                                Switch
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleStartEdit(acc)}
                              className="inline-flex items-center justify-center p-1.5 text-slate-300 border border-slate-800 rounded-md hover:bg-slate-800 cursor-pointer"
                              title="Edit nama profil"
                              aria-label={`Edit ${acc.username}`}
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRemoveAccount(acc)}
                              className="inline-flex items-center justify-center p-1.5 text-red-300 border border-slate-800 rounded-md hover:border-red-900/70 hover:bg-red-950/30 cursor-pointer"
                              title="Hapus profil"
                              aria-label={`Hapus ${acc.username}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Storage Isolation Summary Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 py-4 border-y border-slate-800 text-xs">
        <div>
          <div className="text-slate-500">Microsoft Storage</div>
          <div className="font-mono text-slate-200 mt-0.5">microsoft_accounts.json</div>
        </div>
        <div>
          <div className="text-slate-500">Offline Storage</div>
          <div className="font-mono text-slate-200 mt-0.5">offline_accounts.json</div>
        </div>
        <div>
          <div className="text-slate-500">Password Microsoft</div>
          <div className="text-emerald-400 font-medium mt-0.5">Tidak Pernah Disimpan</div>
        </div>
        <div>
          <div className="text-slate-500">Isolasi Token</div>
          <div className="text-emerald-400 font-medium mt-0.5">
            {snapshot?.storageIsolation.storesSeparated ? 'Terpisah & Divalidasi' : 'Memeriksa…'}
          </div>
        </div>
      </section>

      {/* Automated 10-Case Test Suite (Section H) */}
      <section className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-200">Pengujian Keamanan &amp; Isolasi Akun (10 Skenario)</h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Menjalankan seluruh 10 kasus uji autentikasi di direktori sementara terisolasi tanpa mengubah akun yang sedang tersimpan.
            </p>
          </div>
          <button
            type="button"
            onClick={handleRunTests}
            disabled={runningTests}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-slate-100 border border-slate-700 hover:bg-slate-800 rounded-md transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${runningTests ? 'animate-spin' : ''}`} aria-hidden="true" />
            {runningTests ? 'Menjalankan…' : 'Jalankan 10 Pengujian'}
          </button>
        </div>

        {testSuite && (
          <div className="border border-slate-800 rounded-lg bg-[#0f1623] overflow-hidden">
            <div className="px-4 py-2.5 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
              <span className="font-medium text-slate-200">
                Hasil: <strong className={testSuite.failed === 0 ? 'text-emerald-400' : 'text-red-400'}>{testSuite.passed} / {testSuite.total} lulus</strong>
              </span>
              <span className="text-slate-500 font-mono">{testSuite.executedAt}</span>
            </div>
            <div className="divide-y divide-slate-800/70">
              {testSuite.results.map((t) => (
                <div key={t.id} className="px-4 py-3 flex flex-col sm:flex-row sm:items-start gap-2 sm:gap-6 text-xs">
                  <div className="sm:w-72 shrink-0 flex items-baseline gap-2.5">
                    <span className="font-mono text-slate-500 tabular-nums">{String(t.id).padStart(2, '0')}</span>
                    <span className="font-medium text-slate-100">{t.name}</span>
                  </div>
                  <div className="flex-1 text-slate-400 leading-5">{t.detail}</div>
                  <div className={`shrink-0 font-medium ${t.status === 'pass' ? 'text-emerald-400' : 'text-red-400'}`}>
                    {t.status === 'pass' ? 'Passed' : 'Failed'}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
