// Additional appearance controls shared between Settings and the compact drawer.
function extraPalettes() {
  const row = el('div','extra-palettes');
  for (const [key, label, colors] of [
    ['tokyo','Tokyo Night',['#7cbefc','#ba9bfb','#f499ae']],
    ['dracula','Dracula',['#fc96c9','#bc9af2','#7ee7ac']],
    ['nord','Nord',['#8ccee0','#94aece','#d6e3ed']],
    ['porcelain',text('青瓷','Celadon'),['#228782','#68a797','#a9c5ba']],
  ]) {
    const [variant, bg] = nativePalettes[key];
    const swatch = el('span','palette-strip',...colors.map(color => {
      const dot = el('i'); dot.style.background = color; return dot;
    }));
    swatch.style.background = bg;
    const pick = button('palette-choice',label,()=>patchConfig({
      enabled:true,themeMode:variant,[variant==='dark'?'darkPalette':'lightPreset']:key,
    }),swatch,label);
    row.append(pressed(pick, palette()===key));
  }
  return row;
}

function codeView() {
  const title = text('语法效果','Syntax effects');
  const preview = el('div','syntax-sample code-syntax');
  const token = (name, value) => el('span','hljs-'+name,value);
  const lines = [
    [token('keyword','export function '),token('title','greet'),'(name',': ',token('type','string'),') {'],
    ['  ',token('keyword','const '),'title = ',token('string',"'SuperCode'")],
    ['  ',token('keyword','return '),'title + ',token('string',"' · '"),' + name'],
    ['}'],
    [token('title','greet'),'(',token('string',"'World'"),')'],
  ];
  lines.forEach((line,i)=>preview.append(el('div','sample-line',el('span','number',i+1),el('code','',...line))));
  const sample = card(heading(text('代码预览','Preview'),el('span','metric','TypeScript')),preview);
  const effect = (key,label,strength,caption) => {
    const row = slider(caption,strength,100);
    row.querySelector('input').disabled = !config[key];
    return el('div','syntax-control',line(label,toggle(label,config[key],v=>patchConfig({[key]:v}))),row);
  };
  return [sample,studioSection(title,resetGroup(title,['codeGradient','gradientStrength','codeGlow','glowStrength']),
    effect('codeGradient',text('渐变语法高亮','Gradient syntax'),'gradientStrength',text('渐变强度','Gradient strength')),
    effect('codeGlow',text('代码微光','Code glow'),'glowStrength',text('微光强度','Glow strength')),
    note(text('应用到对话代码块、文件预览和变更对比，保留增删行底色。','Applies to code blocks, source files and diffs. Added and removed lines keep their backgrounds.')))];
}

function lookPicker(ui) {
  const presets = Array.isArray(hostPrefs.appearancePresets) ? hostPrefs.appearancePresets : [];
  const current = captureLook(config, hostPrefs);
  const signature = JSON.stringify(current);
  const label = text('外观方案','Looks');
  const choices = [
    ['classic',text('经典','Classic')],['minimal',text('极简','Minimal')],['focus',text('专注','Focus')],
    ['aurora',text('极光','Aurora')],['neon',text('霓虹','Neon')],
  ];
  function commit(list) {
    ui.editLook = null;
    persist({appearancePresets:list});
    ui.refresh();
  }
  function select(look) {
    if (ui.busy) return ui.toast(text('请等待壁纸导入完成','Wait for the wallpaper import'));
    const wp = look.settings.wallpaper;
    if (wp.scene === 'local' && !sceneImage('local') ||
        wp.file && wp.file !== SPECTRUM.file && !config.wallpaper.library.some(item=>item.file === wp.file)) {
      return ui.toast(text('方案引用的本地壁纸已不在图库中','The local wallpaper is missing'));
    }
    const next = restoreLook(look,config);
    ui.editLook = null;
    config = next.config;
    persist(next.host);
    applyAll();
    ui.refresh();
  }
  const buttons = el('div','looks');
  buttons.setAttribute('role','group');
  buttons.setAttribute('aria-label',label);
  const descriptions = {
    classic: text('纯色背景，默认玻璃质感','Solid background with glass'),
    minimal: text('简化过渡，关闭玻璃和环境光','Minimal motion without glass or ambient light'),
    focus: text('关闭动效，保留任务提示','No motion, with task feedback'),
    aurora: text('动态壁纸、柔和玻璃和代码渐变','Video wallpaper, soft glass and gradient syntax'),
    neon: text('代码微光、会话流光、光标拖尾和打字粒子','Code glow, session rings, trails and particles'),
  };
  for (const [id,name] of choices) {
    const look = defaultLook(id,hostPrefs);
    const b = button('look',name,()=>select(look),el('i','look-'+id),name);
    b.title=descriptions[id];
    b.dataset.focus='look/'+id;
    buttons.append(pressed(b,signature === JSON.stringify(look)));
  }
  function edit(kind, idx=-1) {
    ui.editLook = {kind,idx};
    ui.refresh();
  }
  const save = text('保存方案','Save look');
  const manage = text('管理方案','Manage');
  const tools = el('div','look-actions',
    button('restore',manage,()=>{ui.manageLooks=!ui.manageLooks;ui.editLook=null;ui.refresh();},manage),
    button('restore',save,()=>edit('save'),icon('add',15),save));
  const group = studioSection(label,tools,buttons);
  const showInput = ui.editLook;
  const importLabel = text('导入方案','Import look');
  const exportLabel = text('导出方案','Export look');
  if (ui.manageLooks) {
    const list = el('div','saved-looks');
    for (const [index,item] of presets.entries()) {
      const {name,look} = item;
      const rename = text('重命名','Rename'), remove = text('删除','Delete');
      list.append(el('div','saved-look',
        pressed(button('saved-title',name,()=>select(look)),JSON.stringify(look)===signature),
        button('restore',rename+' '+name,()=>edit('rename',index),rename),
        button('restore',exportLabel+' '+name,()=>edit('export',index),text('导出','Export')),
        action('close',remove+' '+name,()=>ui.ask(text('删除方案「','Delete “')+name+text('」？','”?'),remove,()=>commit(presets.filter(p=>p!==item))))));
    }
    list.append(el('div','look-actions',button('chip',importLabel,()=>edit('import')),button('chip',exportLabel,()=>edit('export'))));
    group.append(list);
  } else if (presets.length) {
    const list = el('div','wrap user-looks');
    for (const {name,look} of presets) list.append(pressed(button('chip',name,()=>select(look)),JSON.stringify(look)===signature));
    group.append(list);
  }
  if (!showInput) return group;
  const {kind,idx} = showInput;
  const item = presets[idx];
  const cancel = button('chip',text('取消','Cancel'),()=>{ui.editLook=null;ui.refresh();});
  const editor = el('div','look-editor');
  const actions = el('div','look-actions',cancel);
  const name = text('方案名称','Look name');
  const input = el('input','look-name');
  input.type='text';input.maxLength=40;input.placeholder=name;
  input.setAttribute('aria-label',name);
  input.value = showInput.name ?? item?.name ?? '';
  input.oninput = ()=>{showInput.name=input.value;};
  function saveItem(raw,look) {
    const name = raw.trim();
    if (!name) return ui.toast(text('请填写方案名称','Enter a name'));
    if (choices.some(c=>c[1]===name) || presets.some((p,i)=>i!==idx && p.name===name)) {
      return ui.toast(text('方案重名，请更换名称','Choose a different name'));
    }
    const list = presets.slice();
    list[idx<0?list.length:idx] = { name, look };
    commit(list);
  }
  if (kind==='export' || kind==='import') {
    const code = el('textarea','look-json');
    code.spellcheck=false;
    code.setAttribute('aria-label',text('方案数据','Look data'));
    editor.append(note(text('方案只包含外观配置，本地壁纸需在同一图库中使用。','Appearance only. Local wallpapers require the same gallery.')),code);
    if (kind==='export') {
      code.readOnly=true;
      code.value=encodeLook(item?.name || text('我的方案','My look'),item?.look || current);
      actions.append(button('chip primary',text('复制方案','Copy look'),()=>{code.focus();code.select();
        navigator.clipboard.writeText(code.value).then(()=>ui.toast(text('已复制方案','Copied')),()=>ui.toast(text('请按 Ctrl+C 复制','Press Ctrl+C to copy')));
      }),button('chip',text('下载 JSON','Download JSON'),()=>{
        const url=URL.createObjectURL(new Blob([code.value],{type:'application/json'}));
        const link=el('a');link.href=url;link.download='SuperCode-appearance.json';link.click();
        setTimeout(()=>URL.revokeObjectURL(url),1000);
      }));
    } else {
      code.placeholder=text('粘贴方案数据或选择 JSON 文件','Paste a look or choose a JSON file');
      code.value=showInput.data||'';
      code.maxLength=32768;
      code.oninput=()=>{showInput.data=code.value;};
      const file = el('input');
      file.type='file'; file.accept='.json,application/json';
      file.onchange=async()=>{
        const source=file.files[0];
        if (!source) return;
        if (source.size>65536) return ui.toast(text('方案文件过大','Look file too large'));
        try { code.value=showInput.data=await source.text(); }
        catch { ui.toast(text('无法读取文件','Cannot read file')); }
      };
      editor.append(input);
      input.placeholder=text('新名称（可选）','New name (optional)');
      actions.append(button('chip',text('选择文件','Choose file'),()=>file.click()),
        button('chip primary',text('确认导入','Import'),()=>{
          let data;
          try { data=decodeLook(code.value); }
          catch { return ui.toast(text('方案格式无效','Invalid look format')); }
          saveItem(input.value.trim() || data.name,data.look);
        }));
    }
  } else {
    const submit = ()=>saveItem(input.value,item?.look || current);
    input.onkeydown=e=>{ if(e.key==='Enter' && !e.isComposing) submit(); };
    editor.append(input);
    actions.append(button('chip primary',text('保存','Save'),submit));
  }
  editor.append(actions);
  group.append(editor);
  return group;
}
