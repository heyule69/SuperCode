import { useEffect, useRef, useState } from 'react';
import { Eye, EyeOff, KeyRound, LoaderCircle } from 'lucide-react';

// A saved key is represented by a placeholder until it is explicitly revealed.
export function CredentialInput({ saved, value, onChange, id, disabled, revision = 0, loadSavedKey, placeholder }: {
  saved: boolean; value: string; onChange: (value: string) => void; id: string;
  disabled?: boolean; revision?: number; loadSavedKey?: () => Promise<string>; placeholder?: string;
}) {
  const [draftVisible, setDraftVisible] = useState(false);
  const [reveal, setReveal] = useState<{ phase: 'loading' | 'error' } | { phase: 'visible'; key: string } | null>(null);
  const request = useRef<symbol | null>(null);
  useEffect(() => {
    setDraftVisible(false);
    setReveal(null);
    return () => { request.current = null; };
  }, [saved, revision]);
  useEffect(() => {
    if (disabled) { request.current = null; setReveal(null); setDraftVisible(false); }
  }, [disabled]);

  const usingSaved = saved && value === '';
  const visible = !disabled && (usingSaved ? reveal?.phase === 'visible' : draftVisible);
  const loading = reveal?.phase === 'loading';
  const error = reveal?.phase === 'error';

  async function toggleVisibility() {
    if (!usingSaved) { setDraftVisible(current => !current); return; }
    if (visible || loading) { request.current = null; setReveal(null); return; }
    if (!loadSavedKey) return;
    const attempt = Symbol();
    request.current = attempt;
    setReveal({ phase: 'loading' });
    try {
      const key = await loadSavedKey();
      if (request.current === attempt) setReveal(key ? { phase: 'visible', key } : { phase: 'error' });
    } catch {
      if (request.current === attempt) setReveal({ phase: 'error' });
    }
  }
  const visibilityLabel = loading ? '取消读取 API Key' : visible ? '隐藏 API Key' : '显示 API Key';
  return <div className="credential-field">
    <div className="input-shell credential-input">
      <KeyRound size={15} aria-hidden="true"/>
      <input id={id} type={visible ? 'text' : 'password'} autoComplete="new-password" spellCheck={false} disabled={disabled}
        value={usingSaved && visible && reveal?.phase === 'visible' ? reveal.key : value}
        aria-label="API Key" aria-describedby={error ? `${id}-error` : undefined}
        title={saved ? '输入新 Key 并保存，留空保留原 Key' : undefined}
        placeholder={placeholder ?? (usingSaved ? '•'.repeat(32) : 'API Key')} onChange={e => {
          if (usingSaved) {
            request.current = null;
            setReveal(null);
            setDraftVisible(visible);
          }
          onChange(e.target.value);
        }}/>
      {!usingSaved || loadSavedKey ? <button type="button" className="icon-button" aria-label={visibilityLabel} title={visibilityLabel} aria-pressed={visible}
        disabled={disabled} onClick={() => void toggleVisibility()}>{loading ? <LoaderCircle size={15} className="spin" aria-hidden="true"/> : visible ? <EyeOff size={15} aria-hidden="true"/> : <Eye size={15} aria-hidden="true"/>}</button> : null}
    </div>
    {error ? <p id={`${id}-error`} className="credential-error" role="alert">无法读取已保存的 API Key，可以重试或直接输入新 Key。</p> : null}
  </div>;
}
