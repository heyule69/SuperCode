/* SuperCode adaptation · 2026-12-14 · GPL-3.0-only · see ../NOTICE */
/* Codex Prism Dock · GPL-3.0-only · 2026-12-14
 * Port of the RMvdesi/obsidian-prism drawer, adapted to Codex window controls. */
function mountPrismDock() {
  const host = el('div');
  host.id = 'codex-prism-dock-host';
  const shadow = host.attachShadow({mode:'open'});
  let inline = false, open = false, activeTab = 'appearance', previous, titlebar;
  let importing = false;
  let toastTimer, busyTimer, confirmNode, dragging, lastRender, lastWidth, positionId;
  const views = {appearance:appearanceView,wallpaper:wallpaperView,code:codeView,motion:motionView,mascot:mascotView,system:systemView};
  const head = el('header','dock-head');
  const rail = el('nav','dock-rail');
  const main = el('main','dock-main');
  const handle = el('div','dock-resize-handle');
  handle.tabIndex = 0;
  for (const [key,value] of Object.entries({role:'separator','aria-orientation':'vertical','aria-valuemin':380,'aria-valuemax':560})) setAttr(handle,key,value);
  const notice = el('div','notice');
  notice.setAttribute('role','status');
  notice.hidden = true;
  const panel = el('section','prism-dock',handle,head,rail,main,notice);
  const preview = el('div','appearance-demo',el('div','composer-pet'),el('div','appearance-demo-input'));
  preview.hidden = true;
  host.append(preview);
  const slotPreview = el('slot');
  panel.id='prism-panel';
  panel.setAttribute('role','dialog');
  panel.setAttribute('aria-label','外观抽屉');
  panel.tabIndex=-1;
  panel.inert = true;
  host.dataset.dockOpen='0';
  const upload = el('input');
  upload.type='file'; upload.hidden=true;
  upload.accept='image/png,image/jpeg,image/webp,image/gif,image/avif,video/mp4,video/webm';
  // The packaged WebView authorizes inline CSS with a nonce on index.html.
  const style = el('style','',DOCK_CSS);
  const source = doc.head.querySelector('style[nonce]');
  if (source) style.nonce = source.nonce;
  shadow.append(style,panel,upload);
  doc.body.append(host);
  // Keep one set of controls and one state. Settings owns the panel while
  // its appearance page is mounted. The optional shortcut reuses it in chat.
  function mountSurface(slot) {
    if (open) setOpen(false,false);
    stopStudioVideo();
    inline = !!slot;
    preview.hidden = true;
    preview.removeAttribute('data-app-shell-active-page');
    dismiss();
    (slot || doc.body).append(host);
    setAttr(host, 'data-inline', inline ? '1' : null);
    panel.setAttribute('role', inline ? 'region' : 'dialog');
    panel.setAttribute('aria-label', inline ? '详细外观设置' : '外观抽屉');
    panel.inert = !inline;
    handle.hidden = inline;
    setAttr(host,'data-dock-open', +inline);
    if (inline) {
      activeTab = 'appearance';
      render(true);
    }
    schedulePosition();
  }
  function reveal(section) {
    if (!inline) return;
    if (views[section]) {
      activeTab = section;
      if (config.hiddenTabs.includes(section)) hide(section, false);
      show(section);
    }
    host.parentElement.scrollIntoView({block:'start'});
  }
  listen(win, 'supercode:appearance-surface', event => mountSurface(event.detail));
  listen(win, 'supercode:appearance-section', event => reveal(event.detail));
  const ui = {
    filter:'all',busy:false,toast,hide,ask,refresh:()=>render(true),
    pick:()=>upload.click(),
    loading() {
      ui.busy=true;
      clearTimeout(busyTimer);
      if (!importing) busyTimer=setTimeout(()=>mediaError('failed'),35000);
    },
  };
  const observer = new ResizeObserver(schedulePosition);
  function syncPosition() {
    positionId=0;
    if (disposed) return;
    const wco=navigator.windowControlsOverlay;
    const cap=wco?.visible ? wco.getTitlebarAreaRect() : null;
    // Codex keeps inactive pages before the live header in the workspace.
    const bar=[...doc.querySelectorAll(titlebarSel)].find(node=>{
      if (inactiveSurface(node) || !node.checkVisibility({visibilityProperty:true})) return false;
      const r=node.getBoundingClientRect();
      return r.width>0 && r.height>0 && r.bottom>0 && r.top<innerHeight && r.right>0 && r.left<innerWidth;
    });
    if (bar!==titlebar) {
      titlebar?.removeAttribute('data-codex-prism-titlebar-anchor');
      titlebar?.removeAttribute('data-cp-fixed-title');
      observer.disconnect();
      titlebar=bar;
      if (bar) observer.observe(bar);
    }
    const r=bar?.getBoundingClientRect();
    const safe=r && r.top>=0 && r.top<16 && r.height>0 && r.height<=80;
    const overlay=cap?.width>0 && cap.height>0;
    if (bar) setAttr(bar,'data-codex-prism-titlebar-anchor',!overlay && safe ? '' : null);
    const right=overlay ? innerWidth-cap.right :
      parseFloat(getComputedStyle(bar || de).getPropertyValue('--spacing-token-safe-header-right')) || 138;
    const top=overlay ? cap.top : safe ? r.top : 0;
    const height=Math.min(48,Math.max(24,overlay ? cap.height : safe ? r.height : 36));
    host.style.right=inline ? '' : Math.max(0,Math.round(right))+'px';
    host.style.top=inline ? '' : Math.round(top)+'px';
    host.style.height=inline ? '' : Math.round(height)+'px';
    host.style.setProperty('--dock-titlebar-inset',Math.round(top+height)+'px');
    syncDockSpace();
  }
  function schedulePosition() {
    if (!positionId && !disposed) positionId=requestAnimationFrame(syncPosition);
  }
  // Only the workspace row participates in a pinned split. Never apply
  // padding to the full-window menu root or cover the system caption buttons.
  function syncDockSpace() {
    const max = innerWidth - 680;
    const split = open && config.keepOpen && max >= 380 && doc.querySelector('[data-app-shell-workspace-row]');
    const space = split ? Math.min(max,lastWidth || config.dockWidth) : 0;
    setAttr(de,'data-codex-prism-docked',space ? '1' : null);
    setAttr(handle,'aria-valuemax',split ? Math.min(max,560) : 560);
    setAttr(handle,'aria-valuenow',space || lastWidth || config.dockWidth);
    styleVar('dock-space',space+'px');
    if (space) host.style.setProperty('--dock-width',space+'px');
    else host.style.removeProperty('--dock-width');
    if (titlebar) setAttr(titlebar,'data-cp-fixed-title',space && titlebar.getBoundingClientRect().top >= 20 ? '1' : null);
  }
  function width(px) {
    const limit = dragging && de.dataset.codexPrismDocked ? Math.min(560,innerWidth-680) : 560;
    lastWidth=Math.max(380,Math.min(limit,Math.round(px)));
    host.style.setProperty('--ag-dock-user-width',lastWidth+'px');
    syncDockSpace();
  }
  function setOpen(next,restore=true) {
    if (open===next) return;
    open=next;
    setAttr(host,'data-dock-open',+open);
    setAttr(de,'data-codex-prism-open',open ? 1 : null);
    panel.inert=!open;
    syncDockSpace();
    mascot.avoidDock();
    if (open) {
      doc.dispatchEvent(new CustomEvent('supercode:layer-open', { detail: 'appearance-drawer' }));
      schedulePosition();
      previous=doc.activeElement===host ? null : doc.activeElement;
      render(true);
      panel.focus({preventScroll:true});
    } else {
      stopStudioVideo();
      closeDock();
      dismiss();
      notice.hidden=true;
      if (restore) (previous?.isConnected ? previous : doc.querySelector('.appearance-trigger'))?.focus({preventScroll:true});
      previous=null;
    }
  }
  function toast(message,actionLabel,run) {
    clearTimeout(toastTimer);
    notice.hidden=false;
    notice.replaceChildren(el('span','',message));
    if (actionLabel) notice.append(button('text-button',actionLabel,()=>{notice.hidden=true;run();}));
    toastTimer=setTimeout(()=>{notice.hidden=true;},actionLabel?5300:2750);
  }
  function dismiss() {
    confirmNode?.remove();
    confirmNode=null;
    main.inert=rail.inert=head.inert=false;
  }
  function ask(message,yes,run) {
    dismiss();
    const cancel = button('chip',text('取消','Cancel'),()=>{dismiss();panel.focus();});
    const okay = button('chip primary',yes,event=>{
      if(!(event instanceof MouseEvent) || !event.isTrusted || event.currentTarget!==okay) return;
      run(event);dismiss();
    });
    confirmNode=el('div','question',el('div','dock-group',el('strong','',message),el('div','wrap',cancel,okay)));
    confirmNode.setAttribute('role','alertdialog');
    confirmNode.setAttribute('aria-label',message);
    main.inert=rail.inert=head.inert=true;
    panel.append(confirmNode);
    cancel.focus();
  }
  function hide(id,hidden) {
    if (id==='system') return;
    const list=new Set(config.hiddenTabs);
    if (hidden) list.add(id); else list.delete(id);
    if (list.has(activeTab)) activeTab='system';
    patchConfig({hiddenTabs:[...list]});
    if (hidden) toast(tabInfo().find(t=>t[0]===id)[1]+text('页签已隐藏',' tab hidden'),text('撤销','Undo'),()=>{hide(id,false);show(id);});
  }
  function show(id) {
    if (!views[id] || config.hiddenTabs.includes(id) || confirmNode) return;
    const changed=activeTab!==id;
    activeTab=id;
    render(true);
    main.scrollTop=0;
    rail.querySelector('.is-active')?.focus({preventScroll:true});
    if (changed && moving()) main.animate([{opacity:.3,translate:'0 5px'},{opacity:1,translate:'0 0'}],
      {duration:200,easing:'cubic-bezier(.2,.8,.25,1)'});
  }
  function render(force=false) {
    if ((!open && !inline) || disposed) return;
    if (config.hiddenTabs.includes(activeTab)) activeTab='system';
    const current=JSON.stringify([activeTab,hostPrefs.drawerEnabled,hostPrefs.appearancePresets,hostPrefs.theme,
      hostPrefs.uiSize,hostPrefs.chatSize,hostPrefs.themeColors,config,mode(),de.lang,motion(),ui.busy,ui.filter]);
    if (!force && current===lastRender) return;
    lastRender=current;
    const focus=shadow.activeElement?.dataset.focus;
    const scroll=main.scrollTop;
    const tabs=tabInfo();
    panel.dataset.activeTab=activeTab;
    host.dataset.page=activeTab;
    const demo = inline && config.enabled && (activeTab === 'motion' || activeTab === 'mascot');
    preview.hidden = !demo;
    setAttr(preview,'data-app-shell-active-page', demo ? 'true' : null);
    preview.dataset.view=activeTab;
    const label = activeTab==='motion' ? text('帮我整理今天的改动','Summarize today’s changes') :
      (config.mascot.enabled ? text('伙伴预览','Companions') : text('打开像素伙伴即可预览互动','Enable companions to preview interactions'));
    preview.querySelector('.pet-poster')?.remove();
    if (demo && activeTab==='mascot' && !config.mascot.enabled) {
      const poster=el('canvas','pet-poster');
      poster.width=104;poster.height=80;
      mascotRig.mascotArt.drawMainActor(poster.getContext('2d'),config.mascot.species,'idle',0,5,7,4,{winter:config.mascot.winter,reduced:true});
      preview.prepend(poster);
    }
    const sample = preview.querySelector('.appearance-demo-input');
    if (sample.firstChild?.nodeType !== Node.TEXT_NODE) sample.prepend(doc.createTextNode(label));
    else if (sample.firstChild.nodeValue !== label) sample.firstChild.nodeValue = label;
    const keep=text('固定面板','Pin dock');
    const pin=pressed(action('pin',keep,()=>patchConfig({keepOpen:!config.keepOpen})),config.keepOpen);
    const on=text('启用界面效果','Enable visual effects');
    const close=action('close',text('关闭','Close'),()=>setOpen(false));
    const name=tabs.find(t=>t[0]===activeTab)[1];
    head.replaceChildren(el('div','dock-head-top',el('h2','dock-title',text('外观设置','Appearance'),el('small','',name)),
      el('div','dock-head-actions',pin,toggle(on,config.enabled,v=>patchConfig({enabled:v})),close)));
    if (inline) {
      const reset=text('恢复默认','Restore defaults');
      head.replaceChildren(el('h2','dock-title',text('详细设置','Appearance')),
        button('restore',reset,()=>resetAppearance(ui),icon('reload',15),reset));
    }
    const top=el('div','rail-top-group'), bottom=el('div','rail-bottom-group');
    const visible=tabs.filter(t=>!config.hiddenTabs.includes(t[0]));
    for (const [idx,[id,label]] of tabs.entries()) {
      if (config.hiddenTabs.includes(id)) continue;
      const b=button('rail-btn'+(id===activeTab?' is-active':''),label,()=>show(id),icon(id,19),el('span','',label));
      b.title=label+'   ·   '+(idx+1)+(id==='system'?'':text('   ·   右键隐藏','   ·   Right-click to hide'));
      b.dataset.tab=id; b.dataset.focus='tab/'+id;
      setAttr(b,'aria-current',id===activeTab?'page':null);
      if (id!=='system') b.oncontextmenu=e=>{e.preventDefault();hide(id,true);};
      b.onkeydown=e=>{
        if (['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key)) {
          e.preventDefault();
          const i=visible.findIndex(t=>t[0]===id);
          show(visible[(i+visible.length+(['ArrowRight','ArrowDown'].includes(e.key)?1:-1))%visible.length][0]);
        }
      };
      (id==='system'?bottom:top).append(b);
    }
    rail.replaceChildren(top,bottom);
    stopStudioVideo();
    const content=views[activeTab](ui);
    if (demo) content[0].insertBefore(slotPreview, activeTab==='motion' ? content[0].querySelector('.setting') : null);
    if (!config.enabled && activeTab!=='system') content.unshift(button('upload',text('已暂停 · 点击恢复','Paused · Resume'),()=>patchConfig({enabled:true})));
    main.replaceChildren(...content);
    main.scrollTop=scroll;
    if (focus) {
      const target=[...shadow.querySelectorAll('[data-focus]')].find(x=>x.dataset.focus===focus);
      (target || panel).focus({preventScroll:true});
    }
  }
  function apply() {
    host.dataset.theme=mode();
    host.dataset.lightPaper=config.lightPreset;
    host.dataset.darkTone=config.darkPalette;
    host.dataset.accent=config.accent;
    setAttr(host,'data-tinted',colors.colors?'1':null);
    setAttr(host,'data-glass',config.liquidGlass && config.glassStrength>0?'1':null);
    host.dataset.motion=motion();
    setAttr(host,'data-codex-prism-code-gradient',de.dataset.codexPrismCodeGradient);
    setAttr(host,'data-codex-prism-code-glow',de.dataset.codexPrismCodeGlow);
    handle.setAttribute('aria-label',text('面板宽度','Resize dock'));
    rail.setAttribute('aria-label',text('设置分类','Settings tabs'));
    if (!dragging) width(config.dockWidth);
    if (!titlebar?.isConnected) schedulePosition();
    render();
  }
  function mediaError(reason) {
    clearTimeout(busyTimer); importing=false; ui.busy=false;render();
    toast(reason==='full' ? text('图库已满，请先移除一项','Gallery full. Remove an item first.') :
      reason==='video-size' ? text('视频大小必须在 512 MiB 以内','Video limit is 512 MiB') :
      reason==='image-size' ? text('图片大小必须在 25 MiB 以内','Image limit is 25 MiB') :
      reason==='QuotaExceededError' ? text('本机存储空间不足','Not enough space on this device') :
      reason==='spectrum' ? text('内置视频读取失败。','Unable to read the bundled video.') :
      text('载入失败，请检查媒体格式和大小','Cannot load media. Check format and size.'));
  }
  upload.onchange=async()=>{
    const file=upload.files?.[0];
    upload.value='';
    if (!file || ui.busy) return;
    importing=true;ui.loading();render();
    toast(text('正在导入…','Importing…'));
    try {
      await importMedia(file);
    } catch (error) {mediaError(error.name==='QuotaExceededError' ? error.name : error.message);}
  };
  handle.onpointerdown=e=>{
    if (e.button!==0 || !open) return;
    dragging={x:e.clientX,initial:panel.offsetWidth};
    handle.setPointerCapture(e.pointerId);
    panel.classList.add('is-resizing');
  };
  handle.onpointermove=e=>{ if (dragging) width(dragging.initial+dragging.x-e.clientX); };
  handle.onlostpointercapture=()=>{
    if (!dragging) return;
    dragging=null;
    panel.classList.remove('is-resizing');
    patchConfig({dockWidth:lastWidth});
  };
  handle.ondblclick=()=>patchConfig({dockWidth:424});
  handle.onkeydown=e=>{
    if (!['ArrowLeft','ArrowRight'].includes(e.key)) return;
    e.preventDefault();width(panel.offsetWidth+(e.key==='ArrowLeft'?10:-10));patchConfig({dockWidth:lastWidth});
  };
  listen(win,'keydown',ev=>{
    const inside=ev.composedPath().includes(host);
    if ((!open && !inline) || (inline && !inside) || (!inside && ev.key!=='Escape') || ev.isComposing || ev.altKey || ev.ctrlKey || ev.metaKey) return;
    if (ev.key==='Escape' && inline && !ev.defaultPrevented && !confirmNode) return;
    if (ev.key==='Escape') {
      ev.preventDefault();ev.stopPropagation();
      if (confirmNode) {dismiss();panel.focus();} else if (inline) host.blur(); else setOpen(false);
    } else if (!confirmNode && /^[1-6]$/.test(ev.key) && !ev.composedPath()[0]?.matches?.('input:not([type="range"]),textarea,[contenteditable]')) {
      ev.preventDefault();ev.stopPropagation();
      show(tabInfo()[Number(ev.key)-1][0]);
    }
  },{capture:true});
  listen(doc,'pointerdown',ev=>{
    if (open && !config.keepOpen && !ev.composedPath().includes(host) && !ev.target.closest?.('.appearance-trigger')) setOpen(false,false);
  },{capture:true});
  listen(win,'resize',schedulePosition);
  listen(navigator.windowControlsOverlay,'geometrychange',schedulePosition);
  listen(win,bondCore.EVENT_NAME,()=>{
    if ((open || inline) && activeTab==='mascot') main.querySelector('.bond')?.replaceWith(bondPanel());
  });
  const slot = doc.querySelector('.appearance-studio');
  if (slot) mountSurface(slot);
  syncPosition();
  return {
    open(tab) {
      if (inline) {
        if (tab) { reveal(tab); closeDock(); }
        return;
      }
      if (tab && tab !== 'current' && views[tab]) {
        activeTab = tab;
        if (open) show(tab);
      }
      setOpen(!!tab);
    },
    apply, toast, schedulePosition, mediaError,
    synced(media) {
      if (media && ui.busy) {
        clearTimeout(busyTimer);ui.busy=false;
        if (importing) {
          ui.filter='local';
          mascot.notify('files-changed');
          importing=false;
        }
        toast(text('已应用壁纸','Wallpaper applied'));
      }
      if (media || activeTab==='wallpaper') render(true);
    },
    destroy() {
      stopStudioVideo();
      clearTimeout(busyTimer); clearTimeout(toastTimer); cancelAnimationFrame(positionId);
      observer.disconnect(); titlebar?.removeAttribute('data-codex-prism-titlebar-anchor');
      titlebar?.removeAttribute('data-cp-fixed-title');
      host.remove();
    },
  };
}
