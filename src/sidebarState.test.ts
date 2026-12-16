import { describe, expect, it } from 'vitest';
import { emptySidebar, exportFilename, projectSessions, reorderedProjectIds, sidebarAreas, sidebarGroups } from './sidebarState';
import type { Project, Session, SidebarState } from './types';
const projects: Project[] = [{ id:'p1',name:'项目一',path:'D:/one' }, { id:'p2',name:'项目二',path:'D:/two' }];
const session = (id:string,projectId='p1'):Session => ({ id, projectId,title:id,agent:'claude',model:null,nativeId:null,status:'idle',updatedAt:0,turnId:null });
const sessions=[session('s1'),session('s2'),session('s3','p2'),session('missing','gone')];
describe('sidebar grouping',()=>{
  it('keeps the four orders independent, including natural numeric name order', () => {
    const rows = ['10', '2', '1'].map(id => ({ id, path: id, name: '项目 ' + id }));
    const state: SidebarState = { ...emptySidebar, projectOrder: {
      '10': { added: 1, recent: 5, manual: 2 },
      '2': { added: 3, recent: 3, manual: 1 },
      '1': { added: 2, recent: 4, manual: 3 },
    } };
    const order = (projectSort: SidebarState['projectSort']) =>
      sidebarGroups(rows, [], { ...state, projectSort })[0].projects.map(p => p.id);
    expect(order('recent')).toEqual(['10', '1', '2']);
    expect(order('added')).toEqual(['2', '1', '10']);
    expect(order('name')).toEqual(['1', '2', '10']);
    expect(order('manual')).toEqual(['1', '10', '2']);
    expect(rows.map(p => p.id)).toEqual(['10', '2', '1']);
  });
  it('moves only within a group and does not save a no-op or cross-section drop', () => {
    const rows = ['a','b','c','d','e','f'].map(id => ({ id, path: id, name: id }));
    const work = { pinned: false, unread: false, sectionId: 'work' };
    const state: SidebarState = { ...emptySidebar, sections: [{ id: 'work', name: '工作' }],
      projects: { c: { ...work, pinned: true }, d: work, e: work }, projectSort: 'name' };
    const groups = sidebarAreas(rows, [session('direct','')], state).projects;
    expect(reorderedProjectIds(groups, 'a', 'f', true)).toEqual(['c','b','f','a','d','e']);
    expect(reorderedProjectIds(groups, 'e', 'd', false)).toEqual(['c','a','b','f','e','d']);
    expect(reorderedProjectIds(groups, 'a', 'b', false)).toBeNull();
    expect(reorderedProjectIds(groups, 'a', 'c', false)).toBeNull();
    expect(reorderedProjectIds(groups, 'b', 'd', true)).toBeNull();
    expect(reorderedProjectIds(groups, 'f', 'f', true)).toBeNull();
  });
  it('shows a newly added project first even when its name sorts last and it has no chats', () => {
    const state = { ...emptySidebar, projectOrder: {
      p1: { added: 1, recent: 2, manual: 1 }, p2: { added: 3, recent: 3, manual: 3 },
    } };
    expect(sidebarAreas(projects, [session('s1')], state).projects[0].projects.map(p => p.id)).toEqual(['p2', 'p1']);
  });
  it('places pins first and does not duplicate pinned projects or chats',()=>{
    const state:SidebarState={projects:{p2:{pinned:true,unread:false,sectionId:null}},sessions:{s1:{pinned:true,unread:false,sectionId:null}},sections:[]};
    const groups=sidebarGroups(projects,sessions,state);
    expect(groups[0].id).toBe('pinned');expect(groups[0].projects.map(p=>p.id)).toEqual(['p2']);expect(groups[0].sessions.map(s=>s.id)).toEqual(['s1']);
    expect(groups[1].projects.map(p=>p.id)).toEqual(['p1']);expect(projectSessions('p1',sessions,state).map(s=>s.id)).toEqual(['s2']);
  });
  it('supports project sections and independent chat sections without losing the project association',()=>{
    const state:SidebarState={projects:{p1:{pinned:false,unread:false,sectionId:'work'}},sessions:{s2:{pinned:false,unread:true,sectionId:'work'}},sections:[{id:'work',name:'工作'}]};
    const groups=sidebarGroups(projects,sessions,state);const work=groups.find(g=>g.id==='work')!;
    expect(work.projects.map(p=>p.id)).toEqual(['p1']);expect(work.sessions.map(s=>s.id)).toEqual(['s2']);
    expect(projectSessions('p1',sessions,state).map(s=>s.id)).toEqual(['s1']);expect(work.sessions[0].projectId).toBe('p1');
  });
  it('returns chats to their project when a section is missing or deleted',()=>{
    const state={...emptySidebar,sessions:{s1:{pinned:false,unread:false,sectionId:'deleted'}}};
    expect(projectSessions('p1',sessions,state).map(s=>s.id)).toEqual(['s1','s2']);
    expect(sidebarGroups(projects,sessions,state).flatMap(g=>g.sessions)).toEqual([]);
  });
  it('does not render records without a visible project and keeps empty custom sections manageable',()=>{
    const state:SidebarState={...emptySidebar,sections:[{id:'empty',name:'空分区'}],sessions:{missing:{pinned:true,unread:false,sectionId:null}}};
    const groups=sidebarGroups(projects,sessions,state);expect(groups.flatMap(g=>g.sessions)).toEqual([]);expect(groups.at(-1)?.id).toBe('empty');
  });
  it('creates safe filenames while preserving Chinese titles',()=>{
    expect(exportFilename('规划 SuperCode / 测试?', 'html')).toBe('规划 SuperCode _ 测试_.html');
    expect(exportFilename('...','md')).toBe('聊天.md');expect(exportFilename('x'.repeat(200),'md').length).toBe(83);
  });
});


it('shows projectless chats in recents, pins and custom sections without hiding or duplicating them', () => {
  const standalone = [session('recent', ''), session('pin', ''), session('work', '')];
  const state: SidebarState = { projects: {}, sessions: { pin: { pinned:true, unread:false, sectionId:null }, work: { pinned:false, unread:false, sectionId:'custom' } }, sections:[{id:'custom',name:'工作'}] };
  const groups = sidebarGroups([], standalone, state);
  expect(groups.find(g=>g.id==='recent')?.sessions.map(s=>s.id)).toEqual(['recent']);
  expect(groups.find(g=>g.id==='pinned')?.sessions.map(s=>s.id)).toEqual(['pin']);
  expect(groups.find(g=>g.id==='custom')?.sessions.map(s=>s.id)).toEqual(['work']);
  expect(groups.flatMap(g=>g.sessions).length).toBe(3);
});

it('separates direct chats from projects while keeping pins and custom sections in their own area', () => {
  const rows = [session('project-pin'), session('project-section'), session('project-normal'), session('direct-pin', ''), session('direct-section', ''), session('direct-recent', '')];
  const state: SidebarState = {
    projects: { p1:{pinned:true,unread:false,sectionId:null} },
    sessions: {
      'project-pin':{pinned:true,unread:false,sectionId:null},
      'project-section':{pinned:false,unread:false,sectionId:'work'},
      'direct-pin':{pinned:true,unread:true,sectionId:null},
      'direct-section':{pinned:false,unread:false,sectionId:'work'},
    },
    sections:[{id:'work',name:'工作'},{id:'empty',name:'空分区'}],
  };
  const areas = sidebarAreas(projects, rows, state);
  expect(areas.projects.flatMap(group=>group.sessions).map(row=>row.id)).toEqual(['project-pin','project-section']);
  expect(areas.projects.flatMap(group=>group.projects).map(row=>row.id)).toEqual(['p1','p2']);
  expect(projectSessions('p1', rows, state).map(row=>row.id)).toEqual(['project-normal']);
  expect(areas.direct.flatMap(group=>group.sessions).map(row=>row.id)).toEqual(['direct-pin','direct-recent','direct-section']);
  expect(areas.direct.every(group=>!group.projects.length)).toBe(true);
  expect(areas.projects.some(group=>group.id==='empty')).toBe(true);
  expect(areas.direct.some(group=>group.id==='empty')).toBe(false);
});

it('keeps direct chats accessible with no projects and hides chats belonging to removed projects', () => {
  const areas = sidebarAreas([], [session('direct', ''), session('missing-project')], emptySidebar);
  expect(areas.projects).toEqual([]);
  expect(areas.direct.flatMap(group=>group.sessions).map(row=>row.id)).toEqual(['direct']);
});
