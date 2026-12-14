import { useState, type CSSProperties } from 'react';
import { FoldVertical, Layers, LoaderCircle, X } from 'lucide-react';
import { contextUsage, number, type TokenUsage } from './usage';
import { useFloatingLayer } from './useFloatingLayer';
import type { Session } from './types';
import './context-compaction.css';

export function compactionUnavailable(session: Session | undefined, busy: boolean, configuring: boolean, desktop: boolean) {
  if (busy) return '等当前任务结束后再压缩上下文。';
  if (configuring) return '请等待当前会话配置完成。';
  if (!session?.model) return '先发送一条消息，再压缩上下文。';
  if (!desktop) return '请在桌面版中压缩上下文。';
}

interface CompactionProps {
  usage?: TokenUsage;
  contextWindow?: number;
  running: boolean;
  unavailable?: string;
  compact: () => void;
}

function ContextUsageDetails({ usage, contextWindow }: Pick<CompactionProps, 'usage' | 'contextWindow'>) {
  const { used, window: capacity, percent, rawPercent, estimated } = contextUsage(usage, contextWindow);
  if (used == null) return null;
  const label = estimated ? '估算已用' : '已用';
  const percentage = percent === 0 && used > 0 ? '<1' : percent;
  return <div className="context-figures">
    {rawPercent != null && <div className={`context-dial${percent != null && percent >= 85 ? ' is-high' : ''}`}
      role="meter" aria-label="上下文用量" aria-valuemin={0} aria-valuemax={100}
      aria-valuenow={rawPercent} aria-valuetext={`${label} ${percentage}%`}
      style={{ '--dial-fill': `${rawPercent}%` } as CSSProperties}>
      <strong>{percentage}<span>%</span></strong>
      <small>{label}</small>
    </div>}
    <div className="context-counts">
      <div><b>{number(used)}</b>{capacity != null ? <> / {number(capacity)}</> : ' Token'}</div>
      <small>{capacity != null ? `${estimated ? '预计剩余' : '剩余'} ${number(Math.max(0, capacity - used))} Token` : `${label} · 上下文上限未知`}</small>
    </div>
  </div>;
}

export function ContextCompaction({ usage, contextWindow, running, unavailable, compact }: CompactionProps) {
  const [open, setOpen] = useState(false);
  const layer = useFloatingLayer(open, () => setOpen(false));
  const Icon = running ? LoaderCircle : FoldVertical;
  return <div className="context-action" ref={layer.root}>
    <button type="button" className="context-action-trigger" aria-label={running ? '正在压缩上下文' : '压缩上下文'}
      aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? layer.id : undefined} onClick={() => setOpen(value => !value)}>
      <Icon size={14} className={running ? 'spin' : undefined} aria-hidden="true"/>
      {running ? '压缩中' : '压缩'}
    </button>
    {open && <section id={layer.id} className="usage-popover context-compaction-panel" role="dialog" aria-label="压缩上下文">
      <header>
        <Layers size={17} aria-hidden="true"/><strong>压缩上下文</strong>
        <button type="button" className="icon-button" aria-label="关闭压缩面板" onClick={() => layer.dismiss(true)}><X size={15}/></button>
      </header>
      <ContextUsageDetails usage={usage} contextWindow={contextWindow}/>
      <p>{running ? '正在整理对话，完成后可以继续聊天。' : unavailable || <>压缩后，模型会根据摘要继续对话。<br/>聊天记录和未发送的草稿都会保留。</>}</p>
      <footer>
        <button type="button" className="quiet-button" onClick={() => layer.dismiss(true)}>{running || unavailable ? '关闭' : '取消'}</button>
        <button type="button" className="primary-button" disabled={running || !!unavailable}
          onClick={() => { layer.dismiss(true); compact(); }}>
          <Icon size={16} className={running ? 'spin' : undefined} aria-hidden="true"/>{running ? '压缩中…' : '开始压缩'}
        </button>
      </footer>
    </section>}
  </div>;
}
