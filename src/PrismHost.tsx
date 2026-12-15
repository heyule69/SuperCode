import { memo, useLayoutEffect, useRef } from 'react';
import { mountPrism } from '../prism/index.js';
import type { Preferences } from './preferences';

export default memo(function PrismHost({ prefs, setPrefs, tab, close }: {
  prefs: Preferences;
  setPrefs: (next: Preferences) => void;
  tab: string | null;
  close: () => void;
}) {
  const instance = useRef<ReturnType<typeof mountPrism> | null>(null);
  useLayoutEffect(() => {
    const prism = mountPrism(prefs, setPrefs, close);
    instance.current = prism;
    return () => {
      instance.current = null;
      prism.dispose();
    };
  }, [setPrefs, close]);
  useLayoutEffect(() => instance.current?.sync(prefs), [prefs]);
  useLayoutEffect(() => instance.current?.open(tab), [tab]);
  return null;
});
