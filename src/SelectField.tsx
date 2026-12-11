import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';
import { useFloatingLayer } from './useFloatingLayer';

export interface SelectOption {
  value: string;
  label: string;
  icon?: ReactNode;
  disabled?: boolean;
  title?: string;
}

export function SelectField({ id, label, value, options, onChange, disabled = false, editable = false, stretch = false, align = 'start', placeholder = '请选择', limit }: {
  id?: string;
  label?: string;
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
  editable?: boolean;
  stretch?: boolean;
  align?: 'start' | 'end';
  placeholder?: string;
  limit?: number;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeValue, setActiveValue] = useState<string>();
  const popup = useRef<HTMLDivElement>(null);
  const typeahead = useRef({ text: '', at: 0 });
  const expanded = open && !disabled;
  const layer = useFloatingLayer<HTMLSpanElement>(expanded, close, { position: false, portal: popup });
  const listId = layer.id + '-options';
  const normalizedQuery = query.trim().toLowerCase();
  const filtered = normalizedQuery ? [
    ...options.filter(option => option.value && (option.label.toLowerCase().includes(normalizedQuery) || option.value.toLowerCase().includes(normalizedQuery))),
    ...options.filter(option => !option.value),
  ] : options;
  const current = options.find(option => option.value === value);
  const shown = limit == null ? filtered : filtered.slice(0, limit);
  const active = shown.find(option => option.value === activeValue && !option.disabled);
  const activeId = active ? listId + '-' + shown.indexOf(active) : undefined;

  function close() {
    setOpen(false);
    setQuery('');
    setActiveValue(undefined);
    typeahead.current = { text: '', at: 0 };
  }
  function activate(step?: 'first' | 'last') {
    const enabled = options.filter(option => !option.disabled);
    setActiveValue((enabled.find(option => option.value === value) ?? (step === 'last' ? enabled.at(-1) : enabled[0]))?.value);
    setQuery('');
    setOpen(true);
  }
  function choose(option: SelectOption) {
    if (option.disabled) return;
    layer.dismiss(true);
    onChange(option.value);
  }

  useLayoutEffect(() => {
    if (disabled && open) close();
    if (!expanded || !popup.current || !layer.root.current) return;
    const list = popup.current;
    const anchor = layer.root.current;
    const viewport = anchor.closest('.settings-body,.workspace,.side-chat,.right-pane,.modal');
    const column = anchor.closest('.settings-content,.workspace,.side-chat,.right-pane,.modal');
    function position() {
      const rect = anchor.getBoundingClientRect();
      const boundary = column?.getBoundingClientRect();
      const clip = viewport?.getBoundingClientRect();
      const left = Math.max(10, boundary?.width ? boundary.left : 10);
      const right = Math.min(innerWidth - 10, boundary?.width ? boundary.right : innerWidth - 10);
      const top = Math.max(10, clip?.height ? clip.top : 10);
      const bottom = Math.min(innerHeight - 10, clip?.height ? clip.bottom : innerHeight - 10);
      list.style.maxWidth = `${Math.max(0, right - left)}px`;
      const width = editable ? rect.width : Math.min(320, Math.max(220, rect.width));
      list.style.setProperty('--choice-width', `${width}px`);
      const below = Math.max(0, bottom - rect.bottom - 6);
      const above = Math.max(0, rect.top - top - 6);
      const down = below >= Math.min(list.scrollHeight + 2, 292) || below >= above;
      list.style.maxHeight = `${Math.min(292, down ? below : above)}px`;
      const bounds = list.getBoundingClientRect();
      list.style.left = `${Math.max(left, Math.min(align === 'end' ? rect.right - bounds.width : rect.left, right - bounds.width))}px`;
      list.style.top = `${down ? rect.bottom + 6 : rect.top - 6 - bounds.height}px`;
      list.style.visibility = rect.bottom < top || rect.top > bottom ? 'hidden' : 'visible';
    }
    position();
    const observer = new ResizeObserver(position);
    for (const element of [anchor, list, viewport, column]) if (element) observer.observe(element);
    window.addEventListener('resize', position);
    document.addEventListener('scroll', position, true);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', position);
      document.removeEventListener('scroll', position, true);
    };
  }, [align, disabled, editable, expanded, layer.root, open]);

  useLayoutEffect(() => {
    const list = popup.current;
    const item = activeId && document.getElementById(activeId);
    if (!expanded || !list || !item) return;
    const bounds = list.getBoundingClientRect(), row = item.getBoundingClientRect();
    if (row.top < bounds.top) list.scrollTop -= bounds.top - row.top;
    else if (row.bottom > bounds.bottom) list.scrollTop += row.bottom - bounds.bottom;
  }, [activeId, expanded]);

  function navigate(event: KeyboardEvent<HTMLInputElement | HTMLButtonElement>) {
    if (event.nativeEvent.isComposing || disabled) return;
    const key = event.key;
    if (key === 'Tab') { close(); return; }
    if (key === 'Enter' && expanded) {
      event.preventDefault();
      if (active) choose(active); else close();
      return;
    }
    if (key === 'ArrowDown' || key === 'ArrowUp' || (expanded && !editable && (key === 'Home' || key === 'End'))) {
      event.preventDefault();
      if (!expanded) { activate(key === 'ArrowUp' ? 'last' : 'first'); return; }
      const enabled = shown.filter(option => !option.disabled);
      if (!enabled.length) return;
      const index = active ? enabled.indexOf(active) : -1;
      const next = key === 'Home' ? 0 : key === 'End' ? enabled.length - 1
        : key === 'ArrowDown' ? (index + 1) % enabled.length : index <= 0 ? enabled.length - 1 : index - 1;
      setActiveValue(enabled[next].value);
      return;
    }
    if (editable || key.length !== 1 || key === ' ' || event.ctrlKey || event.metaKey || event.altKey) return;
    const now = Date.now();
    const letter = key.toLowerCase();
    const old = now - typeahead.current.at < 650 ? typeahead.current.text : '';
    const prefix = old === letter ? letter : old + letter;
    const candidates = options.filter(option => !option.disabled);
    const start = prefix.length === 1 ? candidates.findIndex(option => option.value === (active?.value ?? value)) + 1 : 0;
    const match = [...candidates.slice(start), ...candidates.slice(0, start)].find(option => option.label.toLowerCase().startsWith(prefix));
    typeahead.current = { text: prefix, at: now };
    if (match) { event.preventDefault(); setActiveValue(match.value); setOpen(true); }
  }

  const common = { id, disabled, role: 'combobox', 'aria-label': label, 'aria-expanded': expanded, 'aria-controls': expanded ? listId : undefined, 'aria-activedescendant': expanded ? activeId : undefined, onKeyDown: navigate };
  return <span ref={layer.root} className={`choice-control${stretch ? ' choice-stretch' : ''}${editable ? ' choice-editable input-shell' : ''}${expanded ? ' choice-open' : ''}`}>
    {editable ? <>
      <input {...common} className="code-input" value={value} placeholder={placeholder} aria-autocomplete="list" autoComplete="off" spellCheck={false}
        onClick={() => { if (!expanded) activate(); }}
        onChange={event => { setQuery(event.target.value); setActiveValue(undefined); setOpen(true); onChange(event.target.value); }}/>
      <button type="button" className="icon-button choice-chevron" tabIndex={-1} aria-label={`选择 ${label ?? '选项'}`} disabled={disabled} onClick={() => {
        if (expanded) layer.dismiss(true);
        else { activate(); layer.root.current?.querySelector('input')?.focus({ preventScroll: true }); }
      }}><ChevronDown size={14} aria-hidden="true"/></button>
    </> : <button {...common} type="button" className="choice-trigger" onClick={() => { if (expanded) close(); else activate(); }}>
      {current?.icon}<span className="choice-value">{current?.label ?? (value || placeholder)}</span><ChevronDown size={14} aria-hidden="true"/>
    </button>}
    {expanded ? createPortal(<div ref={popup} className="choice-menu picker-surface" role="listbox" id={listId} aria-label={label ?? '可选项'} style={{ visibility: 'hidden' }}>
      {shown.map((option, index) => <button key={option.value} id={listId + '-' + index} type="button" className="choice-option" role="option" tabIndex={-1} disabled={option.disabled}
        data-value={option.value} data-active={active === option ? true : undefined} aria-selected={option.value === value} title={option.title ?? option.label}
        onMouseDown={event => event.preventDefault()} onClick={() => choose(option)}>
        {option.icon}<span>{option.label}</span>{option.value === value ? <Check size={15} aria-hidden="true"/> : null}
      </button>)}
      {!shown.length ? <p className="choice-hint">暂无可选项</p> : null}
      {shown.length < filtered.length ? <p className="choice-hint">输入模型 ID 查找更多</p> : null}
    </div>, document.body) : null}
  </span>;
}
