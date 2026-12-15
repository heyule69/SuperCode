// SuperCode port of Codex Prism's renderer assembly, 2026-12-14. GPL-3.0-only, see prism/NOTICE.
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Plugin } from 'vite';

// The upstream optical modules share a lexical scope. Assemble it at build time
// so windows never need script injection, eval, a debugging port or a daemon.
export function prismRuntime(): Plugin {
  const entry = resolve('prism/index.js');
  return {
    name: 'supercode-prism',
    enforce: 'pre',
    transform(source, id) {
      if (resolve(id) !== entry) return;
      const read = (name: string) => {
        const path = join(resolve('prism/runtime'), name);
        this.addWatchFile(path);
        return readFileSync(path, 'utf8');
      };
      const parts = [
        'optics/spring', 'optics/ripple-core', 'optics/rim', 'optics/bond', 'optics/winter', 'optics/rig',
        'optics/color', 'optics/glass', 'scenes', 'spectrum-loop', 'reading-frame', 'wallpaper-engine',
        'smooth-caret', 'mascot-companion', 'scheduling', 'task-signals', 'task-feedback', 'composer-controls',
        'conversation', 'native-theme', 'appearance-studio', 'appearance-extras', 'dock-views', 'prism-dock',
      ];
      const dock = ['optics/dock-tokens.css','optics/dock-layout.css','dock.css','appearance-studio.css','appearance-extras.css','code-effects.css'].map(read).join('\n');
      return {
        code: source.replace('/* PRISM_MODULES */', () =>
          'const DOCK_CSS = ' + JSON.stringify(dock) + ';\n' + parts.map(name => read(name + '.js')).join('\n;\n')),
        map: null,
      };
    },
  };
}
