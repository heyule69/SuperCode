import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SessionIndicator } from './SessionIndicator';

describe('sidebar chat indicator', () => {
  it('shows activity ahead of an older unread result while starting or running', () => {
    for (const status of ['starting', 'running']) {
      const markup = renderToStaticMarkup(<SessionIndicator status={status} unread/>);
      expect(markup).toContain('session-spinner');
      expect(markup).not.toContain('unread-dot');
      expect(markup).toContain('运行中');
    }
  });
  it('leaves waiting chats to their input badge without a conflicting spinner or unread dot', () => {
    expect(renderToStaticMarkup(<SessionIndicator status="waiting" unread/>)).toBe('');
  });
  it('shows the unread dot only for finished chats and removes it after reading', () => {
    for (const status of ['idle', 'completed', 'failed', 'interrupted']) {
      expect(renderToStaticMarkup(<SessionIndicator status={status} unread/>)).toContain('unread-dot');
      expect(renderToStaticMarkup(<SessionIndicator status={status} unread={false}/>)).toBe('');
    }
  });
});
