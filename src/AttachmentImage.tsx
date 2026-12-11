import { useEffect, useRef, useState } from 'react';
import { Image } from 'lucide-react';
import { call, desktop } from './api';
import { ImageViewer } from './ImageViewer';
import type { Attachment } from './attachments';

export function AttachmentImage({ attachment }: { attachment: Pick<Attachment, 'path' | 'name'> }) {
  const target = useRef<HTMLButtonElement>(null);
  const [visible, setVisible] = useState(false);
  const [preview, setPreview] = useState('');
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!target.current) return;
    if (typeof IntersectionObserver === 'undefined') { setVisible(true); return; }
    const observer = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) { setVisible(true); observer.disconnect(); } }, { rootMargin: '160px' });
    observer.observe(target.current); return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!visible) return;
    let cancelled = false; setPreview(''); setFailed(false);
    if (!desktop) { setFailed(true); return; }
    void call<string>('read_image_attachment', { path: attachment.path, full: false }).then(image => { if (!cancelled) setPreview(image); }).catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [attachment.path, visible]);
  return <><button ref={target} type="button" className="attachment-image" aria-label={`查看图片 ${attachment.name}`} title={failed ? `${attachment.name} · 图片不存在或无法预览` : attachment.name} onClick={() => setOpen(true)}>
    {preview ? <img src={preview} alt={attachment.name} decoding="async" onError={() => { setPreview(''); setFailed(true); }}/> : <span className="attachment-image-placeholder"><Image size={20}/><small>{failed ? '无法预览' : '图片'}</small></span>}
  </button>{open ? <ImagePreview key={attachment.path} attachment={attachment} close={() => { setOpen(false); target.current?.focus({ preventScroll: true }); }}/> : null}</>;
}

function ImagePreview({ attachment, close }: { attachment: Pick<Attachment, 'path' | 'name'>; close: () => void }) {
  const [source, setSource] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let cancelled = false;
    void call<string>('read_image_attachment', { path: attachment.path, full: true }).then(image => { if (!cancelled) setSource(image); }).catch(e => { if (!cancelled) setError(String(e)); });
    return () => { cancelled = true; };
  }, [attachment.path]);
  return <ImageViewer source={source} name={attachment.name} error={error} close={close}/>;
}
