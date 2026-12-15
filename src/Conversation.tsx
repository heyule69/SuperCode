import { lazy, memo, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, Brain, Check, ChevronDown, ChevronRight, Circle, FileCode2, FileDiff, FileSearch, Globe, ListChecks, MessageCircleQuestion, Monitor, Network, Pencil, Shield, Square, SquareTerminal, Wrench, X } from 'lucide-react';
import { conversationTurns, isActivity, type ConversationTurn } from './events';
import { isActive, type Message } from './types';
import { ReplyText } from './ReplyText';
import { TurnConnection } from './TurnConnection';
import { SkillBadges } from './SkillBadges';
import { skillMessageText } from './skillPresentation';
import { diffFiles } from './diff';
import { CopyButton } from './CopyButton';
import { activityStatus, concisePath, summarizeActivities } from './activityPresentation';
import { activityCommand, activityDiff, activityFiles, activityOutput, fileAction } from './activityDetails';
import './activity-details.css';
import { ResourceMenu, type OpenPath } from './ResourceMenu';
import { ConversationIndex } from './ConversationIndex';
import { AttachmentImage } from './AttachmentImage';
import { MediaContext, MediaList, ProcessMedia } from './Media';
import { messageMedia } from './mediaSources';
import { presentTurn, turnElapsedMs, type TurnLifecycle } from './turnPresentation';
import { QuestionHistory } from './QuestionHistory';
import { planText, type PlanDecision } from './planPresentation';
import { collectSubagents, isSubagent } from './subagents';
import { SubagentContext, SubagentRows } from './SubagentRow';
import { shareConversationTurns } from './conversationCache';
import { turnArtifactPaths, turnKnownArtifacts } from './artifacts';
import { turnArtifactLinks } from './artifactLinks';
import { TurnArtifacts } from './TurnArtifacts';
const PlanCard = lazy(() => import('./PlanCard').then(module => ({ default: module.PlanCard })));
const ProposedPlan = lazy(() => import('./ProposedPlan'));

const Markdown = lazy(() => import('./Markdown'));
const pending = (status: unknown) => ['inProgress', 'running', 'preparing'].includes(String(status));
const stringify = (value: unknown) => typeof value === 'string' ? value : value == null ? '' : JSON.stringify(value, null, 2).slice(0, 128 * 1024);
const duration = (ms: number) => { const seconds = Math.max(1, Math.round(ms / 1000)); return seconds < 60 ? `${seconds} 秒` : `${Math.floor(seconds / 60)} 分钟 ${seconds % 60} 秒`; };
type ProcessDisplay = 'collapsible' | 'timeline';

export function activityTitle(m: Message) {
  const d = m.data ?? {};
  const name = String(d.tool ?? '');
  if (m.kind === 'reasoning') return { label: '思考摘要', detail: '', icon: Brain };
  if (m.kind === 'executionPlan') return { label: '执行计划', detail: '', icon: ListChecks };
  if (m.kind === 'claudeToolCall') {
    const args = (d.arguments ?? {}) as Record<string, unknown>;
    const labels: Record<string, string> = { Read: '读取文件', Glob: '查找文件', Grep: '搜索代码', Edit: '编辑文件', Write: '写入文件', Bash: '执行命令', AskUserQuestion: '询问用户', EnterPlanMode: '开始规划', ExitPlanMode: '提交计划' };
    return { label: labels[name] ?? (name || '调用工具'), detail: String(args.file_path ?? args.command ?? args.pattern ?? args.path ?? ''), icon: name === 'AskUserQuestion' ? MessageCircleQuestion : ['EnterPlanMode', 'ExitPlanMode'].includes(name) ? ListChecks : name === 'Bash' ? SquareTerminal : ['Read', 'Glob', 'Grep'].includes(name) ? FileSearch : ['Edit', 'Write','MultiEdit','NotebookEdit','apply_patch','ApplyPatch'].includes(name) ? Pencil : Wrench };
  }
  if (m.kind === 'commandExecution') {
    const actions = d.commandActions as { type: string; path?: string; query?: string }[] | undefined;
    const action = actions?.[0];
    const label = action?.type === 'read' ? '读取文件' : action?.type === 'search' ? '搜索代码' : action?.type === 'listFiles' ? '浏览文件' : '执行命令';
    return { label, detail: String(action?.path ?? action?.query ?? d.command ?? m.text.split('\n')[0]), icon: action && action.type !== 'unknown' ? FileSearch : SquareTerminal };
  }
  if (m.kind === 'fileChange') return { label: '修改文件', detail: m.text.split('\n')[0], icon: Pencil };
  if (m.kind === 'webSearch') return { label: '搜索网页', detail: m.text || stringify(d.action), icon: Globe };
  if (m.kind === 'imageView') return { label: '查看图片', detail: m.text, icon: FileSearch };
  if (m.kind.startsWith('collab')) return { label: '协作 Agent', detail: name, icon: Network };
  if (m.kind === 'contextCompaction') return { label: '整理上下文', detail: '', icon: ListChecks };
  if (m.kind.includes('ReviewMode')) return { label: m.kind === 'enteredReviewMode' ? '开始代码审查' : '结束代码审查', detail: m.text, icon: Shield };
  return { label: name || '调用工具', detail: String(d.server ?? d.namespace ?? ''), icon: Wrench };
}

function StatusIcon({ status }: { status: string }) {
  return pending(status) ? null : ['failed', 'declined'].includes(status) ? <X size={14} /> : status === 'interrupted' ? <Square size={12} /> : <Check size={14} />;
}

const ActivityItem = memo(function ActivityItem({ message: m, autoExpand, showDiff }: { message: Message; autoExpand: boolean; showDiff:(name:string,text:string)=>void }) {
  const [expanded, setExpanded] = useState(autoExpand || m.kind === 'claudeToolCall' && m.data?.tool === 'ExitPlanMode' && m.data.status === 'preparing');
  useEffect(() => setExpanded(autoExpand || m.kind === 'claudeToolCall' && m.data?.tool === 'ExitPlanMode' && m.data.status === 'preparing'), [autoExpand, m.id]);

  const d = m.data ?? {};
  const status = activityStatus(m);
  const { label, detail, icon: Icon } = activityTitle(m);
  const reasoning = m.kind === 'reasoning';
  const plan = m.kind === 'executionPlan';
  const question = m.kind === 'claudeToolCall' && d.tool === 'AskUserQuestion';
  const planSubmission = m.kind === 'claudeToolCall' && d.tool === 'ExitPlanMode';
  const document = planSubmission && expanded ? planText(d.arguments) || planText(d.inputText, status === 'preparing') : '';
  const command = activityCommand(m);
  const output = ['commandExecution','fileChange','claudeToolCall'].includes(m.kind) ? activityOutput(m) : stringify(d.result ?? d.contentItems ?? d.error);
  const changes = useMemo(() => activityFiles(m), [m]);
  const patch = useMemo(() => activityDiff(changes), [changes]);
  const fileOperation = changes.length > 0 || m.kind === 'fileChange' || m.kind === 'claudeToolCall' && ['Edit','Write','MultiEdit','NotebookEdit','apply_patch','ApplyPatch'].includes(String(d.tool));
  const args = question || planSubmission || command || fileOperation ? '' : d.inputText && status === 'preparing' ? String(d.inputText) : stringify(d.arguments);
  const counted = changes.length > 0 && changes.every(c => c.added != null && c.removed != null);
  const added = changes.reduce((sum,c)=>sum+(c.added ?? 0),0), removed = changes.reduce((sum,c)=>sum+(c.removed ?? 0),0);
  const steps = Array.isArray(d.plan) ? d.plan as { step: string; status: string }[] : [];
  const stateText = status === 'preparing' ? question ? '生成问题' : planSubmission ? '生成计划' : '生成参数' : pending(status) ? reasoning ? '思考中' : '运行中' : status === 'failed' ? '失败' : status === 'interrupted' ? '已停止' : status === 'declined' ? '已拒绝' : '完成';
  const finishedLabels: Record<string, string> = { '执行命令': '运行了命令', '读取文件': '读取了文件', '编辑文件': '编辑了文件', '写入文件': '写入了文件', '修改文件': '修改了文件', '查找文件': '查找了文件', '搜索代码': '搜索了代码', '搜索网页': '搜索了网页', '查看图片': '查看了图片' };
  const rowLabel = pending(status) && !reasoning && !plan && !question && !planSubmission ? summarizeActivities([m], true).label : pending(status) || ['failed', 'declined', 'interrupted'].includes(status) ? label : changes.length === 1 ? fileAction(changes[0].kind) : command && label === '执行命令' ? '已运行' : finishedLabels[label] ?? label;
  const hasBody = !fileOperation && (question || planSubmission || reasoning || plan || !!(command || output || args || d.changeNote || d.progress || d.terminalInput || d.cwd || d.prompt || d.agentsStates));
  const copyText = question || fileOperation ? '' : planSubmission ? document : [detail, args, reasoning ? m.text : output].filter(Boolean).join('\n\n');
  const commandPreview = !!command && label === '执行命令';
  const preview = commandPreview ? command : changes.length ? changes.map(c=>concisePath(c.path)).join('、') : reasoning ? m.text.replace(/\s+/g, ' ').trim().slice(0, 160) : ['读取文件', '编辑文件', '写入文件', '查找文件', '查看图片'].includes(label) ? concisePath(detail) : detail;
  const pathPreview = !commandPreview && !reasoning && (changes.length || ['读取文件','编辑文件','写入文件','查看图片'].includes(label));
  return <section className={`activity-item ${reasoning ? 'reasoning' : ''} ${status}`} aria-label={`${label}：${stateText}`}>
    <button className="activity-row" type="button" aria-label={`${label}${preview ? ` · ${preview.slice(0, 160)}` : ''} · ${stateText}`} title={fileOperation ? '在侧边栏查看本次代码改动' : undefined} aria-expanded={hasBody ? expanded : undefined} onClick={() => fileOperation ? showDiff(changes.length === 1 ? `本次变更 · ${changes[0].path}` : changes.length ? '本次变更' : `本次变更${detail ? ` · ${detail}` : ''}`, patch || `此记录没有保存可展示的代码差异。${d.changeNote ? `\n${String(d.changeNote)}` : ''}`) : setExpanded(v => !v)} disabled={!hasBody && !fileOperation || fileOperation && pending(status) && !patch}>
      <Icon size={14} /><strong>{rowLabel}</strong>{preview ? <code className={reasoning ? 'activity-summary-detail' : command ? 'activity-command-preview' : pathPreview ? 'activity-file-path' : undefined} title={reasoning ? undefined : (command || changes.map(c=>c.path).join('、') || detail).slice(0, 4096)} data-resource-path={pathPreview && changes.length <= 1 ? changes[0]?.path || detail : undefined}>{preview}</code> : null}{counted ? <span className="activity-line-counts" aria-label={`本次新增 ${added} 行，删除 ${removed} 行`}><span className="added-count">+{added}</span><span className="removed-count">−{removed}</span></span> : null}{pending(status) || ['failed', 'declined', 'interrupted'].includes(status) ? <span className="activity-state"><StatusIcon status={status} /><span className={pending(status) ? 'pending-text' : undefined}>{stateText}</span></span> : null}{hasBody ? <ChevronDown size={12} className={expanded ? 'expanded' : ''} /> : null}
    </button>
    {expanded && hasBody ? <div className="activity-body">
      {reasoning ? <div className="reasoning-text">{m.text || (d.redacted ? 'Agent 未公开此段思考内容。' : pending(status) ? '正在等待 Agent 返回思考摘要…' : 'Agent 未返回可展示的思考摘要。')}</div> : null}
      {plan ? <><p className="plan-explanation">{m.text}</p><ol className="plan-steps">{steps.map((step, i) => <li key={i} className={step.status}>{step.status === 'completed' ? <Check size={14} /> : <Circle size={12} />}<span className={step.status === 'inProgress' && pending(status) ? 'pending-text' : undefined}>{step.step}</span><small>{step.status === 'completed' ? '完成' : step.status === 'inProgress' ? pending(status) ? '进行中' : '未完成' : '待处理'}</small></li>)}</ol></> : null}
      {d.cwd ? <div className="activity-meta">工作目录 <code>{String(d.cwd)}</code></div> : null}
      {command ? <div className="activity-section"><span>命令</span><pre className="activity-command-text">{command}</pre></div> : null}
      {question ? <QuestionHistory message={m} /> : planSubmission ? <>
        {document ? <Suspense fallback={<p>正在加载计划文档…</p>}><PlanCard text={document} streaming={pending(status)} /></Suspense> : <div className="activity-placeholder">{status === 'preparing' ? '正在生成计划…' : 'Agent 未提供可展示的计划文档。'}</div>}
      </> : <>
        {args ? <div className="activity-section"><span>输入参数{status === 'preparing' ? ' · 正在生成' : ''}</span><pre>{args}</pre></div> : null}
        {output ? <div className="activity-section"><span>{m.kind === 'claudeToolCall' ? '工具结果' : '输出'}{pending(status) ? ' · 实时更新' : ''}</span><pre>{output}</pre></div> : null}
        {pending(status) && !reasoning && !plan && !output ? <div className="activity-placeholder"><span className="pending-text">{status === 'preparing' ? '正在生成调用参数…' : '等待工具返回结果…'}</span></div> : null}
      </>}
      {d.changeNote ? <p className="activity-change-note">{String(d.changeNote)}</p> : null}
      {d.progress ? <div className="activity-section"><span>进度</span><pre>{String(d.progress)}</pre></div> : null}
      {d.terminalInput ? <div className="activity-section"><span>终端输入</span><pre>{String(d.terminalInput)}</pre></div> : null}
      {d.prompt ? <div className="activity-section"><span>协作任务</span><pre>{String(d.prompt)}</pre></div> : null}
      {d.agentsStates ? <div className="activity-section"><span>Agent 状态</span><pre>{stringify(d.agentsStates)}</pre></div> : null}
      <div className="activity-bottom"><span>{d.exitCode != null ? `退出码 ${d.exitCode}` : ''}{d.durationMs != null ? ` · ${duration(Number(d.durationMs))}` : ''}</span>{copyText && !pending(status) ? <CopyButton className="text-button" text={copyText} label="复制详情" /> : null}</div>
    </div> : null}
  </section>;
});

function ActivityGroup({ messages, autoExpand, live, processDisplay, showDiff }: { messages: Message[]; autoExpand: boolean; live: boolean; processDisplay: ProcessDisplay; showDiff:(name:string,text:string)=>void }) {
  const [collapsed, setCollapsed] = useState(!autoExpand);
  useEffect(() => setCollapsed(!autoExpand), [autoExpand]);
  const { label, category, status, earlierFailure } = summarizeActivities(messages, live);
  const Icon = { command: SquareTerminal, edit: Pencil, read: FileSearch, search: FileSearch, web: Globe, browser: Globe, computer: Monitor, plan: ListChecks, reasoning: Brain, context: ListChecks, tool: Wrench }[category];
  const stateText = status === 'failed' ? '调用失败' : status === 'declined' ? '已拒绝' : status === 'interrupted' ? '已停止' : earlierFailure ? '后续调用成功' : '';
  const media = [...new Map(messages.flatMap(messageMedia).map(ref => [ref.path, ref])).values()];
  const mediaErrors = messages.flatMap(m => Array.isArray(m.data?.mediaErrors) ? m.data.mediaErrors.filter((error: unknown) => typeof error === 'string') as string[] : []).slice(0, 3);
  const generatingPlan = live && collapsed && processDisplay === 'collapsible' ? [...messages].reverse().find(m => m.kind === 'claudeToolCall' && m.data?.tool === 'ExitPlanMode' && pending(m.data.status)) : undefined;
  const draftPlan = generatingPlan ? planText(generatingPlan.data?.arguments) || planText(generatingPlan.data?.inputText, true) : '';
  if (media.length && messages.every(message=>message.kind==='imageView')) return <><ProcessMedia media={media}/>{mediaErrors.map((error,index)=><p className="inline-error" role="status" key={index}>{error}</p>)}</>;
  if (processDisplay === 'timeline') return <div className="activity-timeline">
    {messages.map(m => <ActivityItem key={m.id} message={m} autoExpand={m.kind === 'executionPlan'} showDiff={showDiff} />)}
    <ProcessMedia media={media}/>{mediaErrors.map((error, index) => <p className="inline-error" role="status" key={index}>{error}</p>)}
  </div>;
  return <div className={`activity-group ${status}`}>
    <button className="activity-group-summary" aria-label={`${label}${stateText ? ` · ${stateText}` : ''}，${messages.length} 条记录`} aria-expanded={!collapsed} onClick={() => setCollapsed(value => !value)}>
      {category === 'reasoning' && pending(status) ? null : <Icon size={15}/>}<span className={pending(status) ? 'pending-text' : undefined}>{label}</span>{stateText ? <small>{stateText}</small> : null}<ChevronRight size={13} className={collapsed ? '' : 'expanded'}/>
    </button>
    {collapsed ? null : <div className="activity-items">{messages.map(m => <ActivityItem key={m.id} message={m} autoExpand={autoExpand} showDiff={showDiff} />)}</div>}
    {draftPlan ? <div className="plan-generation" aria-label="正在生成计划"><Suspense fallback={<span className="pending-text">正在加载计划文档…</span>}><PlanCard text={draftPlan} streaming /></Suspense></div> : null}
    <ProcessMedia media={media}/>{mediaErrors.map((error, index) => <p className="inline-error" role="status" key={index}>{error}</p>)}
  </div>;
}

const MessageView = memo(function MessageView({ message: m, openFile }: { message: Message; openFile: (path: string, line?: number) => void }) {

  if (m.kind === 'modelSwitch') {
    const from = m.data?.from as { providerName?: string } | undefined;
    const to = m.data?.to as { providerName?: string; mark?: string } | undefined;
    const changed = from?.providerName !== to?.providerName;
    const compactOnly = m.data?.compactOnly === true;
    const context = ['native', 'history'].includes(String(m.data?.contextMode)) ? '上下文已保留' : '上下文已压缩';
    return <div className="model-switch-marker" role="note" title={`${context}，原始对话已保留。${String(m.data?.fromModel ?? '')} → ${String(m.data?.toModel ?? '')}`}><Check size={13}/><span>{context}</span>{compactOnly ? null : <span className="switch-marker-separator">·</span>}{!compactOnly && changed && from?.providerName ? <><span>{from.providerName}</span><span>→</span></> : null}{compactOnly ? null : <span>{changed ? to?.providerName : String(m.data?.toModel ?? '')}</span>}</div>;
  }
  if (m.kind === 'goalState' && !m.data?.goal) return null;
  const informational = m.kind === 'goalState' || m.kind === 'commandResult';
  const media = messageMedia(m);
  if (!m.text && m.role === 'assistant' && !media.length) return null;
  const attachments = Array.isArray(m.data?.attachments) ? m.data.attachments as {name:string;kind:string;path?:string}[] : [];
  const user = m.role === 'user';
  const displayedText = user ? skillMessageText(m.text, attachments) : m.text;
  const images = user ? attachments.filter(a => a.kind === 'image' && a.path) : [];
  const inlineAttachments = user ? attachments.filter(a => a.kind !== 'image' || !a.path) : attachments;
  const hasBubble = !user || !!m.text || inlineAttachments.length > 0;
  return <article className={`message ${m.role} ${informational ? 'command-result' : ''} ${pending(m.data?.status) ? 'streaming' : ''}`} aria-label={user ? '你的消息' : m.role === 'system' ? informational ? '命令结果' : '运行提示' : undefined}>
    {images.length ? <div className="message-user-images" aria-label="消息图片">{images.map(a => <span className="message-image-attachment" key={a.path} data-resource-path={a.path}><AttachmentImage attachment={{ name:a.name, path:a.path! }}/></span>)}</div> : null}
    {user ? <MediaList media={media}/> : null}
    {hasBubble ? <div className="message-content" data-user-message-bubble={user ? '' : undefined}>
      {m.role === 'system' ? <div className="system-message-label">{informational ? m.kind === 'goalState' ? '目标' : '命令结果' : '运行提示'}</div> : null}
      {inlineAttachments.length ? <div className="message-attachments"><SkillBadges attachments={inlineAttachments}/>{inlineAttachments.filter(a=>a.kind!=='skill').map((a,i) => a.kind === 'image' && a.path ? <span className="message-image-attachment" key={a.path}><AttachmentImage attachment={{ name:a.name, path:a.path }}/></span> : <span key={i}><FileCode2 size={12}/>{a.name}</span>)}</div> : null}
      {user ? displayedText ? <div className="message-text">{displayedText}</div> : null : m.role === 'assistant' ? <ReplyText text={m.text} openFile={openFile} streaming={pending(m.data?.status)} /> : <Suspense fallback={<div className="message-text">{m.text}</div>}><Markdown text={m.text} openFile={openFile} /></Suspense>}
      {user ? null : <MediaList media={media}/>}
    </div> : null}
    {user && displayedText ? <CopyButton className="copy-message user-copy" text={m.text} label="复制消息" iconOnly /> : null}
  </article>;
});

function TurnProgress({ label }: { label: string }) {
  return <div className="working-indicator" role="status" aria-label="任务运行状态"><span className="pending-text">{label}</span></div>;
}

const TurnView = memo(function TurnView({ turn, lifecycle, pendingLabel, agentName, autoExpand, processDisplay, showDiff, openFile, onPlanAction }: { turn: ConversationTurn; lifecycle: TurnLifecycle; pendingLabel: string; agentName: string; autoExpand: boolean; processDisplay: ProcessDisplay; showDiff:(name:string,text:string)=>void; openFile:(path:string,line?:number)=>void; onPlanAction?:(message:Message,decision:PlanDecision,feedback:string)=>Promise<void> }) {
  const [allChanges, setAllChanges] = useState(false);
  const [expandedProcess, setExpandedProcess] = useState<string | null>(null);
  const presentation = presentTurn(turn, lifecycle);
  const noticeIds = new Set(presentation.notices.map(message => message.id));
  const agentRow = (message:Message) => isSubagent(message) && collectSubagents([message]).length > 0;
  const process = presentation.process.filter(message=>!agentRow(message));
  const resultIds = new Set(presentation.final.map(message=>message.id));
  const result = turn.items.filter(message=>resultIds.has(message.id)||agentRow(message));
  const marker = turn.run;
  const latestFirst = turn.items.slice().reverse();
  const activeTool = latestFirst.find(item => pending(activityStatus(item)) && (item.kind === 'fileChange' || item.kind === 'commandExecution'));
  const test = latestFirst.find(item => {
    const command = item.kind === 'commandExecution' ? item.data?.command :
      item.kind === 'claudeToolCall' && item.data?.tool === 'Bash' ? activityCommand(item) : null;
    return typeof command === 'string' && /^(?:(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?test(?::\S+)?|(?:cargo|go|dotnet)\s+test|(?:npx\s+)?(?:vitest|jest|playwright\s+test)|(?:python\s+-m\s+)?pytest)(?:\s|$)/i.test(command.trim());
  });
  const testState = test && activityStatus(test);
  const responsePendingLabel = marker?.data?.phase === 'awaitingResponse' && lifecycle.sessionStatus === 'running'
    ? '正在等待模型响应…' : pendingLabel;
  const processKey = marker?.id ?? turn.id;
  useEffect(() => { setExpandedProcess(null); }, [processKey, presentation.completed]);
  const completed = presentation.settled;
  const generating = !completed && (lifecycle.sessionStatus
    ? lifecycle.latest && isActive(lifecycle.sessionStatus)
    : pending(marker?.data?.status) || turn.items.some(message => pending(activityStatus(message))));
  const latestPlan = turn.items.filter(message=>message.kind === 'plan').at(-1);
  const processOpen = processDisplay === 'timeline' || expandedProcess === processKey;
  const reply = (presentation.completed ? presentation.final : turn.items).filter(m => m.role === 'assistant' && m.text).map(m => m.text).join('\n\n');
  const diff = useMemo(() => turn.items.filter(m=>m.kind==='turnDiff').map(m=>m.text).join('\n'), [turn.items]);
  const files = useMemo(() => [...new Map(diffFiles(diff).map(f=>[f.path,f])).values()], [diff]);
  const added = files.reduce((count, file) => count + file.added, 0);
  const removed = files.reduce((count, file) => count + file.removed, 0);
  const resultText = marker?.data?.status === 'interrupted' ? '已停止' : marker?.data?.status === 'failed' ? '运行失败' : '';
  const artifactPathsKey = JSON.stringify(turnArtifactPaths(turn.items,presentation.final));
  const artifactLinksKey = useMemo(()=>JSON.stringify(turnArtifactLinks(presentation.final)),[turn.items,presentation.completed]);
  const artifactKnownKey = useMemo(()=>JSON.stringify(turnKnownArtifacts(turn.items)),[turn.items]);
  const artifactError = turn.items.filter(message=>message.kind==='turnArtifacts').map(message=>message.data?.error).find(error=>typeof error==='string') as string|undefined;
  const elapsedMs = turnElapsedMs(turn);
  const summary = <>{elapsedMs != null ? <span>用时 {duration(elapsedMs)}</span> : <span>{resultText || '执行过程'}</span>}{resultText && elapsedMs != null ? <span>· {resultText}</span> : null}</>;
  if (!turn.user && turn.items.length === 1 && turn.items[0].kind === 'modelSwitch') return <MessageView message={turn.items[0]} openFile={openFile} />;
  function renderItems(items: Message[], live = false) {
    const blocks: (Message | Message[])[] = [];
    for (const item of items) {
      if (['turnDiff','turnArtifacts'].includes(item.kind) || item.role === 'system' && !noticeIds.has(item.id) || item.kind === 'goalState' && !item.data?.goal || item.role === 'assistant' && !item.text && !messageMedia(item).length) continue;
      const previous = blocks[blocks.length - 1];
      if (isSubagent(item) && collectSubagents([item]).length) blocks.push(item);
      else if (isActivity(item)) { if (Array.isArray(previous)) previous.push(item); else blocks.push([item]); }
      else blocks.push(item);
    }
    const waiting = live && lifecycle.sessionStatus === 'waiting';
    const content = blocks.map((block, index) => Array.isArray(block) ? <ActivityGroup key={block[0].id} messages={block} autoExpand={autoExpand} processDisplay={processDisplay} showDiff={showDiff} live={live && !waiting && index === blocks.length - 1} /> : isSubagent(block) && collectSubagents([block]).length ? <SubagentRows key={block.id} messageId={block.id} /> : block.kind === 'plan' ? <Suspense key={block.id} fallback={<span className="pending-text">正在加载计划文档…</span>}><ReplyText text={block.text} streaming={!!generating && pending(block.data?.status)} renderText={displayed => <ProposedPlan text={displayed} streaming={!!generating && pending(block.data?.status)} openFile={openFile} respond={presentation.completed && lifecycle.latest && block.id === latestPlan?.id && onPlanAction ? (decision,feedback)=>onPlanAction(block,decision,feedback) : undefined}/>}/></Suspense> : <MessageView key={block.id} message={block} openFile={openFile} />);
    if (waiting) content.push(<TurnProgress key="turn-progress" label={pendingLabel} />);
    else if (live) {
      const activities = items.filter(item => !isSubagent(item));
      content.push(<TurnConnection key={processKey} active connection={marker?.data?.connection} normalLabel={!Array.isArray(blocks.at(-1)) ? activities.length ? summarizeActivities(activities, true).label : responsePendingLabel : undefined} />);
    }
    return content;
  }
  return <div className="conversation-turn" data-turn-transcript=""
    data-tool-kind={generating ? activeTool?.kind : undefined}
    data-test-status={testState === 'completed' ? 'passed' : testState === 'failed' ? 'failed' : generating && testState && pending(testState) ? 'running' : undefined}
    data-turn-status={typeof marker?.data?.status === 'string' ? marker.data.status : undefined} data-conversation-turn={turn.id}>
    {turn.user ? <MessageView message={turn.user} openFile={openFile} /> : null}
    {turn.items.length || marker || generating ? <section className="assistant-turn" data-live-response-surface={generating || undefined} data-running={generating || undefined} aria-label={`${agentName} 回复`}>
      {presentation.completed ? <div className="turn-process-header">
          {process.length && processDisplay === 'collapsible' ? <button type="button" className="turn-process-toggle" aria-label="执行过程" aria-expanded={processOpen} aria-controls={`process-${turn.id}`} onClick={() => setExpandedProcess(processOpen ? null : processKey)}>{summary}<ChevronRight size={15} className={processOpen ? 'expanded' : ''}/></button> : <div className="turn-process-label">{summary}</div>}
        </div> : null}
      {presentation.completed && processOpen ? <div className="turn-process-content" id={`process-${turn.id}`} role="region" aria-label="执行过程详情">{renderItems(process)}</div> : null}
      {presentation.completed ? renderItems(presentation.notices) : null}
      <div className={presentation.completed ? 'turn-final-result' : 'turn-live-content'}>{renderItems(presentation.completed ? result : turn.items, generating)}</div>
      {!generating ? <TurnConnection active={false} connection={marker?.data?.connection} /> : null}
      {presentation.completed&&(artifactPathsKey!=='[]'||artifactLinksKey!=='[]'||artifactError)?<TurnArtifacts pathsKey={artifactPathsKey} linksKey={artifactLinksKey} knownKey={artifactKnownKey} collectionError={artifactError}/>:null}
      {!generating && (reply || completed && !presentation.completed) ? <div className="turn-footer">{completed && !presentation.completed ? <div className={`turn-summary ${marker?.data?.status}`}>{summary}</div> : null}{reply ? <CopyButton className="turn-copy" text={reply} label="复制回复" iconOnly /> : null}</div> : null}
      {completed && files.length ? <section className="turn-changes" aria-label="本轮文件变更"><div className="turn-changes-heading"><span className="turn-changes-icon"><FileDiff size={22}/></span><div className="turn-changes-title"><strong>已编辑 {files.length} 个文件</strong><div className="turn-change-totals"><span className="added-count">+{added}</span><span className="removed-count">−{removed}</span></div></div><button className="view-changes" onClick={()=>showDiff('本轮变更',diff)}>查看变更</button></div><div className="turn-changes-files">{(allChanges ? files : files.slice(0, 3)).map(f => {
        const path = f.path.replace(/\\/g, '/');
        const split = path.lastIndexOf('/') + 1;
        return <button className="turn-change-file" key={f.path} title={f.path} data-resource-path={f.path} aria-label={`查看 ${f.path} 的变更，新增 ${f.added} 行，删除 ${f.removed} 行`} onClick={()=>showDiff(`本轮变更 · ${f.path}`,f.diff)}><span className="turn-change-path"><span>{path.slice(0,split)}</span>{path.slice(split)}</span><span className="turn-change-counts"><span className="added-count">+{f.added}</span><span className="removed-count">−{f.removed}</span></span></button>;
      })}</div>{files.length > 3 ? <button className="changes-toggle" aria-expanded={allChanges} onClick={()=>setAllChanges(value=>!value)}>{allChanges ? '收起文件' : `再显示 ${files.length - 3} 个文件`}<ChevronDown size={14} className={allChanges ? 'expanded' : ''}/></button> : null}</section> : null}
    </section> : null}
  </div>;
}, (previous, next) => previous.turn === next.turn && previous.lifecycle.sessionStatus === next.lifecycle.sessionStatus && previous.lifecycle.activeTurnId === next.lifecycle.activeTurnId && previous.lifecycle.latest === next.lifecycle.latest && previous.pendingLabel === next.pendingLabel && previous.agentName === next.agentName && previous.autoExpand === next.autoExpand && previous.processDisplay === next.processDisplay && previous.showDiff === next.showDiff && previous.openFile === next.openFile && previous.onPlanAction === next.onPlanAction);

export const Conversation = memo(function Conversation({ messages, agentName, autoExpand, processDisplay = 'collapsible', showDiff, openFile, openPath, projectId, sessionId, sessionStatus, activeTurnId, openSubagent, onPlanAction, pendingLabel = sessionStatus === 'starting' ? '正在启动 Agent…' : sessionStatus === 'waiting' ? '等待你的确认…' : '正在处理…' }: { messages: Message[]; agentName: string; autoExpand: boolean; processDisplay?: ProcessDisplay; showDiff:(name:string,text:string)=>void; openFile:(path:string,line?:number)=>void; openPath?: OpenPath; projectId?: string; sessionId?: string; sessionStatus?: string; activeTurnId?: string | null; openSubagent?:(key:string)=>void; onPlanAction?:(message:Message,decision:PlanDecision,feedback:string)=>Promise<void>; pendingLabel?: string }) {
  const previousTurns = useRef<ConversationTurn[]>([]);
  const turns = useMemo(() => {
    const shared = shareConversationTurns(previousTurns.current, conversationTurns(messages));
    previousTurns.current = shared;
    return shared;
  }, [messages]);
  const mediaContext = useMemo(() => ({ projectId, sessionId, openFile }), [projectId, sessionId, openFile]);
  const subagents = useMemo(() => ({ agents:collectSubagents(messages), open:openSubagent }), [messages, openSubagent]);
  return <SubagentContext.Provider value={subagents}><MediaContext.Provider value={mediaContext}><ResourceMenu openFile={openFile} openPath={openPath}><ConversationIndex key={sessionId} sessionId={sessionId} turns={turns}/>{turns.map((turn, index) => <TurnView key={turn.id} turn={turn} lifecycle={{ sessionStatus, activeTurnId, latest: index === turns.length - 1 }} pendingLabel={pendingLabel} agentName={agentName} autoExpand={autoExpand} processDisplay={processDisplay} showDiff={showDiff} openFile={openFile} onPlanAction={onPlanAction} />)}{!turns.length && isActive(sessionStatus) ? <TurnConnection key={sessionId} active={sessionStatus !== 'waiting'} normalLabel={pendingLabel} /> : null}</ResourceMenu></MediaContext.Provider></SubagentContext.Provider>;
});

export function JumpToLatest({ onClick }: { onClick: () => void }) { return <button className="jump-to-latest" onClick={onClick}><ArrowDown size={14} />回到最新消息</button>; }
