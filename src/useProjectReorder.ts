import { useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import { reorderedProjectIds, type SidebarGroup } from './sidebarState';

type Drop = { id: string; after: boolean };

export function useProjectReorder(groups: SidebarGroup[], disabled: boolean, save: (order: string[]) => void) {
  const pointer = useRef<{ id: number; y: number; active: boolean } | null>(null);
  const keyboardButton = useRef<HTMLButtonElement | null>(null);
  const suppressClick = useRef(false);
  const [dragging, setDragging] = useState('');
  const [drop, setDrop] = useState<Drop | null>(null);

  // Moving a focused row can blur it when React reinserts its DOM node.
  useLayoutEffect(() => {
    const button = keyboardButton.current;
    if (disabled || !button) return;
    keyboardButton.current = null;
    if (document.activeElement === document.body) button.focus();
    if (document.activeElement === button) button.scrollIntoView({ block: 'nearest' });
  });

  function cancel() {
    pointer.current = null;
    setDragging('');
    setDrop(null);
  }

  function targetAt(e: PointerEvent<HTMLButtonElement>, source: string, group: SidebarGroup): Drop | null {
    const row = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('.project-group');
    const id = row?.dataset.projectId;
    const bounds = row?.querySelector('.project-heading')?.getBoundingClientRect();
    if (!id || !bounds || source === id) return null;
    const after = e.clientY >= bounds.top + bounds.height / 2;
    const target = group.projects.findIndex(p => p.id === id);
    if (target < 0 || group.projects[target + (after ? 1 : -1)]?.id === source) return null;
    return { id, after };
  }

  function move(source: string, target: Drop | null) {
    if (disabled || !target) return;
    const ids = reorderedProjectIds(groups, source, target.id, target.after);
    if (ids) save(ids);
  }

  function handle(id: string, group: SidebarGroup, activate: () => void) {
    return {
      'aria-keyshortcuts': 'Alt+ArrowUp Alt+ArrowDown',
      onPointerDown(e: PointerEvent<HTMLButtonElement>) {
        if (e.button !== 0 || !e.isPrimary) return;
        suppressClick.current = false;
        if (disabled || group.projects.length < 2) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        pointer.current = { id: e.pointerId, y: e.clientY, active: false };
      },
      onPointerMove(e: PointerEvent<HTMLButtonElement>) {
        const drag = pointer.current;
        if (!drag || drag.id !== e.pointerId || disabled) return;
        if (!drag.active && Math.abs(e.clientY - drag.y) < 5) return;
        drag.active = true;
        suppressClick.current = true;
        setDragging(id);
        const viewport = e.currentTarget.closest<HTMLElement>('.sidebar-navigation')!;
        const bounds = viewport.getBoundingClientRect();
        if (e.clientY < bounds.top + 24) viewport.scrollTop -= 14;
        else if (e.clientY > bounds.bottom - 24) viewport.scrollTop += 14;
        const target = targetAt(e, id, group);
        setDrop(old => old?.id === target?.id && old?.after === target?.after ? old : target);
      },
      onPointerUp(e: PointerEvent<HTMLButtonElement>) {
        if (pointer.current?.id !== e.pointerId) return;
        if (pointer.current.active) move(id, targetAt(e, id, group));
        cancel();
      },
      onPointerCancel: cancel,
      onLostPointerCapture: cancel,
      onClick(e: MouseEvent<HTMLButtonElement>) {
        if (e.detail === 0 || (!suppressClick.current && e.detail === 1)) activate();
      },
      onKeyDown(e: KeyboardEvent<HTMLButtonElement>) {
        if (e.key === 'Escape') { cancel(); return; }
        if (!e.altKey || !['ArrowUp', 'ArrowDown'].includes(e.key)) return;
        e.preventDefault();
        e.stopPropagation();
        const after = e.key === 'ArrowDown';
        const next = group.projects[group.projects.findIndex(p => p.id === id) + (after ? 1 : -1)];
        if (next && !disabled) {
          keyboardButton.current = e.currentTarget;
          move(id, { id: next.id, after });
        }
      },
    };
  }

  return { dragging, drop, handle };
}
