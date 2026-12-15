/**
 * Codex Prism — Single-source Configuration Schema & Sanitization
 * Licensed under GPL-3.0-only (Ported from RMvdesi/obsidian-prism for OpenAI Codex Desktop)
 */

// SuperCode port, 2026-12-14. Bundled media is resolved by Vite.
export const SPECTRUM = Object.freeze({ file: '@spectrum', name: 'Prism Spectrum', mime: 'video/mp4' });

export const LANGUAGES = Object.freeze(['auto', 'zh-CN', 'en']);
export const DARK_PALETTES = Object.freeze(['obsidian', 'warm', 'tokyo', 'dracula', 'nord', 'host']);
export const LIGHT_PRESETS = Object.freeze(['crystal', 'alabaster', 'porcelain', 'host']);
export const MOTION_LEVELS = Object.freeze(['ultra', 'smooth', 'reduced', 'off']);
export const CORNER_STYLES = Object.freeze(['balanced', 'soft', 'sharp']);
export const BUBBLE_STYLES = Object.freeze(['prism', 'aura', 'classic']);
export const WALLPAPER_KINDS = Object.freeze(['none', 'image', 'video']);
export const WALLPAPER_FITS = Object.freeze(['cover', 'contain']);
export const WALLPAPER_POSITIONS = Object.freeze(['center', 'top', 'bottom', 'left', 'right']);
export const MASCOT_SPECIES = Object.freeze(['cat', 'clawd', 'whale', 'dragon']);
export const SCENES = Object.freeze(['aurora', 'ember', 'moon', 'mist', 'dune', 'lagoon', 'twilight', 'tide', 'local']);
export const HABITATS = Object.freeze(['auto', 'lamp', 'lantern', 'candle', 'campfire', 'crystal', 'starjar', 'cactus', 'hourglass', 'coffee', 'books', 'vinyl']);
export const MAX_LIBRARY = 16;
export const MASCOT_SIZES = Object.freeze(['sm', 'md']);

export const ALLOWED_IMAGE_MIMES = Object.freeze([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/avif',
]);
export const ALLOWED_VIDEO_MIMES = Object.freeze(['video/mp4', 'video/webm']);

export const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 512 * 1024 * 1024;
export const DISK_VIDEO_THRESHOLD = 50 * 1024 * 1024;

export const FONT_PRESETS = Object.freeze({
  ui: Object.freeze(['default', 'Segoe UI Variable Text', 'Inter', 'PingFang SC', 'Microsoft YaHei UI', 'system-ui']),
  code: Object.freeze(['default', 'Cascadia Code', 'JetBrains Mono', 'Fira Code', 'Consolas', 'monospace']),
});

export function createDefaultConfig() {
  return {
    enabled: true,
    language: 'zh-CN',
    themeMode: 'auto',
    darkPalette: 'obsidian',
    accent: 'follow',
    customAccent: '#649aff',
    autoTint: true,
    liquidGlass: true,
    glassStrength: 58,
    intensity: 78,
    ripple: 'home',
    dockWidth: 424,
    hiddenTabs: [],
    keepOpen: false,
    lightPreset: 'crystal',
    motionLevel: 'smooth',
    smoothCaret: true,
    streamCursor: false,
    sessionRing: false,
    caretTrail: false,
    typingParticles: false,
    codeGradient: false,
    gradientStrength: 66,
    codeGlow: false,
    glowStrength: 35,
    performanceMode: false,
    adaptiveFps: true,
    freezeOnScroll: true,
    longChat: true,
    blurSaver: true,
    inputPriority: true,
    onDemand: true,
    smartVideo: true,
    nativeExport: true,
    dotBackground: true,
    immersiveTitle: true,
    titleStyle: 'veil',
    deepSleep: true,
    highRefresh: true,
    taskFlow: true,
    taskIsland: true,
    petWorkbench: true,
    reduceCodexMotion: false,
    cornerStyle: 'balanced',
    bubbleStyle: 'prism',
    ambientGlow: true,
    uiFont: 'default',
    codeFont: 'default',
    codeLigatures: true,
    wallpaper: {
      enabled: false,
      kind: 'none',
      scene: '',
      library: [],
      favorites: [],
      recent: [],
      file: '',
      name: '',
      mime: '',
      dim: 28,
      blur: 3,
      panelAlpha: 56,
      bubbleAlpha: 54,
      convOverlay: 18,
      fit: 'cover',
      position: 'center',
      pauseOnBlur: true,
    },
    mascot: {
      enabled: false,
      species: 'cat',
      size: 'md',
      sleepOnIdle: true,
      taskReactions: true,
      group: 'pair',
      customTeam: false,
      lineup: [],
      minis: false,
      winter: false,
      winterPets: [...MASCOT_SPECIES],
      snow: false,
      habitat: 'auto',
    },
  };
}

function pickEnum(value, allowed, fallback) {
  return typeof value === 'string' && allowed.includes(value) ? value : fallback;
}

function clampInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function sanitizeSafeFileName(raw) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes('/') || trimmed.includes('\\') || trimmed.includes('..') || trimmed.includes('\0')) {
    return '';
  }
  return /^[A-Za-z0-9._-]{1,128}$/.test(trimmed) ? trimmed : '';
}

function sanitizeDisplayName(raw) {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 128);
}

function sanitizeFontValue(raw) {
  if (typeof raw !== 'string') return 'default';
  const cleaned = raw.replace(/[\u0000-\u001f\u007f;"'<>\\]/g, '').trim().slice(0, 80);
  return cleaned || 'default';
}

export function normalizeConfig(raw) {
  const def = createDefaultConfig();
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const wpSrc = src.wallpaper && typeof src.wallpaper === 'object' && !Array.isArray(src.wallpaper) ? src.wallpaper : {};
  const msSrc = src.mascot && typeof src.mascot === 'object' && !Array.isArray(src.mascot) ? src.mascot : {};

  const media = item => {
    const mime = typeof item?.mime === 'string' ? item.mime.trim().toLowerCase() : '';
    const file = sanitizeSafeFileName(item?.file);
    if (!file || ![...ALLOWED_IMAGE_MIMES, ...ALLOWED_VIDEO_MIMES].includes(mime)) return null;
    return { file, name: sanitizeDisplayName(item.name) || file, mime };
  };
  const active = wpSrc.file === SPECTRUM.file ? SPECTRUM : media(wpSrc);
  const unique = new Map();
  // Only imported files count against MAX_LIBRARY. The built-in video stays in Scenes.
  for (const entry of [active, ...(Array.isArray(wpSrc.library) ? wpSrc.library : [])]) {
    const item = media(entry);
    if (item && !unique.has(item.file)) unique.set(item.file, item);
    if (unique.size === MAX_LIBRARY) break;
  }
  const scene = pickEnum(wpSrc.scene, SCENES, '');
  const gallery = new Set([...SCENES, SPECTRUM.file, ...unique.keys()]);
  const subset = (keys, allowed) => [...new Set(Array.isArray(keys) ? keys.filter(k => allowed.has(k)) : [])];

  const species=pickEnum(msSrc.species, MASCOT_SPECIES, def.mascot.species);
  const allowedPets=new Set(MASCOT_SPECIES);
  const lineup=subset(msSrc.lineup,allowedPets);
  if(msSrc.customTeam===true && !lineup.length)lineup.push(species);
  const winterPets=subset(msSrc.winterPets,allowedPets);
  const useDefaultWardrobe=!Array.isArray(msSrc.winterPets) || (msSrc.winter===true && !winterPets.length);

  return {
    enabled: typeof src.enabled === 'boolean' ? src.enabled : def.enabled,
    language: pickEnum(src.language, LANGUAGES, def.language),
    themeMode: pickEnum(src.themeMode, ['auto', 'dark', 'light'], def.themeMode),
    accent: pickEnum(src.accent, ['follow', 'cobalt', 'iris', 'mint', 'amber', 'rose', 'mono', 'custom'], def.accent),
    customAccent: typeof src.customAccent === 'string' && /^#[a-f0-9]{6}$/i.test(src.customAccent) ? src.customAccent : def.customAccent,
    autoTint: typeof src.autoTint === 'boolean' ? src.autoTint : def.autoTint,
    liquidGlass: typeof src.liquidGlass === 'boolean' ? src.liquidGlass : def.liquidGlass,
    glassStrength: clampInt(src.glassStrength, 0, 100, def.glassStrength),
    intensity: clampInt(src.intensity, 0, 100, def.intensity),
    ripple: pickEnum(src.ripple, ['off', 'home', 'all'], def.ripple),
    dockWidth: clampInt(src.dockWidth, 380, 560, def.dockWidth),
    hiddenTabs: subset(src.hiddenTabs, new Set(['appearance', 'wallpaper', 'code', 'motion', 'mascot'])),
    keepOpen: src.keepOpen === true,
    darkPalette: pickEnum(src.darkPalette, DARK_PALETTES, def.darkPalette),
    lightPreset: pickEnum(src.lightPreset, LIGHT_PRESETS, def.lightPreset),
    motionLevel: pickEnum(src.motionLevel, MOTION_LEVELS, def.motionLevel),
    performanceMode: src.performanceMode === true,
    adaptiveFps: src.adaptiveFps !== false,
    freezeOnScroll: typeof src.freezeOnScroll === 'boolean' ? src.freezeOnScroll : def.freezeOnScroll,
    longChat: src.longChat !== false,
    blurSaver: typeof src.blurSaver === 'boolean' ? src.blurSaver : def.blurSaver,
    inputPriority: typeof src.inputPriority === 'boolean' ? src.inputPriority : def.inputPriority,
    onDemand: typeof src.onDemand === 'boolean' ? src.onDemand : def.onDemand,
    smartVideo: typeof src.smartVideo === 'boolean' ? src.smartVideo : def.smartVideo,
    nativeExport: typeof src.nativeExport === 'boolean' ? src.nativeExport : def.nativeExport,
    dotBackground: src.dotBackground !== false,
    immersiveTitle: src.immersiveTitle !== false,
    titleStyle: pickEnum(src.titleStyle,['clear','mist','veil'],def.titleStyle),
    deepSleep: src.deepSleep !== false,
    highRefresh: src.highRefresh !== false,
    taskFlow: src.taskFlow !== false,
    taskIsland: src.taskIsland !== false,
    petWorkbench: src.petWorkbench !== false,
    reduceCodexMotion: src.reduceCodexMotion === true,
    smoothCaret: typeof src.smoothCaret === 'boolean' ? src.smoothCaret : def.smoothCaret,
    streamCursor: src.streamCursor === true,
    sessionRing: src.sessionRing === true,
    caretTrail: src.caretTrail === true,
    typingParticles: src.typingParticles === true,
    codeGradient: src.codeGradient === true,
    gradientStrength: clampInt(src.gradientStrength, 0, 100, def.gradientStrength),
    codeGlow: src.codeGlow === true,
    glowStrength: clampInt(src.glowStrength, 0, 100, def.glowStrength),
    cornerStyle: pickEnum(src.cornerStyle, CORNER_STYLES, def.cornerStyle),
    bubbleStyle: pickEnum(src.bubbleStyle, BUBBLE_STYLES, def.bubbleStyle),
    ambientGlow: typeof src.ambientGlow === 'boolean' ? src.ambientGlow : def.ambientGlow,
    uiFont: sanitizeFontValue(src.uiFont),
    codeFont: sanitizeFontValue(src.codeFont),
    codeLigatures: typeof src.codeLigatures === 'boolean' ? src.codeLigatures : def.codeLigatures,
    wallpaper: {
      enabled: wpSrc.enabled === true && Boolean(scene || active),
      kind: active ? ALLOWED_VIDEO_MIMES.includes(active.mime) ? 'video' : 'image' : 'none',
      file: active?.file || '',
      name: active?.name || '',
      mime: active?.mime || '',
      scene,
      library: [...unique.values()],
      favorites: subset(wpSrc.favorites, gallery),
      recent: subset(wpSrc.recent, gallery).slice(0, 12),
      dim: clampInt(wpSrc.dim, 0, 90, def.wallpaper.dim),
      blur: clampInt(wpSrc.blur, 0, 24, def.wallpaper.blur),
      panelAlpha: clampInt(wpSrc.panelAlpha, 0, 100, def.wallpaper.panelAlpha),
      bubbleAlpha: clampInt(wpSrc.bubbleAlpha, 0, 100, def.wallpaper.bubbleAlpha),
      convOverlay: clampInt(wpSrc.convOverlay, 0, 85, def.wallpaper.convOverlay),
      fit: pickEnum(wpSrc.fit, WALLPAPER_FITS, def.wallpaper.fit),
      position: pickEnum(wpSrc.position, WALLPAPER_POSITIONS, def.wallpaper.position),
      pauseOnBlur: typeof wpSrc.pauseOnBlur === 'boolean' ? wpSrc.pauseOnBlur : def.wallpaper.pauseOnBlur,
    },
    mascot: {
      enabled: typeof msSrc.enabled === 'boolean' ? msSrc.enabled : def.mascot.enabled,
      species,
      customTeam: msSrc.customTeam===true,
      lineup,
      size: pickEnum(msSrc.size, MASCOT_SIZES, def.mascot.size),
      taskReactions: typeof msSrc.taskReactions === 'boolean' ? msSrc.taskReactions : def.mascot.taskReactions,
      group: pickEnum(msSrc.group, ['solo', 'pair', 'quad'], def.mascot.group),
      minis: msSrc.minis === true,
      winter: msSrc.winter === true,
      winterPets: useDefaultWardrobe ? def.mascot.winterPets : winterPets,
      // v0.2.0 stored the outfit and typing snow under a single switch.
      snow: typeof msSrc.snow==='boolean' ? msSrc.snow : msSrc.winter===true,
      habitat: pickEnum(msSrc.habitat, HABITATS, def.mascot.habitat),
      sleepOnIdle: typeof msSrc.sleepOnIdle === 'boolean' ? msSrc.sleepOnIdle : def.mascot.sleepOnIdle,
    },
  };
}
