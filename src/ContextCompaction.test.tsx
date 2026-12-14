// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { ContextCompaction } from './ContextCompaction';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
const host = document.createElement('div');
document.body.append(host);
const root = createRoot(host);
const compact = vi.fn();

afterEach(async () => {
  await act(async () => root.render(null));
  compact.mockClear();
});

async function show(used: number | null, capacity?: number, fallback?: number) {
  await act(async () => root.render(<ContextCompaction running={false} compact={compact}
    usage={{total:{}, last:{}, contextTokens:used, modelContextWindow:capacity}} contextWindow={fallback} />));
  if (!host.querySelector('[role="dialog"]')) {
    await act(async () => host.querySelector<HTMLButtonElement>('.context-action-trigger')!.click());
  }
  return host.querySelector<HTMLElement>('[role="dialog"]')!;
}

it('keeps the dial and remaining tokens in sync with the context reported by the agent', async () => {
  const panel = await show(92160, 128000);
  const meter = panel.querySelector<HTMLElement>('[role="meter"]')!;
  expect(meter.getAttribute('aria-valuenow')).toBe('72');
  expect(meter.style.getPropertyValue('--dial-fill')).toBe('72%');
  expect(panel.textContent).toContain('剩余 35,840 Token');
  await show(119040, 128000);
  expect(meter.classList.contains('is-high')).toBe(true);
  expect(panel.textContent).toContain('剩余 8,960 Token');
  await show(100, 128000);
  expect(meter.getAttribute('aria-valuetext')).toBe('已用 <1%');
  expect(meter.classList.contains('is-high')).toBe(false);
  expect(compact).not.toHaveBeenCalled();
});

it('distinguishes estimated, unknown and zero usage without inventing a percentage', async () => {
  const panel = await show(9000, undefined, 100000);
  expect(panel.textContent).toContain('估算已用');
  expect(panel.textContent).toContain('预计剩余 91,000 Token');
  await show(9000);
  expect(panel.querySelector('[role="meter"]')).toBeNull();
  expect(panel.textContent).toContain('9,000 Token');
  expect(panel.textContent).toContain('上限未知');
  await show(null, 100000);
  expect(panel.querySelector('.context-figures')).toBeNull();
  await show(0, 100000);
  expect(panel.querySelector('[role="meter"]')?.getAttribute('aria-valuetext')).toBe('已用 0%');
});
