import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, LoaderCircle } from 'lucide-react';
import { call } from './api';
import type { AgentProfile } from './types';
import { SelectField } from './SelectField';
import { ProviderIcon } from './AgentIcon';

export interface ClaudeMapping {
  mode: 'follow' | 'mapped';
  sonnet: string; opus: string; haiku: string; fable: string; subagent: string;
  forceSubagent: boolean;
}
const roles = ['sonnet', 'opus', 'haiku', 'fable', 'subagent'] as const;
const labels = { sonnet: 'Sonnet', opus: 'Opus', haiku: 'Haiku', fable: 'Fable', subagent: 'Subagent' };

export function ClaudeModelMapping({ profile, busy, inUse, back, save }: {
  profile: AgentProfile; busy: boolean; inUse: boolean; back: () => void; save: (mapping: ClaudeMapping) => void;
}) {
  const [mapping, setMapping] = useState<ClaudeMapping>();
  const [error, setError] = useState('');
  useEffect(() => {
    let disposed = false;
    setMapping(undefined); setError('');
    void call<ClaudeMapping>('get_claude_model_mapping', { id: profile.id }).then(value => {
      if (!disposed) setMapping(value);
    }).catch(error => { if (!disposed) setError(error instanceof Error ? error.message : String(error)); });
    return () => { disposed = true; };
  }, [profile.id]);
  const modelOptions = useMemo(() => [
    { value: '', label: '跟随当前主模型' },
    ...[...new Set([profile.model, ...(profile.models ?? [])].filter((model): model is string => !!model))]
      .map(model => ({ value: model, label: model })),
  ], [profile.model, profile.models]);
  const disabled = busy || inUse;
  return <form className="claude-model-mapping" aria-label="Claude 模型映射" onSubmit={event => { event.preventDefault(); if (mapping && !disabled) save(mapping); }}>
    <header className="settings-page-heading claude-mapping-header">
      <div className="claude-mapping-heading">
        <h2>Claude 模型映射</h2>
        <p className="claude-mapping-connection"><ProviderIcon provider={profile.modelSource?.providerId ?? profile.providerId ?? 'custom'} name={profile.name}/><span>{profile.name}</span></p>
      </div>
      <button type="button" className="quiet-button" disabled={busy} onClick={back}><ArrowLeft size={15}/>返回连接</button>
    </header>
    <div className="claude-mapping-body">
      {error ? <p className="cc-error" role="alert">{error}</p> : !mapping ? <p className="claude-mapping-loading" role="status"><LoaderCircle size={15} className="spin"/>正在读取模型映射…</p> : <>
        {inUse ? <p className="provider-runtime-hint" role="status">此连接正被任务使用，暂不可修改。</p> : null}
        <div className="claude-mapping-card">
          <fieldset disabled={disabled} className="claude-mapping-mode">
            <legend className="sr-only">模型策略</legend>
            <div className="claude-mapping-mode-line"><span aria-hidden="true">模型策略</span>
              <div className="claude-mapping-choices">
                <label className="claude-mapping-choice"><input type="radio" name="claude-model-mode" value="follow" aria-label="跟随当前主模型" checked={mapping.mode === 'follow'} onChange={() => setMapping({ ...mapping, mode: 'follow' })}/><span>跟随主模型</span></label>
                <label className="claude-mapping-choice"><input type="radio" name="claude-model-mode" value="mapped" aria-label="按角色独立映射" checked={mapping.mode === 'mapped'} onChange={() => setMapping({ ...mapping, mode: 'mapped' })}/><span>独立映射</span></label>
              </div>
            </div>
          </fieldset>
          {mapping.mode === 'mapped' ? <fieldset disabled={disabled} className="claude-mapping-fields">
            <legend className="sr-only">角色模型</legend>
            {roles.map(role => <div className="claude-mapping-row" key={role}>
              <label htmlFor={`claude-mapping-${role}`} title={role === 'subagent' ? '未指定角色时使用的子智能体模型' : undefined}>{labels[role]}</label>
              <SelectField id={`claude-mapping-${role}`} label={labels[role]} editable align="end" disabled={disabled} options={modelOptions} limit={100}
                value={mapping[role]} placeholder="跟随当前主模型" onChange={value => setMapping({ ...mapping, [role]: value })}/>
            </div>)}
            <label className="claude-mapping-force" title="固定后，常规子智能体统一使用 Subagent 模型；留空时跟随主模型。分叉及显式继承主模型的技能子任务仍使用主模型。需要 Claude Code 2.1.257 或更新版本。">
              <span>固定子智能体</span><input type="checkbox" role="switch" aria-label="固定子智能体模型" checked={mapping.forceSubagent} onChange={event => setMapping({ ...mapping, forceSubagent: event.target.checked })}/>
            </label>
          </fieldset> : null}
        </div>
      </>}
    </div>
    {mapping && !error ? <footer className="claude-mapping-footer">
      <span>下次发送生效</span>
      <button type="submit" className="primary-button" aria-label="保存模型映射" disabled={disabled}>{busy ? <LoaderCircle size={15} className="spin"/> : null}保存映射</button>
    </footer> : null}
  </form>;
}
