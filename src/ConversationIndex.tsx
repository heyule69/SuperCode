import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Bookmark } from 'lucide-react';
import type { ConversationTurn } from './events';
import { useFloatingLayer } from './useFloatingLayer';
import { scrollToConversationTurn } from './chatScroll';
import { finalReply } from './turnPresentation';

type IndexedTurn = { id: string; question: string; reply: string };
const markerStep = 12;
const maxMarkers = 34;

function previewText(text: string) {
  return text.replace(/!?\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/(^|\n)\s*(?:[-*+] |#{1,6} )/g, '$1')
    .replace(/\s+/g, ' ').trim().slice(0, 220);
}

function replyExcerpt(reply: string) {
  return reply.split(/(\*\*[^*]+\*\*|__[^_]+__|`[^`]+`)/).map((part, index) => {
    if (index % 2 === 0) return part;
    return part.startsWith('`') ? <code key={index}>{part.slice(1, -1)}</code> : <strong key={index}>{part.slice(2, -2)}</strong>;
  });
}

function readBookmarks(key: string) {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    return new Set(Array.isArray(saved) ? saved.filter((id): id is string => typeof id === 'string') : []);
  } catch { return new Set<string>(); }
}

export function indexedTurns(turns: ConversationTurn[], cache?: WeakMap<ConversationTurn, IndexedTurn>) {
  return turns.filter(turn => turn.user).map(turn => {
    const saved = cache?.get(turn);
    if (saved) return saved;
    const finished = turn.run?.data?.status === 'completed' || turn.items.some(item => item.data?.phase === 'final_answer');
    const reply = finished ? finalReply(turn.items).map(item => item.text).join('\n')
      : turn.items.filter(item => item.role === 'assistant' && item.text.trim()).at(-1)?.text ?? '';
    const row = { id: turn.id, question: turn.user!.text.trim() || '附件消息', reply: previewText(reply) };
    cache?.set(turn, row);
    return row;
  });
}

type ScrollViewport = { top: number; height: number; scrollTop: number; scrollHeight: number };

// Keep a readable target size regardless of conversation length, retaining the
// first, last and currently read/previewed turns in the sampled navigation.
export function conversationMarkers(count: number, capacity: number, current = 0) {
  const size = Math.max(2, Math.floor(capacity));
  if (count <= size) return Array.from({ length: count }, (_, index) => index);
  const markers = Array.from({ length: size }, (_, index) => Math.round(index * (count - 1) / (size - 1)));
  if (current > 0 && current < count - 1 && !markers.includes(current)) {
    let nearest = 1;
    for (let index = 2; index < markers.length - 1; index++) if (Math.abs(markers[index] - current) < Math.abs(markers[nearest] - current)) nearest = index;
    if (markers.length > 2) markers[nearest] = current;
  }
  return markers.sort((a, b) => a - b);
}

export function visibleTurnIndex(positions: number[], viewport: ScrollViewport) {
  const first = positions.findIndex(Number.isFinite);
  if (first === -1 || viewport.height <= 0) return -1;
  let last = first;
  positions.forEach((top, index) => { if (Number.isFinite(top)) last = index; });
  // A short final round can remain below the reading point even at the bottom.
  if (viewport.scrollHeight - viewport.scrollTop - viewport.height <= 2 && positions[last] < viewport.top + viewport.height) return last;
  const readingPoint = viewport.top + viewport.height / 2;
  let active = first;
  positions.forEach((top, index) => { if (Number.isFinite(top) && top <= readingPoint) active = index; });
  return active;
}

export function ConversationIndex({ turns, sessionId }: { turns: ConversationTurn[]; sessionId?: string }) {
  const cache = useRef(new WeakMap<ConversationTurn, IndexedTurn>());
  const items = useMemo(() => indexedTurns(turns, cache.current), [turns]);
  const [active, setActive] = useState(items.at(-1)?.id);
  const [preview, setPreview] = useState<number | null>(null);
  const [bounds, setBounds] = useState({ left: 0, top: 0, height: 0, width: 0, viewportTop: 0, viewportBottom: 0 });
  const bookmarkKey = sessionId ? `supercode.conversation-bookmarks.${sessionId}` : '';
  const [bookmarks, setBookmarks] = useState(() => bookmarkKey ? readBookmarks(bookmarkKey) : new Set<string>());
  const card = useRef<HTMLElement>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const requestedFocus = useRef<number | null>(null);
  const layer = useFloatingLayer(preview != null, closePreview, { position: false });
  const navigation = useRef<(() => void) | null>(null);
  const target = preview == null ? undefined : items[preview];
  const signature = items.map(item => item.id).join(':');
  useLayoutEffect(() => {
    setPreview(null);
    const host = layer.root.current?.closest<HTMLElement>('.chat-scroll');
    if (!host || !items.length) return;
    const nodes = new Map([...host.querySelectorAll<HTMLElement>('[data-conversation-turn]')].map(node => [node.dataset.conversationTurn, node]));
    const turnNodes = items.map(item => nodes.get(item.id));
    let frame = 0;
    const update = () => {
      frame = 0;
      const rect = host.getBoundingClientRect();
      if (!rect.height) return;
      const height = Math.min(items.length * markerStep, maxMarkers * markerStep, Math.max(markerStep * 3, rect.height - 32));
      const bounds = { left: rect.left + 8, top: rect.top + (rect.height - height) / 2, height,
        width: Math.max(0, Math.min(304, rect.width - 50)), viewportTop: Math.max(6, rect.top + 6), viewportBottom: Math.min(innerHeight - 6, rect.bottom - 6) };
      setBounds(previous => previous.left === bounds.left && previous.top === bounds.top && previous.height === bounds.height
        && previous.width === bounds.width && previous.viewportTop === bounds.viewportTop && previous.viewportBottom === bounds.viewportBottom ? previous : bounds);
      const index = visibleTurnIndex(turnNodes.map(node => node?.getBoundingClientRect().top ?? Infinity), { top: rect.top, height: host.clientHeight, scrollTop: host.scrollTop, scrollHeight: host.scrollHeight });
      setActive(items[index]?.id);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
    update(); schedule();
    const observer = new ResizeObserver(schedule);
    observer.observe(host);
    const content = layer.root.current?.closest('.messages');
    if (content) observer.observe(content);
    turnNodes.forEach(node => { if (node) observer.observe(node); });
    host.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    return () => { clearTimeout(closeTimer.current); navigation.current?.(); navigation.current = null; observer.disconnect(); host.removeEventListener('scroll', schedule); window.removeEventListener('resize', schedule); if (frame) cancelAnimationFrame(frame); };
  }, [signature]);

  useLayoutEffect(() => {
    if (!card.current || preview == null) return;
    const panel = card.current;
    const marker = layer.root.current?.querySelector<HTMLElement>('nav [aria-expanded=true]');
    if (!marker) return;
    const position = () => {
      const anchor = marker.getBoundingClientRect();
      const height = panel.getBoundingClientRect().height;
      const top = Math.max(bounds.viewportTop, Math.min(anchor.top + (anchor.height - height) / 2, bounds.viewportBottom - height));
      panel.style.top = `${top - bounds.top}px`;
    };
    position();
    if (requestedFocus.current === preview) {
      requestedFocus.current = null;
      marker.focus({ preventScroll: true });
    }
    const observer = new ResizeObserver(position);
    observer.observe(panel);
    return () => observer.disconnect();
  }, [bounds, layer.root, preview, target?.reply]);

  function show(index: number) {
    clearTimeout(closeTimer.current);
    setPreview(index);
  }
  function closePreview() {
    clearTimeout(closeTimer.current);
    requestedFocus.current = null;
    if (card.current?.contains(document.activeElement)) {
      layer.root.current?.querySelector<HTMLElement>('nav [aria-expanded=true]')?.focus({ preventScroll: true });
    }
    setPreview(null);
  }
  function toggleBookmark(id: string) {
    const next = new Set(bookmarks);
    if (next.has(id)) next.delete(id); else next.add(id);
    setBookmarks(next);
    if (bookmarkKey) {
      try {
        if (next.size) localStorage.setItem(bookmarkKey, JSON.stringify([...next]));
        else localStorage.removeItem(bookmarkKey);
      } catch { /* The current chat can still show the bookmark for this window. */ }
    }
  }

  function jump(index: number) {
    const host = layer.root.current?.closest<HTMLElement>('.chat-scroll');
    const node = [...(host?.querySelectorAll<HTMLElement>('[data-conversation-turn]') ?? [])].find(el => el.dataset.conversationTurn === items[index]?.id);
    closePreview();
    navigation.current?.();
    navigation.current = null;
    if (!host || !node) return;
    navigation.current = scrollToConversationTurn(host, node, document.documentElement.dataset.motion === 'off' || window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth');
  }
  if (!items.length) return null;
  const markers = conversationMarkers(items.length, Math.max(3, Math.floor(bounds.height / markerStep)), preview ?? items.findIndex(item => item.id === active));
  const previewMarker = preview == null ? -1 : markers.indexOf(preview);
  const saved = !!target && bookmarks.has(target.id);
  const bookmarkLabel = saved ? '移除轮次书签' : '添加轮次书签';
  return <div ref={layer.root} className="conversation-index" style={{ left: bounds.left, top: bounds.top, height: bounds.height, '--turn-marker-step': `${markerStep}px` } as CSSProperties}
    onMouseEnter={() => clearTimeout(closeTimer.current)}
    onMouseLeave={() => {
      if (!layer.root.current?.querySelector(':focus-visible')) closeTimer.current = setTimeout(() => setPreview(null), 160);
    }}>
    <nav aria-label="对话轮次" onKeyDown={event => {
      if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
      const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-turn-index]');
      if (!button) return;
      event.preventDefault();
      const index = Number(button.dataset.turnIndex);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
        : Math.max(0, Math.min(items.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)));
      const existing = layer.root.current?.querySelector<HTMLButtonElement>(`nav [data-turn-index="${next}"]`);
      if (existing) existing.focus({ preventScroll: true });
      else requestedFocus.current = next;
      show(next);
    }}>{markers.map((index, offset) => {
      const current = active === items[index].id;
      const selected = preview === index;
      const distance = previewMarker < 0 ? -1 : Math.abs(previewMarker - offset);
      return <button key={items[index].id} type="button" tabIndex={(preview == null ? current || !active && offset === 0 : selected) ? 0 : -1}
        data-turn-index={index} data-nearby={distance >= 1 && distance <= 3 ? distance : undefined} data-bookmarked={bookmarks.has(items[index].id) || undefined}
        aria-label={`查看第 ${index + 1} 轮对话`} aria-current={current ? 'true' : undefined} aria-haspopup="dialog" aria-expanded={selected}
        onFocus={() => show(index)} onMouseEnter={() => show(index)} onClick={() => jump(index)}><span aria-hidden="true" /></button>;
    })}</nav>
    {target && bounds.width > 0 ? <section ref={card} className="conversation-peek" role="dialog" aria-label={`第 ${preview! + 1} 轮预览`}
      style={{ width: bounds.width, maxHeight: Math.max(0, bounds.viewportBottom - bounds.viewportTop) }}>
      <div className="conversation-peek-heading">
        <button type="button" className="conversation-peek-title" title={target.question} onClick={() => jump(preview!)}>{target.question}</button>
        <button type="button" className="conversation-peek-bookmark" aria-pressed={saved} aria-label={bookmarkLabel} title={bookmarkLabel} onClick={() => toggleBookmark(target.id)}><Bookmark size={15} aria-hidden="true"/></button>
      </div>
      {target.reply ? <p>{replyExcerpt(target.reply)}</p> : null}
    </section> : null}
  </div>;
}
