// Portable appearance values only. Media bytes, gallery history, app settings
// and the list of saved looks never travel inside a look.
import { createDefaultConfig, normalizeConfig, SPECTRUM } from './schema.mjs';
import { normalizeThemeColors } from '../src/themeColors';

const effects = { codeGradient: true, streamCursor: true, sessionRing: true };
export const builtInLooks = {
  classic: {},
  minimal: { liquidGlass: false, ambientGlow: false, ripple: 'off', bubbleStyle: 'classic', motionLevel: 'reduced' },
  focus: { motionLevel: 'off', smoothCaret: false, taskFlow: false, ripple: 'off', ambientGlow: false, performanceMode: true },
  aurora: { ...effects, themeMode: 'dark', darkPalette: 'tokyo', glassStrength: 45,
    wallpaper: { ...SPECTRUM, enabled: true, dim: 34, blur: 2 } },
  neon: { ...effects, themeMode: 'dark', darkPalette: 'dracula', accent: 'iris', intensity: 94,
    motionLevel: 'ultra', caretTrail: true, typingParticles: true, codeGlow: true, glowStrength: 60, gradientStrength: 94 },
};

export function captureLook(raw, host) {
  const settings = normalizeConfig(raw);
  for (const key of ['language','hiddenTabs','dockWidth','keepOpen','nativeExport']) delete settings[key];
  for (const key of ['library','favorites','recent']) delete settings.wallpaper[key];
  // Keep the local id to reconnect on this device, never include the file name.
  delete settings.wallpaper.name;
  const theme = ['dark','light','system','graphite','sand'].includes(host.theme) ? host.theme : 'dark';
  return {
    settings,
    theme: settings.themeMode === 'auto' ? theme : settings.themeMode,
    themeColors: normalizeThemeColors(host.themeColors),
    uiSize: [12,13,14,15,16].includes(host.uiSize) ? host.uiSize : 13,
    chatSize: [13,14,15,16,18,20].includes(host.chatSize) ? host.chatSize : 14,
  };
}

export function restoreLook(look, current) {
  const { settings, ...host } = captureLook(look.settings, look);
  const wp = current.wallpaper;
  const file = settings.wallpaper.file;
  const local = file && file !== SPECTRUM.file;
  const entry = local && wp.library.find(item => item.file === file);
  if (local && !entry) throw new Error('missing-media');
  const config = normalizeConfig({ ...current, ...settings,
    wallpaper: { ...wp, ...settings.wallpaper, ...entry },
  });
  return { config, host: { ...host, animations: config.motionLevel !== 'off' } };
}

const format = 'supercode-appearance-v1';
export function encodeLook(name, look) {
  return JSON.stringify({ format, name, ...captureLook(look.settings, look) }, null, 2);
}

export function decodeLook(source) {
  if (!source || source.length > 32768) throw new Error('invalid-look');
  const data = JSON.parse(source);
  if (data?.format !== format || typeof data.name !== 'string' || !data.name.trim() ||
      data.name.length > 40 || typeof data.settings?.enabled !== 'boolean' ||
      typeof data.settings.wallpaper?.enabled !== 'boolean' || typeof data.settings.mascot?.enabled !== 'boolean') {
    throw new Error('invalid-look');
  }
  return { name: data.name.trim(), look: captureLook(data.settings, data) };
}

export function defaultLook(key, host) {
  const base = createDefaultConfig();
  return captureLook({ ...base, ...builtInLooks[key] }, host);
}
