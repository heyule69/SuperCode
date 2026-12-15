import { useLayoutEffect, useRef } from 'react';

// Walk backwards from the tail, even when the last token is wrapped by
// Markdown or syntax highlighting. Never modify the reply text or selection.
function tail(node: Node): { node: Text; offset: number } | undefined {
  if (node.nodeType === Node.TEXT_NODE) {
    const offset = (node as Text).data.trimEnd().length;
    return offset ? { node: node as Text, offset } : undefined;
  }
  if (node instanceof Element && node.matches('button,svg,.code-block-heading,.reply-translation,.media-list,[aria-hidden=true]')) return;
  for (let n = node.lastChild; n; n = n.previousSibling) {
    const found = tail(n);
    if (found) return found;
  }
}

export function ReplyCursor() {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const cursor = ref.current!;
    const reply = cursor.parentElement!;
    const area = reply.closest('.chat-scroll,.side-chat-scroll');
    const html = document.documentElement;
    let frame = 0;
    function place() {
      frame = 0;
      const hide = () => { cursor.hidden = true; };
      if (document.hidden || !reply.isConnected || !html.hasAttribute('data-codex-prism-stream-cursor')) return hide();
      if (area && area.scrollHeight - area.clientHeight - area.scrollTop > 48) return hide();
      const last = tail(reply);
      if (!last) return hide();
      const range = document.createRange();
      range.setStart(last.node, last.offset);
      range.collapse(true);
      const box = range.getClientRects()[0];
      if (!box?.height) return hide();
      const bounds = reply.getBoundingClientRect();
      const clip = last.node.parentElement?.closest('pre')?.getBoundingClientRect() ?? bounds;
      if (box.right < clip.left || box.right > clip.right + 1 || box.bottom < 0 || box.top > innerHeight) return hide();
      const x = Math.min(bounds.width - 3, box.right - bounds.left + 2);
      const y = box.top - bounds.top;
      cursor.style.height = box.height + 'px';
      cursor.style.transform = 'translate(' + x + 'px,' + y + 'px)';
      cursor.hidden = false;
    }
    function schedule() {
      if (!frame) frame = requestAnimationFrame(place);
    }
    const content = new MutationObserver(schedule);
    const resize = new ResizeObserver(schedule);
    function sync() {
      const active = html.hasAttribute('data-codex-prism-stream-cursor');
      if (active) {
        content.observe(reply, { subtree: true, characterData: true, childList: true });
        resize.observe(reply);
        if (area) resize.observe(area);
        document.addEventListener('scroll', schedule, true);
        document.addEventListener('visibilitychange', schedule);
        schedule();
      } else disconnect();
    }
    function disconnect() {
      cursor.hidden = true;
      content.disconnect();
      resize.disconnect();
      document.removeEventListener('scroll', schedule, true);
      document.removeEventListener('visibilitychange', schedule);
      cancelAnimationFrame(frame);
      frame = 0;
    }
    const settings = new MutationObserver(sync);
    settings.observe(html,{attributes:true, attributeFilter:['data-codex-prism-stream-cursor']});
    sync();
    return () => { settings.disconnect(); disconnect(); };
  }, []);
  return <i className="reply-cursor" aria-hidden="true" ref={ref} hidden/>;
}
