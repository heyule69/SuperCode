import { lazy } from 'react';

let pending: ReturnType<typeof importMarkdown> | undefined;
const importMarkdown = () => import('./Markdown');
export const preloadMarkdown = () => pending ??= importMarkdown().catch(error => { pending = undefined; throw error; });
export const LazyMarkdown = lazy(preloadMarkdown);

export function MarkdownLoading({ text }: { text?: string }) {
  return <div className="markdown-loading" role="status" aria-label="正在排版内容">{text ? <span className="sr-only">{text}</span> : null}<i aria-hidden="true"/><i aria-hidden="true"/><i aria-hidden="true"/></div>;
}
