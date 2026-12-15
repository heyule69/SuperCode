// @vitest-environment happy-dom
import { act, useLayoutEffect, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import PrismHost from './PrismHost';
import ClientSettings from './ClientSettings';
import { applyPreferences, loadPreferences } from './preferences';

let root: Root, container: HTMLDivElement;
const close = () => {};
function Appearance() {
  const [prefs, setPrefs] = useState(loadPreferences);
  useLayoutEffect(() => applyPreferences(prefs), [prefs]);
  return <div className="desktop-shell"><PrismHost prefs={prefs} setPrefs={setPrefs} tab={null} close={close}/><ClientSettings tab="appearance" prefs={prefs} setPrefs={setPrefs} projectId="" busy={false} addSkill={() => {}}/></div>;
}
beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  localStorage.setItem('supercode.theme', 'light');
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.restoreAllMocks(); localStorage.clear(); document.documentElement.style.cssText = ''; });
async function render() { await act(async () => root.render(<Appearance/>)); }
async function enter(label: string, value: string, commit = true) {
  const input = container.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value); input.dispatchEvent(new Event('input', {bubbles:true})); });
  if (commit) await act(async () => input.dispatchEvent(new FocusEvent('focusout', {bubbles:true})));
  return input;
}
async function theme(name: string) { await act(async () => [...container.querySelectorAll<HTMLButtonElement>('.theme-option')].find(button => button.textContent === name)!.click()); }

it('keeps wallpaper selection independent of the palette and the glass, drawer and pet switches', async () => {
  await render();
  const panel = () => container.querySelector('.appearance-studio > div')!.shadowRoot!;
  const item = (label: string) => panel().querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
  const click = (label: string) => act(async () => item(label).click());
  expect(panel().querySelectorAll('[data-tab]')).toHaveLength(6);
  expect(item('液态玻璃').getAttribute('aria-checked')).toBe('true');
  await click('液态玻璃');
  await click('更多'); await click('外观抽屉');
  await click('伙伴'); await click('像素伙伴');
  // happy-dom does not rasterize the built-in landscape thumbnails. Browser tests cover the rendered artwork.
  const draw = () => {};
  const gradient = () => ({ addColorStop: draw });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    scale: draw, beginPath: draw, closePath: draw, arc: draw, fill: draw, fillRect: draw,
    moveTo: draw, lineTo: draw, quadraticCurveTo: draw, stroke: draw,
    createLinearGradient: gradient, createRadialGradient: gradient,
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/webp;base64,AA==');
  await click('壁纸');
  expect(item('纯色').getAttribute('aria-pressed')).toBe('true');
  await click('潮汐');
  await click('更多');
  await theme('石墨');
  const saved = { glassEnabled: false, drawerEnabled: true, petEnabled: true, wallpaperScene: 'tide', theme: 'graphite' };
  expect(loadPreferences()).toMatchObject(saved);
  await act(async () => root.unmount()); root = createRoot(container); await render();
  await click('更多');
  expect(item('外观抽屉').getAttribute('aria-checked')).toBe('true');
  await click('壁纸');
  expect(item('潮汐').getAttribute('aria-pressed')).toBe('true');
  await click('纯色');
  expect(loadPreferences()).toMatchObject({ ...saved, wallpaperScene: 'plain' });
});

it('saves per-theme colors, restores them on reopen and resets only the chosen field', async () => {
  await render();
  await enter('背景色值', '#09121b'); await enter('强调色值', '#a78bfa');
  expect(document.documentElement.style.getPropertyValue('--bg')).toBe('#09121B');
  expect(loadPreferences().themeColors?.light).toEqual({background:'#09121B',accent:'#A78BFA'});
  await act(async () => root.unmount()); root = createRoot(container); await render();
  expect(container.querySelector<HTMLInputElement>('[aria-label="背景色值"]')!.value).toBe('#09121B');
  await theme('暗黑');
  expect(document.documentElement.style.getPropertyValue('--bg')).toBe('');
  await enter('背景色值', '#101820');
  await theme('白色');
  expect(document.documentElement.style.getPropertyValue('--bg')).toBe('#09121B');
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="重置背景色"]')!.click());
  expect(document.documentElement.style.getPropertyValue('--bg')).toBe('');
  expect(loadPreferences().themeColors).toEqual({light:{accent:'#A78BFA'},dark:{background:'#101820'}});
});

it('allows a complete hex draft and never persists invalid input', async () => {
  await render();
  const input = await enter('强调色值', '#abc', false);
  expect(input.value).toBe('#abc');
  expect(loadPreferences().themeColors).toBeUndefined();
  await enter('强调色值', '#abcdef');
  expect(input.value).toBe('#ABCDEF');
  await enter('强调色值', 'red');
  expect(input.getAttribute('aria-invalid')).toBe('true');
  expect(loadPreferences().themeColors?.light?.accent).toBe('#ABCDEF');
  await act(async () => input.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape',bubbles:true})));
  expect(input.value).toBe('#ABCDEF');
  expect(input.getAttribute('aria-invalid')).toBe('false');
});

it('applies color-picker choices immediately', async () => {
  await render();
  const input = container.querySelector<HTMLInputElement>('[aria-label="选择前景色"]')!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '#123456'); input.dispatchEvent(new Event('input', {bubbles:true})); });
  expect(document.documentElement.style.getPropertyValue('--text')).toBe('#123456');
  expect(loadPreferences().themeColors?.light?.foreground).toBe('#123456');
});
