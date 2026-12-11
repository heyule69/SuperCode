import type { Provider } from './types';

export const protocolLabels: Record<string, string> = { anthropic: 'Anthropic Messages', responses: 'OpenAI Responses', chat: 'OpenAI Chat Completions', gemini: 'Gemini API' };
export const agentProtocols: Record<string, string[]> = {
  claude: ['anthropic'], codex: ['responses'], opencode: ['anthropic', 'responses', 'chat', 'gemini'], 'opencode-v2': ['anthropic', 'responses', 'chat', 'gemini'], pi: ['anthropic', 'responses', 'chat', 'gemini'], gemini: ['gemini'],
};
export function providersForAgent(providers: Provider[], agent: string): Provider[] {
  const protocols = agentProtocols[agent] ?? [];
  return providers.map(provider => ({ ...provider, presets: provider.presets.filter(preset => protocols.includes(preset.protocol)) })).filter(provider => provider.presets.length > 0);
}
export function officialProvider(agent: string) {
  return agent === 'claude' ? { id: 'anthropic', name: 'Claude 官方登录' } : agent === 'codex' ? { id: 'openai', name: 'ChatGPT 官方登录' } : agent === 'gemini' ? { id: 'google', name: 'Antigravity 官方登录' } : googlePlanAgent(agent) ? { id: 'google', name: 'Google AI Ultra' } : null;
}
export const googlePlanAgent = (agent: string) => agent === 'opencode-v2' || agent === 'pi';

export const usesGoogleBrowserLogin = (agent: string) => agent === 'gemini' || googlePlanAgent(agent);
