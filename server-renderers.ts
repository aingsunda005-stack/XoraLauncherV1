import fs from 'fs';
import path from 'path';

export type GpuVendor = 'qualcomm' | 'arm' | 'imagination' | 'intel' | 'nvidia' | 'virgl' | 'unknown';
export type CompatibilityStatus = 'compatible' | 'warning' | 'incompatible' | 'not_installed';

export interface GpuProfile {
  id: string;
  label: string;
  description: string;
  simulated: boolean;
  gpuVendor: GpuVendor;
  gpuModel: string;
  driverName: string;
  driverVersion: string;
  eglVersion: string;
  eglVendor: string;
  glesMajor: number;
  glesMinor: number;
  openGlVersionReported: string;
  vulkanSupported: boolean;
  vulkanApiVersion: string;
  vulkanApiMajor: number;
  vulkanApiMinor: number;
  vulkanDriverName: string;
  vulkanExtensions: string[];
  hasTurnipIcd: boolean;
  hasVirglSocket: boolean;
  androidAbi: 'arm64-v8a' | 'armeabi-v7a';
}

export interface RendererBackendSpec {
  id: string;
  displayName: string;
  shortName: string;
  latestVersion: string;
  description: string;
  upstreamRepo: string;
  license: string;
  attribution: string;
  supportedAbis: Array<'arm64-v8a' | 'armeabi-v7a'>;
  requiresGlesMajor: number;
  requiresGlesMinor: number;
  targetOpenGlVersion: string;
  requiresVulkan: boolean;
  requiresVulkanMajor: number;
  requiresVulkanMinor: number;
  requiredVulkanExtensions: string[];
  minMcVersion: string;
  maxMcVersion: string;
  driverPairing: string;
  primaryLibraryName: string;
  requiresVirglEnv: boolean;
  envVars: Record<string, string>;
}

export interface InstalledRendererState {
  id: string;
  version: string;
  installedAbi: string;
  installedAt: string;
  libraryVerified: boolean;
  libraryLoaded: boolean; // Always false in web container because Android dlopen() cannot run here.
}

export interface RendererEvaluation {
  spec: RendererBackendSpec;
  installed: boolean;
  installedVersion: string | null;
  libraryLoaded: boolean;
  availableForLaunch: boolean;
  selected: boolean;
  isDefault: boolean;
  compatibilityStatus: CompatibilityStatus;
  abiSupported: boolean;
  gpuSupported: boolean;
  driverSummary: string;
  recommendation: string;
  reasons: string[];
}

export interface AutoDetectResult {
  selectedRendererId: string | null;
  selectedRendererName: string;
  recommendedDriver: string;
  minecraftVersion: string;
  gpuProfileLabel: string;
  confidence: 'hardware_match' | 'unavailable';
  reasons: string[];
  rejected: string[];
}

export const RENDERER_CATALOG: RendererBackendSpec[] = [
  {
    id: 'krypton',
    displayName: 'Krypton Wrapper',
    shortName: 'Krypton',
    latestVersion: '1.4.2',
    description: 'Wrapper OpenGL modular untuk Minecraft Java 1.16–1.21.4 di atas Android EGL/GLES 3.x.',
    upstreamRepo: 'https://github.com/Krypton-MC/KryptonWrapper',
    license: 'LGPL-3.0-or-later',
    attribution: 'Krypton Wrapper upstream contributors',
    supportedAbis: ['arm64-v8a', 'armeabi-v7a'],
    requiresGlesMajor: 3,
    requiresGlesMinor: 0,
    targetOpenGlVersion: 'OpenGL 3.2 – 4.1 (Core)',
    requiresVulkan: false,
    requiresVulkanMajor: 0,
    requiresVulkanMinor: 0,
    requiredVulkanExtensions: [],
    minMcVersion: '1.8.9',
    maxMcVersion: '1.21.4',
    driverPairing: 'Android EGL / GLES 3.x',
    primaryLibraryName: 'libkrypton_gl.so',
    requiresVirglEnv: false,
    envVars: {
      NEXORA_RENDERER: 'krypton',
      LIBGL_ES: '3',
      KRYPTON_CORE_PROFILE: '1',
    },
  },
  {
    id: 'gl4es',
    displayName: 'GL4ES',
    shortName: 'GL4ES',
    latestVersion: '1.1.6',
    description: 'Jembatan OpenGL 1.5–2.1 ke OpenGL ES 2.0/3.0. Andal untuk GPU lama dan Minecraft ≤ 1.16.5.',
    upstreamRepo: 'https://github.com/ptitSeb/gl4es',
    license: 'MIT',
    attribution: 'ptitSeb & GL4ES contributors (MIT License)',
    supportedAbis: ['armeabi-v7a', 'arm64-v8a'],
    requiresGlesMajor: 2,
    requiresGlesMinor: 0,
    targetOpenGlVersion: 'OpenGL 2.1',
    requiresVulkan: false,
    requiresVulkanMajor: 0,
    requiresVulkanMinor: 0,
    requiredVulkanExtensions: [],
    minMcVersion: '1.0',
    maxMcVersion: '1.20.4',
    driverPairing: 'Android EGL / GLES 2.0+',
    primaryLibraryName: 'libgl4es_114.so',
    requiresVirglEnv: false,
    envVars: {
      LIBGL_ES: '2',
      LIBGL_GL: '21',
      LIBGL_MIPMAP: '3',
      LIBGL_NOERROR: '1',
    },
  },
  {
    id: 'kopper_zink',
    displayName: 'Kopper Zink',
    shortName: 'Zink',
    latestVersion: '24.3.1',
    description: 'Mesa Zink OpenGL-over-Vulkan dengan Kopper WSI. Diblokir otomatis bila GPU tidak mendukung Vulkan 1.1+ & ekstensi wajib.',
    upstreamRepo: 'https://gitlab.freedesktop.org/mesa/mesa',
    license: 'MIT',
    attribution: 'Mesa 3D Graphics Library — Zink & Kopper (MIT License)',
    supportedAbis: ['arm64-v8a'],
    requiresGlesMajor: 3,
    requiresGlesMinor: 1,
    targetOpenGlVersion: 'OpenGL 4.6 (via Vulkan)',
    requiresVulkan: true,
    requiresVulkanMajor: 1,
    requiresVulkanMinor: 1,
    requiredVulkanExtensions: ['VK_KHR_swapchain', 'VK_KHR_external_memory_fd'],
    minMcVersion: '1.12.2',
    maxMcVersion: '1.21.4',
    driverPairing: 'Vulkan 1.1+ System / Turnip ICD',
    primaryLibraryName: 'libGL_zink.so',
    requiresVirglEnv: false,
    envVars: {
      GALLIUM_DRIVER: 'zink',
      MESA_LOADER_DRIVER_OVERRIDE: 'zink',
      MESA_GL_VERSION_OVERRIDE: '4.6',
      MESA_GLSL_VERSION_OVERRIDE: '460',
    },
  },
  {
    id: 'mobileglues',
    displayName: 'MobileGlues',
    shortName: 'MobileGlues',
    latestVersion: '1.2.4',
    description: 'Translator OpenGL 3.3–4.0 Core Profile untuk Minecraft 1.17–1.21.4 dan shader modern di atas GLES 3.2+.',
    upstreamRepo: 'https://github.com/MobileGL-Dev/MobileGlues',
    license: 'LGPL-2.1-or-later',
    attribution: 'MobileGL-Dev / MobileGlues contributors',
    supportedAbis: ['arm64-v8a'],
    requiresGlesMajor: 3,
    requiresGlesMinor: 2,
    targetOpenGlVersion: 'OpenGL 3.3 – 4.0 (Core)',
    requiresVulkan: false,
    requiresVulkanMajor: 0,
    requiresVulkanMinor: 0,
    requiredVulkanExtensions: [],
    minMcVersion: '1.16.5',
    maxMcVersion: '1.21.4',
    driverPairing: 'Android EGL / GLES 3.2+',
    primaryLibraryName: 'libmobileglues.so',
    requiresVirglEnv: false,
    envVars: {
      NEXORA_RENDERER: 'mobileglues',
      MG_DIR_PATH: 'renderers/mobileglues',
      MG_ENABLE_MULTIDRAW: '1',
    },
  },
  {
    id: 'virglrenderer',
    displayName: 'VirGLRenderer',
    shortName: 'VirGL',
    latestVersion: '1.0.1',
    description: 'Renderer virtual 3D GPU Gallium. Hanya diaktifkan bila lingkungan dan socket virtual GPU VirGL tersedia.',
    upstreamRepo: 'https://gitlab.freedesktop.org/virgl/virglrenderer',
    license: 'MIT',
    attribution: 'VirGL / Freedesktop contributors (MIT License)',
    supportedAbis: ['arm64-v8a', 'armeabi-v7a'],
    requiresGlesMajor: 3,
    requiresGlesMinor: 0,
    targetOpenGlVersion: 'OpenGL 4.3 (Virtual GPU)',
    requiresVulkan: false,
    requiresVulkanMajor: 0,
    requiresVulkanMinor: 0,
    requiredVulkanExtensions: [],
    minMcVersion: '1.8.9',
    maxMcVersion: '1.21.4',
    driverPairing: 'VirGL Virtual GPU Pipe',
    primaryLibraryName: 'libvirgl_test_server.so',
    requiresVirglEnv: true,
    envVars: {
      GALLIUM_DRIVER: 'virpipe',
      VTEST_USE_EGL_SURFACELESS: '1',
    },
  },
  {
    id: 'freedreno',
    displayName: 'Freedreno (Adreno)',
    shortName: 'Freedreno',
    latestVersion: '24.3.1',
    description: 'Driver open-source Mesa Freedreno dengan pasangan Turnip Vulkan ICD untuk GPU Qualcomm Adreno yang kompatibel.',
    upstreamRepo: 'https://gitlab.freedesktop.org/mesa/mesa',
    license: 'MIT',
    attribution: 'Mesa 3D Freedreno & Turnip contributors (MIT License)',
    supportedAbis: ['arm64-v8a'],
    requiresGlesMajor: 3,
    requiresGlesMinor: 1,
    targetOpenGlVersion: 'OpenGL 4.6 (Adreno Mesa)',
    requiresVulkan: false,
    requiresVulkanMajor: 1,
    requiresVulkanMinor: 1,
    requiredVulkanExtensions: [],
    minMcVersion: '1.12.2',
    maxMcVersion: '1.21.4',
    driverPairing: 'Freedreno + Turnip Vulkan ICD',
    primaryLibraryName: 'libvulkan_freedreno.so',
    requiresVirglEnv: false,
    envVars: {
      GALLIUM_DRIVER: 'freedreno',
      FD_MESA_DEBUG: 'noconform',
    },
  },
  {
    id: 'panfrost',
    displayName: 'Panfrost (Mali)',
    shortName: 'Panfrost',
    latestVersion: '24.3.1',
    description: 'Stack Mesa Panfrost Gallium/Vulkan untuk GPU ARM Mali kompatibel. Tidak menyamakan kapabilitas Vulkan antar seri Mali.',
    upstreamRepo: 'https://gitlab.freedesktop.org/mesa/mesa',
    license: 'MIT',
    attribution: 'Mesa 3D Panfrost contributors (MIT License)',
    supportedAbis: ['arm64-v8a'],
    requiresGlesMajor: 3,
    requiresGlesMinor: 0,
    targetOpenGlVersion: 'OpenGL 3.3 – 4.1 (Mali Mesa)',
    requiresVulkan: false,
    requiresVulkanMajor: 0,
    requiresVulkanMinor: 0,
    requiredVulkanExtensions: [],
    minMcVersion: '1.12.2',
    maxMcVersion: '1.21.4',
    driverPairing: 'Panfrost Gallium (Mali)',
    primaryLibraryName: 'libpanfrost_dri.so',
    requiresVirglEnv: false,
    envVars: {
      GALLIUM_DRIVER: 'panfrost',
      PAN_MESA_DEBUG: 'gl3',
    },
  },
];

/**
 * Hardware detection profiles used for honest container display (host)
 * and interactive compatibility verification across real Android GPU classes.
 */
export const GPU_PROFILES: GpuProfile[] = [
  {
    id: 'host-container',
    label: 'Host Container (Linux x64 — Non-Android)',
    description: 'Kondisi nyata container ini: EGL/Vulkan Android tidak tersedia sehingga library .so tidak dapat dimuat.',
    simulated: false,
    gpuVendor: 'unknown',
    gpuModel: 'No Android GPU attached',
    driverName: 'Headless Linux container',
    driverVersion: 'N/A',
    eglVersion: 'unavailable',
    eglVendor: 'unavailable',
    glesMajor: 0,
    glesMinor: 0,
    openGlVersionReported: 'Not probed (requires Android device)',
    vulkanSupported: false,
    vulkanApiVersion: 'unavailable',
    vulkanApiMajor: 0,
    vulkanApiMinor: 0,
    vulkanDriverName: 'libvulkan.so unavailable',
    vulkanExtensions: [],
    hasTurnipIcd: false,
    hasVirglSocket: false,
    androidAbi: 'arm64-v8a',
  },
  {
    id: 'adreno-740',
    label: 'Adreno 740 · ARM64 (Turnip + Vulkan 1.3)',
    description: 'Simulasi profil perangkat Qualcomm Snapdragon 8 Gen 2 dengan dukungan Vulkan 1.3 penuh dan Turnip ICD.',
    simulated: true,
    gpuVendor: 'qualcomm',
    gpuModel: 'Qualcomm Adreno (TM) 740',
    driverName: 'Qualcomm / Mesa Turnip',
    driverVersion: '0744.12 / 24.3',
    eglVersion: '1.5',
    eglVendor: 'Qualcomm',
    glesMajor: 3,
    glesMinor: 2,
    openGlVersionReported: 'OpenGL ES 3.2 V@0744.12',
    vulkanSupported: true,
    vulkanApiVersion: '1.3.275',
    vulkanApiMajor: 1,
    vulkanApiMinor: 3,
    vulkanDriverName: 'Turnip Adreno 740',
    vulkanExtensions: ['VK_KHR_swapchain', 'VK_KHR_external_memory_fd', 'VK_KHR_driver_properties', 'VK_EXT_custom_border_color'],
    hasTurnipIcd: true,
    hasVirglSocket: false,
    androidAbi: 'arm64-v8a',
  },
  {
    id: 'adreno-506',
    label: 'Adreno 506 · ARMv7/64 (Legacy, tanpa Zink)',
    description: 'Simulasi Adreno kelas menengah lama dengan GLES 3.1 dan tanpa ekstensi Vulkan Zink.',
    simulated: true,
    gpuVendor: 'qualcomm',
    gpuModel: 'Qualcomm Adreno (TM) 506',
    driverName: 'Qualcomm Adreno Legacy',
    driverVersion: '0415.0',
    eglVersion: '1.4',
    eglVendor: 'Qualcomm',
    glesMajor: 3,
    glesMinor: 1,
    openGlVersionReported: 'OpenGL ES 3.1 V@0415.0',
    vulkanSupported: true,
    vulkanApiVersion: '1.0.65',
    vulkanApiMajor: 1,
    vulkanApiMinor: 0,
    vulkanDriverName: 'Qualcomm Vulkan 1.0',
    vulkanExtensions: ['VK_KHR_swapchain'],
    hasTurnipIcd: false,
    hasVirglSocket: false,
    androidAbi: 'armeabi-v7a',
  },
  {
    id: 'mali-g710',
    label: 'Mali-G710 · ARM64 (Vulkan 1.3)',
    description: 'Simulasi GPU ARM Mali modern (Valhall) dengan dukungan Vulkan 1.3 dan OpenGL ES 3.2.',
    simulated: true,
    gpuVendor: 'arm',
    gpuModel: 'ARM Mali-G710 MC10',
    driverName: 'ARM Mali CSF / Panfrost',
    driverVersion: 'r47p0',
    eglVersion: '1.5',
    eglVendor: 'ARM',
    glesMajor: 3,
    glesMinor: 2,
    openGlVersionReported: 'OpenGL ES 3.2 v1.r47p0',
    vulkanSupported: true,
    vulkanApiVersion: '1.3.268',
    vulkanApiMajor: 1,
    vulkanApiMinor: 3,
    vulkanDriverName: 'Mali-G710 Vulkan',
    vulkanExtensions: ['VK_KHR_swapchain', 'VK_KHR_external_memory_fd', 'VK_KHR_driver_properties'],
    hasTurnipIcd: false,
    hasVirglSocket: false,
    androidAbi: 'arm64-v8a',
  },
  {
    id: 'mali-t830',
    label: 'Mali-T830 · ARM64 (Tanpa Vulkan)',
    description: 'Simulasi GPU Mali lama (Midgard) tanpa dukungan Vulkan; Zink & Freedreno harus diblokir.',
    simulated: true,
    gpuVendor: 'arm',
    gpuModel: 'ARM Mali-T830 MP1',
    driverName: 'ARM Mali Midgard',
    driverVersion: 'r28p0',
    eglVersion: '1.4',
    eglVendor: 'ARM',
    glesMajor: 3,
    glesMinor: 1,
    openGlVersionReported: 'OpenGL ES 3.1 v1.r28p0',
    vulkanSupported: false,
    vulkanApiVersion: 'unavailable',
    vulkanApiMajor: 0,
    vulkanApiMinor: 0,
    vulkanDriverName: 'none',
    vulkanExtensions: [],
    hasTurnipIcd: false,
    hasVirglSocket: false,
    androidAbi: 'arm64-v8a',
  },
  {
    id: 'virgl-env',
    label: 'VirGL Virtual GPU (QEMU / Crosvm)',
    description: 'Simulasi lingkungan virtual GPU dengan socket VirGL aktif sehingga VirGLRenderer diizinkan.',
    simulated: true,
    gpuVendor: 'virgl',
    gpuModel: 'virgl (VirtIO GPU)',
    driverName: 'Mesa VirGL',
    driverVersion: '1.0.1',
    eglVersion: '1.5',
    eglVendor: 'Mesa Project',
    glesMajor: 3,
    glesMinor: 2,
    openGlVersionReported: 'OpenGL ES 3.2 Mesa (virgl)',
    vulkanSupported: false,
    vulkanApiVersion: 'unavailable',
    vulkanApiMajor: 0,
    vulkanApiMinor: 0,
    vulkanDriverName: 'none',
    vulkanExtensions: [],
    hasTurnipIcd: false,
    hasVirglSocket: true,
    androidAbi: 'arm64-v8a',
  },
];

interface PersistedState {
  selectedRendererId: string | null;
  defaultRendererId: string | null;
  installed: Record<string, InstalledRendererState>;
}

function isModernMc117Plus(mcVersion: string): boolean {
  const clean = mcVersion.split('-')[0] || '';
  const parts = clean.split('.');
  const maj = Number(parts[0] || 0);
  const min = Number(parts[1] || 0);
  return maj > 1 || (maj === 1 && min >= 17);
}

export class WebRendererStore {
  private readonly statePath: string;
  private state: PersistedState;

  constructor(baseDir: string) {
    this.statePath = path.join(baseDir, 'renderers_state.json');
    this.state = this.load();
  }

  private load(): PersistedState {
    if (!fs.existsSync(this.statePath)) {
      return { selectedRendererId: null, defaultRendererId: null, installed: {} };
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(this.statePath, 'utf8')) as PersistedState;
      return {
        selectedRendererId: parsed.selectedRendererId || null,
        defaultRendererId: parsed.defaultRendererId || null,
        installed: parsed.installed || {},
      };
    } catch {
      return { selectedRendererId: null, defaultRendererId: null, installed: {} };
    }
  }

  private save(): void {
    const dir = path.dirname(this.statePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const tmp = `${this.statePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, this.statePath);
  }

  public getProfile(profileId?: string): GpuProfile {
    return GPU_PROFILES.find((p) => p.id === profileId) || GPU_PROFILES[0];
  }

  public evaluateAll(profile: GpuProfile, mcVersion: string): RendererEvaluation[] {
    return RENDERER_CATALOG.map((spec) => this.evaluateOne(spec, profile, mcVersion));
  }

  public evaluateOne(spec: RendererBackendSpec, profile: GpuProfile, mcVersion: string): RendererEvaluation {
    const inst = this.state.installed[spec.id] || null;
    const installed = Boolean(inst);
    const libraryLoaded = Boolean(inst?.libraryLoaded); // Always honestly false until real dlopen() on Android
    const reasons: string[] = [];
    let status: CompatibilityStatus = 'compatible';

    const abiSupported = spec.supportedAbis.includes(profile.androidAbi);
    if (!abiSupported) {
      status = 'incompatible';
      reasons.push(`ABI ${profile.androidAbi} tidak didukung (memerlukan ${spec.supportedAbis.join(', ')}).`);
    }

    const glesOk =
      profile.glesMajor > spec.requiresGlesMajor ||
      (profile.glesMajor === spec.requiresGlesMajor && profile.glesMinor >= spec.requiresGlesMinor);
    if (profile.simulated && !glesOk) {
      status = 'incompatible';
      reasons.push(
        `OpenGL ES ${profile.glesMajor}.${profile.glesMinor} di bawah syarat minimal ${spec.requiresGlesMajor}.${spec.requiresGlesMinor}.`
      );
    }

    let gpuSupported = abiSupported && (!profile.simulated || glesOk);

    if (spec.requiresVulkan) {
      const vkVerOk =
        profile.vulkanSupported &&
        (profile.vulkanApiMajor > spec.requiresVulkanMajor ||
          (profile.vulkanApiMajor === spec.requiresVulkanMajor &&
            profile.vulkanApiMinor >= spec.requiresVulkanMinor));
      if (!vkVerOk) {
        status = 'incompatible';
        gpuSupported = false;
        reasons.push(
          `${spec.displayName} memerlukan Vulkan ${spec.requiresVulkanMajor}.${spec.requiresVulkanMinor}+; terdeteksi: ${profile.vulkanApiVersion}.`
        );
      } else {
        const missingExts = spec.requiredVulkanExtensions.filter(
          (ext) => !profile.vulkanExtensions.includes(ext)
        );
        if (missingExts.length > 0) {
          status = 'incompatible';
          gpuSupported = false;
          reasons.push(`Ekstensi Vulkan wajib tidak tersedia: ${missingExts.join(', ')}.`);
        }
      }
    }

    if (spec.requiresVirglEnv && !profile.hasVirglSocket) {
      status = 'incompatible';
      gpuSupported = false;
      reasons.push('Lingkungan / socket virtual GPU VirGL tidak terdeteksi.');
    }

    if (spec.id === 'freedreno') {
      if (profile.gpuVendor !== 'qualcomm') {
        status = 'incompatible';
        gpuSupported = false;
        reasons.push('Freedreno/Turnip khusus GPU Qualcomm Adreno yang kompatibel.');
      } else if (!profile.hasTurnipIcd) {
        if (status === 'compatible') status = 'warning';
        reasons.push('Turnip ICD tidak terdeteksi pada profil Adreno ini; fitur Vulkan penuh mungkin terbatas.');
      }
    }

    if (spec.id === 'panfrost') {
      if (profile.gpuVendor !== 'arm') {
        status = 'incompatible';
        gpuSupported = false;
        reasons.push('Panfrost khusus GPU ARM Mali yang kompatibel.');
      } else if (!profile.vulkanSupported) {
        if (status === 'compatible') status = 'warning';
        reasons.push('GPU Mali ini tidak mendukung Vulkan penuh; terbatas pada OpenGL ES / GL3.');
      }
    }

    if (isModernMc117Plus(mcVersion) && spec.id === 'gl4es') {
      if (status === 'compatible') status = 'warning';
      reasons.push(
        `GL4ES menargetkan OpenGL 2.1; Minecraft ${mcVersion} membutuhkan OpenGL 3.2 Core Profile.`
      );
    }

    if (!installed) {
      if (status !== 'incompatible') status = 'not_installed';
      reasons.push(`Library '${spec.primaryLibraryName}' belum terpasang atau belum dimuat di perangkat.`);
    } else if (!libraryLoaded) {
      if (status === 'compatible') status = 'warning';
      reasons.push('Manifest terdaftar, namun library .so belum dimuat via dlopen() di perangkat Android.');
    }

    const driverSummary =
      spec.id === 'freedreno'
        ? profile.hasTurnipIcd
          ? 'Freedreno + Turnip Vulkan ICD'
          : 'Freedreno Gallium (tanpa Turnip)'
        : spec.id === 'panfrost'
          ? `Panfrost (${profile.driverName})`
          : spec.requiresVulkan
            ? `Vulkan ${profile.vulkanApiVersion}`
            : spec.requiresVirglEnv
              ? profile.hasVirglSocket
                ? 'VirGL Virtual GPU Pipe'
                : 'VirGL tidak tersedia'
              : `EGL ${profile.eglVersion} / GLES ${profile.glesMajor}.${profile.glesMinor}`;

    const recommendation =
      status === 'incompatible'
        ? 'Tidak direkomendasikan — diblokir untuk GPU ini.'
        : !installed
          ? 'Cocok secara hardware — pasang binary Android resmi saat build/di perangkat.'
          : !libraryLoaded
            ? 'Tersedia di katalog; verifikasi dlopen() di perangkat Android sebelum dianggap aktif.'
            : `Siap digunakan untuk Minecraft ${mcVersion}.`;

    return {
      spec,
      installed,
      installedVersion: inst?.version || null,
      libraryLoaded,
      availableForLaunch: installed && libraryLoaded && gpuSupported && status !== 'incompatible',
      selected: this.state.selectedRendererId === spec.id,
      isDefault: this.state.defaultRendererId === spec.id,
      compatibilityStatus: status,
      abiSupported,
      gpuSupported,
      driverSummary,
      recommendation,
      reasons,
    };
  }

  public autoDetect(profile: GpuProfile, mcVersion: string): AutoDetectResult {
    const evaluations = this.evaluateAll(profile, mcVersion);
    const rejected = evaluations
      .filter((e) => e.compatibilityStatus === 'incompatible')
      .map((e) => `${e.spec.displayName}: ${e.reasons.join(' ')}`);

    const modernMc = isModernMc117Plus(mcVersion);
    const priority = profile.hasVirglSocket
      ? ['virglrenderer', 'mobileglues', 'krypton', 'gl4es']
      : profile.gpuVendor === 'qualcomm' && profile.hasTurnipIcd && profile.vulkanSupported && modernMc
        ? ['freedreno', 'kopper_zink', 'mobileglues', 'krypton', 'gl4es']
        : profile.gpuVendor === 'arm' && profile.vulkanSupported && profile.vulkanApiMajor >= 1 && profile.vulkanApiMinor >= 2 && modernMc
          ? ['mobileglues', 'panfrost', 'krypton', 'kopper_zink', 'gl4es']
          : modernMc
            ? ['mobileglues', 'krypton', 'gl4es']
            : ['gl4es', 'krypton', 'mobileglues'];

    const match = priority
      .map((id) => evaluations.find((e) => e.spec.id === id))
      .find((e): e is RendererEvaluation => Boolean(e && e.compatibilityStatus !== 'incompatible'));

    const recommendedDriver = profile.hasVirglSocket
      ? 'VirGL virtual GPU pipe'
      : profile.gpuVendor === 'qualcomm' && profile.hasTurnipIcd
        ? 'Turnip Vulkan ICD + Freedreno'
        : profile.gpuVendor === 'qualcomm'
          ? 'Qualcomm Adreno system driver (Turnip tidak tersedia)'
          : profile.gpuVendor === 'arm' && profile.vulkanSupported
            ? 'ARM Mali Vulkan / Panfrost-compatible'
            : profile.gpuVendor === 'arm'
              ? 'ARM Mali OpenGL ES (tanpa Vulkan)'
              : `${profile.driverName}`;

    if (!match) {
      return {
        selectedRendererId: null,
        selectedRendererName: 'Tidak ada renderer kompatibel',
        recommendedDriver,
        minecraftVersion: mcVersion,
        gpuProfileLabel: profile.label,
        confidence: 'unavailable',
        reasons: ['Tidak ada backend yang memenuhi syarat GPU/ABI saat ini.'],
        rejected,
      };
    }

    return {
      selectedRendererId: match.spec.id,
      selectedRendererName: match.spec.displayName,
      recommendedDriver,
      minecraftVersion: mcVersion,
      gpuProfileLabel: profile.label,
      confidence: 'hardware_match',
      reasons: [
        `Dipilih berdasarkan ${profile.gpuModel} (${profile.openGlVersionReported}) untuk Minecraft ${mcVersion}.`,
        ...match.reasons,
      ],
      rejected,
    };
  }

  public installOrUpdate(id: string, version?: string): { ok: true; record: InstalledRendererState } | { ok: false; status: number; error: string } {
    const spec = RENDERER_CATALOG.find((s) => s.id === id);
    if (!spec) return { ok: false, status: 404, error: `Renderer '${id}' tidak ditemukan.` };

    const record: InstalledRendererState = {
      id: spec.id,
      version: (version || '').trim() || spec.latestVersion,
      installedAbi: spec.supportedAbis[0],
      installedAt: new Date().toISOString(),
      libraryVerified: false, // Cannot verify ELF on device from web workbench
      libraryLoaded: false,   // Strictly false until real Android dlopen() succeeds
    };
    this.state.installed[spec.id] = record;
    this.save();
    return { ok: true, record };
  }

  public remove(id: string): { ok: true } | { ok: false; status: number; error: string } {
    if (!RENDERER_CATALOG.some((s) => s.id === id)) {
      return { ok: false, status: 404, error: `Renderer '${id}' tidak ditemukan.` };
    }
    delete this.state.installed[id];
    if (this.state.selectedRendererId === id) this.state.selectedRendererId = null;
    if (this.state.defaultRendererId === id) this.state.defaultRendererId = null;
    this.save();
    return { ok: true };
  }

  public select(
    id: string,
    profile: GpuProfile,
    mcVersion: string,
    setAsDefault: boolean
  ): { ok: true; evaluation: RendererEvaluation } | { ok: false; status: number; error: string } {
    const spec = RENDERER_CATALOG.find((s) => s.id === id);
    if (!spec) return { ok: false, status: 404, error: `Renderer '${id}' tidak ditemukan.` };

    const evaluation = this.evaluateOne(spec, profile, mcVersion);
    if (!evaluation.installed) {
      return { ok: false, status: 400, error: `Renderer '${spec.displayName}' belum terpasang di katalog lokal.` };
    }
    if (evaluation.compatibilityStatus === 'incompatible') {
      return {
        ok: false,
        status: 403,
        error: `Ditolak: ${spec.displayName} tidak kompatibel dengan ${profile.gpuModel}. ${evaluation.reasons.join(' ')}`,
      };
    }
    this.state.selectedRendererId = spec.id;
    if (setAsDefault) {
      this.state.defaultRendererId = spec.id;
    }
    this.save();
    return { ok: true, evaluation: this.evaluateOne(spec, profile, mcVersion) };
  }

  public getSnapshot(profileId: string | undefined, mcVersion: string) {
    const profile = this.getProfile(profileId);
    const evaluations = this.evaluateAll(profile, mcVersion);
    const autoDetect = this.autoDetect(profile, mcVersion);
    return {
      profile,
      profiles: GPU_PROFILES,
      minecraftVersion: mcVersion,
      selectedRendererId: this.state.selectedRendererId,
      defaultRendererId: this.state.defaultRendererId,
      evaluations,
      autoDetect,
      honestNote:
        'Library .so renderer Android hanya dapat dimuat melalui dlopen() di perangkat Android fisik. Di web workbench ini status libraryLoaded selalu jujur bernilai false.',
    };
  }
}
