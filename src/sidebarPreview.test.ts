// @vitest-environment happy-dom
import { expect, it } from 'vitest';
import { call } from './api';
import { sidebarAreas } from './sidebarState';
import type { Bootstrap, Project } from './types';

it('keeps project sort and manual positions across preview reloads and new additions', async () => {
  async function list() {
    const { projects, sessions, sidebar } = await call<Bootstrap>('bootstrap');
    return sidebarAreas(projects, sessions, sidebar!).projects.flatMap(group => group.projects.map(p => p.id));
  }
  const add = (path: string) => call<Project>('add_project', { path });
  const a = await add('D:/A');
  const z = await add('D:/Z');
  expect(await list()).toEqual([z.id, a.id, 'preview']);
  const order = [a.id, z.id, 'preview'];
  await call('set_project_sort', { mode: 'manual', order });
  expect(await list()).toEqual(order);
  await call('set_project_sort', { mode: 'name', order: null });
  expect(await list()).toEqual([a.id, 'preview', z.id]);
  await call('set_project_sort', { mode: 'manual', order: null });
  const b = await add('D:/B');
  await add('D:/A');
  expect(await list()).toEqual([b.id, ...order]);
});
