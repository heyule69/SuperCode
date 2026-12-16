// @vitest-environment happy-dom
import { act, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Sidebar } from './Sidebar';
import { call } from './api';
import { sidebarTime } from './sidebarTime';
import type { Session } from './types';
const platform = vi.hoisted(() => ({ desktop:false }));
vi.mock('./api', () => ({ get desktop() { return platform.desktop; }, call:vi.fn() }));
let root: Root, host: HTMLDivElement, props: ComponentProps<typeof Sidebar>;
const session = (id: string, projectId: string): Session => ({id,projectId,title:id,agent:'claude',model:null,nativeId:null,status:'idle',updatedAt:Date.now()/1000-3600,turnId:null});
beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true; localStorage.clear(); vi.mocked(call).mockReset();
  platform.desktop = false;
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  props = { projects:[{id:'p',name:'项目 A',path:'D:/A'}],sessions:[session('独立任务',''),session('项目会话','p')],state:{projects:{},sessions:{},sections:[]},projectId:'p',sessionId:'独立任务',ready:true,blocked:false,collapsed:new Set(),setCollapsed:vi.fn(),selectProject:vi.fn(),selectSession:vi.fn(),addProject:vi.fn(),createSession:vi.fn(async()=>{}),updated:vi.fn(async()=>{}),dialogChanged:vi.fn() };
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });
function menuButton(label: string) { return [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(button => button.textContent === label)!; }

it('selects the sidebar sort from the project menu and indicates the active mode', async () => {
  await act(async () => root.render(<Sidebar {...props}/>));
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="侧栏管理"]')!.click());
  await act(async () => menuButton('排序方式').click());
  const choices = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')];
  expect(choices.map(button => button.textContent)).toEqual(['最近使用','最新添加','项目名称 A-Z','手动排序']);
  expect(choices.map(button => button.getAttribute('aria-checked'))).toEqual(['true','false','false','false']);
  await act(async () => choices[1].click());
  expect(call).toHaveBeenCalledWith('set_project_sort', { mode: 'added', order: null });
  expect(props.updated).toHaveBeenCalledOnce();
});

it('reorders with the keyboard while keeping the pinned section above and the current session selected', async () => {
  props.projects.push({ id: 'q', name: '项目 B', path: 'D:/B' }, { id: 'pin', name: '置顶项目', path: 'D:/C' });
  props.state.projects.pin = { pinned: true, sectionId: null, unread: false };
  await act(async () => root.render(<Sidebar {...props}/>));
  const first = host.querySelector<HTMLButtonElement>('[data-project-id="p"] .project-row')!;
  const press = (key: string) => act(async () => { first.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, altKey: true, key })); });
  await press('ArrowUp');
  expect(call).not.toHaveBeenCalled();
  await press('ArrowDown');
  expect(call).toHaveBeenCalledWith('set_project_sort', { mode: 'manual', order: ['pin','q','p'] });
  expect(props.selectProject).not.toHaveBeenCalled();
  expect(props.setCollapsed).not.toHaveBeenCalled();
});

it('saves a pointer drag once without selecting the project, and still accepts the next normal click', async () => {
  props.projects.push({ id: 'q', name: '项目 B', path: 'D:/B' });
  await act(async () => root.render(<Sidebar {...props}/>));
  const [first, second] = host.querySelectorAll<HTMLButtonElement>('.project-row');
  first.setPointerCapture = vi.fn();
  const hit = vi.spyOn(document, 'elementFromPoint').mockReturnValue(second);
  const pointer = (type: string, y: number) => act(async () => {
    first.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, isPrimary: true, button: 0, clientY: y }));
  });
  const click = () => act(async () => { first.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })); });
  try {
    await pointer('pointerdown', 10);
    await pointer('pointermove', 45);
    expect(second.closest('.project-group')!.getAttribute('data-drop')).toBe('after');
    await pointer('pointerup', 45);
    await click();
    expect(call).toHaveBeenCalledWith('set_project_sort', { mode: 'manual', order: ['q','p'] });
    expect(props.setCollapsed).not.toHaveBeenCalled();
    expect(props.selectProject).not.toHaveBeenCalled();
    await pointer('pointerdown', 10);
    await pointer('pointermove', 12);
    await pointer('pointerup', 12);
    await click();
    expect(props.setCollapsed).toHaveBeenCalledOnce();
    expect(call).toHaveBeenCalledOnce();
  } finally { hit.mockRestore(); }
});

it('protects only chats with live child tasks and their project actions', async () => {
  props.activeSessionIds = ['项目会话'];
  await act(async () => root.render(<Sidebar {...props}/>));
  expect(host.querySelector<HTMLButtonElement>('[aria-label="归档 项目会话"]')!.disabled).toBe(true);
  expect(host.querySelector<HTMLButtonElement>('[aria-label="归档 独立任务"]')!.disabled).toBe(false);
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="项目 A 的项目菜单"]')!.click());
  expect(menuButton('归档聊天').disabled).toBe(true); expect(menuButton('移除项目').disabled).toBe(true);
  await act(async () => document.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape',bubbles:true})));
  await act(async () => [...host.querySelectorAll<HTMLButtonElement>('.session-row')].find(button=>button.title==='项目会话')!.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true})));
  expect(menuButton('永久删除').disabled).toBe(true); expect(menuButton('项目').disabled).toBe(true);
});

it('closes an old delete confirmation when a child task becomes active', async () => {
  await act(async () => root.render(<Sidebar {...props}/>));
  await act(async () => [...host.querySelectorAll<HTMLButtonElement>('.session-row')].find(button=>button.title==='项目会话')!.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true})));
  await act(async () => menuButton('永久删除').click());
  expect(document.querySelector('[aria-label="永久删除聊天"]')).not.toBeNull();
  props = { ...props, activeSessionIds:['项目会话'] };
  await act(async () => root.render(<Sidebar {...props}/>));
  expect(document.querySelector('[aria-label="永久删除聊天"]')).toBeNull();
  expect(host.textContent).toContain('仍有任务运行');
  expect(call).not.toHaveBeenCalledWith('delete_sidebar_session',expect.anything());
});

it('dismisses project launch menus before IPC finishes, keeps the sidebar interactive, and skips refreshing unchanged data', async () => {
  platform.desktop = true;
  await act(async () => root.render(<Sidebar {...props}/>));
  const origin = host.querySelector<HTMLButtonElement>('[aria-label="项目 A 的项目菜单"]')!;
  for (const [label, mode] of [['在资源管理器中打开','folder'], ['VS Code','vscode'], ['系统终端','terminal']]) {
    let finish!: () => void;
    vi.mocked(call).mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    await act(async () => origin.click());
    if (mode !== 'folder') await act(async () => menuButton('打开方式').click());
    await act(async () => menuButton(label).click());
    expect(call).toHaveBeenLastCalledWith('open_sidebar_project', { projectId:'p', mode });
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(origin);
    expect(host.querySelector<HTMLButtonElement>('[aria-label="置顶 项目会话"]')?.disabled).toBe(false);
    expect(props.updated).not.toHaveBeenCalled();
    await act(async () => origin.click());
    const nextMenu = document.querySelector('[role="menu"][aria-label="项目操作"]');
    expect(nextMenu).not.toBeNull();
    expect(menuButton('在资源管理器中打开').disabled).toBe(false);
    await act(async () => finish());
    expect(document.querySelector('[role="menu"][aria-label="项目操作"]')).toBe(nextMenu);
    expect(props.updated).not.toHaveBeenCalled();
    await act(async () => document.dispatchEvent(new KeyboardEvent('keydown', { key:'Escape', bubbles:true })));
  }
});

it('reports a delayed launch failure outside the menu without closing a newly opened menu', async () => {
  platform.desktop = true;
  let fail!: (error: Error) => void;
  vi.mocked(call).mockImplementationOnce(() => new Promise<void>((_, reject) => { fail = reject; }));
  await act(async () => root.render(<Sidebar {...props}/>));
  const origin = host.querySelector<HTMLButtonElement>('[aria-label="项目 A 的项目菜单"]')!;
  await act(async () => origin.click());
  await act(async () => menuButton('在资源管理器中打开').click());
  expect(document.querySelector('[role="menu"]')).toBeNull();
  await act(async () => origin.click());
  const nextMenu = document.querySelector('[role="menu"]');
  await act(async () => fail(new Error('项目文件夹不存在')));
  expect(document.querySelector('[role="menu"]')).toBe(nextMenu);
  expect(nextMenu?.querySelector('[role="alert"]')).toBeNull();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('项目文件夹不存在');
  await act(async () => host.querySelector<HTMLButtonElement>('[title="关闭打开失败提示"]')!.click());
  expect(host.querySelector('[role="alert"]')).toBeNull();
});

it('separates standalone tasks from projects and preserves independent section collapse and new-task creation', async () => {
  await act(async () => root.render(<Sidebar {...props}/>));
  const tasks = host.querySelector('[aria-label="任务列表"]')!;
  const projects = host.querySelector('[aria-label="项目列表"]')!;
  expect(tasks.querySelector('.sidebar-section-toggle')?.textContent).toBe('任务');
  expect(projects.querySelector('.sidebar-section-toggle')?.textContent).toBe('项目');
  expect(tasks.textContent).toContain('独立任务'); expect(tasks.textContent).not.toContain('项目会话');
  expect(projects.textContent).toContain('项目会话'); expect(projects.textContent).not.toContain('独立任务');
  expect(host.querySelector('.sidebar-chat-row > .sidebar-row-menu')).toBeNull();
  await act(async () => tasks.querySelector<HTMLButtonElement>('.sidebar-section-toggle')!.click());
  expect(tasks.querySelector('.smooth-collapse')?.hasAttribute('inert')).toBe(true);
  expect(projects.querySelector('.smooth-collapse')?.getAttribute('aria-hidden')).toBe('false');
  await act(async () => root.unmount()); root = createRoot(host);
  await act(async () => root.render(<Sidebar {...props}/>));
  expect(host.querySelector('.sidebar-direct .sidebar-section-toggle')?.getAttribute('aria-expanded')).toBe('false');
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="新建任务"]')!.click());
  expect(props.createSession).toHaveBeenCalledWith();
});
it('pins and archives a background chat directly without selecting it or changing project controls', async () => {
  await act(async () => root.render(<Sidebar {...props}/>));
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="置顶 项目会话"]')!.click());
  expect(call).toHaveBeenCalledWith('update_sidebar_item', { kind:'session', id:'项目会话', action:'pin', value:true });
  expect(props.updated).toHaveBeenCalledOnce(); expect(props.selectSession).not.toHaveBeenCalled();
  props = { ...props, state:{ ...props.state, sessions:{ '项目会话':{ pinned:true, unread:false, sectionId:null } } } };
  await act(async () => root.render(<Sidebar {...props}/>));
  expect(host.querySelector('[aria-label="取消置顶 项目会话"]')?.getAttribute('aria-pressed')).toBe('true');
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="取消置顶 项目会话"]')!.click());
  expect(call).toHaveBeenCalledWith('update_sidebar_item', { kind:'session', id:'项目会话', action:'pin', value:false });
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="归档 项目会话"]')!.click());
  expect(call).toHaveBeenCalledWith('archive_session', { sessionId:'项目会话' });
  expect(props.selectSession).not.toHaveBeenCalled();
  const projectMenu = host.querySelector<HTMLButtonElement>('[aria-label="项目 A 的项目菜单"]')!;
  expect(projectMenu).not.toBeNull();
  await act(async () => projectMenu.click());
  expect(document.querySelector('[role="menu"][aria-label="项目操作"]')?.textContent).toContain('编辑项目');
});
it('opens chat actions by right click or keyboard, restores focus, and keeps active chats from being archived', async () => {
  props.sessions[1] = { ...props.sessions[1], status:'waiting', turnId:'active' };
  await act(async () => root.render(<Sidebar {...props}/>));
  const waitingChat = host.querySelector<HTMLButtonElement>('.session-row[title="项目会话"]')!;
  expect(waitingChat.querySelector('.session-input-badge')?.textContent).toBe('需要用户输入');
  expect(waitingChat.querySelector('.waiting-badge')).toBeNull();
  expect(waitingChat.querySelector('.session-spinner')).toBeNull();
  props.sessions[1] = { ...props.sessions[1], status:'running', turnId:'active' };
  await act(async () => root.render(<Sidebar {...props}/>));
  const chat = host.querySelector<HTMLButtonElement>('.session-row[title="项目会话"]')!;
  expect(chat.querySelector('.session-input-badge')).toBeNull();
  expect(chat.querySelector('[aria-label="运行中"]')).not.toBeNull();
  expect(host.querySelector<HTMLButtonElement>('[aria-label="归档 项目会话"]')?.disabled).toBe(true);
  await act(async () => chat.dispatchEvent(new MouseEvent('contextmenu', { bubbles:true, cancelable:true, clientX:40, clientY:90 })));
  expect(document.querySelector('[role="menu"][aria-label="聊天操作"]')).not.toBeNull();
  expect(props.selectSession).not.toHaveBeenCalled();
  await act(async () => document.dispatchEvent(new KeyboardEvent('keydown', { key:'Escape', bubbles:true })));
  expect(document.querySelector('[role="menu"][aria-label="聊天操作"]')).toBeNull();
  expect(document.activeElement).toBe(chat);
  await act(async () => chat.dispatchEvent(new KeyboardEvent('keydown', { key:'F10', shiftKey:true, bubbles:true, cancelable:true })));
  const menu = document.querySelector('[role="menu"][aria-label="聊天操作"]')!;
  expect(menu).not.toBeNull();
  const archive = [...menu.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.startsWith('归档'))!;
  expect(archive.disabled).toBe(true);
  await act(async () => archive.click());
  expect(call).not.toHaveBeenCalledWith('archive_session', expect.anything());
});
it('formats real update times and handles future or missing timestamps', () => {
  const now = Date.UTC(2026,9,11,12);
  expect(sidebarTime(now/1000-180,now)).toBe('3分钟前');
  expect(sidebarTime(now/1000-86400*2,now)).toBe('2天前');
  expect(sidebarTime(now/1000+60,now)).toBe('刚刚');
  expect(sidebarTime(NaN,now)).toBe('');
});

it('shows the current task phase and flashes only on a real finish',async()=>{
  document.documentElement.dataset.codexPrismSessionRing='1';
  const phase=async(status:string)=>{
    const sessions=props.sessions.map(s=>({...s,status}));
    await act(async()=>root.render(<Sidebar {...props} sessions={sessions}/>));
    return host.querySelector<HTMLElement>('.session-ring')!.dataset;
  };
  try {
    expect((await phase('idle')).finish).toBeUndefined();
    expect((await phase('running')).phase).toBe('running');
    expect((await phase('waiting')).phase).toBe('waiting');
    expect((await phase('idle')).finish).toBe('done');
    await phase('running');
    expect((await phase('failed')).finish).toBe('error');
    await phase('running');
    expect((await phase('interrupted')).finish).toBeUndefined();
  } finally { delete document.documentElement.dataset.codexPrismSessionRing; }
});
