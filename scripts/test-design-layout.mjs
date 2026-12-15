// Run against an isolated local app server. PLAYWRIGHT_MODULE may point to a shared installed runtime.
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
import fs from 'node:fs';
import assert from 'node:assert/strict';
const dir = process.env.SUPERCODE_LAYOUT_OUTPUT || '.supercode/design-implementation';
fs.mkdirSync(dir, { recursive: true });
const baseUrl = process.env.SUPERCODE_TEST_URL || 'http://127.0.0.1:1420';
const results = [];
function fixture({ theme, draft, active, chatEffects = false, emptyProjects = false, delayStartup = false }) {
  localStorage.clear();
  localStorage.setItem('supercode.theme', theme);
  localStorage.setItem('supercode.preferences', JSON.stringify({ theme, prism:chatEffects?{codeGradient:true,codeGlow:true,streamCursor:true,sessionRing:true}:undefined, defaultAgent: 'codex', autoTranslateReplies: false, animations: true, uiSize: 13, chatSize: 14 }));
  localStorage.setItem('supercode.context', 'true');
  localStorage.setItem('supercode.panel-widths.content', JSON.stringify({ left: 288, right: 520 }));
  if (active) { localStorage.setItem('supercode.session', 'fixture-chat'); localStorage.setItem('supercode.project', 'p'); }
  const projects = emptyProjects ? [] : [{ id: 'p', name: '隔离项目', path: 'D:/fixture' }];
  const profile = { id: 'test:codex', agent: 'codex', name: '隔离模型目录', model: 'test-model', hasCredential: true, current: true, providerId: 'custom', models: ['test-model', 'test-model-2'] };
  const source = { providerId: 'custom', providerName: '隔离供应商', mark: 'T', available: true };
  const models = Array.from({ length: 16 }, (_, index) => ({ id: `test-model${index || ''}`, model: index ? `test-model-${index + 1}` : 'test-model', displayName: `模型 ${index + 1}`, isDefault: !index, supportedReasoningEfforts: ['low', 'medium', 'high', 'xhigh'].map(reasoningEffort => ({ reasoningEffort, description: '' })) }));
  let seq = 0;
  const callbacks = new Map(), events = new Map();
  window.__emit = (name, payload) => { for (const [id, key] of events) if (key === name) callbacks.get(id)?.({ event: name, id, payload }); };
  window.__calls = [];
  const startupGates = new Map();
  if (delayStartup) {
    window.__releaseStartup = {};
    for (const command of ['bootstrap', 'list_messages']) {
      startupGates.set(command, new Promise(resolve => { window.__releaseStartup[command] = resolve; }));
    }
  }
  window.isTauri = true;
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
    transformCallback: callback => { const id = ++seq; callbacks.set(id, callback); return id; },
    unregisterCallback: id => callbacks.delete(id),
    convertFileSrc: () => '',
    invoke: async (command, args = {}) => {
      window.__calls.push([command, args]);
      if (startupGates.has(command)) await startupGates.get(command);
      if (command === 'plugin:event|listen') { events.set(args.handler, args.event); return args.handler; }
      if (command === 'plugin:event|unlisten') { events.delete(args.eventId); return; }
      if (command.startsWith('plugin:')) return false;
      if (command === 'bootstrap') return { projects, sessions: active ? [{ id: 'fixture-chat', projectId: 'p', title: chatEffects?'检查外观设置':'设计回归样例', agent: 'codex', model: 'test-model', connectionId: profile.id, status: chatEffects ? 'running' : 'idle', nativeId: chatEffects?'stream-test':null, turnId: chatEffects?'example':null, updatedAt: 1 }] : [], profiles: [profile], officialAgents: [], agents: ['codex','claude'].map(id => ({ id, name: id === 'codex' ? 'Codex' : 'Claude Code', installed: true, connected: true, path: '' })), codexPath: null, loadMcp: false, sidebar: { projects: {}, sessions: {}, sections: [] } };
      if (command === 'get_model_source') return source;
      if (command === 'get_linkage_state') return { configuration: null, worker: null, messages: [], active: false };
      if (command === 'list_models') return { data: models, source };
      if (command === 'list_messages' && chatEffects) return [
        { id:'ask',seq:1,sessionId:'fixture-chat',role:'user',kind:'userMessage',text:'请帮我检查代码',data:null },
        { id:'resp',seq:2,sessionId:'fixture-chat',role:'assistant',kind:'agentMessage',
          text:'## 检查范围\n\n'+['配色方案','玻璃折射','壁纸图库','智能取色','自定义背景','代码预览','文件预览','变更对比','滚动定位','窗口尺寸','代码字号','主题切换','键盘导航','方案导入','视频播放','任务状态'].map(x=>'- '+x).join('\n')+'\n\n## 代码预览\n\n以下示例展示不同语法元素的配色。\n\n```ts\nexport function greet(name: string) {\n  const title = "SuperCode"\n  return title + " · " + name\n}\n```\n\n正在整理**检查结果**',
          data:{phase:'final_answer',status:'inProgress',turnId:'example'} },
      ];
      if (command === 'list_messages') return active ? [
        { id: 'question', seq: 1, sessionId: 'fixture-chat', role: 'user', kind: 'userMessage', text: '检查设计实现', data: null },
        { id: 'reply', seq: 2, sessionId: 'fixture-chat', role: 'assistant', kind: 'agentMessage', text: '# 实现结果\n\n保留原有主题与底部输入框。\n\n## 验证\n\n- 菜单按聊天列定位\n- 设置往返保留草稿', data: { phase: 'final_answer' } },
        { id: 'run', seq: 3, sessionId: 'fixture-chat', role: 'activity', kind: 'runMarker', text: '', data: { status: 'completed' } },
      ] : [];
      if (['pending_requests','list_provider_accounts','list_followups','resolve_artifact_references'].includes(command)) return [];
      if (command === 'get_usage') return { records: [] };
      if (command === 'followup_capabilities') return {};
      if (command === 'workspace_changes') return { files: [], diff: '', branch: '', isGit: false };
      if (command === 'list_workspace_directory') return { entries: [], truncated: false };
      if (command === 'list_local_skills') return { skills: [] };
      if (command === 'list_extensions') return { plugins: [], mcp: [], warnings: [] };
      if (command === 'get_app_version') return '0.2.30';
      if (command === 'app_update_status') return { currentVersion: '0.2.30', latestVersion: null, phase: 'current', notes: '', automatic: false, progress: 0 };
      if (command === 'storage_summary') return { categories: [], pendingRestore: false };
      if (command === 'runtime_info') return { running: false, shellBytes: 0, agentBytes: 0, requests: [], idleReleaseSeconds: 300 };
      if (command === 'read_frontend_settings') return null;
      return null;
    },
  };
  window.__draft = draft;
}
async function metrics(page) {
  return page.locator('.workspace').evaluate(element => {
    const input = element.querySelector('textarea[aria-label="消息"]');
    const rect = input.getBoundingClientRect(), composer = element.querySelector('.composer-area').getBoundingClientRect();
    const ancestors = []; let parent = input.parentElement;
    while (parent) { ancestors.push({ name: parent.className, x: parent.scrollLeft, y: parent.scrollTop, width: parent.clientWidth, scrollWidth: parent.scrollWidth }); parent = parent.parentElement; }
    return { input: rect.toJSON(), composer: composer.toJSON(), ancestors, host: element.getBoundingClientRect().toJSON(), surface: element.closest('.conversation-surface').getBoundingClientRect().toJSON() };
  });
}
async function watchFrames(page) {
  await page.evaluate(() => {
    window.__layoutFrames = [];
    const until = performance.now() + 300;
    function sample() {
      const input = document.querySelector('.workspace textarea[aria-label="消息"]');
      if (input?.getClientRects().length) {
        const box = input.getBoundingClientRect();
        const host = input.closest('.workspace');
        window.__layoutFrames.push({ x: box.x, y: box.y, width: box.width, height: box.height, scrollLeft: host.scrollLeft, widthOverflow: host.scrollWidth - host.clientWidth });
      }
      if (performance.now() < until) requestAnimationFrame(sample);
    }
    requestAnimationFrame(sample);
  });
}
async function verifySearchField(input, height) {
  const field = input.locator("..");
  const before = await field.boundingBox();
  await input.focus();
  const state = await input.evaluate(element => {
    const frame = element.parentElement;
    const outer = getComputedStyle(frame), inner = getComputedStyle(element);
    return { height: frame.clientHeight + 2, outer: outer.borderTopWidth, border: inner.borderTopWidth,
      outline: inner.outlineStyle, innerShadow: inner.boxShadow };
  });
  assert.deepEqual(state, { height, outer: "1px", border: "0px", outline: "none", innerShadow: "none" });
  const geometry = await input.boundingBox();
  await input.fill("查询示例");
  const clear = field.getByRole("button", { name: "清空搜索", exact: true });
  assert.equal(await clear.isEnabled(), true);
  const afterTyping = await input.boundingBox();
  for (const key of ["x", "width", "height"]) assert.equal(afterTyping[key], geometry[key], "showing clear must preserve horizontal layout and height");
  await clear.click();
  assert.equal(await input.inputValue(), "");
  assert.equal(await input.evaluate(element => document.activeElement === element), true);
  assert.deepEqual(await field.boundingBox(), before);
}
async function verifyComposerFocus(input, page) {
  const style = () => input.evaluate(element => {
    const composer = element.closest('.composer');
    const outer = getComputedStyle(composer), inner = getComputedStyle(element);
    return { border: outer.borderTop, outerShadow: outer.boxShadow, outerOutline: outer.outlineStyle,
      innerShadow: inner.boxShadow, innerOutline: inner.outlineStyle, caret: inner.caretColor, text: inner.color,
      smooth: !!element.parentElement.querySelector('.cp-smooth-caret[data-codex-prism-caret-visible="1"]') };
  });
  await input.evaluate(element => element.blur());
  const resting = await style();
  assert.equal(resting.outerShadow, 'none');
  assert.equal(resting.outerOutline, 'none');
  assert.equal(resting.innerShadow, 'none');
  assert.equal(resting.innerOutline, 'none');
  assert.equal(resting.caret, resting.text);
  assert.equal(resting.smooth, false);
  async function verifyFocus(source) {
    const focused = await style();
    const caret = focused.smooth ? 'rgba(0, 0, 0, 0)' : resting.text;
    assert.deepEqual(focused, { ...resting, caret, smooth: focused.smooth }, source + ' focus must preserve the border and show one caret');
  }
  await input.click();
  await verifyFocus('click');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  assert.equal(await input.evaluate(element => document.activeElement === element && element.matches(':focus-visible')), true);
  await verifyFocus('keyboard');
}
function stable(before, after, name) {
  for (const key of ['x','y','width','height']) assert(Math.abs(before.input[key] - after.input[key]) < 1, `${name}: input ${key} ${before.input[key]} -> ${after.input[key]}`);
  assert(after.ancestors.every((value,index) => value.x === 0 && value.y === before.ancestors[index]?.y && (!/^(workspace|app|chat-scroll)( |$)/.test(value.name) || value.scrollWidth <= value.width + 1)), `${name}: ancestor overflow ${JSON.stringify(after.ancestors)}`);
}
async function verifyProjectEntries(browser) {
  const entries = [];
  for (const emptyProjects of [true, false]) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
    await context.addInitScript(fixture, { theme: 'dark', draft: '', active: false, emptyProjects });
    const page = await context.newPage();
    await page.goto(baseUrl);
    const projects = page.getByRole('region', { name: '项目列表' });
    const row = projects.locator(emptyProjects ? '.empty-project' : '.project-heading');
    await row.waitFor();
    entries.push(await row.evaluate(element => {
      const icon = element.querySelector('.project-folder-glyph > svg:last-child');
      const label = element.querySelector('.project-row > span, :scope > span:last-child');
      const rowBounds = element.getBoundingClientRect();
      const iconBounds = icon.getBoundingClientRect();
      return { width: iconBounds.width, height: iconBounds.height, stroke: parseFloat(getComputedStyle(icon).strokeWidth),
        rowHeight: rowBounds.height, iconLeft: iconBounds.left - rowBounds.left, labelLeft: label.getBoundingClientRect().left - rowBounds.left };
    }));
    if (emptyProjects) await projects.screenshot({ path: `${dir}/add-project.png`, animations: 'disabled' });
    await context.close();
  }
  assert.deepEqual(entries[0], { width: 16, height: 16, stroke: 1.65, rowHeight: 32, iconLeft: 14, labelLeft: 38 });
  assert.deepEqual(entries[1], entries[0], 'empty and populated project rows share the same folder and alignment');
}
async function verifyAppearanceEffects(browser) {
  const context = await browser.newContext({viewport:{width:1320,height:800}});
  await context.addInitScript(fixture,{theme:'dark',active:true,chatEffects:true});
  const page=await context.newPage();
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(10000);
  try {
    await page.goto(baseUrl);
    const cursor=page.locator('.chat-scroll .reply-cursor');
    const pane=page.locator('.workspace .chat-scroll');
    const keyword=page.locator('.code-block .hljs-keyword').first();
    await keyword.waitFor();
    await page.locator('.session-ring[data-phase=running]').first().waitFor();
    assert.match(await keyword.evaluate(el=>getComputedStyle(el).backgroundImage),/linear-gradient/);
    assert.notEqual(await keyword.evaluate(el=>getComputedStyle(el).textShadow),'none');
    await pane.evaluate(el=>{el.scrollTop=el.scrollHeight;});
    await cursor.waitFor({state:'visible'});
    const follows=()=>cursor.evaluate(el=>{
      const last=el.parentElement.querySelector('strong').getBoundingClientRect();
      const caret=el.getBoundingClientRect();
      return Math.abs(last.right-caret.left)<5 && Math.abs(last.bottom-caret.bottom)<6;
    });
    assert.ok(await follows(),'cursor follows the final Markdown token');
    await page.screenshot({path:dir+'/chat-effects.png'});
    const origin=await cursor.evaluate(el=>el.style.transform);
    await page.evaluate(()=>window.__emit('agent-event',{method:'item/agentMessage/delta',
      params:{threadId:'stream-test',appSessionId:'fixture-chat',turnId:'example',itemId:'resp',delta:'，准备汇总。'}}));
    await page.waitForFunction(before=>{
      const c=document.querySelector('.chat-scroll .reply-cursor');
      return c && !c.hidden && c.style.transform!==before && c.parentElement.textContent.includes('准备汇总');
    },origin);
    await pane.evaluate(el=>{el.scrollTop=0;});
    await cursor.waitFor({state:'hidden'});
    await pane.evaluate(el=>{el.scrollTop=el.scrollHeight;});
    await cursor.waitFor({state:'visible'});
    await page.emulateMedia({reducedMotion:'reduce'});
    await cursor.waitFor({state:'hidden'});
    await page.locator('.session-ring[data-phase=running]').first().waitFor({state:'hidden'});
    await page.emulateMedia({reducedMotion:'no-preference'});
    await cursor.waitFor({state:'visible'});
    await page.evaluate(()=>window.__emit('agent-event',{method:'item/completed',
      params:{threadId:'stream-test',appSessionId:'fixture-chat',turnId:'example',item:{type:'agentMessage',id:'resp',text:'检查完成。',status:'completed'}}}));
    await cursor.waitFor({state:'detached'});
    assert.deepEqual(errors,[]);
  } catch (error) {
    await page.screenshot({path:dir+'/chat-effects-failure.png'});
    throw error;
  } finally { await context.close(); }
}
async function verifyRestoredStartup(browser) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  await context.addInitScript(fixture, { theme: 'dark', draft: '', active: true, delayStartup: true });
  const page = await context.newPage();
  let finishMarkdown;
  const markdownGate = new Promise(resolve => { finishMarkdown = resolve; });
  await page.route(/\/(?:assets\/Markdown-[^/]+\.js|src\/Markdown\.tsx)(?:\?.*)?$/, async route => {
    await markdownGate;
    await route.continue();
  });
  const revealCount = () => page.evaluate(() => window.__calls.filter(([name]) => name === 'startup_workspace_ready').length);
  try {
    await page.goto(baseUrl);
    await page.getByText('正在加载工作区…', { exact: true }).waitFor();
    assert.equal(await revealCount(), 0, 'workspace loading must stay behind the native startup gate');
    await page.evaluate(() => window.__releaseStartup.bootstrap());
    await page.getByText('正在加载会话…', { exact: true }).waitFor();
    assert.equal(await revealCount(), 0, 'restored history must be available before reveal');
    await page.evaluate(() => window.__releaseStartup.list_messages());
    await page.getByRole('status', { name: '正在排版内容' }).waitFor();
    await page.waitForTimeout(120);
    assert.equal(await revealCount(), 0, 'Markdown placeholder must stay behind the startup gate');
    finishMarkdown();
    await page.getByRole('heading', { name: '实现结果', exact: true }).waitFor();
    await page.waitForFunction(() => window.__calls.some(([name]) => name === 'startup_workspace_ready'));
    assert.equal(await revealCount(), 1, 'the hydrated workspace should request reveal exactly once');
    assert.equal(Math.round((await metrics(page)).input.height), 48);
  } finally {
    finishMarkdown();
    await context.close();
  }
}
(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    await verifyAppearanceEffects(browser);
    await verifyRestoredStartup(browser);
    await verifyProjectEntries(browser);
    for (const theme of ['light','dark','graphite','sand']) for (const active of [false, true]) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
      await context.addInitScript(fixture, { theme, draft: '', active });
      const page = await context.newPage(); const errors = []; page.on('pageerror', error => errors.push(error.message));
      await page.goto(baseUrl);
      try { await page.locator(active ? '.messages' : '.new-chat-welcome').waitFor({ timeout: 10000 }); }
      catch (error) {
        console.error(JSON.stringify(await page.evaluate(() => ({ calls: window.__calls.filter(([name]) => name === 'report_frontend_error'), text: document.body.innerText.slice(0, 1500) }))));
        await page.screenshot({ path: `${dir}/layout-failure.png` }); throw error;
      }
      const textarea = page.getByRole('textbox', { name: '消息', exact: true });
      await textarea.waitFor(); await page.waitForTimeout(400);
      for (const draft of ['', '这是用于检查输入框高度和菜单定位的长草稿。'.repeat(100)]) {
        await textarea.fill(draft); await page.waitForTimeout(80);
        await verifyComposerFocus(textarea, page);
        const base = await metrics(page);
        assert(Math.abs(base.host.bottom - base.surface.bottom) < 1 && base.host.bottom > 930, `${theme}: workspace must fill the window height`);
        assert(base.host.bottom - base.composer.bottom < 2, `${theme}: composer must stay at bottom`);
        if (!draft) assert.equal(Math.round(base.input.height), 48);
        for (let repeat = 0; repeat < 2; repeat++) {
          await watchFrames(page);
          await page.locator('.model-chip').click();
          await page.getByRole('textbox', { name: '搜索模型菜单' }).waitFor();
          assert(await page.locator('.model-option').count() > 0, 'requires configured model catalog');
          if (repeat === 0) await verifySearchField(page.getByRole('textbox', { name: '搜索模型菜单' }), 32);
          await page.waitForTimeout(50);
          const popup = await page.locator('.model-popover').boundingBox();
          const host = (await metrics(page)).host;
          assert(popup.x >= host.left + 11 && popup.x + popup.width <= host.right - 11 && popup.y >= 0, `${theme}: model bounds`);
          stable(base, await metrics(page), `${theme} model ${repeat}`);
          await page.waitForTimeout(300);
          const frames = await page.evaluate(() => window.__layoutFrames);
          assert(frames.length > 1);
          for (const frame of frames) {
            for (const key of ['x','y','width','height']) assert(Math.abs(frame[key] - base.input[key]) < 1, `${theme} ${key} shifted during model entry`);
            assert.equal(frame.scrollLeft, 0); assert(frame.widthOverflow <= 1);
          }
          await page.keyboard.press('Escape');
          stable(base, await metrics(page), `${theme} model close`);
          for (const [trigger, popupClass] of [['.agent-chip','.agent-popover'],['.permission-chip','.permission-popover'],['[aria-label="添加附件"]','.add-popover']]) {
            await page.locator(trigger).first().click();
            await page.locator(popupClass).waitFor();
            const box = await page.locator(popupClass).boundingBox();
            assert(box.x >= base.host.left + 11 && box.x + box.width <= base.host.right - 11, `${theme} ${popupClass}: column bounds`);
            stable(base, await metrics(page), `${theme} ${popupClass}`);
            await page.keyboard.press('Escape');
          }
          await page.getByRole('button', { name: '设置', exact: true }).click();
          await page.getByRole('main', { name: '设置', exact: true }).waitFor();
          if (repeat === 0 && !draft) {
            await verifySearchField(page.getByRole('textbox', { name: '搜索设置' }), 32);
            await page.getByRole('button', { name: '模型供应商', exact: true }).click();
            await verifySearchField(page.getByRole('textbox', { name: '搜索模型连接' }), 36);
            if (!active) await page.screenshot({ path: dir + '/suppliers-' + theme + '.png', animations: 'disabled' });
          }
          await page.getByRole('button', { name: '外观', exact: true }).click();
          await page.getByRole('button', { name: '聊天', exact: true }).click();
          await textarea.waitFor(); await page.waitForTimeout(50);
          assert.equal(await textarea.inputValue(), draft);
          stable(base, await metrics(page), `${theme} settings ${repeat}`);
        }
        await page.locator('[title="运行日志"]').click(); stable(base, await metrics(page), `${theme} logs open`);
        await page.locator('[title="关闭日志"]').click(); stable(base, await metrics(page), `${theme} logs close`);
        results.push({ theme, active, longDraft: !!draft, base, after: await metrics(page) });
      }
      await textarea.fill('');
      await page.screenshot({ path: `${dir}/${active ? 'conversation' : 'welcome'}-${theme}.png`, animations: 'disabled' });
      assert.deepEqual(errors, [], `${theme} page errors`);
      await context.close();
    }
    fs.writeFileSync(`${dir}/layout-results.json`, JSON.stringify(results, null, 2), 'utf8');
    console.log(JSON.stringify({ checks: results.length, startup: 'restored workspace, history and Markdown before reveal', themes: 4, conversations: 'new and existing', menus: 'model, Agent, permission and add; first and repeated with catalog', drafts: 'empty and long', settings: 'first and repeated', logs: 'no reflow', screenshots: dir }));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
