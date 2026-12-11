import { useRef, useState, type FormEvent, type RefObject } from 'react';
import { Folder, FolderPlus, X } from 'lucide-react';
import { desktop } from './api';
import { useModalFocus } from './useModalFocus';
import './project-create.css';

export function ProjectCreateDialog({ close, create, fallback }: {
  close: () => void;
  create: (path: string, name: string) => Promise<void>;
  fallback: RefObject<HTMLTextAreaElement | null>;
}) {
  const panel = useRef<HTMLElement>(null);
  const pathField = useRef<HTMLInputElement>(null);
  const browseButton = useRef<HTMLButtonElement>(null);
  const working = useRef(false);
  const [name, setName] = useState('');
  const [path, setPath] = useState('');
  const [editingPath, setEditingPath] = useState(!desktop);
  const [operation, setOperation] = useState<'browse' | 'create'>();
  const [error, setError] = useState('');
  const folderName = path.trim().split(/[\\/]/).filter(Boolean).at(-1);
  useModalFocus(true, panel, close, fallback, !!operation);

  async function browse() {
    if (working.current) return;
    working.current = true;
    setOperation('browse');
    setError('');
    try {
      const { open } = await import('@tauri-apps/plugin-dialog');
      const selected = await open({ directory: true, multiple: false, title: '选择项目文件夹' });
      if (selected) {
        setPath(selected);
        setEditingPath(false);
      }
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      working.current = false;
      setOperation(undefined);
      requestAnimationFrame(() => browseButton.current?.focus({ preventScroll: true }));
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!path.trim() || working.current) return;
    working.current = true;
    setOperation('create');
    setError('');
    try {
      await create(path.trim(), name.trim());
      close();
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      working.current = false;
      setOperation(undefined);
    }
  }

  return <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !working.current) close(); }}>
    <section className="modal project-create-modal" ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="project-create-title">
      <header className="modal-header">
        <h2 id="project-create-title">创建项目</h2>
        <button type="button" className="icon-button" title="关闭" aria-label="关闭" disabled={!!operation} onClick={close}><X size={15}/></button>
      </header>
      <form onSubmit={event => void submit(event)} aria-busy={!!operation}>
        <div className="input-shell project-create-name">
          <span aria-hidden="true"><Folder size={16}/></span>
          <input aria-label="项目名称" placeholder={folderName || '项目名称'} value={name} maxLength={100} disabled={!!operation}
            onChange={event => { setName(event.target.value); setError(''); }}/>
        </div>
        <div className="project-create-source">
          <h3>源文件夹</h3>
          <div className={'project-source-card' + (path && !editingPath ? ' has-folder' : '')}>
            {editingPath ? <div className="input-shell project-source-path">
              <Folder size={15} aria-hidden="true"/>
              <input ref={pathField} aria-label="项目文件夹路径" value={path} placeholder="D:\Projects\my-project" spellCheck={false}
                disabled={!!operation} onChange={event => { setPath(event.target.value); setError(''); }}/>
            </div> : path ? <div className="project-source-selected">
              <span className="project-source-icon"><Folder size={17} aria-hidden="true"/></span>
              <div><strong>{folderName || path}</strong><small title={path}>{path}</small></div>
            </div> : <span className="project-source-prompt">从此电脑选择文件夹</span>}
            {desktop ? <div className="project-source-actions">
              <button ref={browseButton} type="button" className="project-source-browse" disabled={!!operation} onClick={() => void browse()}>
                <FolderPlus size={14} aria-hidden="true"/>{operation === 'browse' ? '正在选择…' : path && !editingPath ? '更换文件夹' : '选择文件夹'}
              </button>
              {!editingPath ? <button type="button" className="project-source-edit" disabled={!!operation} onClick={() => {
                setEditingPath(true);
                requestAnimationFrame(() => pathField.current?.focus({ preventScroll: true }));
              }}>输入路径</button> : null}
            </div> : null}
          </div>
        </div>
        {error ? <p className="project-create-error" role="alert">{error}</p> : null}
        <div className="modal-actions">
          <button type="button" className="project-create-cancel" disabled={!!operation} onClick={close}>取消</button>
          <button type="submit" className="project-create-submit" disabled={!path.trim() || !!operation}>{operation === 'create' ? '创建中…' : '创建项目'}</button>
        </div>
      </form>
    </section>
  </div>;
}
