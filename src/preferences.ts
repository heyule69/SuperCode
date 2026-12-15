import { compatiblePermission } from './permissions';
import { applyThemeColors, defaultColorTheme, effectiveColorTheme, normalizeThemeColors, type ThemeColorPreferences } from './themeColors';
export type Theme = 'light' | 'dark' | 'graphite' | 'sand' | 'system';
export const wallpaperScenes = { plain: '纯色', spectrum: '光谱', twilight: '暮山', tide: '潮汐', local: '本地图片', gallery: '壁纸图库', aurora: '极光湾', ember: '晚霞', moon: '月海', mist: '雾岚', dune: '暖沙', lagoon: '碧湖' } as const;
export interface Preferences {
  typographyVersion?: number;
  theme: Theme; uiFont: string; codeFont: string; uiSize: number; chatSize: number;
  themeColors?: ThemeColorPreferences;
  glassEnabled: boolean; wallpaperScene: keyof typeof wallpaperScenes;
  drawerEnabled: boolean; petEnabled: boolean;
  prism?: Record<string, unknown>;
  appearancePresets?: { name: string; look: Record<string, unknown> }[];
  animations: boolean; notifyComplete: boolean; notifyError: boolean; notifyApproval: boolean; sound: boolean;
  notificationsEnabled: boolean; notificationMode: 'unseen' | 'background' | 'always'; notificationDetails: boolean;
  enterSend: boolean; autoTranslateReplies: boolean; defaultAgent: string; defaultPermission: string;
}
export const systemFont = '-apple-system-body, ui-sans-serif, -apple-system, system-ui, "Segoe UI", Helvetica, "Microsoft YaHei", Arial, sans-serif, "Apple Color Emoji", "Segoe UI Emoji"';
export const defaults: Preferences = {
  typographyVersion: 2, theme: defaultColorTheme, uiFont: 'system', codeFont: 'Consolas', uiSize: 13, chatSize: 14,
  glassEnabled: true, wallpaperScene: 'plain', drawerEnabled: false, petEnabled: false,
  animations: true, notifyComplete: true, notifyError: true, notifyApproval: true, sound: false, notificationsEnabled: true, notificationMode: 'unseen', notificationDetails: false, enterSend: true, autoTranslateReplies: true, defaultAgent: 'claude', defaultPermission: 'ask'
};
export function loadPreferences(): Preferences {
  try {
    const raw = JSON.parse(localStorage.getItem('supercode.preferences') ?? '{}');
    const prefs = { ...defaults, theme: localStorage.getItem('supercode.theme') as Theme ?? defaults.theme, ...raw };
    // Upgrade the previous system default once; keep customized typography intact.
    if (raw.typographyVersion === 1 && prefs.uiFont === 'system' && raw.uiSize === 14 && raw.chatSize === 16) {
      prefs.uiSize = defaults.uiSize; prefs.chatSize = defaults.chatSize;
    }
    prefs.typographyVersion = defaults.typographyVersion;
    if (raw.themeColors != null) prefs.themeColors = normalizeThemeColors(raw.themeColors);
    if (!['light', 'dark', 'graphite', 'sand', 'system'].includes(prefs.theme)) prefs.theme = defaults.theme;
    prefs.defaultPermission = compatiblePermission(prefs.defaultPermission, prefs.defaultAgent);
    if (typeof prefs.wallpaperScene !== 'string' || !Object.hasOwn(wallpaperScenes, prefs.wallpaperScene)) prefs.wallpaperScene = defaults.wallpaperScene;
    for (const key of ['animations', 'glassEnabled', 'drawerEnabled', 'petEnabled', 'autoTranslateReplies', 'notificationsEnabled', 'notificationDetails', 'notifyComplete', 'notifyError', 'notifyApproval', 'sound'] as const) {
      if (typeof prefs[key] !== 'boolean') prefs[key] = defaults[key];
    }
    if (!['unseen', 'background', 'always'].includes(prefs.notificationMode)) prefs.notificationMode = defaults.notificationMode;
    return prefs;
  } catch { return { ...defaults }; }
}
export function applyPreferences(p: Preferences) {
  const root = document.documentElement;
  const theme = effectiveColorTheme(p.theme, window.matchMedia('(prefers-color-scheme: dark)').matches);
  root.dataset.theme = theme;
  applyThemeColors(root, theme, p.themeColors);
  root.dataset.motion = p.animations ? 'on' : 'off';
  root.style.setProperty('--ui-font', p.uiFont === 'system' ? systemFont : `"${p.uiFont}", "Microsoft YaHei", sans-serif`);
  root.style.setProperty('--code-font', `"${p.codeFont}", Consolas, monospace`);
  root.style.setProperty('--ui-size', `${p.uiSize}px`); root.style.setProperty('--chat-size', `${p.chatSize}px`);
  localStorage.setItem('supercode.preferences', JSON.stringify(p)); localStorage.setItem('supercode.theme', p.theme);
}
