import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { ArrowLeft, ExternalLink, LoaderCircle } from 'lucide-react';
import { ProviderIcon } from './AgentIcon';
import { call, desktop } from './api';
import { SettingsFeedback } from './SettingsFeedback';

const googlePlanTerms = 'https://ai.google.dev/gemini-api/terms#unpaid-services';
const antigravityTerms = 'https://antigravity.google/docs/faq/';
type Status = { phase: 'idle' | 'starting' | 'browser' | 'connected' | 'cancelled' } | { phase: 'failed'; message: string };

export function GooglePlanAccount({ agent, current, connected, setupMessage, onStatus, back, updated }: {
  agent: string;
  current: boolean;
  connected: boolean;
  setupMessage?: string;
  onStatus: (loggedIn: boolean) => void;
  back: () => void;
  updated: () => Promise<void>;
}) {
  const antigravity = agent === 'gemini';
  const name = antigravity ? 'Antigravity CLI' : agent === 'opencode-v2' ? 'OpenCode 2' : 'Pi';
  const service = antigravity ? 'Antigravity CLI' : 'Google AI Ultra';
  const terms = antigravity ? antigravityTerms : googlePlanTerms;
  const [status, setStatus] = useState<Status>({ phase: 'idle' });
  const [working, setWorking] = useState(false);
  const [linkError, setLinkError] = useState('');
  const [attemptId, setAttemptId] = useState<string>();
  const attempt = useRef<string | undefined>(undefined);
  const mounted = useRef(false);
  const notifyConnected = useEffectEvent(() => onStatus(true));
  const pending = status.phase === 'starting' || status.phase === 'browser';
  const loggedIn = connected || status.phase === 'connected';

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (attempt.current) void call('cancel_google_plan_login', { agent, attemptId: attempt.current }).catch(() => {});
    };
  }, [agent]);

  useEffect(() => {
    if (!attemptId) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function poll() {
      try {
        const next = await call<Status>('get_google_plan_login', { agent, attemptId });
        if (disposed) return;
        setStatus(next);
        if (next.phase === 'starting' || next.phase === 'browser') {
          timer = setTimeout(() => void poll(), 700);
        } else {
          attempt.current = undefined;
          setAttemptId(undefined);
          if (next.phase === 'connected') notifyConnected();
        }
      } catch (error) {
        if (disposed) return;
        void call('cancel_google_plan_login', { agent, attemptId }).catch(() => {});
        attempt.current = undefined;
        setAttemptId(undefined);
        setStatus({ phase: 'failed', message: String(error) });
      }
    }
    void poll();
    return () => { disposed = true; clearTimeout(timer); };
  }, [agent, attemptId]);

  async function run(action: () => Promise<void>) {
    setWorking(true);
    try { await action(); }
    catch (error) { if (mounted.current) setStatus({ phase: 'failed', message: String(error) }); }
    finally { if (mounted.current) setWorking(false); }
  }

  async function start() {
    setStatus({ phase: 'starting' });
    const id = await call<string>('start_google_plan_login', { agent });
    if (!mounted.current) {
      await call('cancel_google_plan_login', { agent, attemptId: id });
      return;
    }
    attempt.current = id;
    setAttemptId(id);
  }

  const description = status.phase === 'starting' ? '正在启动 Google 登录…'
    : status.phase === 'browser' ? '请在浏览器完成 Google 登录。授权成功后，这里会自动更新。'
    : status.phase === 'cancelled' ? '已取消登录。'
    : loggedIn ? service + ' 已连接，可在模型菜单选择可用模型。'
    : setupMessage ?? '在浏览器完成 Google 授权。';
  return <div className="official-accounts">
    <div className="provider-editor-heading"><button className="quiet-button" onClick={back}><ArrowLeft size={15}/>所有连接</button></div>
    <div className="official-account-heading"><span className="provider-mark"><ProviderIcon provider="google"/></span><div>
      <h3>{service}</h3><p>{antigravity ? '通过本机 Antigravity CLI 使用 Google 账号的模型和套餐。' : '使用本机 ' + name + ' 的 Google AI Ultra 套餐。'}</p>
    </div></div>
    <div className="official-account-add">
      <p role="status">{description}</p>
      <p className="official-account-note">{antigravity ? '查看 ' : '套餐请求适用 '}<a href={terms} target="_blank" rel="noreferrer" onClick={event => {
        if (!desktop) return;
        event.preventDefault();
        setLinkError('');
        void call('open_external_link', { url: terms }).catch(() => {
          if (mounted.current) setLinkError('无法打开 Google 服务条款。');
        });
      }}>{antigravity ? 'Antigravity 使用说明' : 'Google 免费服务条款'}</a>{antigravity ? '。登录由本机 CLI 完成。' : '，Google 可能通过人工审核使用提示词、代码和回复改进模型。'}</p>
      <div>
        {pending ? <button className="quiet-button" disabled={!attemptId || working} onClick={() => void run(async () => {
          await call('cancel_google_plan_login', { agent, attemptId });
        })}><LoaderCircle size={15} className="spin"/>取消登录</button> : <>
          <button className={loggedIn ? 'quiet-button' : 'primary-button'} disabled={!desktop || working || !!setupMessage} onClick={() => void run(start)}><ExternalLink size={15}/>{loggedIn ? '重新登录 Google' : '使用 Google 登录'}</button>
          {loggedIn ? <button className="primary-button" disabled={!desktop || working || current} onClick={() => void run(async () => {
            await call('use_official_account', { agent, accountId: null });
            await updated();
          })}>{current ? '新聊天默认' : '设为新聊天默认'}</button> : null}
        </>}
      </div>
    </div>
    <SettingsFeedback error={status.phase === 'failed' ? status.message : linkError} clear={() => {
      if (status.phase === 'failed') setStatus({ phase: 'idle' });
      else setLinkError('');
    }}/>
  </div>;
}
