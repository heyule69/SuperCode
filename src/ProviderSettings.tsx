import { SearchField } from './SearchField';
import { SettingsFeedback } from './SettingsFeedback';
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type SetStateAction } from 'react';
import { ArrowLeft, ChevronRight, CircleAlert, CircleCheck, ExternalLink, LoaderCircle, Plus, Trash2, X } from 'lucide-react';
import catalog from '../resources/providers.json';
import { CredentialInput } from './CredentialInput';
import { AgentIcon, ProviderIcon } from './AgentIcon';
import { call, desktop } from './api';
import type { AgentProfile, Provider, ProviderSettings as Config } from './types';
import { connectionIds, mergeVisibleOrder, providerAgents, visibleProviderIds, type ConnectionOrder } from './providerOrder';
import { agentProtocols, usesGoogleBrowserLogin, officialProvider, protocolLabels, providersForAgent } from './providerCapabilities';
import OfficialAccounts from './OfficialAccounts';
import { GooglePlanAccount } from './GooglePlanAccount';
import { ModelPagination, pageModels } from './ModelPagination';
import { connectionSource, ProviderConnections, type ConnectionTest } from './ProviderConnections';
import './providerSettings.css';
import { ProviderToolsMenu } from './ProviderMenu';
import { ClaudeModelMapping } from './ClaudeModelMapping';
import { SelectField } from './SelectField';
const providers = catalog as Provider[];
const CCSwitchSettings = lazy(() => import('./CCSwitchSettings'));
const blank: Config = { id: null, name: '', agent: 'claude', providerId: 'custom', plan: 'anthropic', protocol: 'anthropic', baseUrl: '', model: '', models: [], hasCredential: false };
type AccountStatus = { agent: string; connectionId?: string; loggedIn: boolean; method?: string; plan?: string; setupMessage?: string; error?: string | null };
function ConnectionTestResult({ test, clear }: { test: ConnectionTest; clear: () => void }) {
  const pending = test.phase === 'pending';
  const failed = test.phase === 'failed';
  const Icon = pending ? LoaderCircle : failed ? CircleAlert : CircleCheck;
  return <div className="provider-test-result" data-phase={test.phase}>
    <div className="provider-test-status" role={failed ? 'alert' : 'status'}>
      <Icon size={15} className={pending ? 'spin' : undefined} aria-hidden="true"/>
      <div className="provider-test-text">
        <strong>{pending ? '正在测试连接' : failed ? '连接失败' : test.official ? '官方账号可用' : '连接成功'}</strong>
        {test.phase === 'passed' && !test.official && test.model ? <><code>{test.model}</code><span>已响应（{test.elapsed} ms）</span></> : null}
        {failed ? <span>{test.detail}</span> : null}
      </div>
    </div>
    {!pending ? <button type="button" className="icon-button" aria-label="关闭连接测试结果" onClick={clear}><X size={13}/></button> : null}
  </div>;
}

export default function ProviderSettings({ profiles, officialAgents, order, runningConnections = {}, updated, initialAgent = 'claude' }: { profiles: AgentProfile[]; officialAgents: string[]; order?: ConnectionOrder; runningConnections?: Record<string, string[]>; updated: (resetAgent?: string, preferMagpie?: boolean) => Promise<void>; initialAgent?: string }) {
  const [adding, setAdding] = useState(false);
  const [managingAccounts, setManagingAccounts] = useState(false);
  const [importing, setImporting] = useState(false);
  const [agentTab, setAgentTab] = useState(initialAgent);
  const [mappingProfile, setMappingProfile] = useState<AgentProfile | null>(null);
  useEffect(() => { setMappingProfile(null); }, [agentTab, adding, importing, managingAccounts]);
  const page = useRef<HTMLDivElement>(null);
  const [config, setConfigValue] = useState<Config | null>(null);
  const [connectionTest, setConnectionTest] = useState<ConnectionTest | null>(null);
  const [search, setSearch] = useState('');
  const [modelSearch, setModelSearch] = useState('');
  const [modelPageIndex, setModelPageIndex] = useState(0);
  const [connectionSearch, setConnectionSearch] = useState('');
  const [newModel, setNewModel] = useState('');
  const [working, setWorking] = useState(false);
  const [credentialRevision, setCredentialRevision] = useState(0);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [deleteId, setDeleteId] = useState('');
  const [account, setAccount] = useState<Record<string, Omit<AccountStatus, 'agent'>>>({});
  const [accountsChecking, setAccountsChecking] = useState(desktop);
  useEffect(() => {
    if (!desktop) return;
    let disposed = false;
    void call<AccountStatus[]>('list_provider_accounts', { force: false }).then(rows => {
      if (!disposed) { setAccount(previous => ({ ...Object.fromEntries(rows.map(row => [row.connectionId ?? row.agent, row])), ...previous })); const errors = rows.filter(row => row.error).map(row => row.error); if (errors.length) setError(errors.join('；')); }
    }).catch(e => { if (!disposed) setError(String(e)); }).finally(() => { if (!disposed) setAccountsChecking(false); });
    return () => { disposed = true; };
  }, []);
  useEffect(() => {
    if (!desktop || importing || managingAccounts || !usesGoogleBrowserLogin(agentTab)) return;
    let disposed = false;
    void call<AccountStatus[]>('list_provider_accounts', { agent: agentTab, force: false }).then(rows => {
      const row = rows.find(row => row.agent === agentTab);
      if (!disposed && row) setAccount(previous => ({ ...previous, [agentTab]: row }));
    }).catch(() => {});
    return () => { disposed = true; };
  }, [agentTab, importing, managingAccounts]);
  async function refreshAccounts() {
    setAccountsChecking(true);
    try {
      const rows = await call<AccountStatus[]>('list_provider_accounts', { force: true, ...(usesGoogleBrowserLogin(agentTab) ? { agent: agentTab } : {}) });
      setAccount(previous => ({ ...(usesGoogleBrowserLogin(agentTab) ? previous : {}), ...Object.fromEntries(rows.map(row => [row.connectionId ?? row.agent, row])) }));
      const failed = rows.filter(row => row.error);
      if (failed.length) throw new Error(failed.map(row => row.error).join('；'));
    } finally { setAccountsChecking(false); }
  }
  const connectionBusy = !!config?.id && !!runningConnections[config.agent]?.includes(config.id);
  const filteredModels = useMemo(() => config?.models.filter(model => model.toLowerCase().includes(modelSearch.toLowerCase())) ?? [], [config?.models, modelSearch]);
  const modelPage = pageModels(filteredModels, modelPageIndex);
  const editingProfile = profiles.find(p => p.agent === agentTab && p.id === config?.id);
  const editing = !!config;
  useLayoutEffect(() => {
    const body = page.current?.closest('.settings-body');
    if (body) body.scrollTop = 0;
  }, [agentTab, editing, adding, importing, managingAccounts, mappingProfile]);
  const provider = providersForAgent(providers, config?.agent ?? agentTab).find(p => p.id === config?.providerId);
  const selectedPreset = provider?.presets.find(p => p.id === config?.plan);
  const planOptions = provider?.presets.map(preset => ({ value: preset.id, label: preset.name })) ?? [];
  if (config && !selectedPreset) planOptions.push({ value: config.plan, label: '导入的配置' });
  const supportedProtocols = config ? agentProtocols[config.agent] : [];
  const protocolOptions = supportedProtocols.map(protocol => ({ value: protocol, label: protocolLabels[protocol] }));
  if (config && !supportedProtocols.includes(config.protocol)) protocolOptions.push({ value: config.protocol, label: `${protocolLabels[config.protocol]}（已有连接）` });
  const completeIds = connectionIds(agentTab, profiles, officialAgents, order);
  const loggedInAgents = Object.keys(account).filter(id => account[id].loggedIn);
  const ids = visibleProviderIds(agentTab, profiles, loggedInAgents, order);
  const active = !!config?.id && completeIds[0] === config.id;
  const managedMagpie = profiles.filter(p => p.providerId === 'magpie' && p.source === 'magpie');
  const missingMagpie = providerAgents.filter(agent => !managedMagpie.some(p => p.agent === agent.id));
  const magpieCount = managedMagpie.find(p => p.agent === agentTab)?.models?.length ?? managedMagpie[0]?.models?.length ?? 0;
  const magpieBusy = managedMagpie.some(p => runningConnections[p.agent]?.includes(p.id));
  const agentName = providerAgents.find(a => a.id === agentTab)?.name;
  const canDelete = (id: string) => profiles.some(p => p.id === id && p.agent === agentTab && !p.officialAccount && p.providerId !== 'magpie') && !runningConnections[agentTab]?.includes(id);
  const official = officialProvider(agentTab);
  const pickerProviders = providersForAgent(providers, agentTab).filter(p => p.id !== 'magpie').map(p => {
    const name = p.id === 'openai' ? 'OpenAI API' : p.id === 'anthropic' ? 'Anthropic API' : p.name;
    const plans = p.presets.map(preset => preset.name).join(' ');
    const access = p.category === '自定义' ? '兼容 API' : p.category === '本地' ? p.presets.some(preset => preset.id.startsWith('cloud')) ? '本地 / 云端 API' : '本地 API' : /M Plan/.test(plans) ? 'M Plan / API' : /Token Plan/.test(plans) ? 'Token Plan / API' : /Coding Plan/.test(plans) ? 'Coding Plan / API' : /Beta/.test(plans) ? 'API · Beta' : '标准 API';
    const subtitle = `${p.category} · ${access}`;
    return { p, name, subtitle };
  }).filter(({ p, name, subtitle }) => `${p.name} ${name} ${subtitle} ${p.presets.map(preset => preset.name).join(' ')}`.toLowerCase().includes(search.trim().toLowerCase()));
  async function reorder(next: string[]) {
    if (!desktop || working || next.every((id, i) => id === ids[i]) && next[0] === completeIds[0]) return;
    await run(async () => {
      await call('reorder_provider_connections', { agent: agentTab, ids: mergeVisibleOrder(next, completeIds) });
      await updated(); setMessage('顺序已保存 · 第一项为新聊天默认');
    });
  }
  function startAdding() {
    setAdding(true); setManagingAccounts(false); setImporting(false); setConfig(null); setSearch(''); setError(''); setMessage('');
  }
  function startImport() {
    setImporting(true); setManagingAccounts(false); setConfig(null); setAdding(false); setError(''); setMessage('');
  }
  function openConnection(id: string, profile?: AgentProfile) {
    void run(async () => {
      if (profile?.providerId === 'magpie') {
        await call('open_magpie');
      } else if (id === '@official' || profile?.officialAccount) {
        setManagingAccounts(true);
      } else if (profile) {
        const value = await call<Config>('get_provider_profile', { id });
        setModelSearch(''); setModelPageIndex(0); setNewModel(''); setDeleteId('');
        setConfig(value.model && !value.models.includes(value.model) ? { ...value, models: [value.model, ...value.models] } : value);
      }
    });
  }
  function accountControls(agent: string) {
    return <button className="quiet-button" disabled={working} onClick={() => { setAgentTab(agent); setManagingAccounts(true); setConfig(null); }}>管理官方账号</button>;
  }
  async function run(action: () => Promise<void>) {
    setWorking(true); setMessage(''); setError(''); setConnectionTest(null);
    try { await action(); return true; } catch (e) { setError(String(e)); return false; } finally { setWorking(false); }
  }
  function setConfig(next: SetStateAction<Config | null>) {
    setConnectionTest(null);
    setConfigValue(next);
  }
  function choose(p: Provider, presetId = p.presets[0].id) {
    const preset = p.presets.find(p => p.id === presetId)!;
    setConfig({ ...blank, providerId: p.id, plan: preset.id, name: p.id === 'custom' ? '自定义连接' : `${p.name} · ${preset.name}`, protocol: preset.protocol, agent: agentTab, baseUrl: preset.baseUrl, model: preset.models[0] ?? '', models: preset.models });
    setAdding(false); setDeleteId(''); setModelSearch(''); setModelPageIndex(0); setNewModel(''); setError(''); setMessage('');
  }
  async function fetchModels() {
    if (!config) return;
    const models = await call<string[]>('fetch_provider_models_for_settings', { settings: { ...config, apiKey: config.apiKey?.trim() || null } });
    setConfig(current => {
      if (!current) return null;
      const ids = [...new Set([...(current.model.trim() ? [current.model] : []), ...models])];
      return { ...current, model: current.model.trim() || models[0] || '', models: current.providerId === 'magpie' ? ids : ids.slice(0, 200) };
    });
    setModelPageIndex(0); setModelSearch('');
    setMessage(`已获取 ${models.length} 个模型，保存后生效`);
  }
  async function save(activate = false, announce = true) {
    if (!config) return;
    if (connectionBusy) throw new Error('此连接正被任务使用，请等待任务完成或停止后再修改。');
    const saved = await call<AgentProfile>('save_provider_profile', { settings: { ...config, apiKey: config.apiKey?.trim() || null }, activate });
    setConfigValue(c => c ? { ...c, id: saved.id, apiKey: '', hasCredential: saved.hasCredential, credentialError: undefined } : null);
    setCredentialRevision(revision => revision + 1);
    await updated(activate || saved.current ? saved.agent : undefined);
    if (announce) {
      setConfig(null); setConnectionSearch(''); setDeleteId('');
      setMessage(activate ? '已保存并设为新聊天默认' : '已保存');
    }
    return saved.id;
  }
  function testConnection(profile?: AgentProfile) {
    const target = profile?.id ?? null;
    void run(async () => {
      setConnectionTest({ target, phase: 'pending' });
      try {
        const id = profile ? profile.id : await save(false, false);
        if (!id) { setConnectionTest(null); return; }
        const start = performance.now();
        const result = await call<{ model: string }>('test_provider_connection', { id });
        setConnectionTest({ target, phase: 'passed', model: result.model, elapsed: Math.round(performance.now() - start), official: !profile && !!config?.official });
      } catch (e) {
        setConnectionTest({ target, phase: 'failed', detail: e instanceof Error ? e.message : String(e) });
      }
    });
  }
  async function deleteConnections(ids: string[]) {
    if (!ids.length || ids.some(id => !canDelete(id))) throw new Error('所选连接正在使用或已变更，请重新选择。');
    await call('delete_provider_profiles', { agent: agentTab, ids });
    setDeleteId('');
    if (config?.id && ids.includes(config.id)) setConfig(null);
    await updated(); setMessage(`已删除 ${ids.length} 个连接`);
  }
  async function useMagpie() {
    const result = await call<{ models: number; added: number }>('use_magpie');
    setAdding(false); setManagingAccounts(false); setImporting(false); setConfig(null); setConnectionSearch('');
    // Only the initial setup should switch existing model preferences to Magpie.
    const firstAdd = missingMagpie.length === providerAgents.length;
    await updated(agentTab, firstAdd);
    setMessage(firstAdd ? `已添加 Magpie，${result.models} 个模型已出现在模型选择中。` : `已补齐 Magpie 连接，新增 ${result.added} 个，原有连接保持不变。`);
  }
  async function removeMagpie(profile: AgentProfile) {
    if (profile.source === 'magpie') await call('remove_magpie');
    else await call('delete_provider_profiles', { agent: profile.agent, ids: [profile.id] });
    await updated();
    setMessage('已移除 Magpie 连接，Magpie 继续运行，聊天记录保留。');
  }
  function closeAccounts() { setManagingAccounts(false); setAdding(false); }
  const accountView = usesGoogleBrowserLogin(agentTab)
    ? <GooglePlanAccount key={agentTab} agent={agentTab} current={completeIds[0] === '@official'} connected={!!account[agentTab]?.loggedIn} setupMessage={account[agentTab]?.setupMessage} back={closeAccounts}
        onStatus={loggedIn => setAccount(previous => ({ ...previous, [agentTab]: { loggedIn } }))}
        updated={() => updated(agentTab)}/>
    : <OfficialAccounts agent={agentTab} runningConnections={runningConnections} back={closeAccounts}
        updated={async resetAgent => { await refreshAccounts(); await updated(resetAgent); }}/>;
  const feedback = <SettingsFeedback error={error} notice={message} clear={() => { setError(''); setMessage(''); }}/>;
  if (mappingProfile) return <div className="provider-settings provider-mapping-page">
    <ClaudeModelMapping key={mappingProfile.id} profile={mappingProfile} busy={working} inUse={!!runningConnections.claude?.includes(mappingProfile.id)}
      back={() => { setMappingProfile(null); setError(''); setMessage(''); }}
      save={mapping => void run(async () => {
        await call('save_claude_model_mapping', { id: mappingProfile.id, mapping });
        await updated();
        setMessage('映射已保存');
      })}/>
    {feedback}
  </div>;
  return <div className="provider-settings" ref={page}>
    <header className="settings-page-heading provider-page-heading">
      <h2>模型供应商</h2>
      <div>
        {!desktop ? <span className="preview-label" title="预览模式不保存密钥，不调用模型">预览</span> : null}
        <ProviderToolsMenu magpie={{ total: providerAgents.length, missing: missingMagpie.map(a => a.name), models: magpieCount }}
          busy={working} checking={accountsChecking} run={run} use={useMagpie}
          refresh={async () => { await refreshAccounts(); await updated(); }}
          importConnections={startImport}/>
        <button className="primary-button" disabled={working} onClick={startAdding}><Plus size={15}/>添加连接</button>
      </div>
    </header>
    <div className="provider-tabs" role="tablist" aria-label="按 Agent 分类">{providerAgents.map(a => {
      const count = visibleProviderIds(a.id, profiles, loggedInAgents, order).length;
      return <button key={a.id} role="tab" id={`providers-${a.id}-tab`} aria-controls="provider-connections" aria-selected={agentTab === a.id} className={agentTab === a.id ? 'selected' : ''} disabled={working || managingAccounts} onClick={() => {
        if (agentTab === a.id) return;
        setAgentTab(a.id); setConfig(null); setConnectionSearch(''); setSearch(''); setMessage('');
        setDeleteId(''); setError('');
      }}><AgentIcon agent={a.id}/>{a.name}{count ? <span>{count}</span> : null}</button>;
    })}</div>
    <div className="provider-view" id="provider-connections" role="tabpanel" aria-labelledby={`providers-${agentTab}-tab`}>{importing ? <Suspense fallback={<p className="muted">加载中…</p>}><CCSwitchSettings agent={agentTab} busy={working} runningConnections={runningConnections} updated={updated} back={() => setImporting(false)} /></Suspense> : managingAccounts ? accountView : adding ? <div className="provider-picker">
      <div className="provider-picker-heading"><h3>添加 {providerAgents.find(a => a.id === agentTab)?.name} 连接</h3><button className="quiet-button" disabled={working} onClick={() => setAdding(false)}><ArrowLeft size={15} />返回</button></div>
      {official ? <div className="provider-official-section"><h4>官方账号</h4><button className="provider-preset official-login-card" disabled={working || !desktop} onClick={() => { setManagingAccounts(true); setAdding(false); setError(''); setMessage(''); }}><span className={`provider-mark mark-${official.id}`}><ProviderIcon provider={official.id}/></span><span><strong>{official.name}</strong><small>{usesGoogleBrowserLogin(agentTab) ? '在浏览器登录 Google' : '浏览器登录 · 支持多个账号'}</small></span><ChevronRight size={16}/></button></div> : null}
      <div className="provider-api-heading"><h4>{official ? '第三方 / API 连接' : 'API 连接'}</h4><span>{agentProtocols[agentTab].map(id => protocolLabels[id]).join(' / ')}</span></div>
      <SearchField className="search-field" autoFocus value={search} onValueChange={setSearch} placeholder="搜索供应商" aria-label="搜索供应商"/>
      <div className="provider-preset-grid">{pickerProviders.map(({ p, name, subtitle }) => <button key={p.id} className="provider-preset" disabled={working} onClick={() => choose(p)}><span className={`provider-mark mark-${p.id}`}><ProviderIcon provider={p.id} name={name} mark={p.mark}/></span><span><strong>{name}</strong><small>{subtitle}</small></span><ChevronRight size={15} /></button>)}</div>
      {!pickerProviders.length ? <p className="muted">无匹配供应商</p> : null}
    </div> : config ? <div className="provider-editor">
      <div className="provider-editor-heading"><button className="quiet-button" disabled={working} onClick={() => { setConfig(null); setDeleteId(''); }}><ArrowLeft size={15} />所有连接</button><span className={`connection-state ${active ? 'enabled' : ''}`}>{active ? '新聊天默认' : config.id ? '已保存' : '新连接'}</span></div>
      <div className="provider-editor-title">
        <span className="provider-mark"><ProviderIcon provider={editingProfile?.modelSource?.providerId ?? config.providerId} name={config.name} mark={provider?.mark}/></span>
        <div><h3>{config.name.trim() || '新连接'}</h3><p>{agentName} · {editingProfile ? connectionSource(editingProfile) : 'API 连接'}</p></div>
      </div>
      {config.credentialError && <p className="provider-runtime-hint is-warning" role="alert"><CircleAlert size={15}/>{config.credentialError}</p>}
      {connectionBusy ? <p className="provider-runtime-hint" role="status">此连接正被任务使用，任务完成或停止后可编辑。可以添加新连接或编辑其他连接。</p> : null}
      <div className="provider-config-grid"><div className="provider-config-fields">
        <label htmlFor="provider-name">连接名称</label><input id="provider-name" value={config.name} disabled={working || connectionBusy} onChange={e => setConfig({ ...config, name: e.target.value })} autoComplete="off" />
        {config.official ? accountControls(config.agent) : <>
        {config.providerId !== 'custom' ? <><label htmlFor="provider-plan" title="切换套餐将新建连接，需要对应的 API Key">套餐 / 接入方式</label>
          <SelectField id="provider-plan" label="套餐 / 接入方式" stretch value={config.plan} options={planOptions} disabled={working || connectionBusy} onChange={plan => {
            const preset = provider?.presets.find(preset => preset.id === plan);
            if (!preset || !provider || plan === config.plan) return;
            setNewModel(''); setModelSearch(''); setModelPageIndex(0);
            setConfig({ ...config, name: provider.presets.some(preset => config.name === `${provider.name} · ${preset.name}`) ? `${provider.name} · ${preset.name}` : config.name, plan, protocol: preset.protocol, baseUrl: preset.baseUrl, model: preset.models[0] ?? '', models: preset.models, apiKey: '', hasCredential: false, id: null });
          }}/></> : null}
        {selectedPreset?.note || selectedPreset?.docsUrl ? <div className="provider-plan-help">{selectedPreset.note ? <p>{selectedPreset.note}</p> : null}{selectedPreset.docsUrl ? <a href={selectedPreset.docsUrl} target="_blank" rel="noreferrer" onClick={e => { if (desktop) { e.preventDefault(); void run(async () => { await call('open_external_link', { url: selectedPreset.docsUrl }); }); } }}>官方接入文档<ExternalLink size={12}/></a> : null}</div> : null}
        <label htmlFor="provider-protocol">API 协议</label>{supportedProtocols.length === 1 && supportedProtocols.includes(config.protocol) ? <div className="provider-fixed-protocol" id="provider-protocol">{protocolLabels[config.protocol]}</div> :
          <SelectField id="provider-protocol" label="API 协议" stretch options={protocolOptions} value={config.protocol} disabled={working || connectionBusy}
            onChange={protocol => setConfig({ ...config, protocol, plan: config.providerId === 'custom' ? protocol : config.plan })}/>}
        <label htmlFor="provider-url">接入地址</label><div className="input-shell provider-url-field"><input id="provider-url" className="code-input" value={config.baseUrl} disabled={working || connectionBusy} onChange={e => setConfig({ ...config, baseUrl: e.target.value })} placeholder="https://api.example.com/v1" spellCheck={false} autoComplete="off" /></div>
        <label htmlFor="provider-key" title="Windows 使用本机用户加密保存密钥">API Key</label>
        <CredentialInput key={config.id ?? 'new'} id="provider-key" placeholder={config.hasCredential ? '已保存 · 留空则保持不变' : '粘贴 API Key'} saved={config.hasCredential} revision={credentialRevision} value={config.apiKey ?? ''}
          disabled={working || connectionBusy} onChange={apiKey => setConfig({ ...config, apiKey })}
          loadSavedKey={desktop && config.id && config.hasCredential ? () => call<string>('reveal_provider_api_key', { id: config.id }) : undefined}/>
        </>}
        <div className="provider-engine-note"><span>引擎</span><strong>{providerAgents.find(a => a.id === config.agent)?.name}</strong></div>
      </div><div className="provider-model-manager">
        <div className="settings-section-heading"><h3>模型</h3><span className="model-count">{config.models.length} 个 · 选择一个作为默认</span></div>
        <form className="add-model-row" onSubmit={e => {
          e.preventDefault();
          if (working || connectionBusy) return;
          const model = (config.models.length ? newModel : config.model).trim();
          if (!model) return;
          const models = config.models.includes(model) ? config.models : [model, ...config.models];
          setConfig({ ...config, models, model: config.model.trim() || model });
          setModelSearch(''); setModelPageIndex(0); setNewModel('');
        }}>
          <input aria-label="新增模型 ID" className="code-input" id="provider-model-input" value={config.models.length ? newModel : config.model}
            onChange={e => config.models.length ? setNewModel(e.target.value) : setConfig({ ...config, model: e.target.value })}
            placeholder="输入模型 ID 后回车添加" spellCheck={false} autoComplete="off" disabled={working || connectionBusy}/>
          <button type="button" className="quiet-button" disabled={!desktop || working || connectionBusy || (!config.official && !config.baseUrl.trim())}
            title="使用当前地址、协议和密钥获取模型，无需先保存或填写模型 ID" onClick={() => void run(fetchModels)}>获取列表</button>
        </form>
        {config.models.length > 6 || modelSearch ? <SearchField className="search-field model-search" compact aria-label="搜索已添加模型" placeholder="搜索模型" value={modelSearch} onValueChange={value => { setModelSearch(value); setModelPageIndex(0); }}/> : null}
        <div className={`provider-model-list ${!config.models.length ? 'is-empty' : ''}`}>{modelPage.items.map(m => <div className="provider-model-row" key={m}><button disabled={working || connectionBusy} aria-pressed={config.model === m} aria-label={`默认模型 ${m}`} onClick={() => setConfig({ ...config, model: m })}><span className={`model-radio ${config.model === m ? 'selected' : ''}`} /><span title={m}>{m}</span>{config.model === m ? <small>默认</small> : null}</button><button className="icon-button" title={`移除模型 ${m}`} disabled={working || connectionBusy || m === config.model} onClick={() => setConfig({ ...config, models: config.models.filter(v => v !== m) })}><X size={14} /></button></div>)}{!config.models.length ? <p className="muted">暂无模型</p> : !filteredModels.length ? <p className="muted">没有匹配的模型</p> : null}</div>
        <ModelPagination count={filteredModels.length} page={modelPage.page} change={setModelPageIndex} label="已添加模型" disabled={working}/>
      </div></div>
      {connectionTest?.target === null ? <ConnectionTestResult test={connectionTest} clear={() => setConnectionTest(null)}/> : null}
      <div className="provider-editor-footer">
      {config.id && !config.official ? <div className="provider-delete">{deleteId === config.id ? <><span>删除“{config.name}”及已保存的 API Key？聊天记录保留。</span><button className="quiet-button" disabled={working} onClick={() => setDeleteId('')}>取消</button><button className="danger-button" disabled={!desktop || working || connectionBusy} onClick={() => void run(async () => { await deleteConnections([config.id!]); })}>删除</button></> : <button className="quiet-button" disabled={!desktop || working || connectionBusy} onClick={() => setDeleteId(config.id!)}><Trash2 size={14} />删除</button>}</div> : <span />}
      <div className="provider-save-actions">{working && connectionTest?.phase !== 'pending' ? <LoaderCircle size={15} className="spin" /> : null}<button className="quiet-button" disabled={!desktop || working || connectionBusy || !!config.credentialError || !config.model.trim() || (!config.official && !config.baseUrl.trim())} title="先保存，再发送测试请求，按供应商规则计费" onClick={() => testConnection()}>{config.official ? '检查账号' : '测试'}</button><button className="quiet-button" disabled={!desktop || working || connectionBusy || !config.model.trim()} onClick={() => void run(async () => { await save(); })}>保存</button>{!active && <button className="primary-button" disabled={!desktop || working || connectionBusy || !config.model.trim()} onClick={() => void run(async () => { await save(true); })}>保存为默认</button>}</div></div>
    </div> : <ProviderConnections key={agentTab} agent={agentTab} profiles={profiles} ids={ids} defaultId={completeIds[0]}
      running={runningConnections[agentTab] ?? []} magpieBusy={magpieBusy} busy={working} checking={accountsChecking && !!official} accounts={account}
      search={connectionSearch} onSearch={setConnectionSearch} test={connectionTest} clearTest={() => setConnectionTest(null)}
      add={startAdding} importConnections={startImport} open={openConnection} reorder={reorder} testConnection={testConnection}
      mapModels={profile => { setMappingProfile(profile); setError(''); setMessage(''); }}
      removeMagpie={profile => void run(() => removeMagpie(profile))}
      deleteConnections={ids => run(() => deleteConnections(ids))}/>}
    </div>
    {feedback}
  </div>;
}
