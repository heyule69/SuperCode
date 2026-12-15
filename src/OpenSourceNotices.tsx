import { useState } from 'react';
import { call, desktop } from './api';
import { version } from '../package.json';
import notice from '../prism/NOTICE?raw';
import thirdParty from '../prism/THIRD_PARTY_NOTICES.md?raw';
import license from '../prism/LICENSE?raw';

export default function OpenSourceNotices() {
  const [error, setError] = useState('');
  const source = `https://github.com/heyule69/SuperCode/tree/v${version}`;
  return <details className="about-notices">
    <summary>开源许可与致谢</summary>
    <p>SuperCode {version} 整合版采用 GPL-3.0-only，可按下列许可复制、修改和再分发。本软件不提供担保。</p>
    <p>查看<a href={source} target="_blank" rel="noopener noreferrer" onClick={event => {
      if (!desktop) return;
      event.preventDefault();
      setError('');
      void call('open_external_link', { url: source }).catch(reason => setError(String(reason)));
    }}>本版对应源码</a></p>
    {error && <p role="alert">{error}</p>}
    <p>界面渲染组件来自 XiGuaOhh 的 Codex Prism 0.2.2，原作为 RMvdesi 的 Obsidian Prism。SuperCode 于 2026-12-14 移植并修改了这些组件。</p>
    <p>github.com/XiGuaOhh/codex-prism<br/>github.com/RMvdesi/obsidian-prism</p>
    <pre>{[notice, thirdParty, license].join('\n\n')}</pre>
  </details>;
}
