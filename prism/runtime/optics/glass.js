/* Codex Prism · GPL-3.0-only · 2026-12-14
 * A rounded lens bends the backdrop, never the text, attachments or controls.
 * R and G store the offset along the local surface normal. A neutral centre
 * avoids magnifying text as it scrolls underneath the composer. */
function lensMap(w,h,radius) {
  const scale=Math.min(1,512/w,192/h);
  const width=Math.max(2,Math.round(w*scale)), height=Math.max(2,Math.round(h*scale));
  const canvas=doc.createElement('canvas');
  canvas.width=width; canvas.height=height;
  const ctx=canvas.getContext('2d');
  if (!ctx) return '';
  const map=ctx.createImageData(width,height), rgba=map.data;
  const r=Math.max(1,Math.min(radius,w/2,h/2));
  const bevel=Math.min(16,r*.85,h*.23);
  for(let row=0,i=0;row<height;row++){
    const y=(row+.5)*h/height-h/2, dy=Math.abs(y)-h/2+r;
    for(let col=0;col<width;col++,i+=4){
      const x=(col+.5)*w/width-w/2, dx=Math.abs(x)-w/2+r;
      const u=Math.max(0,dx), v=Math.max(0,dy), d=Math.sqrt(u*u+v*v);
      const depth=r-d-Math.min(Math.max(dx,dy),0);
      const f=Math.max(0,Math.min(1,depth/bevel));
      const bend=118*(1-f)*(1-f);
      rgba[i]=128-Math.sign(x)*bend*(d ? u/d : +(dx>=dy));
      rgba[i+1]=128-Math.sign(y)*bend*(d ? v/d : +(dy>dx));
      rgba[i+2]=128; rgba[i+3]=255;
    }
  }
  ctx.putImageData(map,0,0);
  const uri=canvas.toDataURL('image/png');
  canvas.width=canvas.height=0;
  return uri;
}

function mountLiquidGlass(pacer, deferring) {
  const ns='http://www.w3.org/2000/svg', id='codex-prism-lens';
  let box, specular, svg, image, displacement, geometry='', frame=0, pointer=null;
  const maps=new Map();
  let pending=0, deferred;
  const reduced=win.matchMedia('(prefers-reduced-transparency: reduce)');
  const node=(name,attrs)=>{
    const n=doc.createElementNS(ns,name);
    for(const [key,value] of Object.entries(attrs)) n.setAttribute(key,value);
    return n;
  };
  function build() {
    svg=node('svg',{width:0,height:0,'aria-hidden':'true'});
    svg.id='codex-prism-lens-defs';
    svg.style.cssText='position:fixed;pointer-events:none;overflow:hidden;top:0;left:0';
    const defs=node('defs',{}), filter=node('filter',{id,x:'0%',y:'0%',width:'100%',height:'100%','color-interpolation-filters':'sRGB'});
    image=node('feImage',{preserveAspectRatio:'none',x:'0%',y:'0%',width:'100%',height:'100%',result:'normal'});
    displacement=node('feDisplacementMap',{in:'SourceGraphic',in2:'normal',xChannelSelector:'R',yChannelSelector:'G',scale:0});
    filter.append(image,displacement); defs.append(filter); svg.append(defs);
    doc.body.append(svg);
  }
  function suspend() {
    pointer=null;
    cancelAnimationFrame(frame); frame=0;
  }
  function resetLight() {
    suspend();
    if (!specular) return;
    specular.style.removeProperty('--cp-hot');
  }
  function release(){
    clearTimeout(pending); pending=0;
    deferred=null;
    resetLight();
    // History navigation may clone the decorated editor before hiding it.
    if (box || svg) {
      for (const clone of doc.querySelectorAll('#root [data-cp-glass]')) {
        if (clone===box) continue;
        clone.querySelectorAll(':scope > .cp-glass-light').forEach(node=>node.remove());
        clone.removeAttribute('data-cp-glass');
      }
    }
    box?.removeAttribute('data-cp-glass');
    specular?.remove(); svg?.remove();
    box=specular=svg=image=displacement=null; geometry='';
  }
  function refreshMap(w,h,radius,key){
    pending=0;
    if(!box?.isConnected || geometry!==key || disposed) return;
    if (deferring() && !maps.has(key)) { deferred=[w,h,radius,key]; return; }
    try {
      if(!svg?.isConnected) build();
      const src=maps.get(key) || lensMap(w,h,radius);
      if(!src) return;
      if(!maps.has(key) && maps.size>=4) maps.delete(maps.keys().next().value);
      maps.set(key,src);
      if(image.getAttribute('href')!==src) image.setAttribute('href',src);
      setAttr(displacement,'scale',(config.glassStrength/100*22).toFixed(2));
      setAttr(box,'data-cp-glass','lens');
    } catch { /* Keep frosted glass if SVG filters are unavailable. */ }
  }
  function apply(next) {
    const on=config.enabled && !config.performanceMode && config.liquidGlass && config.glassStrength>0 && !reduced.matches;
    setAttr(de,'data-codex-prism-glass',on?'1':null);
    if (!on || !next) return release();
    const power=config.glassStrength/100;
    styleVar('glass',String(power));
    if (next!==box || !specular?.isConnected) {
      release();
      box=next;
      box.querySelectorAll(':scope > .cp-glass-light').forEach(node=>node.remove());
      specular=doc.createElement('i');
      specular.className='cp-glass-light';
      specular.setAttribute('aria-hidden','true');
      box.append(specular);
    }
    if (!moving()) resetLight();
    const radius=parseFloat(getComputedStyle(box).borderTopLeftRadius)||18;
    const w=box.offsetWidth, h=box.offsetHeight;
    if (w<4 || h<4) return;
    const key=[w,h,radius].join('/');
    if (geometry!==key) {
      const initial=!geometry;
      geometry=key;
      clearTimeout(pending); pending=0;
      if (initial) setAttr(box,'data-cp-glass','frost');
      if (CSS.supports('backdrop-filter','url("#'+id+'")')) {
        // Reuse the prior lens while the editor is animating to its new size.
        // Encode only the final rectangle after a burst of resize notifications.
        if(initial || maps.has(key)) refreshMap(w,h,radius,key);
        else pending=setTimeout(()=>refreshMap(w,h,radius,key),180);
      }
    }
    if (displacement) setAttr(displacement,'scale',(power*22).toFixed(2));
  }
  let paintedAt=0;
  function paint(now) {
    frame=0;
    if (!pointer || !specular || !box?.isConnected) return;
    if (now-paintedAt<pacer.gap(now)) {frame=requestAnimationFrame(paint);return;}
    paintedAt=now;
    const r=box.getBoundingClientRect();
    const x=pointer.x-r.x, y=pointer.y-r.y;
    const gap=Math.hypot(Math.max(-x,0,x-r.width),Math.max(-y,0,y-r.height));
    const s=specular.style;
    if (gap>=125) { s.removeProperty('--cp-hot'); return; }
    s.setProperty('--cp-hot',(1-gap/125).toFixed(2));
    s.setProperty('--cp-x',Math.round(x)+'px');
    s.setProperty('--cp-y',Math.round(y)+'px');
  }
  function move(e) {
    if (!box || !moving() || e.pointerType==='touch') return;
    pointer={x:e.clientX,y:e.clientY};
    if (!frame) frame=requestAnimationFrame(paint);
  }
  listen(win,'blur',resetLight);
  listen(doc,'pointerleave',resetLight);
  listen(reduced,'change',()=>effects?.apply());
  function flush() {
    const draft=deferred; deferred=null;
    if (draft) refreshMap(...draft);
  }
  return {apply,move,suspend,flush,destroy(){release();maps.clear();}};
}
