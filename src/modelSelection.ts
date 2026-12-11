import type { AgentProfile } from './types';
import type { Draft, DraftModel } from './workspaceState';

const prefix = 'supercode.model-selection.v1:';
const labelStorageKey = 'supercode.model-labels.v1';
const maxModelLabels = 40;

function modelLabelKey(agent: string, connectionId: string, model: string) {
  if (!agent || !connectionId || !model || agent.length > 64 || connectionId.length > 256 || model.length > 256) return;
  return JSON.stringify([agent, connectionId, model]);
}

function readModelLabels(): Record<string, string> {
  try {
    const raw = localStorage.getItem(labelStorageKey);
    if (!raw || raw.length > 64 * 1024) return {};
    const labels: unknown = JSON.parse(raw);
    return labels && typeof labels === 'object' && !Array.isArray(labels) ? labels as Record<string, string> : {};
  } catch { return {}; }
}

export function loadModelLabel(agent: string, connectionId: string, model: string) {
  const key = modelLabelKey(agent, connectionId, model);
  if (!key) return;
  const label = readModelLabels()[key];
  if (typeof label === 'string' && label && label.length <= 256) return label;
}

// Display names never participate in model discovery or connection validation.
export function rememberModelLabel(agent: string, connectionId: string, model: string, label: string) {
  const key = modelLabelKey(agent, connectionId, model);
  if (!key || !label || label === model || label.length > 256) return;
  const labels = readModelLabels();
  if (labels[key] === label) return;
  delete labels[key];
  labels[key] = label;
  try { localStorage.setItem(labelStorageKey, JSON.stringify(Object.fromEntries(Object.entries(labels).slice(-maxModelLabels)))); }
  catch { /* The active selection can still be displayed using the model ID. */ }
}

const hasConnection = (agent: string, selection: DraftModel, profiles: AgentProfile[], officialAgents: string[]) =>
  profiles.some(profile => profile.agent === agent && profile.id === selection.connectionId)
  || selection.connectionId === '@official' && officialAgents.includes(agent);

export function loadModelSelection(agent: string, profiles: AgentProfile[], officialAgents: string[]): DraftModel | undefined {
  try {
    const value = JSON.parse(localStorage.getItem(prefix + agent) ?? 'null');
    if (!value || typeof value.connectionId !== 'string' || typeof value.model !== 'string' || !value.model
      || value.connectionId.length > 256 || value.model.length > 256 || typeof value.effort !== 'string' || value.effort.length > 64) return;
    if (value.serviceTier != null && value.serviceTier !== 'fast' && value.serviceTier !== 'default' && value.serviceTier !== 'ultrafast') return;
    if (!hasConnection(agent, value, profiles, officialAgents)) return;
    return { connectionId: value.connectionId, model: value.model, effort: value.effort, ...(value.serviceTier ? { serviceTier: value.serviceTier } : {}) };
  } catch { return; }
}

export function saveModelSelection(agent: string, selection: DraftModel) {
  localStorage.setItem(prefix + agent, JSON.stringify({ connectionId: selection.connectionId, model: selection.model, effort: selection.effort ?? '', ...(selection.serviceTier ? { serviceTier: selection.serviceTier } : {}) }));
}

export function initialModelSelection(agent: string, profiles: AgentProfile[], officialAgents: string[], draft?: Draft, fresh = false) {
  const recent = loadModelSelection(agent, profiles, officialAgents);
  const selection = draft?.selection && hasConnection(agent, draft.selection, profiles, officialAgents) ? draft.selection : undefined;
  // An unfinished draft retains its own options; a fresh window prefers the last explicit choice.
  return !fresh && (draft?.text || draft?.attachments.length) ? selection ?? recent : recent ?? selection;
}
