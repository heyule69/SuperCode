import { useImperativeHandle, useLayoutEffect, useRef, type ComponentProps, type ReactNode } from 'react';
import { Search, X } from 'lucide-react';

type Props = Omit<ComponentProps<'input'>, 'type' | 'inputMode' | 'className' | 'onChange' | 'value' | 'children'> & {
  className?: string;
  value: string;
  onValueChange: (value: string) => void;
  compact?: boolean;
  clearLabel?: string;
  children?: ReactNode;
};

export function SearchField({ ref, autoFocus, className, compact, children, value, onValueChange, clearLabel = '清空搜索', ...inputProps }: Props) {
  const input = useRef<HTMLInputElement>(null);
  useImperativeHandle(ref, () => input.current!, []);
  useLayoutEffect(() => { if (autoFocus) input.current?.focus({ preventScroll: true }); }, [autoFocus]);
  const focus = () => input.current?.focus({ preventScroll: true });
  return <div className={['input-shell', 'search-control', compact && 'is-compact', className].filter(Boolean).join(' ')}
    onClick={event => { if (event.target === event.currentTarget) focus(); }}>
    <Search className="search-control-icon" size={15} aria-hidden="true"/>
    <input {...inputProps} ref={input} type="text" inputMode="search" value={value} onChange={event => onValueChange(event.target.value)}/>
    <button className="search-control-clear icon-button" type="button" aria-label={clearLabel} title={clearLabel}
      disabled={!value || inputProps.disabled} data-empty={!value || undefined}
      onClick={() => { onValueChange(''); focus(); }}><X size={14}/></button>
    {children}
  </div>;
}
