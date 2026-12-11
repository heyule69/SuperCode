import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { LoaderCircle, X } from 'lucide-react';
import './attachments.css';

export function ImageViewer({ source, path, name, error, close }: {
  source?: string;
  path?: string;
  name: string;
  error?: string;
  close: () => void;
}) {
  const panel = useRef<HTMLElement>(null);
  const dismiss = useRef<HTMLButtonElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const closeRef = useRef(close);
  closeRef.current = close;
  const [dimensions, setDimensions] = useState<{ width: number; height: number }>();
  const [originalSize, setOriginalSize] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    dismiss.current?.focus({ preventScroll: true });
    window.dispatchEvent(new Event('supercode-media-overlay'));
    const handle = (event: KeyboardEvent) => {
      if (document.querySelector('.resource-context-menu')) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        closeRef.current();
      } else if (event.key === 'Tab') {
        const targets = panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled),[tabindex="0"]');
        if (!targets?.length) return;
        const first = targets[0], last = targets[targets.length - 1];
        const focused = document.activeElement;
        if (!panel.current?.contains(focused) || (event.shiftKey ? focused === first : focused === last)) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus({ preventScroll: true });
        }
      }
    };
    document.addEventListener('keydown', handle, true);
    return () => {
      document.removeEventListener('keydown', handle, true);
      window.dispatchEvent(new Event('supercode-media-overlay'));
    };
  }, []);

  return createPortal(<div className="image-preview-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) close(); }}>
    <section ref={panel} className="image-preview" role="dialog" aria-modal="true" aria-label={`图片预览 ${name}`} data-media-source={path} tabIndex={-1}>
      <header>
        <div className="image-preview-title">
          <span title={name}>{name}</span>
          {dimensions ? <small>{dimensions.width} × {dimensions.height} 像素</small> : null}
        </div>
        <div className="image-preview-actions">
          {dimensions && !failed ? <button type="button" className="quiet-button" onClick={() => {
            setOriginalSize(value => !value);
            viewport.current?.scrollTo({ top: 0, left: 0, behavior: 'instant' });
          }}>{originalSize ? '适应窗口' : '原始大小'}</button> : null}
          <button ref={dismiss} type="button" className="icon-button" aria-label="关闭图片预览" onClick={close}><X size={20}/></button>
        </div>
      </header>
      <div ref={viewport} className={`image-preview-content${originalSize ? ' is-original' : ''}`}
        role={originalSize ? 'region' : undefined} aria-label={originalSize ? '原图滚动区域' : undefined} tabIndex={originalSize ? 0 : undefined}>
        <div className="image-preview-stage">
          {error || failed ? <p role="alert">{error || '原图无法显示'}</p> : source
            ? <img src={source} alt={name} referrerPolicy="no-referrer" onLoad={event => {
                const { naturalWidth: width, naturalHeight: height } = event.currentTarget;
                setDimensions({ width, height });
              }} onError={() => { setFailed(true); setDimensions(undefined); }}/>
            : <span role="status"><LoaderCircle size={18} className="spin"/>正在打开图片…</span>}
        </div>
      </div>
    </section>
  </div>, document.body);
}
