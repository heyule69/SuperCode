import { useEffect, useRef, useState } from 'react';
import { ChevronDown, CircleAlert, CircleCheck, CircleHelp, Globe, Monitor, Play, RefreshCw, X } from 'lucide-react';
import { SettingsFeedback } from './SettingsFeedback';
import { listen } from '@tauri-apps/api/event';
import { call, desktop } from './api';
import { automationDownload, automationKinds, automationWorking, mergeAutomationProgress, type AutomationKind, type AutomationStatus } from './automation';
import { SettingsSwitch } from './SettingsPage';
import './automation.css';

const initial: AutomationStatus[] = automationKinds.map(kind => ({ kind, phase: 'notInstalled', message: '尚未安装', installation: null, received: null, total: null, enabled: false }));
export default function AutomationSettings({ busy }: { busy: boolean }) {
  const [items, setItems] = useState(initial);
  const [loading, setLoading] = useState(desktop);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [proactiveControl, setProactiveControl] = useState(false);
  const [policyReady, setPolicyReady] = useState(false);
  const [savingPolicy, setSavingPolicy] = useState(false);
  const [policyMessage, setPolicyMessage] = useState('');
  const policyLock = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    if (!desktop) return;
    let disposed = false;
    void call<{ allowProactiveControl: boolean }>('get_automation_policy').then(policy => {
      if (!disposed) { setProactiveControl(policy.allowProactiveControl); setPolicyReady(true); }
    }).catch(error => { if (!disposed) setError(String(error)); });
    return () => { disposed = true; };
  }, []);
  useEffect(() => {
    mounted.current = true;
    if (!desktop) return () => { mounted.current = false; };
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void (async () => {
      try {
        const stop = await listen<AutomationStatus>('automation-progress', e => {
          if (!disposed) setItems(items => mergeAutomationProgress(items, e.payload));
        });
        if (disposed) { stop(); return; }
        unlisten = stop;
        const items = await call<AutomationStatus[]>('list_automation');
        if (!disposed) setItems(items);
      } catch (e) { if (!disposed) setError(String(e)); }
      finally { if (!disposed) setLoading(false); }
    })();
    return () => { disposed = true; mounted.current = false; unlisten?.(); };
  }, []);
  async function action(command: string, kind: AutomationKind, args: Record<string, unknown> = {}) {
    setWorking(true); setError('');
    try { const result = await call<AutomationStatus[]>(command, { kind, ...args }); if (mounted.current) setItems(result); }
    catch (e) {
      if (mounted.current) setError(String(e));
      try { const result = await call<AutomationStatus[]>('list_automation'); if (mounted.current) setItems(result); } catch { /* Keep the error and previous state. */ }
    } finally { if (mounted.current) setWorking(false); }
  }
  async function savePolicy(allowProactiveControl: boolean) {
    if (policyLock.current) return;
    policyLock.current = true; setSavingPolicy(true); setError(''); setPolicyMessage('');
    try {
      const policy = await call<{ allowProactiveControl: boolean }>('set_automation_policy', { allowProactiveControl });
      if (mounted.current) { setProactiveControl(policy.allowProactiveControl); setPolicyMessage('已保存，下一次任务生效'); }
    } catch (error) { if (mounted.current) setError(String(error)); }
    finally { policyLock.current = false; if (mounted.current) setSavingPolicy(false); }
  }
  const locked = busy || working || loading || items.some(item => automationWorking(item.phase));
  return <div className="client-settings-page automation-page">
    <div className="settings-page-heading"><h2>自动化工具</h2></div>
    <SettingsFeedback error={error} notice={policyMessage} clear={() => { setError(''); setPolicyMessage(''); }}/>
    {!desktop ? <p className="automation-notice">在 SuperCode 桌面端测试和配置工具。</p> : busy ? <p className="automation-notice">任务结束后可以测试或更改工具。</p> : null}
    <div className="automation-list" aria-busy={loading}>
      {items.map(item => {
        const browser = item.kind === 'browser';
        const name = browser ? '浏览器自动化' : '电脑自动化';
        const testLabel = browser ? '测试浏览器' : '测试电脑操作';
        const running = automationWorking(item.phase);
        const failed = item.phase === 'failed' || item.phase === 'missing';
        const ready = item.phase === 'ready' && !!item.installation;
        const passed = ready && !!item.installation?.testedAt;
        const size = automationDownload(item);
        const result = loading ? '正在检查…' : running ? item.phase === 'testing' ? '测试中' : item.message : ready ? passed ? '测试通过' : '未测试' : failed ? item.phase === 'missing' ? '工具不可用' : '测试失败' : !desktop ? '桌面版可用' : item.message;
        return <section className="automation-tool" key={item.kind} aria-label={name}>
          <span className="automation-icon" aria-hidden="true">{browser ? <Globe size={19}/> : <Monitor size={19}/>}</span>
          <div className="automation-title">
            <h3>{name}</h3>
            <p className={`automation-result${failed ? ' failed' : passed ? ' passed' : ''}`} role="status" title={passed ? item.installation?.summary : undefined}>
              {running ? <RefreshCw size={12} className="spin" aria-hidden="true"/> : failed ? <CircleAlert size={12} aria-hidden="true"/> : passed ? <CircleCheck size={12} aria-hidden="true"/> : null}
              <span>{result}</span>{running && size ? <small>{size}</small> : null}
            </p>
            {failed ? <p className="automation-error-detail">{item.message}</p> : null}
            {running && item.total && item.received != null ? <progress aria-label={`${name}进度`} max={item.total} value={item.received}/> : null}
          </div>
          <div className="automation-actions">
            {running ? <button type="button" className="quiet-button" aria-label={`取消${testLabel}`} onClick={() => void call('cancel_automation', { kind: item.kind }).catch(e => setError(String(e)))}><X size={14}/>取消</button>
              : <button type="button" className="quiet-button" aria-label={testLabel} disabled={locked || !desktop || !item.installation} onClick={() => void action('test_automation', item.kind)}><Play size={14}/>测试</button>}
            <SettingsSwitch label={`启用${name}`} checked={item.enabled} disabled={locked || !desktop || !ready} change={enabled => void action('set_automation_enabled', item.kind, { enabled })}/>
          </div>
        </section>;
      })}
    </div>
    <section className="automation-policy" aria-label="控制偏好">
      <div className="automation-policy-row">
        <div><h3>允许 Agent 主动控制</h3><p>{proactiveControl ? 'Agent 可按任务需要发起控制。' : '仅按你的明确要求操作。'}</p></div>
        <SettingsSwitch label="允许 Agent 主动控制" checked={proactiveControl} disabled={!desktop || !policyReady || savingPolicy} change={value => void savePolicy(value)}/>
      </div>
      <details className="automation-help">
        <summary><CircleHelp size={14}/>使用说明<ChevronDown size={13}/></summary>
        <dl>
          <dt>浏览器</dt><dd>按 <kbd>Esc</kbd> 或直接操作网页即可接管。</dd>
          <dt>电脑</dt><dd>控制时显示屏幕提示。按 <kbd>Esc</kbd> 停止，需要确认时返回聊天。</dd>
          <dt>授权</dt><dd>控制授权仅限当前任务。主动控制设置从下一次任务生效。</dd>
        </dl>
      </details>
    </section>
  </div>;
}
