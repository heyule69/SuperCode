import { useEffect, useRef, useState } from 'react';
import { Eye, EyeOff, KeyRound } from 'lucide-react';

// The mask is UI state only. It is never a credential and never reaches onChange.
export function CredentialInput({ saved, value, onChange, id, disabled, revision = 0 }: { saved: boolean; value: string; onChange: (value: string) => void; id: string; disabled?: boolean; revision?: number }) {
  const [editing, setEditing] = useState(!saved);
  const [visible, setVisible] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { setEditing(!saved); setVisible(false); }, [saved, revision]);
  const masked = saved && !editing;
  function toggleEditing() {
    setVisible(false);
    if (editing) { onChange(''); setEditing(false); }
    else { setEditing(true); requestAnimationFrame(() => input.current?.focus({ preventScroll: true })); }
  }
  return <div className="input-shell credential-input">
    <KeyRound size={15} aria-hidden="true"/>
    <input ref={input} id={id} type={visible && !masked ? 'text' : 'password'} autoComplete="new-password" spellCheck={false} readOnly={masked} disabled={disabled}
      value={masked ? '•'.repeat(32) : value} aria-label={masked ? 'API Key，已保存' : 'API Key'}
      onChange={e => { if (!masked) onChange(e.target.value); }} placeholder={saved ? '输入新 Key，留空保留原 Key' : 'API Key'}/>
    {!masked ? <button type="button" className="icon-button" aria-label={visible ? '隐藏 API Key' : '显示 API Key'} aria-pressed={visible}
      disabled={disabled} onClick={() => setVisible(value => !value)}>{visible ? <EyeOff size={15}/> : <Eye size={15}/>}</button> : null}
    {saved ? <button type="button" disabled={disabled} onClick={toggleEditing}>{editing ? '取消更换' : '更换'}</button> : null}
  </div>;
}
