import { useEffect, useRef, type RefObject } from 'react';
import { call, desktop } from './api';

export function useStartupWindow(ready: boolean, chat: RefObject<HTMLElement | null>) {
  const reported = useRef(false);
  useEffect(() => {
    if (!desktop || !ready || reported.current) return;
    const area = chat.current;
    let frame: number | undefined;
    let timer: number | undefined;
    const observer = new MutationObserver(schedule);

    function reveal() {
      if (frame !== undefined) cancelAnimationFrame(frame);
      window.clearTimeout(timer);
      if (reported.current) return;
      reported.current = true;
      void call('startup_workspace_ready').catch(() => {});
    }

    function schedule() {
      if (area?.querySelector('.markdown-loading')) return;
      observer.disconnect();
      frame = requestAnimationFrame(() => { frame = requestAnimationFrame(reveal); });
      // A hidden WebView can pause animation frames while its DOM is ready.
      timer = window.setTimeout(reveal, 100);
    }

    if (area) observer.observe(area, { childList: true, subtree: true });
    schedule();
    return () => {
      observer.disconnect();
      if (frame !== undefined) cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [ready, chat]);
}
