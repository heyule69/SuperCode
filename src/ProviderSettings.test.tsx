// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ProviderSettings from './ProviderSettings';
import type { AgentProfile, ProviderSettings as Config } from './types';
const mocks=vi.hoisted(()=>({call:vi.fn()}));
vi.mock('./api',()=>({desktop:true,call:mocks.call}));
let root:Root,node:HTMLDivElement;
const profiles:AgentProfile[]=[{id:'kimi',agent:'claude',name:'Kimi',model:'k3',hasCredential:true,current:false},{id:'glm',agent:'claude',name:'GLM',model:'glm-5.3',hasCredential:true,current:false}];
const order={claude:['@local','kimi','@official','glm'],codex:['@official'],opencode:['@local'],pi:['@local']};
let accounts:Promise<unknown[]>;
const button=(label:string)=>[...document.querySelectorAll<HTMLButtonElement>('button')].find(item=>item.textContent===label)!;
const tab=(agent:string)=>node.querySelector<HTMLButtonElement>(`#providers-${agent}-tab`)!;
const providerCard=(name:string)=>[...node.querySelectorAll<HTMLButtonElement>('.provider-preset')].find(item=>item.querySelector('strong')?.textContent===name)!;
beforeEach(()=>{
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;
  sessionStorage.clear();
  node=document.createElement('div');document.body.append(node);root=createRoot(node);
  accounts=Promise.resolve([{agent:'codex',loggedIn:true,method:'chatgpt'},{agent:'claude',loggedIn:false}]);
  mocks.call.mockReset();mocks.call.mockImplementation(async(command:string)=>command==='list_provider_accounts'?accounts:command==='list_official_accounts'?[{id:'@official',agent:'claude',name:'本机账号',loggedIn:false,current:false}]:undefined);
});
afterEach(async()=>{await act(async()=>root.unmount());node.remove();});
async function render(runningConnections: Record<string, string[]> = {}, updated = async () => {}){await act(async()=>root.render(<ProviderSettings profiles={profiles} officialAgents={['codex','claude']} order={order} runningConnections={runningConnections} updated={updated}/>));}
it('opens unreadable connections in the existing editor and explicitly saves the same connection after reconfiguration',async()=>{
  const reason='此连接配置无法解密或读取。原聊天和加密配置已保留，请重新填写连接地址、模型和 API Key 后保存。';
  const broken:AgentProfile={...profiles[0],hasCredential:false,credentialError:reason,models:[],model:null};
  const original=mocks.call.getMockImplementation()!;
  const settings:Config={id:broken.id,name:broken.name,agent:'claude',providerId:'custom',plan:'standard',protocol:'anthropic',baseUrl:'',model:'',models:[],hasCredential:false,credentialError:reason};
  mocks.call.mockImplementation(async(command:string,args:any)=>command==='get_provider_profile'?settings:command==='save_provider_profile'?{...broken,hasCredential:true,credentialError:undefined}:original(command,args));
  await act(async()=>root.render(<ProviderSettings profiles={[broken]} officialAgents={[]} order={{claude:[broken.id]}} updated={async()=>{}}/>));
  expect(savedCard('kimi').textContent).toContain('配置无法读取');
  await act(async()=>savedCard('kimi').click());
  expect(node.querySelector('[role="alert"]')?.textContent).toContain(reason);
  expect(button('测试').disabled).toBe(true);
  expect(node.querySelector<HTMLInputElement>('#provider-key')?.readOnly).toBe(false);
  await inputValue('provider-url','https://fixture.example/v1');await inputValue('provider-model-input','fixture-model');await inputValue('provider-key','replacement-fixture-key');
  await act(async()=>button('保存').click());
  expect(mocks.call).toHaveBeenCalledWith('save_provider_profile',expect.objectContaining({settings:expect.objectContaining({id:broken.id,apiKey:'replacement-fixture-key'})}));
  expect(node.querySelector('[role="alert"]')).toBeNull();
});
it('counts only configured suppliers and confirmed official logins, with no CLI placeholder',async()=>{
  await render();expect(tab('claude').textContent).toContain('2');expect(tab('codex').textContent).toContain('1');expect(tab('opencode').querySelector('span')).toBeNull();expect(tab('pi').querySelector('span')).toBeNull();
  expect(node.textContent).not.toContain('本机 CLI 配置');expect(node.textContent).not.toContain('Claude 官方账号');
  await act(async()=>tab('opencode').click());expect(node.textContent).toContain('暂无已配置连接');expect(node.querySelector('.provider-sort-row')).toBeNull();
});
it('starts Google sign-in with one button and reads its result automatically', async () => {
  const updated = vi.fn(async () => {});
  for (const agent of ['opencode-v2', 'pi', 'gemini']) {
    const title = agent === 'gemini' ? 'Antigravity CLI' : 'Google AI Ultra';
    mocks.call.mockImplementation(async method => {
      if (method === 'start_google_plan_login') return 'attempt';
      if (method === 'get_google_plan_login') return { phase: 'connected' };
      return [];
    });
    await render({}, updated);
    await act(async () => tab(agent).click());
    await act(async () => button('添加连接').click());
    await act(async () => providerCard(agent === 'gemini' ? 'Antigravity 官方登录' : title).click());
    expect(node.querySelector('code')).toBeNull();
    expect(button('设为新聊天默认')).toBeUndefined();
    await act(async () => button('使用 Google 登录').click());
    expect(mocks.call).toHaveBeenCalledWith('start_google_plan_login', { agent });
    expect(mocks.call).toHaveBeenCalledWith('get_google_plan_login', { agent, attemptId: 'attempt' });
    expect(node.textContent).toContain(title + ' 已连接');
    await act(async () => button('设为新聊天默认').click());
    expect(mocks.call).toHaveBeenCalledWith('use_official_account', { agent, accountId: null });
    expect(updated).toHaveBeenLastCalledWith(agent);
    await act(async () => button('所有连接').click());
  }
});

it('shows the browser handoff and cancels the pending attempt when leaving the Google login screen', async () => {
  mocks.call.mockImplementation(async method => {
    if (method === 'start_google_plan_login') return 'pending-attempt';
    if (method === 'get_google_plan_login') return { phase: 'browser' };
    return [];
  });
  await render();
  await act(async () => tab('opencode').click());
  await act(async () => button('添加连接').click());
  expect(providerCard('Google AI Ultra')).toBeUndefined();
  await act(async () => tab('opencode-v2').click());
  await act(async () => providerCard('Google AI Ultra').click());
  await act(async () => button('使用 Google 登录').click());
  expect(node.querySelector('[role="status"]')?.textContent).toContain('在浏览器完成 Google 登录');
  await act(async () => button('所有连接').click());
  expect(mocks.call).toHaveBeenCalledWith('cancel_google_plan_login', { agent: 'opencode-v2', attemptId: 'pending-attempt' });
});
it('passes the active Agent to CC Switch import and switches its scope with the provider tab',async()=>{
  const original=mocks.call.getMockImplementation()!;
  const path='C:\\Users\\全新用户\\.cc-switch\\cc-switch.db';
  mocks.call.mockImplementation(async(command:string,args:any)=>command==='scan_ccswitch'?{path,warnings:[],profiles:[{id:`${args.agent}:own`,agent:args.agent,name:`${args.agent} 专用配置`,current:true}]}:original(command,args));
  await render();await act(async()=>tab('codex').click());await act(async()=>button('连接工具').click());await act(async()=>button('从 CC Switch 导入').click());
  await act(async()=>{await vi.dynamicImportSettled();});
  expect(mocks.call).toHaveBeenCalledWith('scan_ccswitch',{path:null,agent:'codex'});
  expect(node.querySelector('.provider-picker-heading h3')?.textContent).toBe('CC Switch 导入 · Codex');
  expect(node.querySelector('.cc-source-list')?.textContent).toContain('codex 专用配置');
  await act(async()=>tab('claude').click());
  expect(mocks.call).toHaveBeenLastCalledWith('scan_ccswitch',{path,agent:'claude'});
  expect(node.querySelector('.provider-picker-heading h3')?.textContent).toBe('CC Switch 导入 · Claude Code');
  expect(node.querySelector('.cc-source-list')?.textContent).not.toContain('codex 专用配置');
  expect(button('导入所选 (1)').disabled).toBe(false);
  for (const agent of ['opencode', 'pi']) {
    await act(async()=>tab(agent).click());
    expect(mocks.call).toHaveBeenLastCalledWith('scan_ccswitch',{path,agent});
    expect(node.querySelector('.provider-picker-heading h3')?.textContent).toBe(`CC Switch 导入 · ${agent==='pi'?'Pi':'OpenCode 1'}`);
    expect(node.querySelector('.cc-source-list')?.textContent).toContain(`${agent} 专用配置`);
    expect(button('导入所选 (1)').disabled).toBe(false);
  }
});
it('leaves configured API connections visible while native login checks are pending',async()=>{
  let finish!:(value:unknown[])=>void;accounts=new Promise(resolve=>{finish=resolve;});
  await render();expect(node.querySelectorAll('.provider-sort-row')).toHaveLength(2);expect(tab('codex').textContent).toBe('Codex');
  await act(async()=>finish([{agent:'codex',loggedIn:true},{agent:'claude',loggedIn:false}]));expect(tab('codex').textContent).toContain('1');
});
it('does not relabel a filtered first row as default, and preserves hidden routes when sorting',async()=>{
  await render();expect(node.querySelector('.saved-provider-list')?.textContent).not.toContain('新聊天默认');
  await act(async()=>document.querySelector<HTMLButtonElement>('[aria-label="更多连接操作"]')!.click());
  await act(async()=>document.querySelector<HTMLButtonElement>('[aria-label="下移 Kimi"]')!.click());
  expect(mocks.call).toHaveBeenCalledWith('reorder_provider_connections',{agent:'claude',ids:['glm','kimi','@local','@official']});
});
it('hides an unavailable official account, retains API connections, and supports retry',async()=>{
  accounts=Promise.resolve([{agent:'codex',loggedIn:false,error:'账号检查失败'},{agent:'claude',loggedIn:false}]);
  await render();expect(tab('codex').textContent).toBe('Codex');expect(node.querySelectorAll('.provider-sort-row')).toHaveLength(2);expect(node.querySelector('[role="alert"]')?.textContent).toContain('账号检查失败');
  accounts=Promise.resolve([{agent:'codex',loggedIn:true},{agent:'claude',loggedIn:false}]);await act(async()=>button('连接工具').click());await act(async()=>button('刷新官方登录状态').click());
  expect(mocks.call).toHaveBeenCalledWith('list_provider_accounts',{force:true});expect(tab('codex').textContent).toContain('1');
});
it('keeps official login setup inside Add without listing an unconfigured connection',async()=>{
  await render();await act(async()=>button('添加连接').click());expect(providerCard('Claude 官方登录')).toBeDefined();expect(providerCard('ChatGPT 官方登录')).toBeUndefined();expect(node.querySelector('#provider-key')).toBeNull();expect(button('使用 API Key')).toBeUndefined();
});
it('opens account management first and only starts login after naming the additional account',async()=>{
  const original=mocks.call.getMockImplementation()!;
  mocks.call.mockImplementation(async(command:string,args:unknown)=>command==='start_official_account_login'?{accountId:'new-account',message:'请在浏览器完成登录'}:original(command,args));
  await render();await act(async()=>button('添加连接').click());await act(async()=>providerCard('Claude 官方登录').click());
  expect(mocks.call).toHaveBeenCalledWith('list_official_accounts',{agent:'claude',force:false});expect(node.querySelector('#provider-key')).toBeNull();expect(node.querySelector('#provider-url')).toBeNull();
  expect(mocks.call.mock.calls.some(([command])=>command==='start_official_account_login')).toBe(false);
  await act(async()=>button('添加账号').click());await act(async()=>{const input=node.querySelector<HTMLInputElement>('#official-account-name')!;Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,'工作账号');input.dispatchEvent(new Event('input',{bubbles:true}));});
  await act(async()=>node.querySelector('.official-account-add')!.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})));
  expect(mocks.call).toHaveBeenCalledWith('start_official_account_login',{agent:'claude',name:'工作账号'});expect(node.textContent).toContain('等待浏览器登录');
});
it('keeps the selected Agent while adding and exposes only its official login',async()=>{
  await render();await act(async()=>button('添加连接').click());await act(async()=>tab('codex').click());
  expect(providerCard('ChatGPT 官方登录')).toBeDefined();expect(providerCard('Claude 官方登录')).toBeUndefined();expect(providerCard('Anthropic API')).toBeUndefined();
  await act(async()=>providerCard('自定义 / 兼容 API').click());expect(node.querySelector('.provider-engine-note')?.textContent).toContain('Codex');expect(node.querySelector('#provider-protocol')?.textContent).toBe('OpenAI Responses');
});

it('can cancel Antigravity browser login without creating a legacy Gemini account', async () => {
  mocks.call.mockImplementation(async method => {
    if (method === 'start_google_plan_login') return 'antigravity-login';
    if (method === 'get_google_plan_login') return { phase: 'browser' };
    return [];
  });
  await render();
  await act(async () => tab('gemini').click());
  await act(async () => button('添加连接').click());
  await act(async () => providerCard('Antigravity 官方登录').click());
  await act(async () => button('使用 Google 登录').click());
  expect(node.textContent).toContain('在浏览器完成 Google 登录');
  expect(node.querySelector('#official-account-name')).toBeNull();
  await act(async () => button('取消登录').click());
  expect(mocks.call).toHaveBeenCalledWith('cancel_google_plan_login', { agent: 'gemini', attemptId: 'antigravity-login' });
  expect(mocks.call).not.toHaveBeenCalledWith('start_official_account_login', expect.anything());
});
it('uses fixed Anthropic Messages for Claude third-party connections',async()=>{
  await render();await act(async()=>button('添加连接').click());expect(providerCard('OpenAI API')).toBeUndefined();expect(providerCard('Groq')).toBeUndefined();await act(async()=>providerCard('Kimi / Moonshot').click());
  expect(node.querySelector('#provider-key')).not.toBeNull();expect(node.querySelector('#provider-protocol')?.textContent).toBe('Anthropic Messages');expect(node.querySelector('.provider-engine-note')?.textContent).toContain('Claude Code');
  expect(mocks.call.mock.calls.some(([command])=>command==='start_official_login')).toBe(false);
});
it.each([
  ['智谱 GLM','https://open.bigmodel.cn/api/v1','glm-5.3','https://docs.bigmodel.cn/cn/coding-plan/tool/codex'],
  ['DeepSeek','https://api.deepseek.com','deepseek-flash','https://api-docs.deepseek.com/quick_start/agent_integrations/codex/'],
])('configures %s on Codex with the documented Responses endpoint',async(name,url,model,docs)=>{
  await render();await act(async()=>tab('codex').click());await act(async()=>button('添加连接').click());
  await act(async()=>providerCard(name).click());
  expect(node.querySelector<HTMLInputElement>('#provider-url')!.value).toBe(url);
  expect(defaultModel()).toBe(model);
  expect(node.querySelector('#provider-protocol')?.textContent).toBe('OpenAI Responses');
  expect(node.querySelector('.provider-engine-note')?.textContent).toContain('Codex');
  await act(async()=>node.querySelector<HTMLButtonElement>('#provider-plan')!.click());
  expect([...document.querySelectorAll('[role="option"]')].every(option=>option.textContent?.includes('Responses'))).toBe(true);
  await act(async()=>node.querySelector<HTMLButtonElement>('#provider-plan')!.click());
  await act(async()=>node.querySelector<HTMLAnchorElement>('.provider-plan-help a')!.click());
  expect(mocks.call).toHaveBeenCalledWith('open_external_link',{url:docs});
});
it('separates subscription and pay-as-you-go Codex endpoints when changing plans',async()=>{
  await render();await act(async()=>tab('codex').click());await act(async()=>button('添加连接').click());
  await act(async()=>providerCard('火山方舟 / 豆包').click());
  expect(node.querySelector<HTMLInputElement>('#provider-url')!.value).toBe('https://ark.cn-beijing.volces.com/api/coding/v3');
  expect(defaultModel()).toBe('ark-code-latest');
  await act(async()=>{const input=node.querySelector<HTMLInputElement>('#provider-key')!;Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,'subscription-key');input.dispatchEvent(new Event('input',{bubbles:true}));});
  await selectValue('provider-plan', 'standard-responses');
  expect(node.querySelector<HTMLInputElement>('#provider-url')!.value).toBe('https://ark.cn-beijing.volces.com/api/v3');
  expect(defaultModel()).toBe('');
  expect(node.querySelector<HTMLInputElement>('#provider-key')!.value).toBe('');
  expect(node.querySelector('.provider-plan-help')?.textContent).toContain('按量 API Key');
});
it('keeps OpenCode and Pi API connections with their own engine rather than using another agent login',async()=>{
  await render();await act(async()=>tab('opencode').click());await act(async()=>button('添加连接').click());
  expect(providerCard('ChatGPT 官方登录')).toBeUndefined();await act(async()=>providerCard('OpenAI API').click());
  expect(node.querySelector('.provider-engine-note')?.textContent).toContain('OpenCode');expect(node.querySelector('#provider-key')).not.toBeNull();
  await act(async()=>button('所有连接').click());await act(async()=>tab('pi').click());await act(async()=>button('添加连接').click());await act(async()=>providerCard('Anthropic API').click());
  expect(node.querySelector('.provider-engine-note')?.textContent).toContain('Pi');expect(mocks.call.mock.calls.some(([command])=>command==='start_official_login')).toBe(false);
});
it('does not authorize managed accounts from a different logged-in native account',async()=>{
  const managed:AgentProfile={id:'account:one',accountId:'one',agent:'codex',name:'工作账号',officialAccount:true,model:'test-model',current:false,hasCredential:false};
  await act(async()=>root.render(<ProviderSettings profiles={[...profiles,managed]} officialAgents={['codex']} order={order} runningConnections={{}} updated={async()=>{}}/>));
  expect(tab('codex').textContent).toContain('1');await act(async()=>tab('codex').click());expect(node.querySelector('.saved-provider-list')?.textContent).not.toContain('工作账号');
});
const config = (id: string): Config => ({ id, agent:'claude',name:id === 'kimi' ? 'Kimi' : 'GLM',providerId:'custom',plan:'anthropic',protocol:'anthropic',baseUrl:'https://example.com',model:'test-model',models:['test-model'],hasCredential:true });
const savedCard = (id: string) => node.querySelector<HTMLButtonElement>(`[data-connection-id="${id}"] .saved-provider`)!;
const more = (id: string) => node.querySelector<HTMLButtonElement>(`[data-connection-id="${id}"] [aria-label="更多连接操作"]`)!;
const defaultModel = () => node.querySelector('.provider-model-row [aria-pressed=true] [title]')?.textContent ?? node.querySelector<HTMLInputElement>('#provider-model-input')?.value;
it('opens the editor in one click and returns to the filtered full-width list', async () => {
  const original = mocks.call.getMockImplementation()!;
  mocks.call.mockImplementation(async (command, args) => command === 'get_provider_profile' ? config(args.id) : original(command, args));
  await render();
  expect(node.querySelector('.provider-count')?.textContent).toBe('2');
  expect(savedCard('glm').querySelector('.provider-model-cell')?.textContent).toBe('glm-5.3');
  expect(savedCard('glm').querySelector('.provider-status')?.textContent).toBe('密钥已保存');
  await act(async () => {
    const search = node.querySelector<HTMLInputElement>('[aria-label="搜索模型连接"]')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'glm-5.3');
    search.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => savedCard('glm').click());
  expect(node.querySelector<HTMLInputElement>('#provider-name')?.value).toBe('GLM');
  expect(node.querySelector('.provider-editor-title h3')?.textContent).toBe('GLM');
  expect(mocks.call.mock.calls.filter(([command]) => command === 'get_provider_profile')).toEqual([['get_provider_profile', { id: 'glm' }]]);
  await act(async () => button('所有连接').click());
  expect(savedCard('glm')).not.toBeNull();
  expect(savedCard('kimi')).toBeNull();
  expect(node.querySelector('.provider-inspector')).toBeNull();
});
it('promotes the chosen row without dropping hidden routes or changing the API configuration', async () => {
  await render();
  await act(async () => more('glm').click());
  await act(async () => button('设为新聊天默认').click());
  expect(mocks.call).toHaveBeenCalledWith('reorder_provider_connections', { agent: 'claude', ids: ['glm', 'kimi', '@local', '@official'] });
  expect(mocks.call.mock.calls.some(([cmd]) => ['save_provider_profile', 'get_provider_profile'].includes(cmd))).toBe(false);
});
it('makes keyboard sorting available before entering batch management', async () => {
  await render();
  expect(node.querySelector('.provider-row-select')).toBeNull();
  const handle = node.querySelector<HTMLButtonElement>('[aria-label="调整 GLM 的顺序"]')!;
  expect(handle.disabled).toBe(false);
  await act(async () => handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', altKey: true, bubbles: true })));
  expect(mocks.call).toHaveBeenCalledWith('reorder_provider_connections', { agent: 'claude', ids: ['glm', 'kimi', '@local', '@official'] });
});
it('reveals a saved key and saves changes made directly in the field', async () => {
  const original = mocks.call.getMockImplementation()!;
  let storedKey = 'kimi-fixture-key';
  mocks.call.mockImplementation(async (command, args) => {
    if (command === 'get_provider_profile') return config(args.id);
    if (command === 'reveal_provider_api_key') return storedKey;
    if (command === 'save_provider_profile') {
      storedKey = args.settings.apiKey ?? storedKey;
      return profiles[0];
    }
    return original(command, args);
  });
  await render();
  await act(async () => savedCard('kimi').click());
  const keyField = () => node.querySelector<HTMLInputElement>('#provider-key')!;
  const eye = (action: string) => node.querySelector<HTMLButtonElement>(`[aria-label="${action} API Key"]`)!;
  expect(keyField().type).toBe('password');
  expect(keyField().value).toBe('');
  expect(keyField().placeholder).toContain('留空则保持不变');
  expect(button('更换')).toBeUndefined();
  expect(mocks.call).not.toHaveBeenCalledWith('reveal_provider_api_key', expect.anything());
  await act(async () => eye('显示').click());
  expect(mocks.call).toHaveBeenCalledWith('reveal_provider_api_key', { id: 'kimi' });
  expect(keyField().type).toBe('text');
  expect(keyField().value).toBe('kimi-fixture-key');
  expect(keyField().readOnly).toBe(false);
  await act(async () => eye('隐藏').click());
  expect(keyField().type).toBe('password');
  expect(keyField().value).toBe('');
  await act(async () => eye('显示').click());
  await act(async () => button('保存').click());
  expect(mocks.call).toHaveBeenLastCalledWith('save_provider_profile', { settings: expect.objectContaining({ apiKey: null }), activate: false });
  expect(keyField()).toBeNull();
  await act(async () => savedCard('kimi').click());
  expect(keyField().value).toBe('');
  await inputValue('provider-key', 'typed-key');
  expect(keyField().type).toBe('password');
  await act(async () => eye('显示').click());
  expect(keyField().value).toBe('typed-key');
  expect(mocks.call.mock.calls.filter(([command]) => command === 'reveal_provider_api_key')).toHaveLength(2);
  await act(async () => button('保存').click());
  expect(mocks.call).toHaveBeenLastCalledWith('save_provider_profile', { settings: expect.objectContaining({ apiKey: 'typed-key' }), activate: false });
  await act(async () => savedCard('kimi').click());
  await act(async () => eye('显示').click());
  expect(keyField().value).toBe('typed-key');
  await inputValue('provider-key', 'edited-visible-key');
  await act(async () => button('保存').click());
  expect(mocks.call).toHaveBeenLastCalledWith('save_provider_profile', { settings: expect.objectContaining({ apiKey: 'edited-visible-key' }), activate: false });
});
it('ignores a cancelled reveal response and permits retry after a read error', async () => {
  const original = mocks.call.getMockImplementation()!;
  let finish!: (key: string) => void;
  let attempt = 0;
  mocks.call.mockImplementation(async (command, args) => {
    if (command === 'get_provider_profile') return config(args.id);
    if (command !== 'reveal_provider_api_key') return original(command, args);
    if (++attempt === 1) return new Promise(resolve => { finish = resolve; });
    if (attempt === 2) throw Error('fixture read error');
    return 'fixture-key';
  });
  await render();
  await act(async () => savedCard('kimi').click());
  const press = async (label: string) => act(async () => node.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!.click());
  await press('显示 API Key');
  await press('取消读取 API Key');
  await act(async () => finish('cancelled-fixture-key'));
  expect(node.querySelector<HTMLInputElement>('#provider-key')?.value).toBe('');
  await press('显示 API Key');
  expect(node.querySelector('.credential-field [role="alert"]')?.textContent).toContain('无法读取');
  await press('显示 API Key');
  expect(node.querySelector<HTMLInputElement>('#provider-key')?.value).toBe('fixture-key');
  expect(node.querySelector('.credential-field [role="alert"]')).toBeNull();
});
it('keeps the test result beside the tested connection and allows retry and dismissal', async () => {
  const original = mocks.call.getMockImplementation()!;
  let finish!: (result: { model: string }) => void;
  mocks.call.mockImplementation(async (command, args) => {
    if (command !== 'test_provider_connection') return original(command, args);
    if (args.id === 'glm') throw Error('请检查 API Key');
    return new Promise(resolve => { finish = resolve; });
  });
  await render();
  await act(async () => more('kimi').click());
  await act(async () => button('测试连接').click());
  expect(more('kimi').disabled).toBe(true);
  expect(savedCard('kimi').querySelector('[role="status"]')?.textContent).toContain('正在测试连接');
  await act(async () => finish({ model: 'kimi-k3' }));
  const result = savedCard('kimi').querySelector('[role="status"]');
  expect(result?.textContent).toMatch(/连接正常 · \d+ ms/);
  expect(result?.getAttribute('title')).toContain('kimi-k3');
  expect(node.querySelector('.settings-feedback')).toBeNull();
  expect(more('kimi').disabled).toBe(false);
  await act(async () => more('glm').click());
  await act(async () => button('测试连接').click());
  expect(node.querySelector('[data-connection-id="glm"] [role="alert"]')?.textContent).toContain('请检查 API Key');
  expect(more('glm').disabled).toBe(false);
  await act(async () => node.querySelector<HTMLButtonElement>('[aria-label="关闭连接测试结果"]')!.click());
  expect(node.querySelector('[role="alert"]')).toBeNull();
});
it('shows the editor test result after saving and clears it when the configuration changes', async () => {
  const original = mocks.call.getMockImplementation()!;
  mocks.call.mockImplementation(async (command, args) => {
    if (command === 'get_provider_profile') return config(args.id);
    if (command === 'save_provider_profile') return profiles[0];
    if (command === 'test_provider_connection') return { model: 'kimi-k3' };
    return original(command, args);
  });
  await render();
  await act(async () => savedCard('kimi').click());
  await act(async () => button('测试').click());
  expect(mocks.call.mock.calls.map(([command]) => command).slice(-2)).toEqual(['save_provider_profile', 'test_provider_connection']);
  expect(node.querySelector('.provider-editor .provider-test-result code')?.textContent).toBe('kimi-k3');
  expect(node.querySelector('.settings-feedback')).toBeNull();
  await inputValue('provider-model-input', 'changed-model');
  await act(async () => node.querySelector('.add-model-row')!.dispatchEvent(new Event('submit', { bubbles:true, cancelable:true })));
  expect(defaultModel()).toBe('test-model');
  await act(async () => node.querySelector<HTMLButtonElement>('[aria-label="默认模型 changed-model"]')!.click());
  expect(defaultModel()).toBe('changed-model');
  expect(node.querySelector<HTMLButtonElement>('[title="移除模型 changed-model"]')!.disabled).toBe(true);
  expect(node.querySelector('.provider-test-result')).toBeNull();
});
it('allows adding a new supplier and editing another connection during a task', async () => {
  const original = mocks.call.getMockImplementation()!;
  const updated = vi.fn(async () => {});
  mocks.call.mockImplementation(async (command: string, args: any) => command === 'get_provider_profile' ? config(args.id) : command === 'save_provider_profile' ? {id:args.settings.id ?? 'new',agent:'claude',hasCredential:true,current:args.activate} : original(command,args));
  await render({claude:['kimi']}, updated);
  expect(savedCard('kimi').textContent).toContain('任务使用中');
  expect(button('添加连接').disabled).toBe(false); expect(button('连接工具').disabled).toBe(false);
  await act(async () => button('添加连接').click()); await act(async () => providerCard('Kimi / Moonshot').click());
  expect(node.querySelector<HTMLInputElement>('#provider-name')?.disabled).toBe(false);
  await act(async () => button('保存').click());
  expect(mocks.call).toHaveBeenCalledWith('save_provider_profile', { settings: expect.objectContaining({id:null,agent:'claude'}),activate:false });
  await act(async () => savedCard('glm').click());
  expect(node.querySelector<HTMLInputElement>('#provider-key')?.disabled).toBe(false);
  await act(async () => button('保存为默认').click());
  expect(mocks.call).toHaveBeenCalledWith('save_provider_profile', { settings: expect.objectContaining({id:'glm'}),activate:true });
  expect(updated).toHaveBeenCalledWith('claude');
});
it('opens the used supplier read-only, and reacts when its task starts or finishes', async () => {
  const original = mocks.call.getMockImplementation()!;
  mocks.call.mockImplementation(async (command: string, args: any) => command === 'get_provider_profile' ? config(args.id) : original(command,args));
  await render(); await act(async () => savedCard('kimi').click());
  expect(button('保存').disabled).toBe(false);
  await render({claude:['kimi']});
  expect(node.querySelector('[role="status"]')?.textContent).toContain('任务完成或停止后可编辑');
  for (const id of ['provider-name','provider-url','provider-key','provider-model-input']) expect(node.querySelector<HTMLInputElement>(`#${id}`)?.disabled).toBe(true);
  for (const label of ['保存','保存为默认','删除','测试','获取列表']) expect(button(label).disabled).toBe(true);
  await act(async () => button('保存').click());
  expect(mocks.call).not.toHaveBeenCalledWith('save_provider_profile', expect.anything());
  await render({codex:['kimi']}); expect(button('保存').disabled).toBe(false);
  await render({claude:['kimi']}); expect(button('保存').disabled).toBe(true);
  await render(); expect(button('保存').disabled).toBe(false);
});
it('permits default reordering without modifying a connection used by a task', async () => {
  await render({claude:['kimi']});
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="更多连接操作"]')!.click());
  expect(document.querySelector<HTMLButtonElement>('[aria-label="下移 Kimi"]')?.disabled).toBe(false);
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="下移 Kimi"]')!.click());
  expect(mocks.call).toHaveBeenCalledWith('reorder_provider_connections', {agent:'claude',ids:['glm','kimi','@local','@official']});
  expect(mocks.call).not.toHaveBeenCalledWith('save_provider_profile', expect.anything());
});

async function inputValue(id: string, value: string) {
  await act(async () => {
    const input = node.querySelector<HTMLInputElement>(`#${id}`)!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function selectValue(id: string, value: string) {
  await act(async () => node.querySelector<HTMLButtonElement>(`#${id}`)!.click());
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find(option => option.dataset.value === value)!.click());
}

it.each(['opencode', 'pi'].flatMap(agent => [false, true].map(hasCredential => ({ agent, hasCredential }))))('allows $agent saved protocol changes with saved credential=$hasCredential, preserving the connection and key', async ({ agent, hasCredential }) => {
  const own: AgentProfile = { id: 'api', agent, name: 'API', model: 'test-model', current: false, hasCredential };
  const settings: Config = { ...config('api'), agent, name: 'API', protocol: 'responses', plan: 'responses', hasCredential };
  const original = mocks.call.getMockImplementation()!;
  mocks.call.mockImplementation(async (command: string, args: any) => command === 'get_provider_profile' ? settings : command === 'save_provider_profile' ? own : original(command, args));
  await act(async () => root.render(<ProviderSettings profiles={[own]} officialAgents={[]} initialAgent={agent} updated={async () => {}}/>));
  await act(async () => savedCard('api').click());
  expect(node.querySelector<HTMLSelectElement>('#provider-protocol')!.disabled).toBe(false);
  await selectValue('provider-protocol', 'gemini');
  await act(async () => button('保存').click());
  expect(mocks.call).toHaveBeenCalledWith('save_provider_profile', { settings: expect.objectContaining({ id: 'api', protocol: 'gemini', plan: 'gemini', hasCredential, apiKey: null }), activate: false });
});

it('fetches models from an unsaved draft without a default model and retains its entered key and name', async () => {
  const original = mocks.call.getMockImplementation()!;
  mocks.call.mockImplementation(async (command: string, args: any) => command === 'fetch_provider_models_for_settings' ? ['returned-model', 'second-model'] : command === 'save_provider_profile' ? { id: 'new', agent: 'opencode', hasCredential: true, current: false } : original(command, args));
  await render(); await act(async () => tab('opencode').click()); await act(async () => button('添加连接').click()); await act(async () => providerCard('自定义 / 兼容 API').click());
  await inputValue('provider-name', '我的未保存连接'); await inputValue('provider-url', 'https://example.com/v1beta'); await inputValue('provider-key', 'draft-key'); await inputValue('provider-model-input', ''); await selectValue('provider-protocol', 'gemini');
  expect(button('获取列表').disabled).toBe(false);
  await act(async () => button('获取列表').click());
  expect(mocks.call).toHaveBeenCalledWith('fetch_provider_models_for_settings', { settings: expect.objectContaining({ id: null, name: '我的未保存连接', model: '', apiKey: 'draft-key', protocol: 'gemini', baseUrl: 'https://example.com/v1beta' }) });
  expect(mocks.call.mock.calls.some(([command]) => command === 'save_provider_profile')).toBe(false);
  expect(defaultModel()).toBe('returned-model');
  expect(node.querySelector<HTMLInputElement>('#provider-name')!.value).toBe('我的未保存连接');
  expect(node.querySelector<HTMLInputElement>('#provider-key')!.value).toBe('draft-key');
  expect(node.querySelector('.provider-editor-heading .connection-state')!.textContent).toBe('新连接');
  await act(async () => button('保存').click());
  expect(mocks.call).toHaveBeenCalledWith('save_provider_profile', { settings: expect.objectContaining({ id: null, apiKey: 'draft-key', model: 'returned-model', models: ['returned-model', 'second-model'] }), activate: false });
});

it('uses a saved key for unsaved protocol discovery without silently saving or replacing the default model', async () => {
  const original = mocks.call.getMockImplementation()!;
  const settings = { ...config('api'), agent: 'pi', name: 'API', protocol: 'responses', plan: 'responses' };
  const own = { id: 'api', agent: 'pi', name: 'API', model: 'test-model', current: false, hasCredential: true };
  mocks.call.mockImplementation(async (command: string, args: any) => command === 'get_provider_profile' ? settings : command === 'fetch_provider_models_for_settings' ? ['another-model'] : original(command, args));
  await act(async () => root.render(<ProviderSettings profiles={[own]} officialAgents={[]} initialAgent="pi" updated={async () => {}}/>));
  await act(async () => savedCard('api').click()); await selectValue('provider-protocol', 'chat'); await act(async () => button('获取列表').click());
  expect(mocks.call).toHaveBeenCalledWith('fetch_provider_models_for_settings', { settings: expect.objectContaining({ id: 'api', protocol: 'chat', apiKey: null, hasCredential: true }) });
  expect(mocks.call.mock.calls.some(([command]) => command === 'save_provider_profile')).toBe(false);
  expect(defaultModel()).toBe('test-model');
  expect(node.querySelector('.provider-model-list')!.textContent).toContain('another-model');
  expect(node.querySelector<HTMLInputElement>('#provider-key')!.value).toBe('');
});

it('retains a draft on model-discovery failure without creating a connection', async () => {
  const original = mocks.call.getMockImplementation()!;
  mocks.call.mockImplementation(async (command: string, args: any) => command === 'fetch_provider_models_for_settings' ? Promise.reject(new Error('HTTP 404')) : original(command, args));
  await render(); await act(async () => button('添加连接').click()); await act(async () => providerCard('自定义 / 兼容 API').click()); await inputValue('provider-url', 'https://example.com'); await inputValue('provider-key', 'draft-key'); await inputValue('provider-model-input', '');
  await act(async () => button('获取列表').click());
  expect(node.querySelector('[role="alert"]')!.textContent).toContain('HTTP 404');
  expect(node.querySelector<HTMLInputElement>('#provider-key')!.value).toBe('draft-key');
  expect(mocks.call.mock.calls.some(([command]) => command === 'save_provider_profile')).toBe(false);
});

it('deletes a connection from its details menu only after naming it in the confirmation', async () => {
  const updated = vi.fn(async () => {}); await render({}, updated);
  expect(node.querySelector('button button')).toBeNull();
  await act(async () => node.querySelector<HTMLButtonElement>('[aria-label="更多连接操作"]')!.click());
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="删除 Kimi"]')!.click());
  expect(node.querySelector('[aria-label="确认删除连接"]')!.textContent).toContain('Kimi');
  expect(node.querySelector('[aria-label="确认删除连接"]')!.textContent).toContain('API Key');
  expect(mocks.call.mock.calls.some(([command]) => command === 'delete_provider_profiles')).toBe(false);
  await act(async () => button('确认删除 1 个连接').click());
  expect(mocks.call).toHaveBeenCalledWith('delete_provider_profiles', { agent: 'claude', ids: ['kimi'] });
  expect(updated).toHaveBeenCalledOnce();
});

it('selects and atomically deletes multiple connections, with select-all and partial selection accessible', async () => {
  await render(); await act(async () => button('批量管理').click()); const all = () => node.querySelector<HTMLInputElement>('[aria-label="全选当前可删除连接"]')!;
  await act(async () => node.querySelector<HTMLInputElement>('[aria-label="选择 Kimi"]')!.click());
  expect(all().indeterminate).toBe(true); expect(button('删除所选 (1)').disabled).toBe(false);
  await act(async () => all().click()); expect(all().checked).toBe(true); expect(all().indeterminate).toBe(false);
  await act(async () => button('删除所选 (2)').click());
  expect(node.querySelector('[aria-label="确认删除连接"]')!.textContent).toContain('Kimi、GLM');
  await act(async () => button('确认删除 2 个连接').click());
  expect(mocks.call).toHaveBeenCalledWith('delete_provider_profiles', { agent: 'claude', ids: ['kimi', 'glm'] });
  expect(mocks.call.mock.calls.filter(([command]) => command === 'delete_provider_profiles')).toHaveLength(1);
});

it('select-all targets only visible idle connections, and rechecks task use before deletion', async () => {
  await render({ claude: ['kimi'] });
  await act(async () => node.querySelector<HTMLButtonElement>('[aria-label="更多连接操作"]')!.click());
  expect(document.querySelector<HTMLButtonElement>('[aria-label="删除 Kimi"]')!.disabled).toBe(true);
  await act(async () => button('批量管理').click());
  expect(node.querySelector<HTMLInputElement>('[aria-label="选择 Kimi"]')!.disabled).toBe(true);
  await act(async () => node.querySelector<HTMLInputElement>('[aria-label="全选当前可删除连接"]')!.click()); await act(async () => button('删除所选 (1)').click());
  expect(node.querySelector('[aria-label="确认删除连接"]')!.textContent).toContain('GLM');
  await render({ claude: ['kimi', 'glm'] }); expect(button('确认删除 1 个连接').disabled).toBe(true);
  await act(async () => button('确认删除 1 个连接').click()); expect(mocks.call.mock.calls.some(([command]) => command === 'delete_provider_profiles')).toBe(false);
  await act(async () => button('取消').click()); await render();
  await act(async () => { const input = node.querySelector<HTMLInputElement>('[aria-label="搜索模型连接"]')!; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Kimi'); input.dispatchEvent(new Event('input', { bubbles: true })); });
  await act(async () => node.querySelector<HTMLInputElement>('[aria-label="全选当前可删除连接"]')!.click()); await act(async () => button('删除所选 (1)').click()); await act(async () => button('确认删除 1 个连接').click());
  expect(mocks.call).toHaveBeenCalledWith('delete_provider_profiles', { agent: 'claude', ids: ['kimi'] });
});

it('keeps native official accounts out of deletion and opens account management without logging out', async () => {
  await render(); await act(async () => tab('codex').click());
  expect(button('批量管理')).toBeUndefined();
  expect(node.querySelector('[aria-label="更多连接操作"]')).toBeNull(); expect(node.querySelector('.provider-row-select')).toBeNull();
  await act(async () => savedCard('@official').click()); expect(mocks.call).toHaveBeenCalledWith('list_official_accounts', { agent: 'codex', force: false });
  expect(mocks.call.mock.calls.some(([command]) => ['delete_provider_profiles', 'remove_official_account', 'logout_agent_account'].includes(command))).toBe(false);
});

it('offers Antigravity CLI with its native API protocol and Google official login', async () => {
  await render(); expect(tab('gemini')).toBeDefined(); await act(async () => tab('gemini').click()); await act(async () => button('添加连接').click());
  expect(node.querySelector('.provider-api-heading')!.textContent).toContain('Gemini API');
  expect(node.querySelector('.official-login-card')?.textContent).toContain('Antigravity 官方登录');
});

it.each(['opencode', 'pi'])('protects %s protocol changes only while that saved connection is in use', async agent => {
  const own: AgentProfile = { id: 'api', agent, name: 'API', model: 'test-model', current: false, hasCredential: true };
  const settings: Config = { ...config('api'), agent, name: 'API', protocol: 'responses', plan: 'responses' };
  const original = mocks.call.getMockImplementation()!;
  mocks.call.mockImplementation(async (command: string, args: any) => command === 'get_provider_profile' ? settings : original(command, args));
  const paint = async (runningConnections: Record<string, string[]>) => act(async () => root.render(<ProviderSettings profiles={[own]} officialAgents={[]} initialAgent={agent} runningConnections={runningConnections} updated={async () => {}}/>));
  await paint({}); await act(async () => savedCard('api').click()); await selectValue('provider-protocol', 'chat');
  await paint({ [agent]: ['api'] }); expect(node.querySelector<HTMLSelectElement>('#provider-protocol')!.disabled).toBe(true);
  await paint({ [agent === 'pi' ? 'opencode' : 'pi']: ['api'] }); expect(node.querySelector<HTMLSelectElement>('#provider-protocol')!.disabled).toBe(false);
  expect(node.querySelector<HTMLButtonElement>('#provider-protocol')!.textContent).toContain('OpenAI Chat');
});

it('keeps all selected rows and the confirmation when an atomic deletion fails', async () => {
  const original = mocks.call.getMockImplementation()!;
  mocks.call.mockImplementation(async (command: string, args: any) => command === 'delete_provider_profiles' ? Promise.reject(new Error('任务使用中的连接不能删除')) : original(command, args));
  const updated = vi.fn(async () => {}); await render({}, updated);
  await act(async () => button('批量管理').click());
  await act(async () => node.querySelector<HTMLInputElement>('[aria-label="全选当前可删除连接"]')!.click()); await act(async () => button('删除所选 (2)').click()); await act(async () => button('确认删除 2 个连接').click());
  expect(node.querySelector('[role="alert"]')!.textContent).toContain('任务使用中');
  expect(node.querySelectorAll('.provider-sort-row')).toHaveLength(2);
  expect(node.querySelectorAll<HTMLInputElement>('.provider-row-select:checked')).toHaveLength(2);
  expect(button('确认删除 2 个连接').disabled).toBe(false); expect(updated).not.toHaveBeenCalled();
});
