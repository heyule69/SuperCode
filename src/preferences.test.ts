import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaults, loadPreferences } from './preferences';

function stored(value: object) {
  vi.stubGlobal('localStorage', { getItem: (key: string) => key === 'supercode.preferences' ? JSON.stringify(value) : null });
}
afterEach(() => vi.unstubAllGlobals());
describe('workspace appearance', () => {
  it('starts new and existing profiles with glass on a solid background and optional features off', () => {
    for (const saved of [{}, { theme: 'sand', animations: false }]) {
      stored(saved);
      expect(loadPreferences()).toMatchObject({
        ...saved, glassEnabled: true, wallpaperScene: 'plain', drawerEnabled: false, petEnabled: false,
      });
    }
  });
  it('accepts only known scenes and boolean effect preferences', () => {
    stored({ wallpaperScene: '__proto__', glassEnabled: 0, drawerEnabled: 'true', petEnabled: 1 });
    expect(loadPreferences()).toMatchObject({ wallpaperScene: 'plain', glassEnabled: true, drawerEnabled: false, petEnabled: false });
  });
});
it('defaults to automatic Chinese translation and persists an explicit opt out', () => {
  stored({}); expect(loadPreferences().autoTranslateReplies).toBe(true);
  stored({ autoTranslateReplies:false }); expect(loadPreferences().autoTranslateReplies).toBe(false);
  stored({ autoTranslateReplies:'false' }); expect(loadPreferences().autoTranslateReplies).toBe(true);
});
describe('typography preference migration', () => {
  it('upgrades the previous system defaults while retaining theme and behavior', () => {
    stored({ typographyVersion: 1, uiFont: 'system', uiSize: 14, chatSize: 16, theme: 'dark', animations: false });
    expect(loadPreferences()).toMatchObject({ uiSize: 13, chatSize: 14, theme: 'dark', animations: false, typographyVersion: 2 });
  });
  it('retains custom typography and explicit choices after migration', () => {
    for (const custom of [{ uiFont: 'Microsoft YaHei', uiSize: 13, chatSize: 14 }, { uiFont: 'system', uiSize: 15, chatSize: 18 }, { typographyVersion: 2, uiFont: 'system', uiSize: 14, chatSize: 16 }]) {
      stored(custom);
      expect(loadPreferences()).toMatchObject(custom);
    }
  });
  it('uses the new defaults on a new installation', () => {
    stored({});
    expect(loadPreferences()).toEqual({ ...defaults, theme: 'dark' });
    stored({ theme: 'light' });
    expect(loadPreferences().theme).toBe('light');
  });
});
describe('notification preferences', () => {
  it('preserves previous notification and sound choices when adding new controls', () => {
    stored({ notifyComplete: false, notifyError: true, notifyApproval: false, sound: true });
    expect(loadPreferences()).toMatchObject({ notifyComplete: false, notifyError: true, notifyApproval: false, sound: true, notificationsEnabled: true, notificationMode: 'unseen', notificationDetails: false });
  });
  it('retains disabled notifications, privacy and timing across restarts', () => {
    stored({ notificationsEnabled: false, notificationMode: 'background', notificationDetails: true });
    expect(loadPreferences()).toMatchObject({ notificationsEnabled: false, notificationMode: 'background', notificationDetails: true });
  });
  it('recovers malformed notification options to valid defaults', () => {
    stored({ notificationsEnabled: 'true', notificationMode: 'later', notificationDetails: 1, notifyComplete: null, sound: 'false' });
    expect(loadPreferences()).toMatchObject({ notificationsEnabled: true, notificationMode: 'unseen', notificationDetails: false, notifyComplete: true, sound: false });
  });
});

it('restores only valid custom colors without changing unrelated preferences', () => {
  stored({theme:'dark',enterSend:false,themeColors:{dark:{accent:'#06f',background:'#111111',foreground:'invalid'},light:{foreground:'#123456'}}});
  expect(loadPreferences()).toMatchObject({theme:'dark',enterSend:false,themeColors:{dark:{accent:'#0066FF',background:'#111111'},light:{foreground:'#123456'}}});
});

it('restores Agent-compatible native default permissions without widening legacy read-only', () => {
  for (const [defaultAgent, defaultPermission, expected] of [['codex', 'edit', 'ask'], ['codex', 'read', 'read'], ['claude', 'edit', 'edit'], ['pi', 'auto', 'ask']]) {
    stored({ defaultAgent, defaultPermission });
    expect(loadPreferences().defaultPermission).toBe(expected);
  }
});
