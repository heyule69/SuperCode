import { expect, it } from 'vitest';
import { captureLook, decodeLook, encodeLook, restoreLook, defaultLook } from '../prism/profiles.mjs';
import { normalizeConfig, createDefaultConfig, SPECTRUM } from '../prism/schema.mjs';

it('leaves decorative effects off by default and normalizes their ranges', () => {
  const cfg = normalizeConfig({});
  expect(cfg).toMatchObject({liquidGlass:true,wallpaper:{enabled:false},codeGradient:false,codeGlow:false,
    streamCursor:false,sessionRing:false,caretTrail:false,typingParticles:false});
  expect(normalizeConfig({glowStrength:-1,gradientStrength:123,sessionRing:1,hiddenTabs:['code','other']}))
    .toMatchObject({glowStrength:0,gradientStrength:100,sessionRing:false,hiddenTabs:['code']});
  for(const key of ['classic','minimal','focus','aurora','neon']) {
    const look = defaultLook(key,{});
    const {config,host}=restoreLook(look,cfg);
    expect(captureLook(config,host)).toEqual(look);
  }
  expect(defaultLook('aurora',{}).settings.wallpaper.file).toBe(SPECTRUM.file);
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
