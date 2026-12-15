/* Codex Prism · GPL-3.0-only · Shared with the standalone, offline theme picker.
 * Only pass appearance fields. No host API, clipboard, local files or storage here. */
const nativePalettes = {
  obsidian:  ['dark',  '#0e0e11','#f1f2f5','#87b6ff'],
  warm:      ['dark',  '#141413','#f5f0e6','#ffb779'],
  tokyo:     ['dark',  '#1a1b2b','#c5d1f7','#82b4ff'],
  dracula:   ['dark',  '#282936','#f7f6ef','#c6a3ff'],
  nord:      ['dark',  '#2e3541','#e6ecf4','#90d2de'],
  porcelain: ['light', '#f0f7f5','#183d40','#12786c'],
  crystal:   ['light', '#f4f7fb','#192237','#2c6ac6'],
  alabaster: ['light', '#f6f4ee','#28211c','#ae5529'],
};
const nativeAccents = {
  cobalt:['#608aff','#284fd5'], iris:['#b19afa','#7840c6'],
  mint:['#64d6b0','#007a64'], rose:['#f78ba8','#bc345e'],
  amber:['#ffba6d','#a65707'], mono:['#d8dce4','#404755'],
};

function nativeTheme({skin,accent,uiFont,codeFont,tint,host}) {
  const palette=skin==='host' ? host : nativePalettes[skin];
  if (!Array.isArray(palette)) return null;
  const [variant,surface,ink,base]=palette;
  const light=variant==='light';
  const accentColor=nativeAccents[accent]?.[+light] || tint || base;
  if ((!light && variant!=='dark') || ![surface,ink,accentColor].every(v=>/^#[a-f0-9]{6}$/i.test(v))) return null;
  const font=v=>typeof v==='string' && v!=='default' && /^[\p{L}\p{N} ._-]{1,80}$/u.test(v) ? v : null;
  return 'codex-theme-v1:'+JSON.stringify({
    codeThemeId:'codex',
    theme:{
      accent:accentColor, contrast:light?45:60,
      fonts:{code:font(codeFont),ui:font(uiFont)}, ink, opaqueWindows: true,
      semanticColors: light
        ? {diffAdded:'#137143',diffRemoved:'#b53037',skill:'#7144ae'}
        : {diffAdded:'#50c991',diffRemoved:'#f7797c',skill:'#bc9cff'},
      surface,
    },
    variant,
  });
}
