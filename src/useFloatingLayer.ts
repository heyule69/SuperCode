import { useEffect, useId, useLayoutEffect, useRef, type KeyboardEvent, type RefObject } from 'react';

export function useFloatingLayer<T extends HTMLElement = HTMLDivElement>(open: boolean, close: () => void, { focusFirst = false, position = true, portal }: { focusFirst?: boolean; position?: boolean; portal?: RefObject<HTMLElement | null> } = {}) {
  const root = useRef<T>(null);
  const id = useId();
  const latestClose = useRef(close); latestClose.current = close;
  const dismiss = (restoreFocus = false) => {
    latestClose.current();
    if (restoreFocus) root.current?.querySelector<HTMLElement>(portal ? '[role="combobox"]' : ':scope > button')?.focus({ preventScroll: true });
  };
  useEffect(() => {
    if (!open) return;
    document.dispatchEvent(new CustomEvent('supercode:layer-open', { detail: id }));
    const outside = (event: Event) => { if (!root.current?.contains(event.target as Node) && !portal?.current?.contains(event.target as Node)) dismiss(); };
    const another = (event: Event) => { if ((event as CustomEvent).detail !== id) dismiss(); };
    const escape = (event: globalThis.KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); dismiss(true); } };
    document.addEventListener('pointerdown', outside); document.addEventListener('focusin', outside);
    document.addEventListener('supercode:layer-open', another); document.addEventListener('keydown', escape, true);
    if (focusFirst) root.current?.querySelector<HTMLElement>('[role^="menuitem"]')?.focus({ preventScroll: true });
    return () => {
      document.removeEventListener('pointerdown', outside); document.removeEventListener('focusin', outside);
      document.removeEventListener('supercode:layer-open', another); document.removeEventListener('keydown', escape, true);
    };
  }, [open, id, focusFirst, portal]);
  useLayoutEffect(() => {
    if (!open || !position) return;
    const popup = root.current?.querySelector<HTMLElement>('.composer-popover,.usage-popover');
    if (!popup) return;
    const update = () => {
      const trigger = root.current?.getBoundingClientRect();
      if (!trigger) return;
      const host = root.current?.closest<HTMLElement>('.workspace,.side-chat,.settings-content,.right-pane');
      const boundary = host?.getBoundingClientRect();
      const left = boundary?.width ? Math.max(12, boundary.left + 12) : 12;
      const right = boundary?.width ? Math.min(window.innerWidth - 12, boundary.right - 12) : window.innerWidth - 12;
      popup.style.maxWidth = `${Math.max(0, right - left)}px`;
      const above = trigger.top - 22, below = window.innerHeight - trigger.bottom - 22;
      const down = above < Math.min(popup.scrollHeight, 280) && below > above;
      popup.style.top = down ? 'calc(100% + 10px)' : 'auto';
      popup.style.bottom = down ? 'auto' : 'calc(100% + 10px)';
      popup.style.setProperty('--layer-height', `${Math.max(80, down ? below : above)}px`);
      popup.style.setProperty('--layer-shift', '0px');
      const bounds = popup.getBoundingClientRect();
      popup.style.setProperty('--layer-shift', `${Math.max(left - bounds.left, Math.min(0, right - bounds.right))}px`);
    };
    update(); const observer = new ResizeObserver(update); observer.observe(popup);
    const host = root.current?.closest<HTMLElement>('.workspace,.side-chat,.settings-content,.right-pane');
    if (host) observer.observe(host);
    window.addEventListener('resize', update);
    return () => { observer.disconnect(); window.removeEventListener('resize', update); };
  }, [open, position]);
  function navigate(event: KeyboardEvent) {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) || (event.target as HTMLElement).matches('input,select,textarea')) return;
    const popup = root.current?.querySelector('.composer-popover,.usage-popover');
    const items = Array.from(popup?.querySelectorAll<HTMLElement>('button[role^="menuitem"]:not(:disabled)') ?? []);
    if (!items.length) return;
    event.preventDefault();
    const current = items.indexOf(document.activeElement as HTMLElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : event.key === 'ArrowDown' ? (current + 1) % items.length : (current <= 0 ? items.length : current) - 1;
    items[next].focus({ preventScroll: true });
    const area = popup!.getBoundingClientRect(), item = items[next].getBoundingClientRect();
    if (item.top < area.top) popup!.scrollTop -= area.top - item.top;
    else if (item.bottom > area.bottom) popup!.scrollTop += item.bottom - area.bottom;
  }
  return { root, id, dismiss, navigate, restoreFocus: () => root.current?.querySelector<HTMLButtonElement>(':scope > button')?.focus({ preventScroll: true }) };
}
