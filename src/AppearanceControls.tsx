import { useLayoutEffect, useRef, type CSSProperties } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { SettingsGroup, SettingRow } from './SettingsPage';
import { themeColorVariables } from './themeColors';
import type { Preferences, Theme } from './preferences';
import { ThemeColorSettings } from './ThemeColorSettings';
import { SelectField } from './SelectField';

const themeNames: Record<Theme, string> = { light: '白色', dark: '暗黑', graphite: '石墨', sand: '暖色', system: '跟随系统' };
type Props = { prefs: Preferences; setPrefs: (prefs: Preferences) => void };

export function AppearanceControls({ prefs, setPrefs }: Props) {
  const slot = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const mount = (detail: HTMLDivElement | null) => window.dispatchEvent(new CustomEvent('supercode:appearance-surface', { detail }));
    mount(slot.current);
    return () => { mount(null); };
  }, []);
  return <>
    <div className="appearance-studio" ref={slot}/>
    <div className="appearance-native">
      <SettingsGroup title="字号">
        {([['uiSize', '界面字号', [12, 13, 14, 15, 16]], ['chatSize', '对话字号', [13, 14, 15, 16, 18, 20]]] as const).map(([key, title, sizes]) =>
          <SettingRow key={key} title={title}><SelectField label={title} align="end" value={String(prefs[key])} onChange={value => setPrefs({ ...prefs, [key]: Number(value) })} options={sizes.map(size => ({ value: String(size), label: String(size) }))}/></SettingRow>)}
      </SettingsGroup>
      <details>
        <summary>SuperCode 原生主题与颜色<ChevronDown size={16}/></summary>
        <SettingsGroup title="主题">
          <div className="theme-grid">
            {(Object.keys(themeNames) as Theme[]).map(id => {
              const selected = prefs.theme === id;
              const style = id === 'system' ? undefined : themeColorVariables(id, prefs.themeColors?.[id]) as CSSProperties;
              return <button key={id} type="button" aria-pressed={selected} className={`theme-option ${selected ? 'selected' : ''}`} onClick={() => setPrefs({ ...prefs, theme: id, prism: { ...prefs.prism, themeMode: 'auto', accent: 'follow', autoTint: false } })}>
                <div className={`theme-preview theme-${id}`} style={style}><span/><div><i/><i/><b/></div></div>
                <span>{themeNames[id]}{selected && <Check size={13}/>}</span>
              </button>;
            })}
          </div>
        </SettingsGroup>
        <ThemeColorSettings prefs={prefs} setPrefs={setPrefs}/>
      </details>
    </div>
  </>;
}
