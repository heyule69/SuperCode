import { expect, it } from 'vitest';
import { captureLook, decodeLook, encodeLook, restoreLook, defaultLook } from '../prism/profiles.mjs';
import { normalizeConfig, createDefaultConfig, SPECTRUM } from '../prism/schema.mjs';

it('enables typing particles by default and normalizes the remaining effects', () => {
  const cfg = normalizeConfig({});
  expect(cfg).toMatchObject({liquidGlass:true,wallpaper:{enabled:false},codeGradient:false,codeGlow:false,
    sessionRing:false,caretTrail:false,typingParticles:true});
  expect(createDefaultConfig().typingParticles).toBe(true);
  expect(defaultLook('classic',{}).settings.typingParticles).toBe(true);
  expect(normalizeConfig({glowStrength:-1,gradientStrength:123,sessionRing:1,hiddenTabs:['code','other']}))
    .toMatchObject({glowStrength:0,gradientStrength:100,sessionRing:false,hiddenTabs:['code']});
  for(const key of ['classic','minimal','focus','aurora','neon']) {
    const look = defaultLook(key,{});
    const {config,host}=restoreLook(look,cfg);
    expect(captureLook(config,host)).toEqual(look);
  }
  expect(defaultLook('aurora',{}).settings.wallpaper.file).toBe(SPECTRUM.file);
});

it('keeps saved particle preferences and drops the obsolete reply cursor from old looks', () => {
  const previous = { ...createDefaultConfig(), streamCursor:true, typingParticles:false };
  expect(normalizeConfig(previous)).not.toHaveProperty('streamCursor');
  expect(normalizeConfig(previous).typingParticles).toBe(false);
  const data = JSON.parse(encodeLook('旧方案',captureLook(previous,{})));
  data.settings.streamCursor = true;
  const { look } = decodeLook(JSON.stringify(data));
  expect(restoreLook(look,createDefaultConfig()).config.typingParticles).toBe(false);
  expect(encodeLook('旧方案',look)).not.toContain('streamCursor');
});

it('round-trips named appearance only and preserves current device settings and media', () => {
  const file={file:'a.webm',mime:'video/webm',name:'private clip'};
  const cfg=normalizeConfig({...createDefaultConfig(),codeGlow:true,codeFont:'JetBrains Mono',sessionRing:true,
    mascot:{enabled:true,species:'dragon'},wallpaper:{enabled:true,...file,library:[file]}});
  const host={theme:'system',uiSize:16,chatSize:20,defaultPermission:'secret',themeColors:{light:{accent:'#ffcc00'}}};
  const data=encodeLook('Work',captureLook(cfg,host));
  expect(data).not.toMatch(/private clip|secret|library|hiddenTabs/);
  const parsed=decodeLook(data);
  expect(parsed.name).toBe('Work');
  const current=normalizeConfig({language:'en',hiddenTabs:['code'],wallpaper:{library:[file],favorites:['a.webm']}});
  const result=restoreLook(parsed.look,current);
  expect(result.host).toEqual({animations:true,theme:'system',uiSize:16,chatSize:20,themeColors:{light:{accent:'#FFCC00'}}});
  expect(result.config).toMatchObject({language:'en',hiddenTabs:['code'],codeGlow:true,codeFont:'JetBrains Mono',
    mascot:{enabled:true,species:'dragon'},wallpaper:{...file,favorites:['a.webm'],library:[file]}});
  expect(()=>restoreLook(parsed.look,createDefaultConfig())).toThrow('missing-media');
  expect(()=>decodeLook('{"settings":{}}')).toThrow('invalid-look');
  expect(()=>decodeLook(data.repeat(100))).toThrow('invalid-look');
});
