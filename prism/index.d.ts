import type { Preferences } from '../src/preferences';
export function mountPrism(prefs: Preferences, save: (prefs: Preferences) => void, close: () => void): {
  sync: (prefs: Preferences) => void;
  open: (tab: string | null) => void;
  dispose: () => void;
};
