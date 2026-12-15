/* SuperCode settings artwork, drawn from the approved appearance-preview.html. */
const studioImage = (() => {
  // Each thumbnail has its own sky, atmospheric layers and foreground silhouette.
  const landscapes=[
    ['#101947','#364f96','#eeacc4','#ffeed5','#495599','#303d7d','#1b2451','#0c142d'],
    ['#361e34','#ae5343','#ffba73','#ffecbc','#b66049','#794035','#48252a','#201620'],
    ['#5795db','#a6d3fc','#faffff','#ffffff','#98b9e3','#749cdc','#4c74b5','#304c8c'],
    ['#ffcb95','#ffddaa','#fff8df','#fffaf0','#f2b378','#d88854','#ad6444','#753f38'],
  ];
  function landscape(i){
    const c=landscapes[i],id='sky';
    const night=i===0;
    let seed=5768+i*524;
    const rand=()=>((seed=(seed*16807)%2147483647)/2147483647);
    let svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 186" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><defs><linearGradient id="'+id+'" x2="0" y2="1"><stop stop-color="'+c[0]+'"/><stop offset=".42" stop-color="'+c[1]+'"/><stop offset=".72" stop-color="'+c[2]+'"/></linearGradient><radialGradient id="'+id+'sun"><stop stop-color="'+c[3]+'" stop-opacity=".58"/><stop offset="1" stop-color="'+c[3]+'" stop-opacity="0"/></radialGradient></defs><path fill="url(#'+id+')" d="M0 0H320V186H0Z"/>';
    if(night)for(let n=0;n<72;n++)svg+='<circle cx="'+(rand()*320|0)+'" cy="'+(rand()*75|0)+'" r="'+(.3+rand()).toFixed(1)+'" fill="white" opacity="'+rand().toFixed(2)+'"/>';
    const x=[228,205,237,105][i],y=night?46:66,r=night?13:23;
    svg+='<circle cx="'+x+'" cy="'+y+'" r="'+r*3.8+'" fill="url(#'+id+'sun)"/><circle cx="'+x+'" cy="'+y+'" r="'+r+'" fill="'+c[3]+'"/>';
    for(let n=0;n<11;n++)svg+='<ellipse cx="'+(rand()*320|0)+'" cy="'+(50+rand()*52|0)+'" rx="'+(rand()*52|0)+'" ry="'+(rand()*2).toFixed(1)+'" fill="'+c[3]+'" opacity=".17"/>';
    const dune=i===3;
    for(let z=0;z<4;z++){
      let peaks=[],jitter=0;
      for(let xx=0;xx<=320;xx+=2){
        jitter=jitter*.78+(rand()-.49)*6;
        const yy=84+z*24+20*Math.sin(xx/60+z*2+i*1.76)+11*Math.sin(xx/34+z*3.7+i*1.69)+(dune?0:jitter+6*Math.sin(xx/14+z*1.82));
        peaks.push(Math.round(yy));
      }
      svg+='<path d="M0 186'+peaks.map((p,n)=>'L'+n*2+' '+p).join('')+'V186Z" fill="'+c[z+4]+'"/>';
      if(!dune&&z>1)for(let j=0;j<88;j++){
        const at=rand()*160|0,b=peaks[at]+3,h=rand()*rand()*22+6;
        svg+='<path fill="'+c[z+4]+'" d="M'+at*2+' '+(b-h|0)+'l'+(h*.21|0)+' '+(h|0)+'h-'+(h*.42|0)+'Z"/>';
      }
    }
    return svg+'</svg>';
  }
  function aurora(){
    const id='sky';
    const gradients=[
      ['#090e2d','#142155','#152157','#22134e','#0d0b29'],
      ['#4520bd','#2cbaef','#7bfbff','#9477ff','#ff86d9'],
      ['#1945a9','#1754fc','#798cff','#c592ff','#ff92db'],
      ['#202b89','#4684fa','#72d5ff','#8856ec','#fca2f7']
    ];
    const defs=gradients.map((colors,k)=>'<linearGradient id="'+id+k+'" x1="0" y1="0" x2="1" y2="'+(k===0?1:.22)+'">'+colors.map((c,j)=>'<stop offset="'+(j/4)+'" stop-color="'+c+'"/>').join('')+'</linearGradient>').join('');
    let svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 320" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><defs>'+defs+'<filter id="'+id+'f" x="-50%" y="-90%" width="200%" height="280%"><feGaussianBlur stdDeviation="19"/></filter></defs><rect fill="url(#'+id+'0)" width="600" height="320"/>';
    const waves=[
      t=>'M-60 '+(94+t*1.4)+' C130 '+(-108+t*3.45)+' 260 '+(246-t*1.8)+' 436 '+(95+t)+' S631 '+(-101+t*3.3)+' 720 68',
      t=>'M-50 '+(244+t*2.1)+' C113 '+(141-t*2.2)+' 221 '+(444-t*2.1)+' 418 '+(258+t*.44)+' S598 '+(55+t*3)+' 710 78',
      t=>'M-110 340 C108 '+(331-t*1.6)+' 107 '+(63+t*3)+' 341 '+(176+t*.36)+' S554 '+(207-t*4.1)+' 771 47'
    ];
    for(const k of [2,1,0]){
      const wave=waves[k],ink='url(#'+id+(k+1)+')';
      svg+='<g fill="none" stroke="'+ink+'"><path d="'+wave(5)+'" filter="url(#'+id+'f)" stroke-width="49" opacity=".77"/>';
      for(let j=34;j>=0;j--){
        const alpha=(1-j/36)**2;
        svg+='<path d="'+wave(j)+'" stroke-width="3.5" opacity="'+(alpha*.72).toFixed(3)+'"/>';
      }
      svg+='<path d="'+wave(0)+'" stroke="#ebfaff" opacity=".86" stroke-width="1.6"/></g>';
    }
    return svg+'</svg>';
  }

  const cache = new Map();
  return index => {
    if (!cache.has(index)) {
      const svg = index < 0 ? aurora() : landscape(index);
      cache.set(index, 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg));
    }
    return cache.get(index);
  };
})();
function resetAppearance(ui) {
  ui.ask(text('恢复外观默认设置？保留壁纸图库和收藏。','Reset appearance and keep the gallery?'),
    text('恢复默认','Reset'),()=>{ui.filter='all'; preferences.reset();});
}
function resetGroup(label,keys,group) {
  return action('reload',text('重置','Reset ')+label,()=>{
    const defaults=createDefaultConfig();
    const values=Object.fromEntries(keys.map(key=>[key,(group?defaults[group]:defaults)[key]]));
    patchConfig(group?{[group]:values}:values);
  });
}
function studioSection(name,extra,...children) {
  return el('section','dock-group studio-group',heading(name,extra),...children);
}
function describedOption(key,title,description) {
  return el('div','setting',el('div','setting-label',title,note(description)),
    toggle(title,config[key],v=>patchConfig({[key]:v})));
}
function studioModel(index) {
  const art=el('img','art');
  art.alt=''; art.src=studioImage(index);
  return el('div','model',art,el('div','model-side',...Array.from({length:5},()=>el('i'))),el('div','input-mini'));
}
function accentPicker() {
  const swatches=el('div','swatches');
  const options=[
    ['follow',text('随主题','Theme')],['cobalt',text('钴蓝','Cobalt')],['iris',text('鸢尾','Iris')],
    ['mint',text('薄荷','Mint')],['amber',text('琥珀','Amber')],['rose',text('玫瑰','Rose')],['mono',text('银灰','Silver')]
  ];
  const custom=el('input');
  custom.type='color';custom.value=config.customAccent;custom.dataset.focus='customAccent';
  custom.setAttribute('aria-label',text('自定义强调色','Custom accent'));
  custom.onchange=()=>patchConfig({accent:'custom',customAccent:custom.value,autoTint:false});
  const pick=el('label','color-pick',icon('add',13),custom);
  pick.title=custom.getAttribute('aria-label');
  pick.classList.toggle('selected',config.accent==='custom');
  for(const [key,name] of options){
    const on=key===config.accent;
    const dot=pressed(button('dot',name,()=>patchConfig({accent:key,autoTint:false}),on?icon('check',14):el('i')),on);
    dot.title=name;dot.dataset.tone=key;
    dot.style.setProperty('--tone',key==='follow'?'var(--studio-follow)':nativeAccents[key][mode()==='light'?1:0]);
    swatches.append(dot);
  }
  swatches.append(pick);
  const name=config.accent==='custom'?custom.value:config.autoTint&&config.accent==='follow'&&config.wallpaper.enabled?
    text('随壁纸','Wallpaper'):options.find(([key])=>key===config.accent)[1];
  return line(el('span','tint-label',text('强调色','Accent'),el('small','tone-name',name)),swatches);
}
function updateStudioPreview(stage) {
  if (!stage) return;
  const wp=config.wallpaper;
  const glass=config.enabled&&config.liquidGlass&&!config.performanceMode;
  const props={
    corners:{sharp:6,balanced:15,soft:26}[config.cornerStyle]+'px',
    glow:config.ambientGlow?config.intensity/100:0,blur:glass?config.glassStrength*.22+'px':'0px',
    density:wp.enabled?wp.bubbleAlpha/100:.62-config.glassStrength*.0046,
    dim:wp.enabled?wp.dim/100:0,'paper-blur':wp.enabled?wp.blur+'px':'0px'
  };
  for(const [key,val] of Object.entries(props))stage.style.setProperty('--'+key,val);
  stage.dataset.glass=String(glass);stage.dataset.bubble=config.bubbleStyle;
}
let releaseStudioVideo;
function stopStudioVideo() {
  releaseStudioVideo?.();
  releaseStudioVideo=undefined;
}
function studioPreview(wallpaper=false) {
  const wp=config.wallpaper;
  const art=el('img','art');
  art.alt='';
  const live=wp.enabled && wp.kind==='video' && !wp.scene;
  if (wp.enabled) {
    if (wp.scene) art.src=sceneImage(wp.scene);
    else if (live) {
      const poster=wp.file===catalogs.spectrum.file?catalogs.videoPreview:thumbs[wp.file];
      if (poster) art.src=poster;
    }
    else if (paper.media?.src) art.src=paper.media.src;
    art.style.objectFit=wp.fit;
    art.style.objectPosition=wp.position;
  } else if (!wallpaper) art.src=studioImage(-1);
  const frame=el('div','stage-input',el('span','stage-copy',text('描述你的想法…','Describe your idea…')),
    el('div','stage-toolbar',icon('add',16),el('span','stage-send',icon('up',15))));
  const stage=el('div','studio-stage',(!wallpaper||wp.enabled)&&art,el('div','stage-shade'),el('div','stage-halo'),frame);
  if (wallpaper) stage.classList.add('paper-stage');
  if (!wp.enabled&&!wallpaper&&!config.performanceMode) art.classList.add('flow');
  if (live && paper.media?.tagName==='VIDEO') {
    // Reuse the running wallpaper stream. The settings preview never starts a second decoder.
    const video=paper.media, canvas=el('canvas','art');
    canvas.width=640;canvas.height=360;
    canvas.style.objectFit=wp.fit;canvas.style.objectPosition=wp.position;
    const ctx=canvas.getContext('2d');
    let frameId;
    function paint() {
      if (!stage.isConnected || video!==paper.media) return;
      if (video.readyState>=2) {
        ctx.drawImage(video,0,0,canvas.width,canvas.height);
        if (art.isConnected) art.replaceWith(canvas);
      }
      frameId=video.requestVideoFrameCallback(paint);
    }
    const start=requestAnimationFrame(paint);
    releaseStudioVideo=()=>{
      cancelAnimationFrame(start);
      if (frameId!==undefined) video.cancelVideoFrameCallback(frameId);
    };
  }
  frame.onpointermove=event=>{
    const rect=frame.getBoundingClientRect();
    frame.style.setProperty('--mx',(event.clientX-rect.left)+'px');
    frame.style.setProperty('--my',(event.clientY-rect.top)+'px');
  };
  if (moving() && config.ripple!=='off' && !config.performanceMode) {
    const copy=frame.firstChild;
    copy.replaceChildren(...Array.from(copy.textContent,c=>el('span','',c)));
    frame.onpointerenter=()=>Array.from(copy.children).forEach((letter,i)=>
      letter.animate([{transform:'none'},{transform:'translateY(-3px)'},{transform:'none'}],{duration:420,delay:40*i}));
  }
  updateStudioPreview(stage);
  return stage;
}
function opticsControl(label,key,rangeTitle,strength) {
  const range=slider(rangeTitle,strength,100);
  range.querySelector('input').disabled=!config[key] || key==='liquidGlass' && config.performanceMode;
  return el('div','optics-control',line(label,toggle(label,config[key],v=>patchConfig({[key]:v}))),range);
}
