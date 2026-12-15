/* Renderer coordinator · Codex Prism · GPL-3.0-only · 2026-12-14 */
import { createDefaultConfig, normalizeConfig, SCENES, HABITATS, MAX_LIBRARY, SPECTRUM, MAX_IMAGE_BYTES, MAX_VIDEO_BYTES, DISK_VIDEO_THRESHOLD } from './schema.mjs';
import { defaultLook, captureLook, restoreLook, decodeLook, encodeLook } from './profiles.mjs';
import './runtime/code-effects.css';
import './runtime/chat-effects.css';
import { spectrumMedia, gallery, videoStorage } from './media.js';
import videoPreview from './spectrum/preview.jpg?url';
import twilight from '../src/wallpapers/twilight.svg?url';
import tide from '../src/wallpapers/tide.svg?url';
import './runtime/theme-styles.css';
import './runtime/task-feedback.css';

// SuperCode adaptation, 2026-12-14. Local ES module replacing the CDP bridge.
// GPL-3.0-only. See NOTICE and THIRD_PARTY_NOTICES.md.
export function mountPrism(hostPrefs, savePrefs, closeDock) {
const catalogs = { scenes: SCENES.filter(key => key !== 'local'), habitats: HABITATS, maxLibrary: MAX_LIBRARY, spectrum: SPECTRUM, videoPreview };
const win = window, doc = document, de = doc.documentElement;
let config, disposed = false, dock, effects, mascot, caret, paper, colors;
/* PRISM_MODULES */
let thumbs = Object.create(null);
const lifetime = new AbortController();
const reducedQuery = win.matchMedia('(prefers-reduced-motion: reduce)');
// Reading MediaQueryList.matches during animation frames can consume a
// pending Chromium change before dispatch. Only the change event updates it.
let reducedMotion = reducedQuery.matches;
const listen = (target, event, fn, options = {}) =>
  target?.addEventListener(event, fn, { ...options, signal: lifetime.signal });
const setAttr = (el, name, val) => {
  if (val == null) el.removeAttribute(name);
  else if (el.getAttribute(name) !== String(val)) el.setAttribute(name, String(val));
};
const mode = () => config.themeMode === 'auto' ? (['light', 'sand'].includes(de.dataset.theme) ? 'light' : 'dark') : config.themeMode;
const palette = () => mode() === 'dark' ? config.darkPalette : config.lightPreset;
const spectrum = () => config.accent !== 'follow' ? config.accent :
  ['warm', 'alabaster'].includes(palette()) ? 'warm' : 'default';
const motion = () => config.enabled && !reducedMotion && hostPrefs.animations ? config.motionLevel : 'off';
const moving = () => ['smooth', 'ultra'].includes(motion());
const text = (zh, en) => (config.language === 'auto' ? de.lang || navigator.language : config.language).startsWith('zh') ? zh : en;
const composerSel = '[data-composer-surface-variant]';
const titlebarSel = '.desktop-titlebar';
const layoutSel = '.workspace, .sidebar, .right-pane';
const editorSel = composerSel + ' :is(.ProseMirror, [contenteditable="true"], textarea)';
const styleVar = (name, value) => de.style.setProperty('--codex-prism-' + name, value);


function settings(prefs) {
  const cfg = normalizeConfig(prefs.prism);
  cfg.liquidGlass = prefs.glassEnabled;
  if (cfg.themeMode !== 'auto' && prefs.theme !== cfg.themeMode) cfg.themeMode = 'auto';
  if (prefs.animations && cfg.motionLevel === 'off') cfg.motionLevel = 'smooth';
  if (!prefs.animations) cfg.motionLevel = 'off';
  cfg.mascot.enabled = prefs.petEnabled;
  const wp = cfg.wallpaper;
  if (prefs.wallpaperScene === 'spectrum') Object.assign(wp, SPECTRUM, { kind: 'video', scene: '', enabled: true });
  else if (prefs.wallpaperScene !== 'gallery') {
    const scene = prefs.wallpaperScene === 'plain' ? '' : prefs.wallpaperScene;
    Object.assign(wp, { scene, enabled: !!scene, file: '', mime: '', name: '', kind: 'none' });
  }
  return cfg;
}
function persist(extra) {
  const wp = config.wallpaper;
  const wallpaperScene = !wp.enabled ? 'plain' : wp.scene || (wp.file === SPECTRUM.file ? 'spectrum' : 'gallery');
  hostPrefs = { ...hostPrefs, prism: config, wallpaperScene, glassEnabled: config.liquidGlass,
    petEnabled: config.mascot.enabled, ...extra };
  savePrefs(hostPrefs);
}
function patchConfig(patch, save = true) {
  config = normalizeConfig({ ...config, ...patch,
    wallpaper: { ...config.wallpaper, ...patch.wallpaper },
    mascot: { ...config.mascot, ...patch.mascot },
  });
  if (save) {
    const next = {};
    if (patch.themeMode && patch.themeMode !== 'auto') next.theme = patch.themeMode;
    if (patch.motionLevel) next.animations = patch.motionLevel !== 'off';
    persist(next);
  }
  applyAll(save);
}
const preferences = {
  reset() {
    const {library, favorites, recent} = config.wallpaper;
    config = createDefaultConfig();
    Object.assign(config.wallpaper, { library, favorites, recent });
    persist({ animations: true, drawerEnabled: false });
    closeDock();
    applyAll();
  }
};

let activeKey = '', revision = 0, libraryKey = '';
function loadMedia() {
  const wp = config.wallpaper;
  const files = wp.library.map(entry => entry.file);
  const list = files.join('/');
  if (libraryKey !== list) {
    libraryKey = list;
    thumbs = Object.create(null);
    if (files.length) gallery('readonly', (_, previews) => {
      const requests = files.map(file => previews.get(file));
      return () => Object.fromEntries(files.map((file, index) => [file, requests[index].result]));
    }).then(result => {
      if (disposed || list !== libraryKey) return;
      thumbs = result;
      dock.synced(false);
    }).catch(error => reportMedia(error));
  }
  const file = config.enabled && wp.enabled && !wp.scene ? wp.file : '';
  const key = file === SPECTRUM.file ? file + config.smartVideo : file;
  if (key === activeKey) return;
  activeKey = key;
  const token = ++revision;
  paper.setMediaBlob(null, '', config);
  if (!key) return;
  const media = file === SPECTRUM.file ? spectrumMedia(config.smartVideo) :
    videoStorage.contains(file) ? videoStorage.read(file) : gallery('readonly', store => {
      const request = store.get(file);
      return () => ({ blob: request.result });
    });
  media.then(({blob, index, low}) => {
    if (disposed || token !== revision) return;
    if (!blob) throw new Error('本机图库中没有这份文件');
    paper.setMediaBlob(blob, wp.mime, config, index, low);
    colors.apply(paper.media);
    dock.synced(true);
  }).catch(error => {
    if (token === revision) reportMedia(error, file === SPECTRUM.file ? 'spectrum' : 'failed');
  });
}
function reportMedia(error, reason = 'failed') {
  if (disposed) return;
  console.error('Prism media', error);
  dock.mediaError(reason);
}
async function importMedia(file) {
  if (config.wallpaper.library.length >= MAX_LIBRARY) throw new Error('full');
  const {thumb, mime, kind} = await paper.validateMediaFile(file);
  const large = kind === 'video' && file.size > DISK_VIDEO_THRESHOLD;
  const id = crypto.randomUUID();
  const key = large ? 'video-' + id + (mime === 'video/mp4' ? '.mp4' : '.webm') : id;
  const item = { file: key, name: file.name, mime, kind };
  const preview = 'data:image/jpeg;base64,' + thumb;
  if (large) await videoStorage.add(key, file, preview);
  else await gallery('readwrite', (files, previews) => {
    files.add(file, key);
    previews.add(preview, key);
  });
  if (disposed) return;
  const wp = config.wallpaper;
  patchConfig({enabled: true, wallpaper: { ...item, enabled: true, scene: '',
    library: [item, ...wp.library], recent: [item.file, ...wp.recent] }});
}
async function removeMedia(file) {
  try {
    if (videoStorage.contains(file)) await videoStorage.remove(file);
    await gallery('readwrite', (files, previews) => { files.delete(file); previews.delete(file); });
    if (disposed) return;
    const wp = config.wallpaper;
    patchConfig({wallpaper: {
      library: wp.library.filter(item => item.file !== file),
      ...(file === wp.file && { file: '', enabled: !!wp.scene }),
    }});
  } catch (error) { reportMedia(error); }
}

function applyAll(refreshDock = true) {
  if (disposed) return;
  const on = config.enabled;
  const attrs = {
    'code-gradient': config.codeGradient && config.gradientStrength ? '1' : null,
    'code-glow': config.codeGlow && config.glowStrength ? '1' : null,
    'session-ring': config.sessionRing && moving() ? '1' : null,
    'stream-cursor': config.streamCursor && moving() ? '1' : null,
    enabled: +on, palette: config.darkPalette, 'light-preset': config.lightPreset,
    theme: mode(), skin: palette(), accent: config.accent, motion: motion(),
    'perf-mode': config.performanceMode ? 'performance' : null,
    'reduce-codex-motion': config.reduceCodexMotion ? '1' : null,
    'dot-background':config.dotBackground?'1':null,
    'title-style':config.immersiveTitle?config.titleStyle:null,
    corners: config.cornerStyle, bubble: config.bubbleStyle, glow: +(config.ambientGlow && config.intensity > 0),
    ligatures: +config.codeLigatures, 'ui-font': +(config.uiFont !== 'default'),
    'code-font': +(config.codeFont !== 'default'),
  };
  for (const [k, v] of Object.entries(attrs)) setAttr(de, 'data-codex-prism-' + k, on || k === 'enabled' ? v : null);
  if (config.accent !== 'follow') styleVar('accent-color', config.accent === 'custom' ?
    config.customAccent : nativeAccents[config.accent][mode() === 'light' ? 1 : 0]);
  styleVar('gradient-strength', config.gradientStrength + '%');
  styleVar('glow-strength', config.glowStrength + '%');
  styleVar('ui-font', config.uiFont);
  styleVar('code-font', config.codeFont);
  styleVar('intensity', config.intensity / 100);
  styleVar('spring', moving() ? springLinear(motion() === 'ultra' ? 'default' : 'snappy').easing : 'ease-out');
  paper.apply(config);
  loadMedia();
  colors.apply(paper.media);
  caret.apply();
  effects.apply();
  if (refreshDock) dock.apply();
}

function dispose() {
  if (disposed) return;
  disposed = true;
  lifetime.abort();
  for (const object of [dock, effects, mascot, caret, colors, paper]) {
    try { object?.destroy(); } catch (error) { console.warn('Prism cleanup', error.name); }
  }

  // The host may preserve cloned, inactive pages across route transitions.
  for (const el of doc.querySelectorAll('[data-codex-prism-prism-box], [data-codex-prism-prism-mirror], [data-cp-stage-parent]')) {
    for (const attr of ['data-codex-prism-prism-box','data-codex-prism-prism-mirror','data-cp-stage-parent']) el.removeAttribute(attr);
  }
  for (const name of de?.getAttributeNames() || []) if (name.startsWith('data-codex-prism-')) de.removeAttribute(name);
  for (const name of Array.from(de.style)) if (name.startsWith('--codex-prism-')) de.style.removeProperty(name);

}

function sync(next) {
  if (disposed || hostPrefs === next) return;
  hostPrefs = next;
  config = settings(next);
  applyAll();
}
config = settings(hostPrefs);
paper = mountWallpaperEngine({doc, win});
colors = mountWallpaperColors();
caret = mountSmoothCaret();
mascot = mountMascotCompanion();
effects = mountConversation();
dock = mountPrismDock();
const theme = new MutationObserver(() => applyAll());
theme.observe(de, {attributes:true, attributeFilter:['data-theme','lang']});
lifetime.signal.addEventListener('abort', () => theme.disconnect());
listen(reducedQuery, 'change', event => {
  reducedMotion = event.matches;
  applyAll();
});
listen(win, 'supercode:wallpaper', () => applyAll());
listen(win, 'storage', e => { if (e.key === 'supercode.wallpaper.image') applyAll(); });
applyAll();
return {sync, open: dock.open, dispose};
}
