import { createContext, useContext } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

export const SettingsFeedbackHost = createContext<HTMLElement | null>(null);

export function SettingsFeedback({ error, notice, clear, inline = false }: { error?: string; notice?: string; clear: () => void; inline?: boolean }) {
  const host = useContext(SettingsFeedbackHost);
  if (!error && !notice) return null;
  const content = <div className={`settings-feedback${error ? ' is-error' : ''}`} role={error ? 'alert' : 'status'}>
    <span>{error || notice}</span><button type="button" className="icon-button" aria-label="关闭设置提示" onClick={clear}><X size={16}/></button>
  </div>;
  return host && !inline ? createPortal(content, host) : content;
}
