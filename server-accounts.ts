import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

export type AccountType = 'OFFLINE' | 'MICROSOFT';

export type AuthenticationStatus =
  | 'Offline'
  | 'Authenticated'
  | 'EntitlementMissing'
  | 'SignedOut';

export interface OfflineAccountRecord {
  uuid: string;
  username: string;
  accountType: 'OFFLINE';
  localIdentityToken: string;
  authenticationStatus: 'Offline';
  isOfficial: false;
  hasOfficialEntitlement: false;
  canAccessOnlineModeServers: false;
  warning: string;
  storageBucket: 'offline_accounts.json';
  createdAt: string;
  updatedAt: string;
}

export interface MicrosoftAccountRecord {
  uuid: string;
  username: string;
  accountType: 'MICROSOFT';
  authenticationStatus: 'Authenticated' | 'EntitlementMissing' | 'SignedOut';
  isOfficial: boolean;
  hasOfficialEntitlement: boolean;
  canAccessOnlineModeServers: boolean;
  tokenVaultRef: string | null;
  entitlementCheckedAt: string | null;
  storageBucket: 'microsoft_accounts.json';
  createdAt: string;
  updatedAt: string;
}

export interface ActiveSelection {
  uuid: string;
  accountType: AccountType;
}

export interface AccountView {
  uuid: string;
  username: string;
  accountType: AccountType;
  authenticationStatus: AuthenticationStatus;
  isOfficial: boolean;
  hasOfficialEntitlement: boolean;
  canAccessOnlineModeServers: boolean;
  active: boolean;
  storageBucket: 'offline_accounts.json' | 'microsoft_accounts.json';
  accessTokenKind: 'LOCAL_NON_MICROSOFT' | 'MICROSOFT_VAULT_REF';
  accessTokenPreview: string;
  warning: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PermissionDecision {
  allowed: boolean;
  accountUuid: string;
  accountType: AccountType;
  reason: string;
  warning: string | null;
}

export interface AccountTestCaseResult {
  id: number;
  name: string;
  status: 'pass' | 'fail';
  detail: string;
}

export const OFFLINE_LOCAL_TOKEN_PREFIX = 'local-offline-';
export const OFFLINE_ONLINE_MODE_WARNING =
  'Akun offline adalah profil lokal non-resmi, tidak memiliki kepemilikan Minecraft Java Edition, dan tidak dapat masuk ke server online-mode yang memerlukan autentikasi Microsoft.';

const USERNAME_REGEX = /^[A-Za-z0-9_]{3,16}$/;

export function validateMinecraftUsername(raw: unknown): { ok: true; value: string } | { ok: false; error: string } {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Username harus berupa teks.' };
  }
  const trimmed = raw.trim();
  if (trimmed.length < 3 || trimmed.length > 16) {
    return { ok: false, error: 'Username harus terdiri dari 3 hingga 16 karakter.' };
  }
  if (!USERNAME_REGEX.test(trimmed)) {
    return {
      ok: false,
      error: 'Username hanya boleh berisi huruf (A-Z, a-z), angka (0-9), dan garis bawah (_).',
    };
  }
  return { ok: true, value: trimmed };
}

/**
 * Computes the exact deterministic version-3 MD5 UUID used by Minecraft Java Edition
 * and Nexora's Rust core (`OfflinePlayer:<username>`).
 */
export function computeOfflineUuid(username: string): string {
  const bytes = crypto.createHash('md5').update(`OfflinePlayer:${username}`, 'utf8').digest();
  bytes[6] = (bytes[6] & 0x0f) | 0x30; // version 3
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // RFC 4122 variant
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function buildLocalOfflineToken(uuid: string): string {
  return `${OFFLINE_LOCAL_TOKEN_PREFIX}${uuid}`;
}

export function isLocalOfflineToken(token: string): boolean {
  return token.startsWith(OFFLINE_LOCAL_TOKEN_PREFIX);
}

export function rejectOfflineTokenForMicrosoftServices(token: string): { ok: boolean; error?: string } {
  if (!token || isLocalOfflineToken(token)) {
    return {
      ok: false,
      error:
        'Token identitas offline lokal ditolak dan tidak boleh dikirim ke Microsoft, Xbox Live, XSTS, atau Minecraft Services.',
    };
  }
  return { ok: true };
}

function enforceOfflineInvariants(record: OfflineAccountRecord): OfflineAccountRecord {
  const uuid = computeOfflineUuid(record.username);
  return {
    uuid,
    username: record.username,
    accountType: 'OFFLINE',
    localIdentityToken: buildLocalOfflineToken(uuid),
    authenticationStatus: 'Offline',
    isOfficial: false,
    hasOfficialEntitlement: false,
    canAccessOnlineModeServers: false,
    warning: OFFLINE_ONLINE_MODE_WARNING,
    storageBucket: 'offline_accounts.json',
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

function readJsonArray<T>(filePath: string): T[] {
  if (!fs.existsSync(filePath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function writeJsonAtomic(filePath: string, payload: unknown): void {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, filePath);
}

export class SeparatedAccountStore {
  public readonly offlinePath: string;
  public readonly microsoftPath: string;
  public readonly activePath: string;

  private offlineAccounts: OfflineAccountRecord[];
  private microsoftAccounts: MicrosoftAccountRecord[];
  private active: ActiveSelection | null;

  constructor(baseDir: string) {
    this.offlinePath = path.join(baseDir, 'offline_accounts.json');
    this.microsoftPath = path.join(baseDir, 'microsoft_accounts.json');
    this.activePath = path.join(baseDir, 'active_account.json');

    this.offlineAccounts = readJsonArray<OfflineAccountRecord>(this.offlinePath).map(
      enforceOfflineInvariants
    );
    this.microsoftAccounts = readJsonArray<MicrosoftAccountRecord>(this.microsoftPath);
    this.active = this.readActive();
  }

  private readActive(): ActiveSelection | null {
    if (!fs.existsSync(this.activePath)) return null;
    try {
      const parsed = JSON.parse(fs.readFileSync(this.activePath, 'utf8')) as ActiveSelection;
      if (
        parsed &&
        typeof parsed.uuid === 'string' &&
        (parsed.accountType === 'OFFLINE' || parsed.accountType === 'MICROSOFT')
      ) {
        return parsed;
      }
      return null;
    } catch {
      return null;
    }
  }

  private saveActive(sel: ActiveSelection | null): void {
    this.active = sel;
    if (!sel) {
      if (fs.existsSync(this.activePath)) fs.unlinkSync(this.activePath);
      return;
    }
    writeJsonAtomic(this.activePath, sel);
  }

  private toOfflineView(rec: OfflineAccountRecord): AccountView {
    const safe = enforceOfflineInvariants(rec);
    const active =
      this.active?.uuid === safe.uuid && this.active?.accountType === 'OFFLINE';
    return {
      uuid: safe.uuid,
      username: safe.username,
      accountType: 'OFFLINE',
      authenticationStatus: 'Offline',
      isOfficial: false,
      hasOfficialEntitlement: false,
      canAccessOnlineModeServers: false,
      active,
      storageBucket: 'offline_accounts.json',
      accessTokenKind: 'LOCAL_NON_MICROSOFT',
      accessTokenPreview: `${OFFLINE_LOCAL_TOKEN_PREFIX}${safe.uuid.slice(0, 8)}…`,
      warning: OFFLINE_ONLINE_MODE_WARNING,
      createdAt: safe.createdAt,
      updatedAt: safe.updatedAt,
    };
  }

  private toMicrosoftView(rec: MicrosoftAccountRecord): AccountView {
    const active =
      this.active?.uuid === rec.uuid && this.active?.accountType === 'MICROSOFT';
    const hasEntitlement = rec.hasOfficialEntitlement && rec.authenticationStatus === 'Authenticated';
    return {
      uuid: rec.uuid,
      username: rec.username,
      accountType: 'MICROSOFT',
      authenticationStatus: rec.authenticationStatus,
      isOfficial: hasEntitlement,
      hasOfficialEntitlement: hasEntitlement,
      canAccessOnlineModeServers: hasEntitlement && rec.canAccessOnlineModeServers,
      active,
      storageBucket: 'microsoft_accounts.json',
      accessTokenKind: 'MICROSOFT_VAULT_REF',
      accessTokenPreview: rec.tokenVaultRef ? `vault://${rec.uuid.slice(0, 8)}…` : 'not-stored',
      warning: hasEntitlement
        ? null
        : 'Akun Microsoft ini belum memiliki lisensi Minecraft Java Edition yang valid.',
      createdAt: rec.createdAt,
      updatedAt: rec.updatedAt,
    };
  }

  public getSnapshot() {
    const offline = this.offlineAccounts.map((a) => this.toOfflineView(a));
    const microsoft = this.microsoftAccounts.map((a) => this.toMicrosoftView(a));
    const all = [...microsoft, ...offline];
    const activeAccount = all.find((a) => a.active) || null;
    return {
      activeAccount,
      microsoftAccounts: microsoft,
      offlineAccounts: offline,
      storageIsolation: {
        offlineStore: 'offline_accounts.json',
        microsoftStore: 'microsoft_accounts.json',
        activeSelection: 'active_account.json',
        storesSeparated: this.offlinePath !== this.microsoftPath,
        passwordsStored: false,
      },
      microsoftOAuthConfigured: Boolean(process.env.NEXORA_MSA_CLIENT_ID?.trim()),
    };
  }

  public createOfflineAccount(rawUsername: unknown): { ok: true; account: AccountView } | { ok: false; status: number; error: string } {
    const validated = validateMinecraftUsername(rawUsername);
    if (!validated.ok) return { ok: false, status: 400, error: validated.error };

    const username = validated.value;
    const uuid = computeOfflineUuid(username);
    const exists = this.offlineAccounts.some(
      (a) => a.uuid === uuid || a.username.toLowerCase() === username.toLowerCase()
    );
    if (exists) {
      return { ok: false, status: 409, error: `Profil offline '${username}' sudah ada.` };
    }

    const now = new Date().toISOString();
    const record = enforceOfflineInvariants({
      uuid,
      username,
      accountType: 'OFFLINE',
      localIdentityToken: buildLocalOfflineToken(uuid),
      authenticationStatus: 'Offline',
      isOfficial: false,
      hasOfficialEntitlement: false,
      canAccessOnlineModeServers: false,
      warning: OFFLINE_ONLINE_MODE_WARNING,
      storageBucket: 'offline_accounts.json',
      createdAt: now,
      updatedAt: now,
    });

    this.offlineAccounts.push(record);
    writeJsonAtomic(this.offlinePath, this.offlineAccounts);
    this.saveActive({ uuid, accountType: 'OFFLINE' });
    return { ok: true, account: this.toOfflineView(record) };
  }

  public editOfflineAccount(currentUuid: string, rawUsername: unknown): { ok: true; account: AccountView } | { ok: false; status: number; error: string } {
    const idx = this.offlineAccounts.findIndex((a) => a.uuid === currentUuid);
    if (idx === -1) {
      return { ok: false, status: 404, error: 'Profil offline tidak ditemukan.' };
    }

    const validated = validateMinecraftUsername(rawUsername);
    if (!validated.ok) return { ok: false, status: 400, error: validated.error };

    const newUsername = validated.value;
    const newUuid = computeOfflineUuid(newUsername);
    const collision = this.offlineAccounts.some(
      (a, i) => i !== idx && (a.uuid === newUuid || a.username.toLowerCase() === newUsername.toLowerCase())
    );
    if (collision) {
      return { ok: false, status: 409, error: `Profil offline lain sudah memakai nama '${newUsername}'.` };
    }

    const prev = this.offlineAccounts[idx];
    const updated = enforceOfflineInvariants({
      ...prev,
      uuid: newUuid,
      username: newUsername,
      localIdentityToken: buildLocalOfflineToken(newUuid),
      updatedAt: new Date().toISOString(),
    });
    this.offlineAccounts[idx] = updated;
    writeJsonAtomic(this.offlinePath, this.offlineAccounts);

    if (this.active?.uuid === currentUuid && this.active?.accountType === 'OFFLINE') {
      this.saveActive({ uuid: newUuid, accountType: 'OFFLINE' });
    }
    return { ok: true, account: this.toOfflineView(updated) };
  }

  public upsertMicrosoftAccount(input: {
    uuid: string;
    username: string;
    hasOfficialEntitlement: boolean;
    tokenVaultRef: string | null;
  }): { ok: true; account: AccountView } | { ok: false; status: number; error: string } {
    if (input.tokenVaultRef && isLocalOfflineToken(input.tokenVaultRef)) {
      return {
        ok: false,
        status: 403,
        error: 'Token identitas offline lokal ditolak dan tidak boleh disimpan di Microsoft Account store.',
      };
    }

    if (!input.hasOfficialEntitlement) {
      return {
        ok: false,
        status: 403,
        error: 'Login Microsoft ditolak: akun ini tidak memiliki lisensi resmi Minecraft Java Edition (EntitlementMissing).',
      };
    }

    const now = new Date().toISOString();
    const existing = this.microsoftAccounts.find((a) => a.uuid === input.uuid);
    const record: MicrosoftAccountRecord = {
      uuid: input.uuid,
      username: input.username,
      accountType: 'MICROSOFT',
      authenticationStatus: 'Authenticated',
      isOfficial: true,
      hasOfficialEntitlement: true,
      canAccessOnlineModeServers: true,
      tokenVaultRef: input.tokenVaultRef,
      entitlementCheckedAt: now,
      storageBucket: 'microsoft_accounts.json',
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };

    this.microsoftAccounts = this.microsoftAccounts.filter((a) => a.uuid !== input.uuid);
    this.microsoftAccounts.push(record);
    writeJsonAtomic(this.microsoftPath, this.microsoftAccounts);
    this.saveActive({ uuid: record.uuid, accountType: 'MICROSOFT' });
    return { ok: true, account: this.toMicrosoftView(record) };
  }

  public switchAccount(uuid: string): { ok: true; account: AccountView } | { ok: false; status: number; error: string } {
    const ms = this.microsoftAccounts.find((a) => a.uuid === uuid);
    if (ms) {
      this.saveActive({ uuid: ms.uuid, accountType: 'MICROSOFT' });
      return { ok: true, account: this.toMicrosoftView(ms) };
    }
    const off = this.offlineAccounts.find((a) => a.uuid === uuid);
    if (off) {
      this.saveActive({ uuid: off.uuid, accountType: 'OFFLINE' });
      return { ok: true, account: this.toOfflineView(off) };
    }
    return { ok: false, status: 404, error: 'Akun tidak ditemukan.' };
  }

  public removeAccount(uuid: string): { ok: true; removedType: AccountType } | { ok: false; status: number; error: string } {
    const beforeOff = this.offlineAccounts.length;
    this.offlineAccounts = this.offlineAccounts.filter((a) => a.uuid !== uuid);
    let removedType: AccountType | null = null;
    if (this.offlineAccounts.length !== beforeOff) {
      writeJsonAtomic(this.offlinePath, this.offlineAccounts);
      removedType = 'OFFLINE';
    } else {
      const beforeMs = this.microsoftAccounts.length;
      this.microsoftAccounts = this.microsoftAccounts.filter((a) => a.uuid !== uuid);
      if (this.microsoftAccounts.length !== beforeMs) {
        writeJsonAtomic(this.microsoftPath, this.microsoftAccounts);
        removedType = 'MICROSOFT';
      }
    }

    if (!removedType) {
      return { ok: false, status: 404, error: 'Akun tidak ditemukan.' };
    }

    if (this.active?.uuid === uuid) {
      const nextMs = this.microsoftAccounts[0];
      const nextOff = this.offlineAccounts[0];
      if (nextMs) {
        this.saveActive({ uuid: nextMs.uuid, accountType: 'MICROSOFT' });
      } else if (nextOff) {
        this.saveActive({ uuid: nextOff.uuid, accountType: 'OFFLINE' });
      } else {
        this.saveActive(null);
      }
    }

    return { ok: true, removedType };
  }

  public checkLaunchPermission(uuid: string, requiresOfficialEntitlement: boolean): PermissionDecision | null {
    const snapshot = this.getSnapshot();
    const acc = [...snapshot.microsoftAccounts, ...snapshot.offlineAccounts].find((a) => a.uuid === uuid);
    if (!acc) return null;

    if (requiresOfficialEntitlement && !acc.hasOfficialEntitlement) {
      return {
        allowed: false,
        accountUuid: acc.uuid,
        accountType: acc.accountType,
        reason:
          'Diblokir: versi atau mode game ini memerlukan lisensi resmi Minecraft Java Edition melalui Login with Microsoft.',
        warning: OFFLINE_ONLINE_MODE_WARNING,
      };
    }

    return {
      allowed: true,
      accountUuid: acc.uuid,
      accountType: acc.accountType,
      reason:
        acc.accountType === 'OFFLINE'
          ? 'Diizinkan khusus untuk pengujian lokal offline yang didukung (tanpa kepemilikan resmi).'
          : 'Diizinkan dengan akun Microsoft resmi terverifikasi.',
      warning: acc.accountType === 'OFFLINE' ? OFFLINE_ONLINE_MODE_WARNING : null,
    };
  }

  public checkServerAccess(uuid: string, onlineMode: boolean): PermissionDecision | null {
    const snapshot = this.getSnapshot();
    const acc = [...snapshot.microsoftAccounts, ...snapshot.offlineAccounts].find((a) => a.uuid === uuid);
    if (!acc) return null;

    if (onlineMode && (acc.accountType === 'OFFLINE' || !acc.canAccessOnlineModeServers)) {
      return {
        allowed: false,
        accountUuid: acc.uuid,
        accountType: acc.accountType,
        reason:
          'Diblokir: server online-mode memerlukan akun Minecraft Java Edition resmi yang terautentikasi melalui Microsoft.',
        warning: OFFLINE_ONLINE_MODE_WARNING,
      };
    }

    return {
      allowed: true,
      accountUuid: acc.uuid,
      accountType: acc.accountType,
      reason: onlineMode
        ? 'Diizinkan: akun Microsoft resmi memiliki akses ke server online-mode.'
        : 'Diizinkan: server offline-mode / lokal untuk pengujian.',
      warning: acc.accountType === 'OFFLINE' ? OFFLINE_ONLINE_MODE_WARNING : null,
    };
  }

  public getRawOfflineToken(uuid: string): string | null {
    const found = this.offlineAccounts.find((a) => a.uuid === uuid);
    return found ? found.localIdentityToken : null;
  }
}

/**
 * Executes all 10 required verification scenarios in an isolated temporary directory
 * without touching the user's real saved accounts.
 */
export function runAccountTestSuite(): AccountTestCaseResult[] {
  const tmpDir = path.join(
    process.env.TMPDIR || '/tmp',
    `nexora-auth-tests-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`
  );
  const store = new SeparatedAccountStore(tmpDir);
  const results: AccountTestCaseResult[] = [];

  try {
    // 1. Login Microsoft berhasil (dengan entitlement valid, tanpa menyimpan password)
    const msOk = store.upsertMicrosoftAccount({
      uuid: '069a79f4-44e9-4726-a5be-fca90e38aaf5',
      username: 'OfficialTester',
      hasOfficialEntitlement: true,
      tokenVaultRef: 'keystore://nexora/msa/069a79f4',
    });
    results.push({
      id: 1,
      name: 'Login Microsoft berhasil',
      status:
        msOk.ok &&
        msOk.account.accountType === 'MICROSOFT' &&
        msOk.account.hasOfficialEntitlement &&
        msOk.account.authenticationStatus === 'Authenticated'
          ? 'pass'
          : 'fail',
      detail: msOk.ok
        ? `Tersimpan di ${msOk.account.storageBucket} dengan status ${msOk.account.authenticationStatus} dan tanpa password.`
        : msOk.error,
    });

    // 2. Login Microsoft tanpa entitlement ditolak
    const msNoEnt = store.upsertMicrosoftAccount({
      uuid: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      username: 'NoLicenseUser',
      hasOfficialEntitlement: false,
      tokenVaultRef: 'keystore://nexora/msa/no-license',
    });
    results.push({
      id: 2,
      name: 'Login Microsoft tanpa entitlement ditolak',
      status: !msNoEnt.ok && msNoEnt.status === 403 ? 'pass' : 'fail',
      detail: !msNoEnt.ok
        ? `Ditolak (HTTP ${msNoEnt.status}): ${msNoEnt.error}`
        : 'Gagal: akun tanpa lisensi seharusnya ditolak.',
    });

    // 3. Membuat offline account berhasil
    const offCreate = store.createOfflineAccount('Nexora_Player1');
    const offSecond = store.createOfflineAccount('LocalBuilder2');
    results.push({
      id: 3,
      name: 'Membuat offline account berhasil',
      status:
        offCreate.ok &&
        offSecond.ok &&
        offCreate.account.accountType === 'OFFLINE' &&
        offCreate.account.authenticationStatus === 'Offline'
          ? 'pass'
          : 'fail',
      detail: offCreate.ok
        ? `Dua profil offline dibuat di ${offCreate.account.storageBucket} tanpa akun Microsoft.`
        : offCreate.error,
    });

    // 4. Username offline tervalidasi
    const tooShort = validateMinecraftUsername('ab');
    const tooLong = validateMinecraftUsername('abcdefghijklmnopq');
    const badChars = validateMinecraftUsername('Player Bad!');
    const validName = validateMinecraftUsername('Valid_Name_99');
    results.push({
      id: 4,
      name: 'Username offline tervalidasi',
      status: !tooShort.ok && !tooLong.ok && !badChars.ok && validName.ok ? 'pass' : 'fail',
      detail: 'Menolak <3 karakter, >16 karakter, spasi/simbol; menerima [A-Za-z0-9_]{3,16}.',
    });

    // 5. UUID offline konsisten (deterministic MD5 v3)
    const uuidA = computeOfflineUuid('Nexora_Player1');
    const uuidB = computeOfflineUuid('Nexora_Player1');
    const uuidOther = computeOfflineUuid('OtherUser');
    const versionNibble = uuidA.split('-')[2]?.[0];
    results.push({
      id: 5,
      name: 'UUID offline konsisten',
      status: uuidA === uuidB && uuidA !== uuidOther && versionNibble === '3' ? 'pass' : 'fail',
      detail: `OfflinePlayer:Nexora_Player1 -> ${uuidA} (RFC 4122 v3 deterministik).`,
    });

    // 6. Berpindah akun berhasil
    const switched = offCreate.ok ? store.switchAccount(offCreate.account.uuid) : null;
    const activeAfterSwitch = store.getSnapshot().activeAccount;
    const switchedBackMs = msOk.ok ? store.switchAccount(msOk.account.uuid) : null;
    results.push({
      id: 6,
      name: 'Berpindah akun berhasil',
      status:
        switched?.ok &&
        offCreate.ok &&
        activeAfterSwitch?.uuid === offCreate.account.uuid &&
        activeAfterSwitch?.accountType === 'OFFLINE' &&
        switchedBackMs?.ok &&
        store.getSnapshot().activeAccount?.accountType === 'MICROSOFT'
          ? 'pass'
          : 'fail',
      detail: 'Perpindahan Offline <-> Microsoft menjaga tipe akun tetap terpisah dan tidak mempromosikan akun offline.',
    });

    // 7. Menghapus akun berhasil
    const beforeCount = store.getSnapshot().offlineAccounts.length;
    const removed = offSecond.ok ? store.removeAccount(offSecond.account.uuid) : null;
    const afterCount = store.getSnapshot().offlineAccounts.length;
    results.push({
      id: 7,
      name: 'Menghapus akun berhasil',
      status: removed?.ok && afterCount === beforeCount - 1 ? 'pass' : 'fail',
      detail: `Jumlah profil offline berubah ${beforeCount} -> ${afterCount} setelah penghapusan.`,
    });

    // 8. Offline account tidak mendapatkan entitlement palsu
    const launchCheck = offCreate.ok ? store.checkLaunchPermission(offCreate.account.uuid, true) : null;
    results.push({
      id: 8,
      name: 'Offline account tidak mendapatkan entitlement palsu',
      status:
        offCreate.ok &&
        !offCreate.account.hasOfficialEntitlement &&
        !offCreate.account.isOfficial &&
        launchCheck !== null &&
        !launchCheck.allowed
          ? 'pass'
          : 'fail',
      detail: 'isOfficial=false, hasOfficialEntitlement=false, peluncuran yang wajib lisensi resmi diblokir.',
    });

    // 9. Offline account tidak bisa masuk server yang membutuhkan autentikasi resmi
    const onlineCheck = offCreate.ok ? store.checkServerAccess(offCreate.account.uuid, true) : null;
    const offlineServerCheck = offCreate.ok ? store.checkServerAccess(offCreate.account.uuid, false) : null;
    results.push({
      id: 9,
      name: 'Offline account diblokir dari server online-mode',
      status:
        onlineCheck !== null &&
        !onlineCheck.allowed &&
        offlineServerCheck !== null &&
        offlineServerCheck.allowed
          ? 'pass'
          : 'fail',
      detail: 'Server online-mode=true ditolak untuk Offline Account; server lokal/offline-mode=false diizinkan.',
    });

    // 10. Microsoft Account dan Offline Account tidak saling mencampur token
    const rawOfflineToken = offCreate.ok ? store.getRawOfflineToken(offCreate.account.uuid) || '' : '';
    const blockedBoundary = rejectOfflineTokenForMicrosoftServices(rawOfflineToken);
    const blockedStoreMix = store.upsertMicrosoftAccount({
      uuid: '11111111-2222-3333-4444-555555555555',
      username: 'TokenMixTest',
      hasOfficialEntitlement: true,
      tokenVaultRef: rawOfflineToken,
    });
    results.push({
      id: 10,
      name: 'Microsoft & Offline Account tidak saling mencampur token',
      status:
        !blockedBoundary.ok &&
        !blockedStoreMix.ok &&
        store.offlinePath !== store.microsoftPath
          ? 'pass'
          : 'fail',
      detail:
        'Penyimpanan terpisah (offline_accounts.json vs microsoft_accounts.json) dan token lokal ditolak di boundary Microsoft/Xbox/XSTS.',
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  return results;
}
