import { Suspense } from 'react';
import './plan-request.css';
import { LazyMarkdown as Markdown, MarkdownLoading } from './LazyMarkdown';

export function PlanDocument({ text, openFile, streaming = false, preview = false }: { text: string; openFile?: (path: string, line?: number) => void; streaming?: boolean; preview?: boolean }) {
  return <div className="plan-document message-content" role="region" aria-label={preview ? '计划摘要' : '完整计划文档'} tabIndex={preview ? undefined : 0}>
    <Suspense fallback={<MarkdownLoading text={text}/>}><Markdown text={text} openFile={openFile} streaming={streaming} /></Suspense>
  </div>;
}
