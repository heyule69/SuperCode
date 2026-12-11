import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { CredentialInput } from './CredentialInput';

describe('saved credential presentation', () => {
  it('shows a saved key mask as a placeholder for an editable, empty value', () => {
    const html=renderToStaticMarkup(<CredentialInput id="key" saved value="" onChange={() => { throw Error('mask must not be submitted'); }} />);
    expect(html).toContain('type="password"');
    expect(html).not.toContain('readOnly');
    expect(html).toContain('value=""');
    expect(html).toContain(`placeholder="${'•'.repeat(32)}"`);
    expect(html).not.toContain('更换');
    expect(html).not.toContain('显示 API Key');
    expect(html).not.toContain('留空保留已保存的密钥');
  });
  it('keeps a new credential editable without a synthetic mask', () => {
    const html=renderToStaticMarkup(<CredentialInput id="key" saved={false} value="" onChange={() => {}} />);
    expect(html).not.toContain('readOnly');
    expect(html).not.toContain('•');
    expect(html).toContain('value=""');
    expect(html).toContain('aria-label="显示 API Key"');
    expect(html).toContain('aria-pressed="false"');
  });
  it('offers a reveal action while keeping the saved credential masked on initial render', () => {
    const loadSavedKey = () => { throw Error('loading must wait for a click'); };
    const html = renderToStaticMarkup(<CredentialInput id="key" saved value="" onChange={() => {}} loadSavedKey={loadSavedKey}/>);
    expect(html).toContain('aria-label="显示 API Key"');
    expect(html).toContain('type="password"');
    expect(html).toContain('•'.repeat(32));
  });
});
