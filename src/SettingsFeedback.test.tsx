// @vitest-environment happy-dom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it } from 'vitest';
import { SettingsFeedback } from './SettingsFeedback';
import { SettingsPage } from './SettingsPage';

const container = document.createElement('div');
document.body.append(container);
const root = createRoot(container);
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(async () => { await act(async () => root.render(null)); });

function Fixture() {
  const [error, setError] = useState('');
  return <SettingsPage tab="general" select={() => {}} blocked={false}>
    <button onClick={() => setError('保存失败，请重试')}>保存样例</button>
    <SettingsFeedback error={error} clear={() => setError('')}/>
    <div data-content="stable">始终可操作的设置内容</div>
  </SettingsPage>;
}

it('puts dismissible error feedback outside the scrolling settings content', async () => {
  await act(async () => root.render(<Fixture/>));
  const content = container.querySelector('.settings-content')!;
  const row = content.querySelector('[data-content]');
  await act(async () => content.querySelector<HTMLButtonElement>('button')!.click());
  expect(content.querySelector('[role="alert"]')).toBeNull();
  expect(container.querySelector('.settings-feedback-host [role="alert"]')?.textContent).toContain('保存失败');
  expect(content.querySelector('[data-content]')).toBe(row);
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="关闭设置提示"]')!.click());
  expect(container.querySelector('[role="alert"]')).toBeNull();
});
