import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { themeBaseColors } from './themeColors';

const bootstrap = readFileSync(new URL('../public/theme-init.js', import.meta.url), 'utf8');
const entryPages = ['../index.html', '../tray.html', '../linkage-preview.html'].map(path => readFileSync(new URL(path, import.meta.url), 'utf8'));
const palettes = readFileSync(new URL('./themes.css', import.meta.url), 'utf8');
const nativeWindow = JSON.parse(readFileSync(new URL('../src-tauri/tauri.conf.json', import.meta.url), 'utf8')).app.windows[0];
function initializeRoot(preferences, saved, dark = false, throws = false) {
  const colors = {};
  const root = { dataset: {}, colors, style: { setProperty: (key, value) => { colors[key] = value; } } };
  runInNewContext(bootstrap, { document: { documentElement: root }, window: { matchMedia: () => ({ matches: dark }) },
    localStorage: { getItem: (key) => { if (throws) throw new Error('Storage unavailable'); return key === 'supercode.preferences' ? preferences : saved; } },
  });
  return root;
}
const initialize = (...args) => initializeRoot(...args).dataset.theme;
describe('theme before the first React frame', () => {
  it('restores explicit and legacy palettes before the app loads', () => {
    for (const theme of ['light', 'dark', 'graphite', 'sand']) {
      expect(initialize(JSON.stringify({ theme }), 'light', true)).toBe(theme);
      expect(initialize(null, theme)).toBe(theme);
    }
    for (const html of entryPages) {
      expect(html).toContain('src="/theme-init.js"');
      expect(html.indexOf('src="/theme-init.js"')).toBeLessThan(html.indexOf('<body>'));
      expect(html).not.toMatch(/<script[^>]*theme-init[^>]*(?:defer|async|type="module")/);
    }
  });
  it('resolves system colors and remains usable with invalid or unavailable storage', () => {
    expect(initialize('{"theme":"system"}', null, true)).toBe('dark');
    expect(initialize('{"theme":"system"}', null, false)).toBe('light');
    expect(initialize(null, null, false)).toBe('dark');
    expect(initialize('{"theme":"invalid"}', null)).toBe('dark');
    expect(initialize('broken JSON', 'light')).toBe('dark');
    expect(initialize(null, null, false, true)).toBe('dark');
  });
  it('uses the same early backing colors as the full stylesheet', () => {
    for (const theme of ['dark', 'graphite', 'sand']) {
      const color = themeBaseColors[theme].background.toLowerCase();
      for (const html of entryPages) {
        expect(html).toMatch(/<html[^>]+data-theme="dark"/);
        expect(html).toContain(`html[data-theme=${theme}] { background:var(--bg,${color});`);
      }
      const palette = palettes.split(`:root[data-theme=${theme}]`)[1]?.split('}')[0];
      expect(palette).toContain(`--bg:${color};`);
    }
    expect(nativeWindow).toMatchObject({ theme: 'Dark', backgroundColor: themeBaseColors.dark.background.toLowerCase() });
  });
  it('restores validated custom colors for the effective palette before React paints', () => {
    const saved = JSON.stringify({ theme:'system', themeColors:{ light:{ background:'#fff',foreground:'#123',accent:'#06c' }, dark:{ background:'#102030',foreground:'#eee',accent:'red; background:url(x)' } } });
    expect(initializeRoot(saved, null, false).colors).toEqual({ '--bg':'#FFFFFF','--text':'#112233','--accent':'#0066CC' });
    expect(initializeRoot(saved, null, true).colors).toEqual({ '--bg':'#102030','--text':'#EEEEEE' });
    expect(initializeRoot('{"themeColors":{"light":{"background":42}}}', null).colors).toEqual({});
  });
});
