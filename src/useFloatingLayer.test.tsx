// @vitest-environment happy-dom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useFloatingLayer } from './useFloatingLayer';

let container: HTMLDivElement, root: Root, hostWidth: number;
const observers = new Set<() => void>();
function Fixture() {
  const [open, setOpen] = useState(false);
  const layer = useFloatingLayer(open, () => setOpen(false), { focusFirst: true });
  return <div className="workspace"><div className="composer-menu-anchor" ref={layer.root} onKeyDown={layer.navigate}>
    <button onClick={() => setOpen(value => !value)}>打开</button>
    {open ? <div className="composer-popover" role="menu"><button role="menuitem">第一项</button><button role="menuitem">最后一项</button></div> : null}
  </div></div>;
}
beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  hostWidth = 360;
  observers.clear();
  vi.stubGlobal('ResizeObserver', class { callback: () => void; constructor(callback: () => void) { this.callback = callback; observers.add(callback); } observe() {} disconnect() { observers.delete(this.callback); } });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains('workspace')) return new DOMRect(400, 0, hostWidth, 800);
    if (this.classList.contains('composer-menu-anchor')) return new DOMRect(720, 700, 30, 28);
    if (this.classList.contains('composer-popover')) return new DOMRect(720 + parseFloat(this.style.getPropertyValue('--layer-shift') || '0'), 400, Math.min(400, parseFloat(this.style.maxWidth) || 400), 200);
    return new DOMRect(0, 0, 30, 28);
  });
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('positions and resizes inside its chat column before moving focus', async () => {
  await act(async () => root.render(<Fixture/>));
  const positioned: string[] = [];
  const originalFocus = HTMLElement.prototype.focus;
  const focus = vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function (this: HTMLElement, options) {
    if (this.getAttribute('role') === 'menuitem') positioned.push(this.parentElement!.style.maxWidth);
    originalFocus.call(this, options);
  });
  await act(async () => container.querySelector<HTMLButtonElement>('button')!.click());
  const popup = container.querySelector<HTMLElement>('.composer-popover')!;
  expect(positioned).toEqual(['336px']);
  expect(popup.getBoundingClientRect().left).toBeGreaterThanOrEqual(412);
  expect(popup.getBoundingClientRect().right).toBeLessThanOrEqual(748);
  expect(focus).toHaveBeenCalledWith({ preventScroll: true });
  hostWidth = 280;
  await act(async () => observers.forEach(notify => notify()));
  expect(popup.getBoundingClientRect().right).toBeLessThanOrEqual(668);
  await act(async () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  expect(container.querySelector('[role="menu"]')).toBeNull();
  expect(document.activeElement).toBe(container.querySelector('button'));
});

it('navigates within the menu and restores focus on repeated opens', async () => {
  await act(async () => root.render(<Fixture/>));
  const open = container.querySelector<HTMLButtonElement>('button')!;
  for (let repeat = 0; repeat < 2; repeat++) {
    await act(async () => open.click());
    await act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true })));
    expect(document.activeElement?.textContent).toBe('最后一项');
    await act(async () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect(document.activeElement).toBe(open);
  }
});
