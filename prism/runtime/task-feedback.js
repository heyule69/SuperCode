/* Codex Prism · GPL-3.0-only
 * One passive view of the current turn. No click handlers on the app's
 * controls, no reading messages, no simulated sends or approvals. */
function mountTaskFeedback() {
  let box,pane,bar,chip,label,clock,meta,glyph,beam,flowAnim,enter,expiry,clockTimer;
  let live={phase:'idle'}, demo, started=0, stamp='', lastPhase='idle', placed=false;
  const size=new ResizeObserver(position);
  // A first send can replace the home composer with a new thread composer.
  // Remember only its timing. A confirmed running state still gates the effect.
  let intent=-Infinity, liveStarted=0, parked;
  listen(doc,'keydown',e=>{
    if(e.key==='Enter' && !e.shiftKey && !e.isComposing && box?.contains(e.target))intent=performance.now();
  },{capture:true});
  listen(doc,'click',e=>{
    if(box?.contains(e.target) && e.target.closest?.('button:is([type=submit],[aria-label^="发送"],[aria-label^="Send" i])'))intent=performance.now();
  },{capture:true});
  function stopFlow(){
    flowAnim?.cancel();flowAnim=null;
    beam?.remove();beam=null;
  }
  function sweep(end=false){
    stopFlow();
    if(!config.taskFlow || !moving() || !box?.isConnected || doc.hidden)return;
    const w=box.offsetWidth,h=box.offsetHeight;
    if(w<40 || h<16)return;
    const ns='http://www.w3.org/2000/svg';
    beam=doc.createElementNS(ns,'svg');
    beam.classList.add('cp-task-flow');
    beam.setAttribute('aria-hidden','true');
    const radius=parseFloat(getComputedStyle(box).borderTopLeftRadius)||18;
    const path=doc.createElementNS(ns,'rect');
    for(const [k,v] of Object.entries({x:1,y:1,width:w-2,height:h-2,rx:radius-1,pathLength:1000})) path.setAttribute(k,v);
    beam.setAttribute('viewBox','0 0 '+w+' '+h);
    beam.setAttribute('preserveAspectRatio','none');
    beam.dataset.finish=String(end);
    beam.append(path.cloneNode(),path.cloneNode(),path.cloneNode(),path);
    box.append(beam);
    // Follow the perimeter from the send corner back toward the stage.
    const from=end?-965:-472,to=end?-1400:-1380;
    flowAnim=beam.animate([
      {strokeDashoffset:String(from),opacity:0},
      {opacity:1,offset:.12},{opacity:1,offset:.8},
      {strokeDashoffset:String(to),opacity:0}
    ],{duration:end?690:1020,easing:'cubic-bezier(.3,.12,.2,1)'});
    const animation=flowAnim;
    animation.onfinish=()=>{if(animation===flowAnim)stopFlow();};
  }
  function position(){
    if(!chip || !pane?.isConnected)return;
    const r=pane.getBoundingClientRect();
    const top=bar?.getBoundingClientRect();
    let x=r.left+r.width/2, y=r.top+22, space=r.width-26;
    if(top?.width && top.height>=31){
      // Keep a clear gap on either side of the header's live controls.
      let left=Math.max(top.left,r.left)+10,right=Math.min(top.right,r.right)-10;
      for(const node of bar.querySelectorAll('button,a,input,h1,[role="button"]')){
        const rect=node.getBoundingClientRect();
        if(!rect.width||rect.bottom<=top.top||rect.top>=top.bottom)continue;
        if(rect.left+rect.width/2<x)left=Math.max(left,rect.right+8);
        else right=Math.min(right,rect.left-8);
      }
      if(right-left>=154){
        space=right-left;
        const margin=Math.min(186,space/2);
        x=Math.max(left+margin,Math.min(right-margin,x));
        y=top.top+top.height/2;
      }else y=top.bottom+20;
    }
    chip.style.left=Math.round(x)+'px';
    chip.style.top=Math.round(y)+'px';
    chip.style.maxWidth=Math.max(60,Math.min(372,space))+'px';
    setAttr(chip,'data-compact',space<288?'':null);
  }
  function dropIsland(){
    clearInterval(clockTimer);clockTimer=0;
    clearTimeout(expiry);expiry=0;
    enter?.cancel();enter=null;size.disconnect();
    chip?.remove();chip=bar=meta=glyph=label=clock=null;
    stamp='';placed=false;
  }
  function tick(){
    const secs=Math.max(0,Math.floor((performance.now()-started)/1000));
    if(clock)clock.textContent=Math.floor(secs/60)+':'+String(secs%60).padStart(2,'0');
  }
  function updateIsland(state) {
    if(!config.taskIsland || !pane || doc.hidden || state.phase==='idle'){
      if(chip)dropIsland();
      return;
    }
    const {phase,activity='working',files,test}=state;
    const running=phase==='working', kind=running?activity:phase;
    const names={
      working:text('处理中','Working'),editing:text('正在编辑','Editing'),running:text('运行命令','Running'),
      testing:text('正在测试','Testing'),approval:text('等待确认','Needs input'),
      done:text('回复完成','Reply ready'),error:text('任务出错','Task error'),stopped:text('已停止','Stopped'),
    };
    if(!chip){
      label=el('span','cp-status-title');
      meta=el('span','cp-status-meta');
      glyph=el('span','cp-status-glyph');
      clock=el('span','cp-status-clock');
      clock.setAttribute('aria-hidden','true');
      glyph.setAttribute('aria-hidden','true');
      chip=el('div','cp-task-island',glyph,label,meta,clock);
      chip.setAttribute('role','status');
      chip.id='codex-prism-task-island';
      doc.body.append(chip);
      bar=[...doc.querySelectorAll('[data-app-shell-titlebar]')].find(n=>n.offsetWidth);
      size.observe(pane);if(bar)size.observe(bar);
      position();
    }
    if(!running||doc.hidden){clearInterval(clockTimer);clockTimer=0;}
    else if(!clockTimer){tick();clockTimer=setInterval(tick,1000);}
    const key=[kind,files,test,!!demo,config.language,de.lang,moving()].join(':');
    if(key===stamp)return;
    const prior=chip.dataset.phase;
    stamp=key;chip.dataset.phase=kind;
    setAttr(chip,'data-still',moving()?null:'');
    label.textContent=(demo?text('预览 · ','Preview · '):'')+names[kind];
    glyph.replaceChildren();
    if(running && kind!=='approval') {
      for(let i=0;i<5;i++)glyph.append(el('i'));
    }else glyph.append(kind==='done'?icon('check',15):kind==='stopped'?'■':'!');
    meta.replaceChildren();
    if(files>0)meta.append(el('span','',files+text(' 个文件',files===1?' file':' files')));
    if(test==='passed'||test==='failed'){
      const ok=test==='passed';
      meta.append(el('span',ok?'cp-pass':'cp-fail',ok?text('测试通过','Tests passed'):text('测试失败','Tests failed')));
    }
    if(!running) tick();
    if(moving() && prior!==kind) {
      enter?.cancel();
      enter=chip.animate(placed?[{transform:'scale(.975)'},{transform:'scale(1)'}]:
        [{transform:'translateY(-6px) scale(.86)',opacity:0},{transform:'scale(1)',opacity:1}],
        {duration:placed?180:330,easing:'cubic-bezier(.2,.85,.23,1.1)'});
    }
    placed=true;
    clearTimeout(expiry);
    if(!running && moving())expiry=setTimeout(()=>{
      if(chip)enter=chip.animate([{opacity:1},{opacity:0,transform:'translateY(-3px) scale(.96)'}],{duration:180,fill:'forwards'});
    },phase==='stopped'?810:2200);
  }
  function paint(state,trigger=false) {
    if(!box||!pane)return;
    const phase=state.phase;
    if(phase!==lastPhase || trigger){
      if(phase==='working'){
        started=demo?performance.now():liveStarted;
        if(clock)tick();
        if(trigger)sweep();
      } else if(phase==='done' && lastPhase==='working')sweep(true);
      else stopFlow();
      lastPhase=phase;
    }
    if(!config.taskFlow||!moving())stopFlow();
    mascot.apply(box,phase,state.activity,!!demo);
    updateIsland(state);
  }
  let demoTimer;
  function endDemo(){
    if(demo){lastPhase=live.phase;started=liveStarted;dropIsland();stopFlow();}
    clearTimeout(demoTimer);demo=null;
  }
  function clear(){
    endDemo();dropIsland();stopFlow();
    live={phase:'idle'};lastPhase='idle';pane=box=null;started=0;
  }
  function apply(target,main,state) {
    const same=box===target && pane===main;
    if(!same){clear();box=target;pane=main;}
    if(!box||!main){mascot.apply(null,'idle');return;}
    if(state.phase!==live.phase || !config.enabled)endDemo();
    const began=live.phase!=='working' && state.phase==='working';
    const start=began && (same || performance.now()-intent<2800);
    if(began){
      intent=-Infinity;
      liveStarted=parked?.owner.deref()===target && parked.turn?.deref()===state.turn ? parked.time : performance.now();
    }
    parked=null;
    live=state;
    paint(demo||live,start);
  }
  function preview(activity) {
    if (pane?.classList.contains('appearance-demo')) pane.scrollIntoView({block:'nearest'});
    if(!box || !config.enabled || doc.hidden)return false;
    endDemo();stopFlow();
    demo={phase:'working',activity};
    paint(demo,true);
    demoTimer=setTimeout(()=>{
      demo={phase:'done'};
      paint(demo);
      demoTimer=setTimeout(()=>{
        endDemo();paint(live);
      },1400);
    },2900);
    return true;
  }
  function suspend(){
    if(box && live.phase==='working' && live.turn) {
      parked={owner:new WeakRef(box),turn:new WeakRef(live.turn),time:liveStarted};
    }
    clear();
  }
  listen(win,'resize',position);
  return {apply,preview,clear,suspend};
}
