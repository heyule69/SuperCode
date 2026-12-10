import { useState } from 'react';
import { ArrowLeft, LoaderCircle, RefreshCw } from 'lucide-react';
import { ProviderIcon } from './AgentIcon';
import { call, desktop } from './api';
import { CopyButton } from './CopyButton';

export function GooglePlanAccount({ agent, current, onStatus, back, updated }: {
  agent: string;
  current: boolean;
  onStatus: (loggedIn: boolean) => void;
  back: () => void;
  updated: () => Promise<void>;
}) {
  const openCode = agent === 'opencode';
  const name = openCode ? 'OpenCode' : 'Pi';
  const command = openCode ? 'opencode auth login google-ai-plan' : 'pi auth login google-ai-ultra';
  const [loggedIn, setLoggedIn] = useState<boolean>();
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  async function run(action: () => Promise<void>) {
    setWorking(true);
    setError('');
    try { await action(); }
    catch (error) { setError(String(error)); }
    finally { setWorking(false); }
  }
  async function check() {
    const rows = await call<{ agent: string; loggedIn: boolean; error?: string }[]>('list_provider_accounts', { agent, force: true });
    const row = rows.find(row => row.agent === agent);
    setLoggedIn(!!row?.loggedIn);
    onStatus(!!row?.loggedIn);
    if (row?.error) throw new Error(row.error);
  }
  return <div className="official-accounts">
    <div className="provider-editor-heading"><button className="quiet-button" disabled={working} onClick={back}><ArrowLeft size={15}/>所有连接</button></div>
    <div className="official-account-heading"><span className="provider-mark"><ProviderIcon provider="google"/></span><div>
      <h3>Google AI Ultra</h3><p>使用本机 {name} 的 Google AI Ultra 登录。</p>
    </div></div>
    <div className="official-account-add">
      <p>在终端运行以下命令，并在浏览器完成 {name} 的 Google 登录。{openCode ? '需要支持 Google AI Ultra 的 OpenCode 2。' : '需要支持 Google AI Ultra 的 Pi。'}</p>
      <div><code>{command}</code><CopyButton text={command} label="复制登录命令" iconOnly/></div>
      <div>
        <button className="quiet-button" disabled={!desktop || working} onClick={() => void run(check)}>{working ? <LoaderCircle size={15} className="spin"/> : <RefreshCw size={15}/>}检查本机登录</button>
        <button className="primary-button" disabled={!desktop || working || !loggedIn || current} onClick={() => void run(async () => {
          await call('use_official_account', { agent, accountId: null });
          await updated();
        })}>{current ? '新聊天默认' : '设为新聊天默认'}</button>
      </div>
    </div>
    {error ? <p className="cc-error" role="alert">{error}</p> : null}
    {loggedIn !== undefined ? <p className="official-account-note" role="status">{loggedIn ? 'Google AI Ultra 已连接，可在模型菜单选择套餐模型。' : `未检测到 ${name} 的 Google AI Ultra 登录。请检查 CLI 版本和登录状态。`}</p> : null}
  </div>;
}
