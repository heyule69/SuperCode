/* Codex Prism · GPL-3.0-only
 * Observe only frames the optics already requested. No polling, synthetic
 * pointer events or changes to the app's animation clock. */
function createFramePacer() {
  const rates=[60,72,75,80,90,100,120,144,165,180,200,240];
  let prev, hz, tier, good, bad, elapsed, samples;
  function reset() {
    prev=null; hz=60; tier=good=bad=elapsed=0; samples=[];
  }
  reset();
  function sample(now) {
    if (prev===now) return;
    const dt=now-prev, first=prev===null;
    prev=now;
    // An idle gap isn't congestion. Keep the last refresh estimate.
    if (first || dt>125 || dt<3) {
      samples.length=0; elapsed=0;
      if(dt>1500) tier=good=bad=0;
      return;
    }
    samples.push(dt);
    elapsed+=dt;
    if (samples.length<12 || elapsed<92) return;
    const sorted=samples.sort((a,b)=>a-b);
    const fast=sorted[Math.floor(sorted.length*.2)];
    const next=rates.reduce((best,n)=>Math.abs(1000/n-fast)<Math.abs(1000/best-fast)?n:best);
    // Use a fast percentile so an occasional missed refresh can't halve the target.
    if (next>=hz || Math.abs(sorted.at(-1)-fast)<1.8) hz=next;
    const dropped=sorted.filter(ms=>ms>1.48*1000/hz).length/sorted.length;
    if (dropped>=.22 || elapsed/sorted.length>22) {
      good=0;
      if (++bad>=2) {tier=Math.min(2,tier+1);bad=0;}
    } else {
      bad=0;
      if (++good>=5) {tier=Math.max(0,tier-1);good=0;}
    }
    samples.length=0;elapsed=0;
  }
  function gap(now,kind='pointer') {
    const high=config.highRefresh, adaptive=config.adaptiveFps, ultra=motion()==='ultra';
    if(!high && !adaptive) return ultra?16:32;
    sample(now);
    // Prefer whole refresh intervals. Full-rate pointer optics are cheap,
    // large backgrounds run at most once per two refreshes on fast displays.
    const limit=high && hz>60 ? (kind==='sky' ? (ultra?90:60) : (ultra?240:120)) : (ultra?60:30);
    const divisor=Math.max(1,Math.ceil(hz/limit-.01),high && kind==='sky' && hz>=100 ? 2 : 1);
    const step=adaptive ? tier : 0;
    return 1000/hz * Math.max(divisor+step,Math.ceil(hz/[240,60,30][step]-.01)) - .6;
  }
  return {gap,reset,stats:()=>({hz,tier})};
}

// Modal menus temporarily hide the app root from assistive technology. It
// remains painted. A hidden page, turn or control inside it is still inactive.
// Never write to the host's aria-hidden, inert or scroll-lock attributes.
function inactiveSurface(node) {
  const selector='[hidden],[data-app-shell-active-page="false"],[aria-hidden="true"]';
  for(let mask=node.closest(selector);mask;mask=mask.parentElement?.closest(selector)) {
    if (mask.hidden || mask.getAttribute('data-app-shell-active-page')==='false') return true;
    if (mask.id!=='root' && !(mask.hasAttribute('data-aria-hidden') && doc.body.hasAttribute('data-scroll-locked'))) return true;
  }
  return false;
}

// Only Prism decorations are culled. Keep transcript nodes, selection, search,
// native scroll anchoring, layout and accessibility in the hands of the host.
function mountHistoryWindow(onChange) {
  const selector='[data-turn-transcript]', attr='data-cp-distant';
  const ranks=new Map(), near=new Set(), inside=new Set();
  let scope, io, tail, dirty=true, active=false, turns=[];
  function clear() {
    io?.disconnect();io=null;
    for(const t of ranks.keys()) t.removeAttribute(attr);
    near.clear();inside.clear();ranks.clear();turns=[];scope=tail=null;active=false;dirty=true;
  }
  function visibility(t,visible) {
    if(visible===near.has(t) && t.hasAttribute(attr)===!visible) return false;
    setAttr(t,attr,visible?null:'');
    if(visible) near.add(t);else near.delete(t);
    return true;
  }
  function sync(pane) {
    if(!config.longChat || !pane || !win.IntersectionObserver) {
      if(scope) {clear();return true;}
      return false;
    }
    if(scope!==pane) {clear();scope=pane;}
    if(!dirty) return false;
    dirty=false;
    turns=Array.from(scope.querySelectorAll(selector)).filter(t=>!inactiveSurface(t));
    const previous=tail;
    tail=turns.at(-1);
    if(previous && previous!==tail && ranks.has(previous)) visibility(previous,inside.has(previous));
    if(turns.length<24) {
      if(active) {clear();return true;}
      return false;
    }
    active=true;
    if(!io) io=new IntersectionObserver((entries,current)=>{
      if(current!==io) return;
      let changed=false;
      for(const {target,isIntersecting} of entries) {
        if(!ranks.has(target))continue;
        if(isIntersecting) inside.add(target);else inside.delete(target);
        if(visibility(target,isIntersecting || target===tail)) changed=true;
      }
      if(changed) onChange();
    },{rootMargin:'680px 0px'});
    const keep=new Set(turns);
    for(const t of ranks.keys()) if(!keep.has(t)) {
      io.unobserve(t);inside.delete(t);near.delete(t);ranks.delete(t);t.removeAttribute(attr);
    }
    turns.forEach((t,i)=>{
      if(!ranks.has(t)) io.observe(t);
      ranks.set(t,i);
      if(t===tail) visibility(t,true);
    });
    return true;
  }
  function bubbles(){
    if(!active)return null;
    return [...near].sort((a,b)=>ranks.get(a)-ranks.get(b))
      .flatMap(t=>Array.from(t.querySelectorAll('[data-user-message-bubble]')));
  }
  return {sync,bubbles,clear,dirty(){dirty=true;},last:()=>active?tail:null};
}

// One deadline per window. Pointer traffic only extends it, never starts a frame loop.
function mountReadingClock(change) {
  const delay=4800;
  let timer=0, deadline=0, enabled=false, reading=false;
  function expire() {
    timer=0;
    const left=deadline-performance.now();
    if (left>1) { timer=setTimeout(expire,left); return; }
    reading=true; change(true);
  }
  function touch() {
    if (!enabled || doc.hidden) return;
    deadline=performance.now()+delay;
    if (!timer) timer=setTimeout(expire,delay);
    if (reading) { reading=false; change(false); }
  }
  function stop() {
    clearTimeout(timer); timer=0; enabled=false;
    if (reading) { reading=false; if(!disposed) change(false); }
  }
  function apply() {
    const video=config.smartVideo && config.wallpaper.enabled && !config.wallpaper.scene && config.wallpaper.kind==='video';
    if (!config.enabled || doc.hidden || !(config.onDemand || video)) return stop();
    enabled=true; touch();
  }
  for(const type of ['pointerdown','pointermove','keydown','beforeinput','compositionend','wheel','touchstart'])
    listen(doc,type,touch,{passive:true,capture:true});
  listen(win,'focus',touch);
  listen(doc,'visibilitychange',apply);
  return {apply,touch,stop};
}
