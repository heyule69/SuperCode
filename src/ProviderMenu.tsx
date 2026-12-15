import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, Check, ChevronDown, Download, ExternalLink, Info, Link2, PanelTop, Plus, RefreshCw } from 'lucide-react';
import { ProviderIcon } from './AgentIcon';
import { call, desktop } from './api';
import { magpieGatewayText, useMagpieGateway } from './useMagpieGateway';

export function ProviderMenu({ label, triggerContent, iconOnly, busy, children }: { label: string; triggerContent: ReactNode; iconOnly?: boolean; busy: boolean; children: (close: (focus?: boolean) => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null), menu = useRef<HTMLDivElement>(null);
  function close(focus = false) { setOpen(false); if (focus) trigger.current?.focus({ preventScroll: true }); }
  useEffect(() => { if (busy) setOpen(false); }, [busy]);
  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => { if (!menu.current?.contains(e.target as Node) && !trigger.current?.contains(e.target as Node)) close(); };
    document.addEventListener('pointerdown', outside); document.addEventListener('focusin', outside);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('focusin', outside); };
  }, [open]);
  useLayoutEffect(() => {
    if (!open) return;
    const host = trigger.current?.closest<HTMLElement>('.provider-settings');
    function position() {
      const popup = menu.current, button = trigger.current?.getBoundingClientRect(), boundary = host?.getBoundingClientRect();
      if (!popup || !button) return;
      const left = Math.max(12, boundary?.left ?? 12), right = Math.min(innerWidth - 12, boundary?.right ?? innerWidth - 12);
      popup.style.maxWidth = `${Math.max(0, right - left)}px`;
      const rect = popup.getBoundingClientRect(), below = innerHeight - button.bottom - 20, above = button.top - 20;
      popup.style.maxHeight = `${Math.max(0, Math.max(below, above))}px`;
      const height = popup.getBoundingClientRect().height;
      popup.style.left = `${Math.max(left, Math.min(button.right - rect.width, right - rect.width))}px`;
      popup.style.top = `${below >= height || below >= above ? button.bottom + 8 : Math.max(12, button.top - height - 8)}px`;
      popup.style.visibility = 'visible';
    }
    position();
    (menu.current?.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)') ?? menu.current)?.focus({ preventScroll: true });
    window.addEventListener('resize', position); document.addEventListener('scroll', position, true);
    const observer = new ResizeObserver(position); if (host) observer.observe(host); if (menu.current) observer.observe(menu.current);
    return () => { window.removeEventListener('resize', position); document.removeEventListener('scroll', position, true); observer.disconnect(); };
  }, [open]);
  function navigate(e: KeyboardEvent) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); return; }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    const items = [...menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)') ?? []];
    const index = items.indexOf(document.activeElement as HTMLElement);
    const next = items[e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : (index + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length];
    next?.focus({ preventScroll: true });
    const area = menu.current?.getBoundingClientRect(), item = next?.getBoundingClientRect();
    if (menu.current && area && item) {
      if (item.top < area.top) menu.current.scrollTop -= area.top - item.top;
      else if (item.bottom > area.bottom) menu.current.scrollTop += item.bottom - area.bottom;
    }
  }
  return <>
    <button type="button" ref={trigger} className={iconOnly ? 'icon-button' : 'quiet-button'} aria-label={label} aria-expanded={open} aria-haspopup="menu" aria-controls={open ? id : undefined} disabled={busy} onClick={() => setOpen(value => !value)}>{triggerContent}</button>
    {open ? createPortal(
      <div id={id} ref={menu} className={`provider-popover${iconOnly ? ' provider-action-menu' : ''}`} role="menu" tabIndex={-1} aria-label={label} style={{ visibility: 'hidden' }} onKeyDown={navigate}>
        {children(close)}
      </div>, document.body) : null}
  </>;
}

const downloadUrl = 'https://github.com/yetone/magpie-releases/releases/latest';
type MagpieConnections = { total: number; missing: string[]; models: number };
type ToolProps = {
  magpie: MagpieConnections; busy: boolean; checking: boolean;
  run: (action: () => Promise<void>) => Promise<unknown>; use: () => Promise<void>;
  refresh: () => Promise<void>; importConnections: () => void;
};
export function ProviderToolsMenu(props: ToolProps) {
  return <ProviderMenu label="连接工具" triggerContent={<>连接工具<ChevronDown size={13}/></>} busy={props.busy}>
    {close => <ToolItems {...props} close={() => close(true)}/>}
  </ProviderMenu>;
}

function ToolItems({ magpie, checking, run, use, refresh, importConnections, close }: ToolProps & { close: () => void }) {
  const [showMagpie, setShowMagpie] = useState(false);
  const first = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { first.current?.focus({ preventScroll: true }); }, [showMagpie]);
  return showMagpie ? <>
    <button ref={first} role="menuitem" onClick={() => setShowMagpie(false)}><ArrowLeft size={14}/>连接工具</button>
    <MagpieActions magpie={magpie} run={run} use={use} close={close}/>
  </> : <>
    <button ref={first} role="menuitem" onClick={() => setShowMagpie(true)}><Link2 size={14}/>{magpie.missing.length === magpie.total ? '为所有工具接入 Magpie' : '管理 Magpie 连接'}</button>
    <button role="menuitem" onClick={() => { close(); importConnections(); }}><Download size={14}/>从 CC Switch 导入</button>
    <hr/>
    <button role="menuitem" disabled={!desktop || checking} onClick={() => { close(); void run(refresh); }}><RefreshCw size={14}/>{checking ? '检查中…' : '刷新官方登录状态'}</button>
  </>;
}

function MagpieActions({ magpie, run, use, close }: { magpie: MagpieConnections; run: (action: () => Promise<void>) => Promise<unknown>; use: () => Promise<void>; close: () => void }) {
  const { total, missing, models } = magpie;
  const configured = total - missing.length;
  const added = configured > 0;
  const complete = missing.length === 0;
  const gateway = useMagpieGateway(added);
  async function action(callback: () => Promise<void>) { close(); await run(callback); }
  return <>
      <div className="magpie-menu-heading">
        <span className="provider-mark"><ProviderIcon provider="magpie"/></span>
        <div>
          <strong>Magpie</strong>
          {added ? <>
            <small>{complete ? '已添加' : `${configured}/${total} 个 Agent 已添加`} · 已保存 {models} 个模型</small>
            <small className="magpie-gateway-status" role="status" data-state={gateway}>{magpieGatewayText(gateway)}</small>
          </> : <small>尚未添加到 SuperCode</small>}
        </div>
      </div>
      <a href={downloadUrl} target="_blank" rel="noreferrer" role="menuitem" onClick={e => { if (desktop) { e.preventDefault(); void action(async () => { await call('open_external_link', { url: downloadUrl }); }); } else close(); }}><Download size={16}/><span><strong>下载 Magpie</strong><small>前往官方下载页面</small></span><ExternalLink size={13}/></a>
      <button role="menuitem" disabled={!desktop} onClick={() => void action(async () => { await call('open_magpie'); })}><PanelTop size={18}/><span><strong>打开 Magpie</strong><small>在 Magpie 中管理供应商与账号</small></span><ExternalLink size={14}/></button>
      <button role="menuitem" disabled={!desktop || complete} onClick={() => void action(use)}>
        {complete ? <Check size={18}/> : <Plus size={18}/>}
        <span>
          <strong>{complete ? '已添加到 SuperCode' : added ? '补齐 Magpie 连接' : '使用 Magpie'}</strong>
          <small>{complete ? '供应商与账号配置在 Magpie 中管理' : added
            ? `为 ${missing.join('、')} 添加并设为默认连接`
            : '未连接时尝试打开 Magpie，并同步模型'}</small>
        </span>
      </button>
      <p className="magpie-menu-note"><Info size={12}/>调用模型需要 Magpie 网关运行。关闭窗口后，后台网关可能仍在运行。</p>
  </>;
}
