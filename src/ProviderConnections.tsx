import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { ArrowDown, ArrowUp, ChevronRight, CircleAlert, CircleCheck, Download, Ellipsis, GripVertical, Link2, LoaderCircle, PanelTop, Plus, Trash2, X, Zap } from 'lucide-react';
import { ProviderIcon } from './AgentIcon';
import { desktop } from './api';
import { ProviderMenu } from './ProviderMenu';
import { moveConnection, nativeConnectionSource, providerAgents } from './providerOrder';
import { SearchField } from './SearchField';
import type { AgentProfile } from './types';
import { magpieGatewayText, useMagpieGateway } from './useMagpieGateway';

export type ConnectionTest = { target: string | null } & (
  { phase: 'pending' } | { phase: 'passed'; model: string; official: boolean; elapsed: number } | { phase: 'failed'; detail: string }
);

export function connectionSource(profile?: AgentProfile) {
  if (profile?.providerId === 'magpie') return 'Magpie 管理';
  if (!profile || profile.officialAccount) return '官方账号';
  return profile.source === 'ccswitch' ? 'CC Switch 导入' : 'API 连接';
}

function GatewayStatus({ profile }: { profile: AgentProfile }) {
  const state = useMagpieGateway(true, profile.agent, profile.id);
  const label = state === 'reachable' ? '网关运行中' : state === 'offline' ? '网关未连接' : state === 'remote' ? '远程网关'
    : state === 'checking' ? '检测网关中…' : state === 'unconfigured' ? '网关未配置' : '网关状态未知';
  return <span className="provider-status" data-state={state} title={magpieGatewayText(state)}><i/>{label}</span>;
}

function ConnectionStatus({ profile, inUse, test }: { profile?: AgentProfile; inUse: boolean; test?: ConnectionTest }) {
  if (test?.phase === 'pending') return <span className="provider-status" role="status"><LoaderCircle className="spin" size={13}/>正在测试连接…</span>;
  if (test?.phase === 'passed') return <span className="provider-status" data-state="passed" role="status" title={test.model + ' 已响应'}><CircleCheck size={13}/>连接正常 · {test.elapsed} ms</span>;
  if (test?.phase === 'failed') return <span className="provider-status" data-state="failed"><CircleAlert size={13}/>连接失败</span>;
  if (profile?.credentialError) return <span className="provider-status" data-state="warning"><CircleAlert size={13}/>配置无法读取</span>;
  if (inUse) return <span className="provider-status"><LoaderCircle className="spin" size={13}/>任务使用中</span>;
  if (profile?.providerId === 'magpie') return <GatewayStatus profile={profile}/>;
  if (!profile || profile.officialAccount) return <span className="provider-status" data-state="reachable"><i/>已登录</span>;
  return <span className="provider-status">{profile.hasCredential ? '密钥已保存' : '未保存密钥'}</span>;
}

function ConnectionMark({ profile, native, name }: { profile?: AgentProfile; native: ReturnType<typeof nativeConnectionSource>; name: string }) {
  const providerId = profile?.officialAccount ? native.providerId
    : profile?.modelSource?.providerId ?? profile?.providerId ?? native.providerId;
  return <span className={`provider-mark mark-${providerId}`}>
    <ProviderIcon provider={providerId} name={name} mark={profile?.modelSource?.mark ?? native.mark}/>
  </span>;
}


type Props = {
  agent: string;
  profiles: AgentProfile[];
  ids: string[];
  defaultId?: string;
  running: string[];
  magpieBusy: boolean;
  busy: boolean;
  checking: boolean;
  accounts: Record<string, { plan?: string }>;
  search: string;
  onSearch: (value: string) => void;
  test: ConnectionTest | null;
  clearTest: () => void;
  add: () => void;
  importConnections: () => void;
  open: (id: string, profile?: AgentProfile) => void;
  reorder: (next: string[]) => void;
  testConnection: (profile: AgentProfile) => void;
  mapModels: (profile: AgentProfile) => void;
  removeMagpie: (profile: AgentProfile) => void;
  deleteConnections: (ids: string[]) => Promise<boolean>;
};

export function ProviderConnections({ agent, profiles, ids, defaultId, running, magpieBusy, busy, checking, accounts,
  search, onSearch, test, clearTest, add, importConnections, open, reorder, testConnection, mapModels, removeMagpie, deleteConnections }: Props) {
  const [batchMode, setBatchMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [deleteIds, setDeleteIds] = useState<string[]>([]);
  const selectAll = useRef<HTMLInputElement>(null);
  const confirm = useRef<HTMLDivElement>(null);
  const [dragId, setDragId] = useState('');
  const [dropTarget, setDropTarget] = useState<{ id: string; edge: 'before' | 'after' } | null>(null);
  const providerList = useRef<HTMLDivElement>(null);
  const keyboardHandle = useRef<HTMLButtonElement>(null);
  const pointerDrag = useRef<{ id: string; y: number; pointerId: number; active: boolean; target?: { id: string; edge: 'before' | 'after' } }>(null);
  const query = search.trim().toLowerCase();
  const connections = ids.map((id, index) => {
    const p = profiles.find(profile => profile.id === id && profile.agent === agent);
    const native = nativeConnectionSource(agent, p?.officialAccount ? '@official' : id);
    const name = p?.name ?? native.connectionName!;
    const official = !!p?.officialAccount || id === '@official';
    const managed = p?.providerId === 'magpie';
    const inUse = p?.source === 'magpie' ? magpieBusy : running.includes(id);
    const source = connectionSource(p);
    const plan = accounts[id === '@official' ? agent : id]?.plan;
    const subtitle = managed ? (p.models?.length ?? 0) + ' 个模型 · ' + source
      : official ? (plan || (p?.accountId ? '独立登录' : '本机登录')) + ' · ' + source
      : [source, p?.endpointHost].filter(Boolean).join(' · ');
    return { id, index, p, native, name, subtitle, managed, official, inUse, deletable: !!p && !official && !managed && !inUse };
  });
  const visible = connections.filter(c => !query || [c.name, c.subtitle, c.p?.model, c.p?.modelSource?.providerName].join(' ').toLowerCase().includes(query)
    || c.p?.models?.some(model => model.toLowerCase().includes(query)));
  const deletable = visible.filter(c => c.deletable).map(c => c.id);
  const selected = selectedIds.filter(id => connections.some(c => c.id === id && c.deletable));
  const checked = deletable.filter(id => selected.includes(id)).length;
  const allSelected = checked > 0 && checked === deletable.length;
  const deletionBlocked = deleteIds.some(id => !connections.some(c => c.id === id && c.deletable));
  useEffect(() => { if (selectAll.current) selectAll.current.indeterminate = checked > 0 && !allSelected; });
  useEffect(() => {
    setSelectedIds(previous => {
      const next = previous.filter(id => connections.some(c => c.id === id && c.deletable));
      return next.length === previous.length ? previous : next;
    });
  }, [profiles, running]);
  useEffect(() => { if (deleteIds.length) confirm.current?.scrollIntoView({ block: 'nearest' }); }, [deleteIds]);
  function toggle(id: string) {
    setSelectedIds(selected.includes(id) ? selected.filter(v => v !== id) : [...selected, id]);
  }
  const sortingDisabled = !desktop || busy || !!query || batchMode;
  function clearDrag() { pointerDrag.current = null; setDragId(''); setDropTarget(null); }
  function dragMove(e: PointerEvent<HTMLButtonElement>) {
    const drag = pointerDrag.current; const area = providerList.current;
    if (!drag || drag.pointerId !== e.pointerId || !area || sortingDisabled) return;
    if (!drag.active && Math.abs(e.clientY - drag.y) < 4) return;
    e.preventDefault(); drag.active = true; setDragId(drag.id);
    const viewport = area.closest<HTMLElement>('.settings-body');
    if (viewport) {
      const bounds = viewport.getBoundingClientRect();
      if (e.clientY < bounds.top + 24) viewport.scrollTop -= 16;
      else if (e.clientY > bounds.bottom - 24) viewport.scrollTop += 16;
    }
    const rows = Array.from(area.querySelectorAll<HTMLElement>('.provider-sort-row'));
    const target = rows.find(row => { const rect = row.getBoundingClientRect(); return e.clientY >= rect.top && e.clientY < rect.bottom; });
    const id = target?.dataset.connectionId;
    if (!target || !id || id === drag.id) { drag.target = undefined; setDropTarget(null); return; }
    const rect = target.getBoundingClientRect();
    const edge = e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
    if (edge === 'before' && target.dataset.managed === 'magpie') { drag.target = undefined; setDropTarget(null); return; }
    drag.target = { id, edge };
    setDropTarget(drag.target);
  }
  function dragEnd(e: PointerEvent<HTMLButtonElement>) {
    const drag = pointerDrag.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const next = drag.active && drag.target ? moveConnection(ids, drag.id, drag.target.id, drag.target.edge) : ids;
    clearDrag(); e.currentTarget.releasePointerCapture(e.pointerId);
    if (!sortingDisabled && next.some((id, i) => id !== ids[i])) reorder(next);
  }
  // Saving disables the handle, and moving its row in the DOM also releases focus.
  useLayoutEffect(() => {
    if (busy || !keyboardHandle.current) return;
    const handle = keyboardHandle.current;
    keyboardHandle.current = null;
    if (document.activeElement === document.body) handle.focus();
  });
  function move(index: number, direction: -1 | 1, handle?: HTMLButtonElement) {
    const target = connections[index + direction];
    if (!sortingDisabled && target && !(direction === -1 && target.managed)) {
      keyboardHandle.current = handle ?? null;
      reorder(moveConnection(ids, ids[index], target.id, direction === -1 ? 'before' : 'after'));
    }
  }
  function changeBatch(next: boolean) {
    setBatchMode(next); setSelectedIds([]); setDeleteIds([]); clearDrag();
  }
  async function confirmDelete() {
    if (await deleteConnections(deleteIds)) {
      setSelectedIds(selected.filter(id => !deleteIds.includes(id)));
      setDeleteIds([]);
      if (!connections.some(c => c.deletable && !deleteIds.includes(c.id))) setBatchMode(false);
    }
  }

  if (!connections.length) return <section className="provider-empty">
    <strong>暂无已配置连接</strong>
    <p>{checking ? '正在检查本机官方登录…' : '为 ' + providerAgents.find(a => a.id === agent)?.name + ' 添加一个连接，或从 CC Switch 导入。'}</p>
    <div>
      <button className="quiet-button" disabled={busy} onClick={importConnections}><Download size={14}/>从 CC Switch 导入</button>
      <button className="primary-button" disabled={busy} onClick={add}><Plus size={14}/>添加连接</button>
    </div>
  </section>;
  return <section className="provider-overview" aria-label="已保存连接">
    <div className="provider-list-toolbar">
      <h3>我的连接</h3><span className="provider-count">{ids.length}</span>
      <div className="provider-list-tools">
        <SearchField compact aria-label="搜索模型连接" placeholder="搜索连接或模型" value={search}
          onKeyDown={e => { if (e.key === 'Escape' && search && !e.nativeEvent.isComposing) { e.stopPropagation(); onSearch(''); } }}
          onValueChange={value => { onSearch(value); clearDrag(); }}/>
        {connections.some(c => c.deletable) || batchMode ? <button type="button" className="quiet-button" aria-pressed={batchMode} disabled={busy || !desktop}
          onClick={() => changeBatch(!batchMode)}>{batchMode ? '完成' : '批量管理'}</button> : null}
      </div>
    </div>
    {batchMode ? <div className="provider-selection-controls">
      <label><input ref={selectAll} type="checkbox" aria-label="全选当前可删除连接" checked={allSelected} disabled={busy || !deletable.length}
        onChange={e => setSelectedIds(e.target.checked ? [...new Set([...selected, ...deletable])] : selected.filter(id => !deletable.includes(id)))}/>全选可删除连接</label>
      <span>Magpie、官方账号与使用中的连接不可删除</span>
      {selected.length ? <button className="danger-button" disabled={busy} onClick={() => setDeleteIds(selected)}><Trash2 size={14}/>删除所选 ({selected.length})</button> : null}
    </div> : null}
    {deleteIds.length ? <div ref={confirm} className="provider-delete-confirm" role="group" aria-label="确认删除连接">
      <p>删除 {deleteIds.length} 个连接（{deleteIds.map(id => connections.find(c => c.id === id)?.name ?? id).join('、')}）？</p>
      <p>这些连接及已保存的 API Key 将被移除，已有聊天记录保留。</p>
      {deletionBlocked ? <p role="status">所选连接正在使用或已变更，请取消后重新选择。</p> : null}
      <div><button className="quiet-button" disabled={busy} onClick={() => setDeleteIds([])}>取消</button>
        <button className="danger-button" disabled={!desktop || busy || deletionBlocked} onClick={confirmDelete}>确认删除 {deleteIds.length} 个连接</button></div>
    </div> : null}
    <div className="provider-columns" aria-hidden="true"><span>连接</span><span>默认模型</span><span>状态</span></div>
    <div ref={providerList} className="saved-provider-list">
      {visible.map(({ id, index, p, native, name, subtitle, managed, official, inUse, deletable }) => {
        const isDefault = defaultId === id;
        const result = test?.target === id ? test : undefined;
        const dropping = dropTarget?.id === id ? ' drop-' + dropTarget.edge : '';
        const action = managed ? '打开 Magpie' : official ? '管理账号' : p?.credentialError ? '重新配置' : '编辑连接';
        const label = batchMode ? '选择 ' + name : action;
        const canMoveUp = index > 0 && !connections[index - 1].managed;
        return <div className={'provider-sort-row' + (isDefault ? ' is-default' : '') + (dragId === id ? ' is-dragging' : '') + dropping}
          key={id} data-connection-id={id} data-managed={managed ? 'magpie' : undefined}>
          <div className="provider-lead">
            {batchMode ? !official && !managed && <input className="provider-row-select" type="checkbox" aria-label={label}
              checked={selected.includes(id)} disabled={busy || !deletable} onChange={() => toggle(id)}/>
              : !managed && <button type="button" className="provider-drag-handle" aria-label={'调整 ' + name + ' 的顺序'}
                title={query ? '清空搜索后可拖动排序' : '拖动排序，或按 Alt + ↑ / ↓'} disabled={sortingDisabled || ids.length === 1}
                onPointerDown={e => {
                  if (e.button !== 0 || !e.isPrimary) return;
                  e.currentTarget.setPointerCapture(e.pointerId);
                  pointerDrag.current = { id, y: e.clientY, pointerId: e.pointerId, active: false };
                }}
                onPointerMove={dragMove} onPointerUp={dragEnd} onPointerCancel={clearDrag} onLostPointerCapture={clearDrag}
                onKeyDown={e => { if (e.altKey && ['ArrowUp', 'ArrowDown'].includes(e.key)) { e.preventDefault(); move(index, e.key === 'ArrowUp' ? -1 : 1, e.currentTarget); } }}>
                <GripVertical size={14}/>
              </button>}
          </div>
          <button type="button" className="saved-provider" title={label} disabled={busy || !desktop || (batchMode && !deletable)}
            aria-pressed={batchMode ? selected.includes(id) : undefined} onClick={() => batchMode ? toggle(id) : open(id, p)}>
            <span className="provider-identity">
              <ConnectionMark profile={p} native={native} name={name}/>
              <span className="provider-row-text">
                <span><strong title={name}>{name}</strong>{isDefault && <span className="provider-default-marker">新聊天默认</span>}</span>
                <small title={subtitle}>{subtitle}</small>
              </span>
            </span>
            <span className="provider-model-cell">{p?.model ? <code title={p.model}>{p.model}</code> : official ? '由官方账号决定' : '未配置'}</span>
            <ConnectionStatus profile={p} inUse={inUse} test={result}/>
          </button>
          {!batchMode && <div className="provider-row-actions">
            {result && result.phase !== 'pending' && <button className="icon-button" aria-label="关闭连接测试结果" onClick={clearTest}><X size={13}/></button>}
            {(!official || ids.length > 1 || !isDefault) && <ProviderMenu label="更多连接操作" triggerContent={<Ellipsis size={16}/>} iconOnly busy={!desktop || busy}>
              {close => <>
                {!isDefault && <button role="menuitem" disabled={!!p?.credentialError} onClick={() => { close(true); reorder(moveConnection(ids, id, ids[0])); }}>
                  <ArrowUp size={14}/>设为新聊天默认</button>}
                {p && !managed && !official && <button role="menuitem" disabled={inUse || !!p.credentialError || !p.model}
                  title="发送测试请求，按供应商规则计费" onClick={() => { close(true); testConnection(p); }}><Zap size={14}/>测试连接</button>}
                {p && agent === 'claude' && !official && <button role="menuitem" aria-label={'配置 ' + name + ' 的 Claude 模型映射'}
                  onClick={() => { close(); mapModels(p); }}><Link2 size={14}/>模型映射</button>}
                {!managed && ids.length > 1 && <>
                  <hr/>
                  <button role="menuitem" aria-label={'上移 ' + name} disabled={sortingDisabled || !canMoveUp} onClick={() => { close(true); move(index, -1); }}><ArrowUp size={14}/>上移</button>
                  <button role="menuitem" aria-label={'下移 ' + name} disabled={sortingDisabled || index === ids.length - 1} onClick={() => { close(true); move(index, 1); }}><ArrowDown size={14}/>下移</button>
                </>}
                {p && !official && <>
                  <hr/>
                  {managed ? <button role="menuitem" className="is-danger" aria-label={'移除 ' + name} disabled={inUse}
                    title={p.source === 'magpie' ? '移除所有工具的托管 Magpie 连接，保留聊天记录' : '仅移除此连接'}
                    onClick={() => { close(true); removeMagpie(p); }}><Trash2 size={14}/>移除连接</button>
                    : <button role="menuitem" className="is-danger" aria-label={'删除 ' + name} disabled={!deletable}
                      onClick={() => { close(true); setDeleteIds([id]); }}><Trash2 size={14}/>删除连接</button>}
                </>}
              </>}
            </ProviderMenu>}
            {managed ? <PanelTop size={14}/> : <ChevronRight size={14}/>}
          </div>}
          {result?.phase === 'failed' && <p className="provider-test-error" role="alert">{result.detail}</p>}
        </div>;
      })}
      {!visible.length && <div className="provider-empty"><strong>没有匹配的连接</strong><p>可以试试其他连接名称或模型 ID。</p></div>}
    </div>
    <div className="provider-list-footer">
      <button type="button" disabled={busy} onClick={add}><span><Plus size={13}/></span>添加连接</button>
      {ids.length > 1 && <p>{query ? '清空搜索后可调整顺序' : <>拖动 <GripVertical size={13}/> 排序，或按 <kbd>Alt</kbd> + <kbd>↑</kbd> / <kbd>↓</kbd> · 第一项用于新聊天</>}</p>}
    </div>
  </section>;
}
