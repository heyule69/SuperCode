import { SearchField } from './SearchField';
import { SettingsFeedback } from './SettingsFeedback';
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type PointerEvent, type SetStateAction } from 'react';
import { ArrowLeft, ArrowUp, ArrowDown, Check, ChevronRight, CircleAlert, CircleCheck, Ellipsis, ExternalLink, GripVertical, Link2, LoaderCircle, PanelTop, Pencil, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import catalog from '../resources/providers.json';
import { CredentialInput } from './CredentialInput';
import { AgentIcon, ProviderIcon } from './AgentIcon';
import { call, desktop } from './api';
import type { AgentProfile, Provider, ProviderSettings as Config } from './types';
import { connectionIds, mergeVisibleOrder, moveConnection, nativeConnectionSource, providerAgents, visibleProviderIds, type ConnectionOrder } from './providerOrder';
import { agentProtocols, usesGoogleBrowserLogin, officialProvider, protocolLabels, providersForAgent } from './providerCapabilities';
import OfficialAccounts from './OfficialAccounts';
import { GooglePlanAccount } from './GooglePlanAccount';
import { ModelPagination, pageModels } from './ModelPagination';
import { ProviderMenu, ProviderToolsMenu } from './ProviderMenu';
import { ClaudeModelMapping } from './ClaudeModelMapping';
import { SelectField } from './SelectField';
const providers = catalog as Provider[];
const CCSwitchSettings = lazy(() => import('./CCSwitchSettings'));
const blank: Config = { id: null, name: '', agent: 'claude', providerId: 'custom', plan: 'anthropic', protocol: 'anthropic', baseUrl: '', model: '', models: [], hasCredential: false };
type AccountStatus = { agent: string; connectionId?: string; loggedIn: boolean; method?: string; plan?: string; setupMessage?: string; error?: string | null };
type ConnectionTest = { target: string | null } & (
  { phase: 'pending' } | { phase: 'passed'; model: string; official: boolean } | { phase: 'failed'; detail: string }
);

function ConnectionTestResult({ test, clear }: { test: ConnectionTest; clear: () => void }) {
  const pending = test.phase === 'pending';
  const failed = test.phase === 'failed';
  const Icon = pending ? LoaderCircle : failed ? CircleAlert : CircleCheck;
  return <div className="provider-test-result" data-phase={test.phase}>
    <div className="provider-test-status" role={failed ? 'alert' : 'status'}>
      <Icon size={15} className={pending ? 'spin' : undefined} aria-hidden="true"/>
      <div className="provider-test-text">
        <strong>{pending ? '正在测试连接' : failed ? '连接失败' : test.official ? '官方账号可用' : '连接成功'}</strong>
        {test.phase === 'passed' && !test.official && test.model ? <code>{test.model}</code> : null}
        {failed ? <span>{test.detail}</span> : null}
      </div>
    </div>
    {!pending ? <button type="button" className="icon-button" aria-label="关闭连接测试结果" onClick={clear}><X size={13}/></button> : null}
  </div>;
}

function ConnectionMark({ profile, native, name, agent }: { profile?: AgentProfile; native: ReturnType<typeof nativeConnectionSource>; name: string; agent: string }) {
  const providerId = profile?.officialAccount ? (agent === 'claude' ? 'anthropic' : 'openai')
    : profile?.modelSource?.providerId ?? profile?.providerId ?? native.providerId;
  return <span className={`provider-mark mark-${providerId}`}>
    <ProviderIcon provider={providerId} name={name} mark={profile?.modelSource?.mark ?? native.mark}/>
  </span>;
}

export default function ProviderSettings({ profiles, officialAgents, order, runningConnections = {}, updated, initialAgent = 'claude' }: { profiles: AgentProfile[]; officialAgents: string[]; order?: ConnectionOrder; runningConnections?: Record<string, string[]>; updated: (resetAgent?: string, preferMagpie?: boolean) => Promise<void>; initialAgent?: string }) {
  const [adding, setAdding] = useState(false);
  const [managingAccounts, setManagingAccounts] = useState(false);
  const [importing, setImporting] = useState(false);
  const [agentTab, setAgentTab] = useState(initialAgent);
  const [mappingProfile, setMappingProfile] = useState<AgentProfile | null>(null);
  useEffect(() => { setMappingProfile(null); }, [agentTab, adding, importing, managingAccounts]);
  const [nativeId, setNativeId] = useState<string | null>(null);
  const [dragId, setDragId] = useState('');
  const [dropTarget, setDropTarget] = useState<{ id: string; edge: 'before' | 'after' } | null>(null);
  const providerList = useRef<HTMLDivElement>(null);
  const pointerDrag = useRef<{ id: string; y: number; pointerId: number; active: boolean; target?: { id: string; edge: 'before' | 'after' } }>(null);
  const [config, setConfigValue] = useState<Config | null>(null);
  const [connectionTest, setConnectionTest] = useState<ConnectionTest | null>(null);
  const [search, setSearch] = useState('');
  const [modelSearch, setModelSearch] = useState('');
  const [modelPageIndex, setModelPageIndex] = useState(0);
  const [connectionSearch, setConnectionSearch] = useState('');
  const [selectedConnectionId, setSelectedConnectionId] = useState('');
  const [batchMode, setBatchMode] = useState(false);
  const [newModel, setNewModel] = useState('');
  const [working, setWorking] = useState(false);
  const [credentialRevision, setCredentialRevision] = useState(0);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [deleteId, setDeleteId] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [deleteIds, setDeleteIds] = useState<string[]>([]);
  const selectAll = useRef<HTMLInputElement>(null);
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
  const active = config ? profiles.find(p => p.id === config.id)?.current : false;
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
  const query = connectionSearch.trim().toLowerCase();
  const visibleConnections = ids.map((id, index) => {
    const p = profiles.find(p => p.agent === agentTab && p.id === id);
    const native = nativeConnectionSource(agentTab, id);
    const name = p?.name ?? native.connectionName!;
    const subtitle = p?.officialAccount ? p.accountId ? '官方账号 · 独立登录' : '使用本机官方登录' : p ? `${p.model ?? '沿用 CLI 模型'}${p.source === 'ccswitch' ? ' · CC Switch 导入' : ''}` : id === '@official' ? '使用本机官方登录' : '沿用本机模型与供应商';
    return { id, index, p, native, name, subtitle, isDefault: completeIds[0] === id };
  }).filter(c => !query || `${c.name} ${c.subtitle} ${c.p?.modelSource?.providerName ?? ''}`.toLowerCase().includes(query)
    || c.p?.models?.some(model => model.toLowerCase().includes(query)));
  const selectedConnection = visibleConnections.find(c => c.id === selectedConnectionId) ?? visibleConnections[0];
  const selectedProfile = selectedConnection?.p;
  const isMagpie = selectedProfile?.providerId === 'magpie';
  const isOfficialConnection = selectedProfile?.officialAccount || selectedConnection?.id === '@official';
  const managedMagpie = profiles.filter(p => p.providerId === 'magpie' && p.source === 'magpie');
  const missingMagpie = providerAgents.filter(agent => !managedMagpie.some(p => p.agent === agent.id));
  const magpieCount = managedMagpie.find(p => p.agent === agentTab)?.models?.length ?? managedMagpie[0]?.models?.length ?? 0;
  const magpieBusy = managedMagpie.some(p => runningConnections[p.agent]?.includes(p.id));
  const selectedBusy = selectedProfile?.source === 'magpie' ? magpieBusy : !!selectedConnection && !!runningConnections[agentTab]?.includes(selectedConnection.id);
  const agentName = providerAgents.find(a => a.id === agentTab)?.name;
  const canDelete = (id: string) => profiles.some(p => p.id === id && p.agent === agentTab && !p.officialAccount && p.providerId !== 'magpie') && !runningConnections[agentTab]?.includes(id);
  const hasDeletableProfiles = profiles.some(p => p.agent === agentTab && !p.officialAccount && p.providerId !== 'magpie');
  const deletableVisibleIds = visibleConnections.filter(c => canDelete(c.id)).map(c => c.id);
  const selected = selectedIds.filter(canDelete);
  const selectedVisible = deletableVisibleIds.filter(id => selected.includes(id));
  const allSelected = deletableVisibleIds.length > 0 && selectedVisible.length === deletableVisibleIds.length;
  const deletionBlocked = deleteIds.some(id => !canDelete(id));
  useEffect(() => { if (selectAll.current) selectAll.current.indeterminate = selectedVisible.length > 0 && !allSelected; });
  useEffect(() => {
    setSelectedIds(previous => {
      const next = previous.filter(id => profiles.some(p => p.id === id && p.agent === agentTab && !p.officialAccount && p.providerId !== 'magpie') && !runningConnections[agentTab]?.includes(id));
      return next.length === previous.length ? previous : next;
    });
  }, [agentTab, profiles, runningConnections]);
  const sortingDisabled = !desktop || working || !!connectionSearch.trim();
  const official = officialProvider(agentTab);
  const pickerProviders = providersForAgent(providers, agentTab).filter(p => p.id !== 'magpie').map(p => {
    const name = p.id === 'openai' ? 'OpenAI API' : p.id === 'anthropic' ? 'Anthropic API' : p.name;
    const plans = p.presets.map(preset => preset.name).join(' ');
    const access = p.category === '自定义' ? '兼容 API' : p.category === '本地' ? p.presets.some(preset => preset.id.startsWith('cloud')) ? '本地 / 云端 API' : '本地 API' : /M Plan/.test(plans) ? 'M Plan / API' : /Token Plan/.test(plans) ? 'Token Plan / API' : /Coding Plan/.test(plans) ? 'Coding Plan / API' : /Beta/.test(plans) ? 'API · Beta' : '标准 API';
    const subtitle = `${p.category} · ${access}`;
    return { p, name, subtitle };
  }).filter(({ p, name, subtitle }) => `${p.name} ${name} ${subtitle} ${p.presets.map(preset => preset.name).join(' ')}`.toLowerCase().includes(search.trim().toLowerCase()));
  function clearDrag() { pointerDrag.current = null; setDragId(''); setDropTarget(null); }
  function dragMove(e: PointerEvent<HTMLButtonElement>) {
    const drag = pointerDrag.current; const area = providerList.current;
    if (!drag || drag.pointerId !== e.pointerId || !area || sortingDisabled) return;
    if (!drag.active && Math.abs(e.clientY - drag.y) < 4) return;
    e.preventDefault(); drag.active = true; setDragId(drag.id);
    const bounds = area.getBoundingClientRect();
    if (e.clientY < bounds.top + 24) area.scrollTop -= 16;
    else if (e.clientY > bounds.bottom - 24) area.scrollTop += 16;
    const rows = Array.from(area.querySelectorAll<HTMLElement>('.provider-sort-row'));
    const target = rows.find(row => { const rect = row.getBoundingClientRect(); return e.clientY >= rect.top && e.clientY < rect.bottom; })
      ?? (e.clientY < bounds.top ? rows[0] : e.clientY >= bounds.bottom ? rows[rows.length - 1] : undefined);
    const id = target?.dataset.connectionId;
    if (!target || !id || id === drag.id) { drag.target = undefined; setDropTarget(null); return; }
    const rect = target.getBoundingClientRect();
    drag.target = { id, edge: e.clientY < rect.top + rect.height / 2 ? 'before' : 'after' };
    setDropTarget(drag.target);
  }
  function dragEnd(e: PointerEvent<HTMLButtonElement>) {
    const drag = pointerDrag.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const next = drag.active && drag.target ? moveConnection(ids, drag.id, drag.target.id, drag.target.edge) : ids;
    clearDrag(); e.currentTarget.releasePointerCapture(e.pointerId);
    void reorder(next);
  }
  async function reorder(next: string[]) {
    if (sortingDisabled || next.every((id, i) => id === ids[i]) && next[0] === completeIds[0]) return;
    await run(async () => {
      await call('reorder_provider_connections', { agent: agentTab, ids: mergeVisibleOrder(next, completeIds) });
      await updated(); setMessage('顺序已保存 · 第一项为新聊天默认');
    });
  }
  function move(id: string, direction: -1 | 1) {
    const index = ids.indexOf(id); const target = ids[index + direction];
    if (target) void reorder(moveConnection(ids, id, target, direction === -1 ? 'before' : 'after'));
  }
  function openConnection(id: string, profile?: AgentProfile) {
    setSelectedConnectionId(id);
    void run(async () => {
      setDeleteIds([]);
      if (profile?.providerId === 'magpie') {
        await call('open_magpie');
      } else if (id === '@official' || profile?.officialAccount) {
        setManagingAccounts(true);
      } else if (profile) {
        const value = await call<Config>('get_provider_profile', { id });
        setModelSearch(''); setModelPageIndex(0); setNewModel(''); setDeleteId('');
        setConfig(value);
        if (value.credentialError) setError(value.credentialError);
      } else {
        setNativeId(id);
      }
    });
  }
  function accountControls(agent: string) {
    return <button className="quiet-button" disabled={working} onClick={() => { setAgentTab(agent); setManagingAccounts(true); setConfig(null); setNativeId(null); }}>管理官方账号</button>;
  }
  async function run(action: () => Promise<void>) {
    setWorking(true); setMessage(''); setError(''); setConnectionTest(null);
    try { await action(); } catch (e) { setError(String(e)); } finally { setWorking(false); }
  }
  function setConfig(next: SetStateAction<Config | null>) {
    setConnectionTest(null);
    setConfigValue(next);
  }
  function choose(p: Provider, presetId = p.presets[0].id) {
    const preset = p.presets.find(p => p.id === presetId)!;
    setConfig({ ...blank, providerId: p.id, plan: preset.id, name: p.id === 'custom' ? '自定义连接' : `${p.name} · ${preset.name}`, protocol: preset.protocol, agent: agentTab, baseUrl: preset.baseUrl, model: preset.models[0] ?? '', models: preset.models });
    setAdding(false); setNativeId(null); setModelSearch(''); setModelPageIndex(0); setNewModel(''); setDeleteIds([]); setError(''); setMessage('');
  }
  async function fetchModels() {
    if (!config) return;
    const models = await call<string[]>('fetch_provider_models_for_settings', { settings: { ...config, apiKey: config.apiKey?.trim() || null } });
    setConfig(current => {
      if (!current) return null;
      const ids = [...new Set([...(current.model.trim() ? [current.model] : []), ...models])];
      return { ...current, model: current.model.trim() || models[0] || '', models: current.providerId === 'magpie' ? ids : ids.slice(0, 200) };
    });
    setModelPageIndex(0);
    setMessage(`已获取 ${models.length} 个模型，保存后生效`);
  }
  async function save(activate = false, announce = true) {
    if (!config) return;
    if (connectionBusy) throw new Error('此连接正被任务使用，请等待任务完成或停止后再修改。');
    const saved = await call<AgentProfile>('save_provider_profile', { settings: { ...config, apiKey: config.apiKey?.trim() || null }, activate });
    setSelectedConnectionId(saved.id);
    setConfigValue(c => c ? { ...c, id: saved.id, apiKey: '', hasCredential: saved.hasCredential, credentialError: undefined } : null);
    setCredentialRevision(revision => revision + 1);
    await updated(activate || saved.current ? saved.agent : undefined);
    if (announce) setMessage(activate ? '已保存并启用' : '已保存');
    return saved.id;
  }
  function testConnection(profile?: AgentProfile) {
    const target = profile?.id ?? null;
    void run(async () => {
      setConnectionTest({ target, phase: 'pending' });
      try {
        const id = profile ? profile.id : await save(false, false);
        if (!id) { setConnectionTest(null); return; }
        const result = await call<{ model: string }>('test_provider_connection', { id });
        setConnectionTest({ target, phase: 'passed', model: result.model, official: !profile && !!config?.official });
      } catch (e) {
        setConnectionTest({ target, phase: 'failed', detail: e instanceof Error ? e.message : String(e) });
      }
    });
  }
  async function deleteConnections(ids: string[]) {
    if (!ids.length || ids.some(id => !canDelete(id))) throw new Error('所选连接正在使用或已变更，请重新选择。');
    await call('delete_provider_profiles', { agent: agentTab, ids });
    setSelectedIds(previous => previous.filter(id => !ids.includes(id)));
    setDeleteIds([]); setDeleteId('');
    if (config?.id && ids.includes(config.id)) setConfig(null);
    await updated(); setMessage(`已删除 ${ids.length} 个连接`);
  }
  async function useMagpie() {
    const result = await call<{ models: number; added: number }>('use_magpie');
    setAdding(false); setManagingAccounts(false); setImporting(false); setConfig(null); setNativeId(null); setConnectionSearch(''); setSelectedIds([]); setDeleteIds([]);
    // Only the initial setup should switch existing model preferences to Magpie.
    const firstAdd = missingMagpie.length === providerAgents.length;
    await updated(agentTab, firstAdd);
    setMessage(firstAdd ? `已添加 Magpie，${result.models} 个模型已出现在模型选择中。` : `已补齐 Magpie 连接，新增 ${result.added} 个，原有连接保持不变。`);
  }
  async function removeMagpie(profile: AgentProfile) {
    if (profile.source === 'magpie') await call('remove_magpie');
    else await call('delete_provider_profiles', { agent: profile.agent, ids: [profile.id] });
    await updated();
    setMessage('已移除 Magpie 连接；Magpie 本身继续运行，聊天记录保留。');
  }
  function closeAccounts() { setManagingAccounts(false); setAdding(false); }
  const accountView = usesGoogleBrowserLogin(agentTab)
    ? <GooglePlanAccount key={agentTab} agent={agentTab} current={completeIds[0] === '@official'} connected={!!account[agentTab]?.loggedIn} setupMessage={account[agentTab]?.setupMessage} back={closeAccounts}
        onStatus={loggedIn => setAccount(previous => ({ ...previous, [agentTab]: { loggedIn } }))}
        updated={() => updated(agentTab)}/>
    : <OfficialAccounts agent={agentTab} runningConnections={runningConnections} back={closeAccounts}
        updated={async resetAgent => { await refreshAccounts(); await updated(resetAgent); }}/>;
  const feedback = <SettingsFeedback inline error={error} notice={message} clear={() => { setError(''); setMessage(''); }}/>;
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
  return <div className="provider-settings">
    <header className="settings-page-heading provider-page-heading">
      <h2>模型供应商</h2>
      <div>
        {!desktop ? <span className="preview-label" title="预览模式不保存密钥，不调用模型">预览</span> : null}
        <ProviderToolsMenu magpie={{ total: providerAgents.length, missing: missingMagpie.map(a => a.name), models: magpieCount }}
          busy={working} checking={accountsChecking} run={run} use={useMagpie}
          refresh={async () => { await refreshAccounts(); await updated(); }}
          importConnections={() => { setImporting(true); setManagingAccounts(false); setConfig(null); setNativeId(null); setAdding(false); setError(''); setMessage(''); }}/>
        <button className="primary-button" disabled={working} onClick={() => { setAdding(true); setManagingAccounts(false); setImporting(false); setConfig(null); setNativeId(null); setSearch(''); setError(''); setMessage(''); }}><Plus size={15}/>添加连接</button>
      </div>
    </header>
    <div className="provider-tabs" role="tablist" aria-label="按 Agent 分类">{providerAgents.map(a => {
      const count = visibleProviderIds(a.id, profiles, loggedInAgents, order).length;
      return <button key={a.id} role="tab" id={`providers-${a.id}-tab`} aria-controls="provider-connections" aria-selected={agentTab === a.id} className={agentTab === a.id ? 'selected' : ''} disabled={working || managingAccounts} onClick={() => {
        if (agentTab === a.id) return;
        setAgentTab(a.id); setConfig(null); setNativeId(null); setConnectionSearch(''); setSearch(''); setMessage('');
        setSelectedConnectionId(''); setBatchMode(false); setSelectedIds([]); setDeleteIds([]); clearDrag();
      }}><AgentIcon agent={a.id}/>{a.name}{count ? <span>{count}</span> : null}</button>;
    })}</div>
    <div className="provider-view" id="provider-connections" role="tabpanel" aria-labelledby={`providers-${agentTab}-tab`}>{importing ? <Suspense fallback={<p className="muted">加载中…</p>}><CCSwitchSettings agent={agentTab} busy={working} runningConnections={runningConnections} updated={updated} back={() => setImporting(false)} /></Suspense> : managingAccounts ? accountView : adding ? <div className="provider-picker">
      <div className="provider-picker-heading"><h3>添加 {providerAgents.find(a => a.id === agentTab)?.name} 连接</h3><button className="quiet-button" disabled={working} onClick={() => setAdding(false)}><ArrowLeft size={15} />返回</button></div>
      {official ? <div className="provider-official-section"><h4>官方账号</h4><button className="provider-preset official-login-card" disabled={working || !desktop} onClick={() => { setManagingAccounts(true); setAdding(false); setError(''); setMessage(''); }}><span className={`provider-mark mark-${official.id}`}><ProviderIcon provider={official.id}/></span><span><strong>{official.name}</strong><small>{usesGoogleBrowserLogin(agentTab) ? '在浏览器登录 Google' : '浏览器登录 · 支持多个账号'}</small></span><ChevronRight size={16}/></button></div> : null}
      <div className="provider-api-heading"><h4>{official ? '第三方 / API 连接' : 'API 连接'}</h4><span>{agentProtocols[agentTab].map(id => protocolLabels[id]).join(' / ')}</span></div>
      <SearchField className="search-field" autoFocus value={search} onValueChange={setSearch} placeholder="搜索供应商" aria-label="搜索供应商"/>
      <div className="provider-preset-grid">{pickerProviders.map(({ p, name, subtitle }) => <button key={p.id} className="provider-preset" disabled={working} onClick={() => choose(p)}><span className={`provider-mark mark-${p.id}`}><ProviderIcon provider={p.id} name={name} mark={p.mark}/></span><span><strong>{name}</strong><small>{subtitle}</small></span><ChevronRight size={15} /></button>)}</div>
      {!pickerProviders.length ? <p className="muted">无匹配供应商</p> : null}
    </div> : nativeId ? <div className="provider-native-editor">
      <button className="quiet-button" disabled={working} onClick={() => setNativeId(null)}><ArrowLeft size={15} />{providerAgents.find(a => a.id === agentTab)?.name}</button>
      <div className="provider-native-heading"><span className="provider-mark">{nativeId === '@official' ? <ProviderIcon provider={agentTab === 'claude' ? 'anthropic' : 'openai'}/> : <AgentIcon agent={agentTab}/>}</span><h3>{nativeConnectionSource(agentTab, nativeId).connectionName}</h3>{completeIds[0] === nativeId ? <span className="connection-state enabled">新聊天默认</span> : null}</div>
      {nativeId === '@official' ? accountControls(agentTab) : <p className="muted">沿用本机 {providerAgents.find(a => a.id === agentTab)?.name} 的模型与供应商配置。</p>}
      <button className="quiet-button" disabled={!desktop || working || completeIds[0] === nativeId} onClick={() => void reorder(moveConnection(ids, nativeId, ids[0]))}>移到第一位，设为默认</button>
    </div> : config ? <div className="provider-editor">
      <div className="provider-editor-heading"><button className="quiet-button" disabled={working} onClick={() => { setConfig(null); setDeleteId(''); }}><ArrowLeft size={15} />所有连接</button><span className={`connection-state ${active ? 'enabled' : ''}`}>{active ? '新会话默认' : config.id ? '已保存' : '新连接'}</span></div>
      {connectionBusy ? <p className="provider-runtime-hint" role="status">此连接正被任务使用，任务完成或停止后可编辑。可以添加新连接或编辑其他连接。</p> : null}
      <div className="provider-config-grid"><div className="provider-config-fields">
        <h3>连接</h3>
        <label htmlFor="provider-name">连接名称</label><input id="provider-name" value={config.name} disabled={working || connectionBusy} onChange={e => setConfig({ ...config, name: e.target.value })} autoComplete="off" />
        {config.official ? accountControls(config.agent) : <>
        {config.providerId !== 'custom' ? <><label htmlFor="provider-plan" title="切换套餐将新建连接，需要对应的 API Key">套餐 / 接入方式</label>
          <SelectField id="provider-plan" label="套餐 / 接入方式" stretch value={config.plan} options={planOptions} disabled={working || connectionBusy} onChange={plan => {
            const preset = provider?.presets.find(preset => preset.id === plan);
            if (!preset || !provider || plan === config.plan) return;
            setConfig({ ...config, name: provider.presets.some(preset => config.name === `${provider.name} · ${preset.name}`) ? `${provider.name} · ${preset.name}` : config.name, plan, protocol: preset.protocol, baseUrl: preset.baseUrl, model: preset.models[0] ?? '', models: preset.models, apiKey: '', hasCredential: false, id: null });
          }}/></> : null}
        {selectedPreset?.note || selectedPreset?.docsUrl ? <div className="provider-plan-help">{selectedPreset.note ? <p>{selectedPreset.note}</p> : null}{selectedPreset.docsUrl ? <a href={selectedPreset.docsUrl} target="_blank" rel="noreferrer" onClick={e => { if (desktop) { e.preventDefault(); void run(async () => { await call('open_external_link', { url: selectedPreset.docsUrl }); }); } }}>官方接入文档<ExternalLink size={12}/></a> : null}</div> : null}
        <label htmlFor="provider-protocol">API 协议</label>{supportedProtocols.length === 1 && supportedProtocols.includes(config.protocol) ? <div className="provider-fixed-protocol" id="provider-protocol">{protocolLabels[config.protocol]}</div> :
          <SelectField id="provider-protocol" label="API 协议" stretch options={protocolOptions} value={config.protocol} disabled={working || connectionBusy}
            onChange={protocol => setConfig({ ...config, protocol, plan: config.providerId === 'custom' ? protocol : config.plan })}/>}
        <label htmlFor="provider-url">Base URL</label><div className="input-shell provider-url-field"><Link2 size={15} aria-hidden="true"/><input id="provider-url" className="code-input" value={config.baseUrl} disabled={working || connectionBusy} onChange={e => setConfig({ ...config, baseUrl: e.target.value })} placeholder="https://api.example.com/v1" spellCheck={false} autoComplete="off" /></div>
        <label htmlFor="provider-key" title="Windows 使用本机用户加密保存密钥">API Key {config.hasCredential ? <span className="credential-saved"><Check size={12} />已保存</span> : null}</label>
        <CredentialInput key={config.id ?? 'new'} id="provider-key" saved={config.hasCredential} revision={credentialRevision} value={config.apiKey ?? ''}
          disabled={working || connectionBusy} onChange={apiKey => setConfig({ ...config, apiKey })}
          loadSavedKey={desktop && config.id && config.hasCredential ? () => call<string>('reveal_provider_api_key', { id: config.id }) : undefined}/>
        </>}
        <div className="provider-engine-note"><span>引擎</span><strong>{providerAgents.find(a => a.id === config.agent)?.name}</strong></div>
      </div><div className="provider-model-manager">
        <div className="settings-section-heading"><h3>模型</h3><span className="model-count">{config.models.length} 个</span></div>
        <label htmlFor="provider-default-model">默认模型 ID</label><input id="provider-default-model" className="code-input" value={config.model} disabled={working || connectionBusy} onChange={e => setConfig({ ...config, model: e.target.value })} placeholder="模型 ID" spellCheck={false} autoComplete="off" />
        {config.models.length ? <SearchField className="search-field model-search" compact aria-label="搜索已添加模型" placeholder="搜索模型" value={modelSearch} onValueChange={value => { setModelSearch(value); setModelPageIndex(0); }}/> : null}
        <div className={`provider-model-list ${!config.models.length ? 'is-empty' : ''}`}>{modelPage.items.map(m => <div className="provider-model-row" key={m}><button disabled={working || connectionBusy} aria-pressed={config.model === m} aria-label={`默认模型 ${m}`} onClick={() => setConfig({ ...config, model: m })}><span className={`model-radio ${config.model === m ? 'selected' : ''}`} /><span title={m}>{m}</span>{config.model === m ? <small>默认</small> : null}</button><button className="icon-button" title={`移除模型 ${m}`} disabled={working || connectionBusy || m === config.model} onClick={() => setConfig({ ...config, models: config.models.filter(v => v !== m) })}><X size={14} /></button></div>)}{!config.models.length ? <p className="muted">暂无模型</p> : !filteredModels.length ? <p className="muted">没有匹配的模型</p> : null}</div>
        <ModelPagination count={filteredModels.length} page={modelPage.page} change={setModelPageIndex} label="已添加模型" disabled={working}/>
        <form className="add-model-row" onSubmit={e => { e.preventDefault(); if (working || connectionBusy) return; const m = newModel.trim(); if (m && !config.models.includes(m)) setConfig({ ...config, models: [...config.models, m], model: config.model || m }); setNewModel(''); }}><input aria-label="新增模型 ID" className="code-input" value={newModel} onChange={e => setNewModel(e.target.value)} placeholder="添加模型 ID" spellCheck={false} autoComplete="off" disabled={working || connectionBusy} /><button className="quiet-button" disabled={!newModel.trim() || working || connectionBusy}><Plus size={15} />添加</button></form>
        <button className="quiet-button" disabled={!desktop || working || connectionBusy || (!config.official && !config.baseUrl.trim())} title="使用当前地址、协议和密钥获取模型，无需先保存或填写模型 ID" onClick={() => void run(fetchModels)}><RefreshCw size={14} />获取模型</button>
      </div></div>
      <div className="provider-editor-footer">
      {config.id && !config.official ? <div className="provider-delete">{deleteId === config.id ? <><span>删除“{config.name}”及已保存的 API Key？聊天记录保留。</span><button className="quiet-button" disabled={working} onClick={() => setDeleteId('')}>取消</button><button className="danger-button" disabled={!desktop || working || connectionBusy} onClick={() => void run(async () => { await deleteConnections([config.id!]); })}>删除</button></> : <button className="quiet-button" disabled={!desktop || working || connectionBusy} onClick={() => setDeleteId(config.id!)}><Trash2 size={14} />删除</button>}</div> : <span />}
      <div className="provider-save-actions">{working && connectionTest?.phase !== 'pending' ? <LoaderCircle size={15} className="spin" /> : null}<button className="quiet-button" disabled={!desktop || working || connectionBusy || !config.model.trim() || (!config.official && !config.baseUrl.trim())} title="先保存，再发送测试请求；按供应商规则计费" onClick={() => testConnection()}>{config.official ? '检查账号' : '测试'}</button><button className="quiet-button" disabled={!desktop || working || connectionBusy || !config.model.trim()} onClick={() => void run(async () => { await save(); })}>保存</button><button className="primary-button" disabled={!desktop || working || connectionBusy || !config.model.trim()} onClick={() => void run(async () => { await save(true); })}>保存为默认</button></div></div>
      {connectionTest?.target === null ? <ConnectionTestResult test={connectionTest} clear={() => setConnectionTest(null)}/> : null}
    </div> : <div className="provider-overview">
      <div className={'provider-workbench' + (selectedConnection ? '' : ' is-empty')}>
        <section className="provider-list-pane" aria-label="已保存连接">
          <div className="provider-list-toolbar">
            <SearchField className="search-field" aria-label="搜索模型连接" placeholder="搜索连接或模型" value={connectionSearch} onValueChange={value => { setConnectionSearch(value); clearDrag(); }}/>
            {hasDeletableProfiles || batchMode ? <button type="button" className="quiet-button" aria-pressed={batchMode} disabled={working || !desktop} onClick={() => {
              setBatchMode(!batchMode); setSelectedIds([]); setDeleteIds([]);
            }}>{batchMode ? '完成' : '批量管理'}</button> : null}
          </div>
          {batchMode ? <div className="provider-selection-controls">
            <label><input ref={selectAll} type="checkbox" aria-label="全选当前可删除连接" checked={allSelected} disabled={working || !deletableVisibleIds.length} onChange={e => setSelectedIds(previous => e.target.checked ? [...new Set([...previous.filter(canDelete), ...deletableVisibleIds])] : previous.filter(id => !deletableVisibleIds.includes(id)))}/>全选可删除连接</label>
            {selected.length ? <button className="quiet-button" disabled={working} onClick={() => setDeleteIds(selected)}><Trash2 size={14}/>删除所选 ({selected.length})</button> : null}
          </div> : null}
          {deleteIds.length ? <div className="provider-delete-confirm" role="group" aria-label="确认删除连接">
            <p>删除 {deleteIds.length} 个连接：{deleteIds.map(id => profiles.find(p => p.id === id)?.name ?? id).join('、')}？</p>
            <p>这些连接及已保存的 API Key 将被移除，已有聊天记录保留。</p>
            {deletionBlocked ? <p role="status">所选连接正在使用或已变更，请取消后重新选择。</p> : null}
            <div><button className="quiet-button" disabled={working} onClick={() => setDeleteIds([])}>取消</button><button className="danger-button" disabled={!desktop || working || deletionBlocked} onClick={() => void run(async () => { await deleteConnections(deleteIds); })}>确认删除 {deleteIds.length} 个连接</button></div>
          </div> : null}
          <div ref={providerList} className="provider-scroll">
            <div className="saved-provider-list">{visibleConnections.map(({ id, p, native, name, subtitle, isDefault }) => {
              const managed = p?.providerId === 'magpie';
              const inUse = p?.source === 'magpie' ? magpieBusy : !!runningConnections[agentTab]?.includes(id);
              const dropping = dropTarget?.id === id ? ' drop-' + dropTarget.edge : '';
              const isSelected = selectedConnection?.id === id;
              return <div className={'provider-sort-row' + (isSelected ? ' is-selected' : '') + (dragId === id ? ' is-dragging' : '') + dropping}
                key={agentTab + ':' + id} data-connection-id={id} data-managed={managed ? 'magpie' : undefined}>
                {batchMode ? p && !p.officialAccount && !managed ? <input className="provider-row-select" type="checkbox" aria-label={'选择 ' + name} checked={selected.includes(id)}
                  disabled={working || !canDelete(id)} onChange={e => setSelectedIds(previous => e.target.checked ? [...new Set([...previous, id])] : previous.filter(value => value !== id))}/>
                  : <span className="provider-row-select-placeholder" aria-hidden="true"/> : null}
                {managed ? <span className="provider-grip-placeholder" aria-hidden="true"/> :
                  <button type="button" className="provider-drag-handle" aria-label={'调整 ' + name + ' 的顺序'} title={connectionSearch.trim() ? '清空搜索后可拖动排序' : '拖动排序，或按 Alt + ↑ / ↓'} disabled={sortingDisabled}
                    onPointerDown={e => {
                      if (e.button !== 0 || !e.isPrimary) return;
                      e.currentTarget.setPointerCapture(e.pointerId);
                      pointerDrag.current = { id, y: e.clientY, pointerId: e.pointerId, active: false };
                    }}
                    onPointerMove={dragMove} onPointerUp={dragEnd} onPointerCancel={clearDrag} onLostPointerCapture={clearDrag}
                    onKeyDown={e => { if (e.altKey && ['ArrowUp', 'ArrowDown'].includes(e.key)) { e.preventDefault(); move(id, e.key === 'ArrowUp' ? -1 : 1); } }}><GripVertical size={15}/></button>}
                <button type="button" className="saved-provider" aria-pressed={isSelected} aria-controls="provider-inspector"
                  title={managed ? '双击打开 Magpie' : p?.officialAccount || id === '@official' ? '双击管理账号' : '双击编辑连接'}
                  disabled={working} onClick={() => setSelectedConnectionId(id)} onDoubleClick={() => { if (desktop) openConnection(id, p); }}>
                  <ConnectionMark profile={p} native={native} name={name} agent={agentTab}/>
                  <span className="provider-row-text">
                    <strong>{name}</strong>
                    <small>{p?.credentialError ? '配置无法读取' : managed ? (p.models?.length ?? 0) + ' 个模型 · Magpie 管理' : subtitle}</small>
                  </span>
                  {isDefault ? <span className="provider-default-marker" title="新聊天默认" aria-label="新聊天默认"><span aria-hidden="true"/>默认</span> : null}
                  {inUse ? <span className="provider-in-use" title="任务使用中">任务使用中</span> : null}
                  <ChevronRight size={14} className="provider-row-chevron" aria-hidden="true"/>
                </button>
              </div>;
            })}</div>
            {!visibleConnections.length ? <div className="provider-empty">
              <strong>{connectionSearch.trim() ? '没有匹配的连接' : '暂无已配置连接'}</strong>
              <p>{connectionSearch.trim() ? '可以试试其他连接名称或模型 ID。' : accountsChecking && official ? '正在检查本机官方登录…' : '为 ' + agentName + ' 添加一个连接，或从 CC Switch 导入。'}</p>
            </div> : null}
          </div>
          {ids.length > 1 && (connectionSearch.trim() || visibleConnections.some(c => c.p?.providerId !== 'magpie')) ? <p className="provider-order-hint">
            {connectionSearch.trim() ? '清空搜索后可调整顺序' : '拖动手柄排序，第一项用于新聊天'}
          </p> : null}
        </section>
        {selectedConnection ? <aside className="provider-inspector" id="provider-inspector" aria-label="连接详情">
          <div className="provider-inspector-heading">
            <ConnectionMark profile={selectedProfile} native={selectedConnection.native} name={selectedConnection.name} agent={agentTab}/>
            <div className="provider-inspector-title">
              <h3>{selectedConnection.name}</h3>
              <p>{agentName} <span aria-hidden="true">·</span> {isMagpie ? 'Magpie 管理' : isOfficialConnection ? '官方账号' : selectedProfile?.source === 'ccswitch' ? 'CC Switch 导入' : 'API 连接'}</p>
            </div>
            <div className="provider-inspector-controls">
              <button className="quiet-button" disabled={!desktop || working} onClick={() => openConnection(selectedConnection.id, selectedProfile)}>
                {isMagpie ? <><PanelTop size={14}/>打开 Magpie</> : isOfficialConnection ? '管理账号' : <><Pencil size={14}/>编辑连接</>}
              </button>
              {(selectedProfile && !selectedProfile.officialAccount || !isMagpie && ids.length > 1) ? <ProviderMenu key={selectedConnection.id} label="更多连接操作" triggerContent={<Ellipsis size={17}/>} iconOnly busy={!desktop || working}>
                {close => <>
                  {!isMagpie && ids.length > 1 ? <>
                    <button role="menuitem" aria-label={'上移 ' + selectedConnection.name} disabled={sortingDisabled || selectedConnection.index === 0} onClick={() => { close(true); move(selectedConnection.id, -1); }}><ArrowUp size={15}/>上移</button>
                    <button role="menuitem" aria-label={'下移 ' + selectedConnection.name} disabled={sortingDisabled || selectedConnection.index === ids.length - 1} onClick={() => { close(true); move(selectedConnection.id, 1); }}><ArrowDown size={15}/>下移</button>
                  </> : null}
                  {isMagpie && selectedProfile ? <button role="menuitem" aria-label={'移除 ' + selectedConnection.name} disabled={selectedBusy} onClick={() => { close(true); void run(() => removeMagpie(selectedProfile)); }}><Trash2 size={15}/>移除连接</button>
                    : selectedProfile && !selectedProfile.officialAccount ? <button role="menuitem" aria-label={'删除 ' + selectedConnection.name} disabled={!canDelete(selectedConnection.id)} onClick={() => { close(true); setDeleteIds([selectedConnection.id]); }}><Trash2 size={15}/>删除连接</button> : null}
                </>}
              </ProviderMenu> : null}
            </div>
          </div>
          <dl className="provider-inspector-info">
            <div><dt>默认模型</dt><dd>{selectedProfile?.model ? <code>{selectedProfile.model}</code> : isOfficialConnection ? '由官方账号决定' : '未配置'}</dd></div>
            {selectedProfile && !isOfficialConnection && !isMagpie ? <div><dt>密钥状态</dt><dd>{selectedProfile.credentialError ? '配置无法读取，请重新配置' : selectedProfile.hasCredential ? '已保存' : '未保存密钥'}</dd></div> : null}
            {selectedProfile && isMagpie ? <div><dt>已保存模型</dt><dd>{selectedProfile.models?.length ?? 0} 个</dd></div> : null}
            {selectedBusy ? <div><dt>使用状态</dt><dd>任务使用中</dd></div> : null}
          </dl>
          {isMagpie ? <p className="provider-inspector-note">供应商与模型在 Magpie 中管理。调用模型时需要 Magpie 网关运行。</p> : null}
          <div className="provider-inspector-actions">
            {!selectedConnection.isDefault ? <button className="quiet-button" disabled={sortingDisabled} onClick={() => void reorder(moveConnection(ids, selectedConnection.id, ids[0]))}>设为新聊天默认</button> : null}
            {selectedProfile && selectedProfile.agent === 'claude' && !isOfficialConnection ? <button className="quiet-button" disabled={!desktop || working} aria-label={'配置 ' + selectedConnection.name + ' 的 Claude 模型映射'} onClick={() => { setMappingProfile(selectedProfile); setError(''); setMessage(''); }}>模型映射</button> : null}
            {selectedProfile && !isOfficialConnection && !isMagpie ? <button className="quiet-button" disabled={!desktop || working || selectedBusy || !!selectedProfile.credentialError || !selectedProfile.model}
              title="发送测试请求，按供应商规则计费" onClick={() => testConnection(selectedProfile)}>测试连接</button> : null}
          </div>
          {connectionTest?.target === selectedConnection.id ? <ConnectionTestResult test={connectionTest} clear={() => setConnectionTest(null)}/> : null}
        </aside> : null}
      </div>
    </div>}
    </div>
    {feedback}
  </div>;
}
