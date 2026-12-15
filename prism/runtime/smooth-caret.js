// SuperCode, 2026-12-14. The host is a native textarea, so measure the
// insertion point in a transient mirror without altering its selection or IME.
// 2026-12-15. Sync the overlay when SuperCode updates the draft programmatically.
function mountSmoothCaret() {
  let field, stem, frame, blink, composing = false, oldY;
  let previous, typed = false, lastBurst = -Infinity;
  const particles = new Set();
  const size = new ResizeObserver(schedule);

  function paint(host, kind, x, y, width, height, frames, duration) {
    const node = doc.createElement('i');
    node.className = 'cp-input-fx ' + kind;
    node.setAttribute('aria-hidden','true');
    Object.assign(node.style,{left:x+'px',top:y+'px',width:width+'px',height:height+'px'});
    host.append(node);
    particles.add(node);
    const animation = node.animate(frames,{ duration, easing:'ease-out' });
    animation.onfinish = animation.oncancel = () => { particles.delete(node); node.remove(); };
  }
  function decorate(host, x, y, height) {
    const center = y + height/2;
    if (config.caretTrail && previous && particles.size < 30) {
      const dx=x-previous.x, distance=Math.abs(dx);
      if (distance>2 && Math.abs(center-previous.y)<2) {
        const width = Math.min(92, distance);
        const direction = Math.sign(dx);
        paint(host,'trail',x-direction*width,center-2,width,4,[
          {transform:'scaleX('+direction+')',opacity:1},
          {transform:'translateX('+(direction*width)+'px) scaleX(0)',opacity:0}
        ],220);
      }
    }
    const now = performance.now();
    if (config.typingParticles && typed && particles.size<25 && now-lastBurst>=65) {
      lastBurst=now;
      for(let i=0;i<4;i++) {
        const dx=(Math.random()-.5)*34, dy=-8-Math.random()*19, d=1.5+Math.random()*2.3;
        paint(host,'spark',x,center,d,d,[
          {transform:'translate(0,0) scale(1)',opacity:.95},
          {transform:'translate('+dx+'px,'+dy+'px) scale(.15)',opacity:0}
        ],320+Math.random()*150);
      }
    }
    previous = {x,y:center};
    typed = false;
  }
  function clear() {
    clearTimeout(blink);
    for (const node of particles) node.remove();
    particles.clear();
    previous=null;
    typed=false;
    field?.removeAttribute('data-codex-prism-smooth-caret');
    stem?.remove();
    size.disconnect();
    field = stem = oldY = null;
  }
  function update() {
    frame = 0;
    const input = doc.activeElement;
    if (disposed || !moving() || !(config.smoothCaret || config.caretTrail || config.typingParticles) || composing || doc.hidden || !doc.hasFocus() ||
        !input?.matches(editorSel) || !input.clientWidth || input.selectionStart !== input.selectionEnd ||
        !input.value) return clear();
    const host = input.parentElement;
    if (input !== field) {
      const insertion = typed;
      clear();
      typed = insertion;
      field = input;
      size.observe(input);
    }
    if (config.smoothCaret && !stem) {
      stem = doc.createElement('i');
      stem.className = 'cp-smooth-caret';
      stem.setAttribute('aria-hidden','true');
      host.append(stem);
    } else if (!config.smoothCaret && stem) {
      stem.remove();
      stem = null;
      field.removeAttribute('data-codex-prism-smooth-caret');
    }
    const style = getComputedStyle(input);
    const mirror = doc.createElement('div');
    mirror.setAttribute('aria-hidden','true');
    Object.assign(mirror.style, {
      position:'fixed', left:'0', top:'0', visibility:'hidden', pointerEvents:'none',
      width: input.clientWidth + 'px', boxSizing:'border-box', whiteSpace:'pre-wrap',
      padding:style.padding, font:style.font, lineHeight:style.lineHeight, letterSpacing:style.letterSpacing,
      tabSize:style.tabSize, direction:style.direction, wordBreak:style.wordBreak, overflowWrap:'break-word',
    });
    const tail = doc.createElement('span');
    tail.textContent = input.value.slice(input.selectionStart) || '\u200b';
    mirror.append(input.value.slice(0,input.selectionStart), tail);
    doc.body.append(mirror);
    const rect = tail.getClientRects()[0];
    const start = mirror.getBoundingClientRect();
    mirror.remove();
    if (!rect) return clear();
    const height = parseFloat(style.fontSize);
    const x = rect.left - start.left - input.scrollLeft;
    const y = rect.top - start.top + (rect.height - height)/2 - input.scrollTop;
    if (y < 0 || y + height > input.clientHeight) return clear();
    decorate(host,input.offsetLeft+x,input.offsetTop+y,height);
    if (!stem) return;
    const instant = oldY == null || Math.abs(y - oldY) > 1;
    oldY = y;
    stem.style.transitionDuration = instant ? '0ms' : '';
    stem.style.height = height + 'px';
    stem.style.transform = 'translate(' + (input.offsetLeft+x) + 'px,' + (input.offsetTop+y) + 'px)';
    setAttr(stem,'data-codex-prism-caret-visible','1');
    setAttr(field,'data-codex-prism-smooth-caret','1');
  }
  function schedule() {
    if (!disposed && !frame) frame = requestAnimationFrame(update);
  }
  for (const name of ['selectionchange','focusin','focusout','input','compositionstart','compositionend','scroll','supercode:composer-value']) {
    listen(doc,name,e => {
      if (e.target !== doc && !e.target.matches?.(editorSel)) return;
      if (name === 'supercode:composer-value' && !e.target.value) { clear(); return; }
      if (name === 'compositionstart') { composing = true; clear(); return; }
      if (name === 'focusout') { composing = false; clear(); return; }
      if (name === 'compositionend') composing = false;
      if (name === 'input') typed = !composing && e.inputType?.startsWith('insert') && e.inputType !== 'insertFromPaste';
      if (name === 'compositionend') typed = !!e.data;
      if (name === 'scroll') previous = null;
      if (name === 'input' && stem) {
        setAttr(stem,'data-codex-prism-caret-typing','1');
        clearTimeout(blink);
        blink = setTimeout(() => stem?.removeAttribute('data-codex-prism-caret-typing'),360);
      }
      schedule();
    },{capture:true});
  }
  listen(win,'focus',schedule);
  listen(win,'blur',clear);
  return {apply:schedule, destroy(){ cancelAnimationFrame(frame); frame=0; clear(); }};
}
