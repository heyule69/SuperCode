import { SearchField } from './SearchField';
import { latestChatUsage } from './usage';
import { ReplyTranslationContext } from './ReplyText';
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Sparkles, ArrowUp, Folder, Globe, Link2, MessageSquare, MessagesSquare, MoreHorizontal, PanelLeftOpen, PanelRightClose, PanelRightOpen, RefreshCw, Search, Square, SquarePen, Terminal, X } from 'lucide-react';
import { call, desktop, subscribe } from './api';
import { isDisplayEvent } from './events';
import { useWorkspaceDrafts, useDraftPersistence } from './useWorkspaceDrafts';
import { usePendingRequests } from './usePendingRequests';
import { useChatHistory } from './useChatHistory';
import { useModalFocus } from './useModalFocus';
import { useStableCallback } from './useStableCallback';
import { canBindMainThread, requestBelongsToSession } from './sessionEvents';
import { Conversation, JumpToLatest } from './Conversation';
import { collectSubagents, subagentEventStatus, type SubagentStatus } from './subagents';
const SubagentPanel = lazy(() => import('./SubagentPanel'));
import { isActive, type Agent, type Bootstrap, type Changes, type Message, type Model, type ModelCatalog, type ModelSource, type PermissionMode, type Project, type RpcEvent, type RuntimeInfo, type Session, type SidebarState } from './types';
import { Sidebar } from './Sidebar';
import { ProjectCreateDialog } from './ProjectCreateDialog';
import { emptySidebar } from './sidebarState';
import { commandMatches, parseCommand, slashCommands } from './slashCommands';
import { AddMenu, AttachmentStrip, ComposerSkills, ModelMenu, PermissionMenu, type Attachment } from './ComposerMenus';
import { ComposerTextarea } from './ComposerTextarea';
import { useComposerFileDrop } from './useComposerFileDrop';
import { PlanDisplayContext } from './PlanDisplayContext';
import { documentTab, useRightPane, workspaceTab } from './rightPaneState';
import RightPane from './RightPane';
const DocumentPanel = lazy(() => import('./DocumentPanel'));
import { UsageIndicator } from './UsageIndicator';
import { ContextCompaction, compactionUnavailable } from './ContextCompaction';
import { modelContextWindow } from './modelContext';
import { PlatformUsageIndicator } from './PlatformUsageView';
import type { TokenUsage, UsageRecord } from './usage';
import { applyPreferences, loadPreferences } from './preferences';
import { notificationPreferences } from './notifications';
import { compatiblePermission, loadPermissionChoices, loadExecutionPermissionChoices, planExecutionPermission } from './permissions';
import { listen } from '@tauri-apps/api/event';
import { watchWindowTheme } from './windowTheme';
import { commandIndex, restoreWorkspace } from './workspaceState';
import { CopyButton } from './CopyButton';
import { exportRuntimeDiagnostics, openRuntimeLogFolder } from './runtimeDiagnostics';
import { diffFiles } from './diff';
import { revealScrollItem, scrollToConversationTurn, scrollToLatest } from './chatScroll';
import { systemDocument } from './links';
import type { ClientTab, Skill } from './ClientSettings';
import { version as appVersion } from '../package.json';
import AppUpdateSettings, { AppUpdateNotice } from './AppUpdate';
import { sourceForProfile, type ModelOption } from './modelPicker';
import { initialModelSelection, saveModelSelection } from './modelSelection';
import { loadLocalSkills, skillSource, type SkillCatalog } from './skills';
import { DesktopTitleBar, type DesktopMenu } from './DesktopTitleBar';
import { emptyNavigation, travel, visit } from './navigation';
import { SettingsPage, GeneralSettings, type SettingsTab } from './SettingsPage';
import { createChatSession } from './chatSession';
import { inUseProviderConnections, type ProviderConnection } from './providerActivity';
import { isProviderRequired, requireChatConnection } from './chatConnection';
import { ChatErrorBanner } from './ChatErrorBanner';
import { FollowupQueue, useFollowups, type Followup, type FollowupPayload } from './Followups';
import { useFollowupEditor } from './useFollowupEditor';
import { SelectionActions } from './SelectionActions';
import type { SideDraft } from './SideChat';
const SideChat=lazy(()=>import('./SideChat'));
const BrowserPanel=lazy(()=>import('./BrowserPanel'));
import { ActivityRail } from './ActivityRail';
import { AgentMenu } from './AgentMenu';
import { NewChat } from './NewChat';
import { useLinkage, defaultLinkageChoice, linkageCatalogs } from './useLinkage';
import type { LinkageConfiguration } from './LinkageSetup';
import './linkage.css';
import { SettingsLoading } from './SettingsLoading';
import { preloadMarkdown } from './LazyMarkdown';
import { useStartupWindow } from './useStartupWindow';
const LinkageDialog=lazy(()=>import('./LinkageDialog').then(module=>({default:module.LinkageDialog})));
const LinkagePanel=lazy(()=>import('./LinkagePanel'));
import { usePanelResize } from './PanelResize';
import { planFollowup, type PlanDecision } from './planPresentation';
import { useChatReadReceipt } from './useChatReadReceipt';
import { clipboardImages, imageBase64, imageBytes, MAX_ATTACHMENTS, MAX_TOTAL_IMAGE_BYTES, mergeAttachments, readClipboardImages, validateImageFile } from './attachments';
const AgentSettings = lazy(() => import('./AgentSettings'));
const ClientSettings = lazy(() => import('./ClientSettings'));
const PrismHost = lazy(() => import('./PrismHost'));
const OpenSourceNotices = lazy(() => import('./OpenSourceNotices'));
const UsagePanel = lazy(() => import('./UsagePanel'));
const QuotaPanel = lazy(() => import('./QuotaPanel'));
const WorkspacePanel = lazy(() => import('./WorkspacePanel'));
const TurnChangesDock = lazy(() => import('./TurnChangesDock'));

const RequestCard = lazy(() => import('./RequestCard'));
const QuestionDock = lazy(() => import('./QuestionDock'));
const ProviderSettings = lazy(() => import('./ProviderSettings'));
const emptyChanges: Changes = { isGit: false, branch: '', files: [], diff: '' };
const statusText: Record<string, string> = { idle: '已就绪', starting: '正在启动', running: '正在工作', waiting: '等待确认', failed: '运行失败', interrupted: '已停止' };

export default function App() {
  const [linkageOpen,setLinkageOpen]=useState(false);
  const [prefs, setPrefs] = useState(loadPreferences);
  const [drawerTab, setDrawerTab] = useState<string | null>(null);
  const closeDrawer = useStableCallback(() => setDrawerTab(null));
  const [ready, setReady] = useState(false);
  const [startupFailed, setStartupFailed] = useState(false);
  const [sideDraft,setSideDraft]=useState<SideDraft|null>(null);
  const [subagentSelection,setSubagentSelection]=useState<{sessionId:string;key:string|null}|null>(null);
  const [subagentStates,setSubagentStates]=useState<{sessionId:string;statuses:Record<string,SubagentStatus>}>({sessionId:'',statuses:{}});
  const subagentThreads=useRef(new Set<string>());
  const subagentOpener=useRef<HTMLElement|null>(null);
  const [selectionDetail,setSelectionDetail]=useState('');
  const [detached] = useState(() => { const query = new URLSearchParams(location.search); return query.has('session') || query.get('window') === 'new'; });
  const [savedWorkspace] = useState(() => { const query = new URLSearchParams(location.search); const fresh = query.get('window') === 'new'; return { sessionId: fresh ? '' : query.get('session') ?? localStorage.getItem('supercode.session') ?? '', projectId: localStorage.getItem('supercode.project') ?? '', fresh }; });
  const draftStore = useWorkspaceDrafts();
  const { drafts, attachmentDrafts, draftModels, draftKey } = draftStore;
  const prefsRef = useRef(prefs); prefsRef.current = prefs;
  const notificationOpenRef = useRef<(id?: string) => Promise<void>>(async () => {});
  const desktopNavigateRef = useRef<(request: { sessionId?: string; newChat?: boolean; search?: boolean }) => Promise<void>>(async () => {});
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const attachmentsRef = useRef(attachments); attachmentsRef.current = attachments;
  const [importingImages, setImportingImages] = useState(false);
  const attachmentJobs = useRef(Promise.resolve());
  const pendingAttachments = useRef(0);
  const [effort, setEffort] = useState('');
  const [serviceTier, setServiceTier] = useState('');
  const [usage, updateUsage] = useState<TokenUsage>();
  const usageRevision = useRef(0);
  const setUsage = useCallback((value?: TokenUsage) => { usageRevision.current++; updateUsage(value); }, []);
  const [projects, setProjects] = useState<Project[]>([]);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [sidebarState, setSidebarState] = useState<SidebarState>(emptySidebar);
  const [sidebarDialog, setSidebarDialog] = useState(false);
  const [updateDialog, setUpdateDialog] = useState(false);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [profiles, setProfiles] = useState<Bootstrap['profiles']>([]);
  const [activeSessionIds, setActiveSessionIds] = useState<string[]>([]);
  const [backendRunningConnections, setBackendRunningConnections] = useState<Record<string, string[]>>({});
  const [sidePendingConnection, setSidePendingConnection] = useState<ProviderConnection | null>(null);
  const sidePendingConnectionRef = useRef<ProviderConnection | null>(null);
  const sidePendingRevision = useRef(0);
  const [officialAgents, setOfficialAgents] = useState<string[]>([]);
  const [connectionOrder, setConnectionOrder] = useState<NonNullable<Bootstrap['connectionOrder']>>({});
  const [agentId, setAgentId] = useState(() => localStorage.getItem('supercode.agent') ?? prefs.defaultAgent);
  const agentRef = useRef(agentId); agentRef.current = agentId;
  const modelChoiceRevision = useRef(0);
  // Async settings actions retain the render in which they were requested.
  const requestedModelChoiceRevision = modelChoiceRevision.current;
  const [codexPath, setCodexPath] = useState('');
  const [configuring, updateConfiguring] = useState(false);
  const configuringLock = useRef(false);
  const setConfiguring = useCallback((value:boolean) => { configuringLock.current=value; updateConfiguring(value); }, []);
  const [loadMcp, setLoadMcp] = useState(false);
  const [projectId, setProjectId] = useState('');
  const [sessionId, setSessionId] = useState('');
  const right = useRightPane(`${projectId}:${sessionId || agentId}`);
  const { requests, event: requestEvent, resolve: resolveRequest, clearTurn: clearRequestTurn, recover: recoverRequests } = usePendingRequests();
  const [input, setInput] = useState('');
  const [commandSelection, setCommandSelection] = useState(0);
  const [commandsDismissed, setCommandsDismissed] = useState(false);
  const [composerFocused, setComposerFocused] = useState(false);
  const [model, setModel] = useState('');
  const [models, setModels] = useState<Model[]>([]);
  const [modelCatalogRevision, setModelCatalogRevision] = useState('');
  const [modelCatalogWarning, setModelCatalogWarning] = useState('');
  const modelLoadedAt = useRef(0);
  const modelLoadingRevision = useRef<{ revision: string; request: number } | null>(null);
  const [modelSource, setModelSource] = useState<ModelSource>();
  const [modelSourceRevision, setModelSourceRevision] = useState('');
  const [connectionRevision, setConnectionRevision] = useState(0);
  const modelRequest = useRef(0);
  const [permissionChoices, setPermissionChoices] = useState(() => loadPermissionChoices(agentId, agentId === prefs.defaultAgent ? prefs.defaultPermission : 'ask'));
  const permissionMode = permissionChoices[agentId] ?? compatiblePermission(agentId === prefs.defaultAgent ? prefs.defaultPermission : 'ask', agentId);
  const [initialExecutionPermissions] = useState(() => loadExecutionPermissionChoices(permissionChoices));
  const executionPermissions = useRef(initialExecutionPermissions);
  function setPermissionMode(mode: PermissionMode, targetAgent = agentId) {
    const previous = permissionChoices[targetAgent];
    if (mode === 'read' && previous && previous !== 'read') executionPermissions.current[targetAgent] = previous;
    else if (mode !== 'read') executionPermissions.current[targetAgent] = compatiblePermission(mode, targetAgent);
    localStorage.setItem('supercode.execution-permissions.v1', JSON.stringify(executionPermissions.current));
    setPermissionChoices(current => ({ ...current, [targetAgent]: compatiblePermission(mode, targetAgent) }));
  }
  const readOnly = permissionMode === 'read';
  const planning = readOnly && (agentId === 'claude' || agentId === 'codex');
  useEffect(() => { localStorage.setItem('supercode.permissions.v2', JSON.stringify(permissionChoices)); localStorage.setItem('supercode.permission', permissionMode); }, [permissionChoices, permissionMode]);
  const [commandMessage, setCommandMessage] = useState('');
  const [nativeCommands, setNativeCommands] = useState<string[]>([]);
  const [skillCatalog, setSkillCatalog] = useState<SkillCatalog>({ skills: [] });
  const [skillsLoading, setSkillsLoading] = useState(false);
  const [skillsError, setSkillsError] = useState('');
  const [loadingModels, setLoadingModels] = useState(false);
  const [pendingSends, setPendingSends] = useState<Set<string>>(new Set());
  const [sidebar, setSidebar] = useState(() => localStorage.getItem('supercode.sidebar') !== 'false');
  const context = right.tabs.some(tab => tab.kind === 'workspace');
  const showContext = right.active === 'workspace';
  const [workspaceExpanded, setWorkspaceExpanded] = useState(false);
  const [rightMenuOpen, setRightMenuOpen] = useState(false);
  const showBrowser = right.tabs.some(tab => tab.kind === 'browser');
  useEffect(() => { if (!right.tabs.length) setWorkspaceExpanded(false); }, [right.tabs.length]);
  const [autoExpand, setAutoExpand] = useState(() => localStorage.getItem('supercode.expandActivity.compact') === 'true');
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('general');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsOpenRef = useRef(false); settingsOpenRef.current = settingsOpen;
  const workspaceVisible = useRef(false); workspaceVisible.current = showContext && !settingsOpen;
  const settingsScroll = useRef(0);
  const [navigation, setNavigation] = useState(emptyNavigation);
  const navigating = useRef(false);
  const navigationAction = useRef<(direction: -1 | 1) => void>(() => {});
  const editTarget = useRef<HTMLElement | null>(null);
  const [collapsedProjects, setCollapsedProjects] = useState<Set<string>>(() => { try { return new Set(JSON.parse(localStorage.getItem('supercode.collapsedProjects') ?? '[]')); } catch { return new Set(); } });
  const [showJump, setShowJump] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [logsOpen, setLogsOpen] = useState(false);
  const [exportingLogs, setExportingLogs] = useState(false);
  async function exportLogs() {
    setExportingLogs(true);
    try { const path = await exportRuntimeDiagnostics(); if (path) setCommandMessage(`诊断日志已保存：${path}`); }
    catch (error) { report(error); }
    finally { setExportingLogs(false); }
  }
  const [logs, setLogs] = useState<string[]>([]);
  const [changes, setChanges] = useState<Changes>(emptyChanges);
  const [changesLoading, setChangesLoading] = useState(false);
  const [planDock, setPlanDock] = useState<HTMLDivElement | null>(null);
  const [error, setError] = useState('');
  const [modal, setModal] = useState<'search' | 'project' | 'rename' | 'provider' | null>(null);
  const [providerRequiredAgent, setProviderRequiredAgent] = useState('');
  const [providerSettingsAgent, setProviderSettingsAgent] = useState<string>();
  const modalRef = useRef(modal); modalRef.current = modal;
  const [modalError, setModalError] = useState('');
  const [modalWorking, setModalWorking] = useState(false);
  const [search, setSearch] = useState('');
  const [rename, setRename] = useState('');
  const [runtime, setRuntime] = useState<RuntimeInfo | null>(null);
  const sessionsRef = useRef(sessions); sessionsRef.current=sessions;
  const current = useRef({ sessionId: '', projectId: '', nativeId: null as string | null });
  const pendingUsers = useRef(new Set<string>());
  const pendingMessages = useRef(new Map<string, Message>());
  const sendLocks = useRef(new Set<string>());
  const pendingProviderConnections = useRef(new Map<string, ProviderConnection>());
  const scrollArea = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const prependScroll = useRef<{ height: number; top: number } | null>(null);
  const historyScrollTop = useRef(0);
  const olderHistoryRequest = useRef<{ sessionId: string; before: number } | null>(null);
  const inputRef = useRef(input); inputRef.current = input;
  const changesRevision = useRef(0);
  const fileReadRevision = useRef(0);
  const fileReads = useRef(new Map<string, number>());
  const modalElement = useRef<HTMLElement>(null);
  const newSessionRef = useRef(() => {});
  const [draftConnectionId, setDraftConnectionId] = useState<string>();
  const sidebarUpdateRef = useRef(() => Promise.resolve());
  const textarea = useRef<HTMLTextAreaElement>(null);
  const selectionModalElement = useRef<HTMLElement>(null);
  const { messages, setMessages, messagesLoading, setMessagesLoading, hasMore, setHasMore, loadMessages, flush, enqueue: enqueueDisplayEvent, discard: discardDisplayEvents } = useChatHistory(current, pendingUsers, pendingMessages, scrollArea, prependScroll);
  useStartupWindow((ready || startupFailed) && !messagesLoading, scrollArea);
  const loadEarlierMessages = useStableCallback(() => {
    const area = scrollArea.current;
    const before = messages.find(message => message.seq > 0)?.seq;
    if (!sessionId || current.current.sessionId !== sessionId || settingsOpenRef.current || !hasMore || messagesLoading
      || !area || area.scrollTop > 120 || !before || olderHistoryRequest.current?.sessionId === sessionId) return;
    // A wheel and its resulting scroll can arrive before React commits loading.
    const request = { sessionId, before };
    olderHistoryRequest.current = request;
    stickToBottom.current = false;
    void loadMessages(sessionId, before).catch(error => {
      if (current.current.sessionId === sessionId) report(error);
    }).finally(() => {
      if (olderHistoryRequest.current === request) olderHistoryRequest.current = null;
    });
  });
  const project = projects.find(p => p.id === projectId);
  const session = sessions.find(s => s.id === sessionId);
  const linkage=useLinkage(sessionId,draftKey.current);
  const workspacePath = project?.path ?? session?.workspacePath ?? undefined;
  const showSubagents = right.tabs.some(tab => tab.kind === 'subagents') && subagentSelection?.sessionId === sessionId && !!sessionId;
  const visibleSideChat = right.active === 'question';
  const visibleSubagents = right.active === 'subagents';
  const subagents = useMemo(() => collectSubagents(messages).map(agent=>subagentStates.sessionId===sessionId && subagentStates.statuses[agent.key]?{...agent,status:subagentStates.statuses[agent.key]}:agent), [messages,subagentStates,sessionId]);
  subagentThreads.current=new Set(subagents.flatMap(agent=>agent.threadId?[agent.threadId]:[]));
  const updateSubagentStatus=useCallback((key:string,status:SubagentStatus)=>setSubagentStates(old=>({sessionId,statuses:{...(old.sessionId===sessionId?old.statuses:{}),[key]:status}})),[sessionId]);
  const panels = usePanelResize(sidebar, right.tabs.length > 0, settingsOpen, 'content', workspaceExpanded);
  const openSubagent = useCallback((key:string) => {
    subagentOpener.current=[...scrollArea.current?.querySelectorAll<HTMLElement>('.subagent-row')??[]].find(row=>row.dataset.subagentKey===key)??null;
    stickToBottom.current=false;
    setSubagentSelection({sessionId,key});
    right.open({ id: 'subagents', kind: 'subagents', title: '子智能体' });
  }, [sessionId, right.open]);
  useLayoutEffect(()=>{
    const area=scrollArea.current, opener=subagentOpener.current;
    if(area&&opener&&area.contains(opener))return scrollToConversationTurn(area,opener,'instant',320);
  },[visibleSubagents,workspaceExpanded]);
  function closeSubagents() {
    setSubagentSelection(null);
    right.close('subagents');
    requestAnimationFrame(()=>{
      if(subagentOpener.current?.isConnected){
        subagentOpener.current.focus({preventScroll:true});
        revealScrollItem(scrollArea.current,subagentOpener.current);
      }
    });
  }
  function closeRight(id: string) {
    if (id === 'subagents') { closeSubagents(); return; }
    if (id === 'question') { setSideDraft(null); void refresh().catch(report); }
    right.close(id);
  }
  function closeRightAll() { if (right.tabs.some(tab=>tab.kind==='question')) void refresh().catch(report); setSideDraft(null); setSubagentSelection(null); right.closeAll(); }
  const openWorkspace = () => right.open(workspaceTab);
  const openBrowser = () => right.open({ id: 'browser', kind: 'browser', title: '浏览器' });
  useChatReadReceipt({ sessionId, status: session?.status, unread: !!sidebarState.sessions[sessionId]?.unread, throughSeq: messages.reduce((seq, message) => Math.max(seq, message.seq), 0), loading: messagesLoading, settingsOpen,
    onRead: id => setSidebarState(old => ({ ...old, sessions: { ...old.sessions, [id]: { ...old.sessions[id], unread: false } } })), onError: report });
  const sending = pendingSends.has(sessionId || draftKey.current);
  const busy = sending || isActive(session?.status) || linkage.state.active;
  const anyBusy = pendingSends.size > 0 || !!sidePendingConnection || sessions.some(s => isActive(s.status)) || Object.values(backendRunningConnections).some(ids => ids.length > 0);
  function beginSending() {
    const keys = new Set<string>();
    const route = { agent: agentId, id: connectionId };
    const track = (key: string) => { for (const previous of keys) { sendLocks.current.delete(previous); pendingProviderConnections.current.delete(previous); } keys.clear(); keys.add(key); sendLocks.current.add(key); pendingProviderConnections.current.set(key, route); setPendingSends(new Set(sendLocks.current)); };
    track(sessionId || draftKey.current);
    return { track, finish: () => { for (const key of keys) { sendLocks.current.delete(key); pendingProviderConnections.current.delete(key); } setPendingSends(new Set(sendLocks.current)); } };
  }
  const hasDraft = !!input.trim() || attachments.length > 0;
  const followups=useFollowups(sessionId,report);
  const followupEditor=useFollowupEditor(sessionId, {
    getDraft:()=>followupPayload(inputRef.current,attachmentsRef.current),
    setDraft:(draft,id)=>{
      draftStore.save(id,draft.text,draft.attachments);
      if(current.current.sessionId!==id)return;
      setInput(draft.text);setAttachments(draft.attachments);setEffort(draft.effort??'');setServiceTier(draft.serviceTier??'');setPermissionMode(draft.permissionMode as PermissionMode);setModel(draft.model??'');setCommandsDismissed(true);
    },
    reload:followups.reload,report,focus:()=>textarea.current?.focus(),
  });
  const stopMode = (isActive(session?.status) && !!session?.turnId || linkage.state.active) && !hasDraft && !followupEditor.editingId;
  const connectionId = session?.connectionId ?? draftConnectionId ?? profiles.find(p => p.agent === agentId && p.current)?.id ?? (officialAgents.includes(agentId) ? '@official' : '@local');
  const linkageController={agentId,connectionId,modelId:model,effort,...(serviceTier?{serviceTier}:{})};
  const composing = !busy && !!input.trim() && !input.trimStart().startsWith('/') && !linkage.enabled;
  useEffect(() => {
    if (!desktop || !composing || !model || !connectionId || connectionId === '@local') return;
    const initialize = agentId === 'codex' || (!sessionId && (agentId === 'opencode' || agentId === 'opencode-v2'));
    const account = connectionId === '@official' && ['gemini','pi','opencode-v2'].includes(agentId);
    if (!initialize && !account) return;
    // Depend on the transition to a nonempty draft, never the draft text.
    const timer = window.setTimeout(() => {
      if (document.activeElement !== textarea.current) return;
      void call('prepare_native_chat', {
        agent: agentId, projectId, sessionId: sessionId || null, model, connectionId, permission: permissionMode,
      }).catch(error => console.warn('Agent 预连接失败', error));
    }, 300);
    return () => window.clearTimeout(timer);
  }, [composing, agentId, connectionId, model, projectId, sessionId, permissionMode]);
  const linkageExecutor=linkage.configuration?.executor??defaultLinkageChoice(agents.find(agent=>agent.connected&&agent.id!==agentId)?.id??agentId,profiles,officialAgents);
  const linkageValue:LinkageConfiguration={mode:linkage.configuration?.mode??'single',controller:linkageController,executor:linkageExecutor};
  const availableLinkageCatalogs=useMemo(()=>linkageCatalogs(agents,profiles,officialAgents,[linkageController,linkageExecutor]),[agents,profiles,officialAgents,agentId,connectionId,model,effort,linkageExecutor.agentId,linkageExecutor.connectionId,linkageExecutor.modelId]);
  const runningConnections = useMemo(() => inUseProviderConnections(sessions, profiles, officialAgents, [...pendingProviderConnections.current.values(), ...(sidePendingConnection ? [sidePendingConnection] : [])], backendRunningConnections), [sessions, profiles, officialAgents, pendingSends, sidePendingConnection, backendRunningConnections]);
  const activeProfile = profiles.find(p => p.agent === agentId && p.id === connectionId);
  const [modelTarget, setHandoffTarget] = useState('');
  const [compactingId, setCompactingId] = useState<string | null>(null);
  const compacting = compactingId === sessionId;
  const handoffTarget = compacting ? '@compact' : modelTarget;
  const compactBlocked = compactionUnavailable(session, busy || activeSessionIds.includes(sessionId), configuring, desktop);
  const profileRevision = `${agentId}:${sessionId}:${connectionId}:${JSON.stringify(activeProfile ?? null)}:${officialAgents.join(',')}:${connectionRevision}`;
  const quotaRevision = `${agentId}:${connectionId}:${JSON.stringify(activeProfile ?? null)}:${officialAgents.join(',')}:${connectionRevision}`;
  const currentModelSource = modelSourceRevision === profileRevision ? modelSource : undefined;
  const contextModel = modelCatalogRevision === profileRevision ? models.find(entry => entry.model === model) : undefined;
  // Wait for this route's metadata: a hosted endpoint can have a smaller
  // window than the same model's public specification.
  const contextFallbackWindow = contextModel && Number.isSafeInteger(contextModel.contextWindow) && (contextModel.contextWindow ?? 0) > 0 && (contextModel.contextWindow ?? 0) <= 100_000_000
    ? modelContextWindow(model, contextModel, agentId === 'codex' && (connectionId === '@official' || !!activeProfile?.officialAccount || currentModelSource?.connectionName === 'ChatGPT 官方账号')) : undefined;
  const quotaSource = currentModelSource ?? (activeProfile?.hasCredential ? sourceForProfile(activeProfile) : undefined);
  const showPlatformQuota = currentModelSource?.available === true || !!activeProfile?.hasCredential && currentModelSource?.available !== false;
  const skillQuery = !followupEditor.editingId && input.startsWith('/');
  const slashOptions = followupEditor.editingId || commandsDismissed || !composerFocused ? [] : commandMatches(input, agentId, nativeCommands, skillCatalog.skills);
  const slashIndex = Math.min(commandSelection, Math.max(0, slashOptions.length - 1));
  useEffect(() => {
    const capabilities = messages.find(m => m.kind === 'agentCapabilities');
    if (capabilities) setNativeCommands(capabilities.data?.commands as string[] ?? []);
  }, [messages]);
  useEffect(() => { setNativeCommands([]); }, [sessionId]);
  useEffect(() => {
    if(!desktop)return;
    let disposed=false;let off:(()=>void)|undefined;
    void listen<{sessionId:string}>('browser-show',e=>{if(!disposed && e.payload.sessionId===current.current.sessionId)right.open({id:'browser',kind:'browser',title:'浏览器'});}).then(cleanup=>{if(disposed)cleanup();else off=cleanup;}).catch(report);
    return ()=>{disposed=true;off?.();};
  }, [right.open]);
  useEffect(() => { setSkillCatalog({ skills: [] }); setSkillsError(''); }, [projectId]);
  useEffect(() => {
    const changed = (event: Event) => { const detail = (event as CustomEvent<{ projectId: string; catalog: SkillCatalog }>).detail; if (detail.projectId === projectId) setSkillCatalog(detail.catalog); };
    window.addEventListener('supercode:skills-updated', changed);
    return () => window.removeEventListener('supercode:skills-updated', changed);
  }, [projectId]);
  useEffect(() => {
    if (!ready || !desktop || !skillQuery) { setSkillsLoading(false); return; }
    let disposed = false; setSkillsLoading(true); setSkillsError('');
    void loadLocalSkills(projectId).then(catalog => { if (!disposed) setSkillCatalog(catalog); }).catch(e => { if (!disposed) setSkillsError(String(e)); }).finally(() => { if (!disposed) setSkillsLoading(false); });
    return () => { disposed = true; };
  }, [ready, projectId, skillQuery]);
  useEffect(() => {
    let disposed = false;
    const request = ++modelRequest.current;
    const choiceRevision = modelChoiceRevision.current;
    setModels([]); setModelCatalogRevision(''); setModelCatalogWarning(''); setModelSource(undefined); setModelSourceRevision(profileRevision);
    if (!ready || !desktop) { setLoadingModels(false); return; }
    setLoadingModels(true);
    const args = { agent: agentId, sessionId: sessionId || null, connectionId };
    void (async () => {
      const source = await call<ModelSource>('get_model_source', args);
      if (disposed || request !== modelRequest.current) return;
      setModelSource(source);
      if (source.available !== true) return;
      // All configured catalogs are local on startup; no CLI model discovery.
      const result = await call<ModelCatalog>('list_models', args);
      if (disposed || request !== modelRequest.current) return;
      setModels(result.data); setModelCatalogRevision(profileRevision); setModelCatalogWarning(result.warning || ''); setModelSource(result.source);
      modelLoadedAt.current = Date.now();
      if (session?.model || modelChoiceRevision.current !== choiceRevision) return;
      const incomplete = !!result.warning || result.source?.available === false;
      if (!incomplete && model && !result.data.some(m => m.model === model)) setEffort('');
      setModel(previous => previous && (incomplete || result.data.some(m => m.model === previous))
        ? previous : result.data.find(m => m.isDefault)?.model ?? '');
    })().catch(e => { if (!disposed && request === modelRequest.current) report(e); }).finally(() => { if (!disposed && request === modelRequest.current) setLoadingModels(false); });
    return () => { disposed = true; };
  }, [profileRevision, ready]);
  const currentRequests = requests.filter(request => requestBelongsToSession(request, sessionId, [session?.nativeId, current.current.nativeId, ...subagents.map(agent=>agent.threadId)], true));
  const questionPending = currentRequests.some(request => request.method === 'item/tool/requestUserInput');
  async function respondRequest(request: RpcEvent, result: unknown) {
    const execute = request.method === 'claude/tool/requestApproval' && request.params.toolName === 'ExitPlanMode' && (result as {decision?:string})?.decision === 'accept';
    const mode = planExecutionPermission(executionPermissions.current.claude ?? 'read', 'claude');
    const reply = execute ? { ...(result as Record<string, unknown>), executionPermission: mode } : result;
    try { await call('respond_request', { id: request.id, result: reply }); if (execute) setPermissionMode(mode, 'claude'); resolveRequest(request.id!); }
    catch (e) { report(e); throw e; }
  }
  const newChat = ready && !messages.length && !busy && !messagesLoading && !currentRequests.length;

  const agentName = agents.find(a => a.id === agentId)?.name ?? agentId;
  newSessionRef.current = () => { void newSession(); };

  function showProviderRequired(agent = agentId) {
    if (agent === agentId) { modelRequest.current++; setModels([]); setModelCatalogRevision(''); setModelSource({ providerId: 'unknown', providerName: '', mark: '', available: false }); setModelSourceRevision(profileRevision); setLoadingModels(false); }
    setProviderRequiredAgent(agent); setError(''); setModal('provider');
  }
  function report(e: unknown) { if (isProviderRequired(e)) { showProviderRequired(); return; } const text = e instanceof Error ? e.message : String(e); if (modalRef.current || settingsOpenRef.current) setModalError(text); else setError(text); }
  const showDiff = useCallback((name: string, text: string) => right.open(documentTab({ name, text, diff: true }, sessionId)), [right.open, sessionId]);
  const showPlan = useCallback((name: string, text: string, openFile?: (path: string, line?: number) => void) => right.open(documentTab({ name, text, plan: true, openFile }, sessionId)), [right.open, sessionId]);
  const planDisplay = useMemo(() => ({ openPlan: showPlan, decisionContainer: planDock }), [showPlan, planDock]);
  const refresh = useCallback(async () => {
    const data = await call<Bootstrap>('bootstrap');
    setProjects(data.projects); setSessions(data.sessions); setAgents(data.agents);
    setSidebarState(data.sidebar ?? emptySidebar);
    setProfiles(data.profiles ?? []);
    setBackendRunningConnections(data.runningConnections ?? {});
    setActiveSessionIds(data.activeSessionIds ?? []);
    setOfficialAgents(data.officialAgents ?? []);
    setConnectionOrder(data.connectionOrder ?? {});
    setCodexPath(data.codexPath ?? '');
    setLoadMcp(data.loadMcp ?? false);
    return data;
  }, []);
  const updateSidePendingConnection = useCallback((connection: ProviderConnection | null) => {
    const revision = ++sidePendingRevision.current;
    sidePendingConnectionRef.current = connection;
    if (connection) { setSidePendingConnection(connection); return; }
    // Keep the pending route locked until the parent has the new side task's
    // authoritative usage, even if its workspace event arrives after send IPC.
    void refresh().catch(report).finally(() => { if (revision === sidePendingRevision.current) setSidePendingConnection(null); });
  }, [refresh]);
  const refreshUsage = useCallback(async (id: string) => {
    const revision = usageRevision.current;
    const result=await call<{records:UsageRecord[]}>('get_usage',{sessionId:id});
    if(current.current.sessionId===id && revision===usageRevision.current)setUsage(latestChatUsage(result.records, sessionsRef.current.find(session => session.id === id)));
  }, [setUsage]);
  const refreshChanges = useCallback(async (id: string) => {
    if (!workspaceVisible.current || !id && !current.current.sessionId) return;
    const selectedSession = current.current.sessionId;
    const revision = ++changesRevision.current;
    setChangesLoading(true);
    const currentQuery = () => workspaceVisible.current && current.current.projectId === id && current.current.sessionId === selectedSession && revision === changesRevision.current;
    try { const data = await call<Changes>('workspace_changes', { projectId: id, sessionId: selectedSession || null }); if (currentQuery()) setChanges(data); }
    catch (e) { if (currentQuery()) report(e); }
    finally { if (revision === changesRevision.current) setChangesLoading(false); }
  }, []);
  useEffect(() => {
    let disposed = false; let off: (() => void) | undefined;
    let changeTimer: ReturnType<typeof setTimeout> | undefined;
    void refresh().then(data => {
      if (disposed) return;
      const { session: first, project: p } = restoreWorkspace(data, savedWorkspace);
      if (p) { setProjectId(p.id); current.current.projectId = p.id; }
      if (first) { setSessionId(first.id); setAgentId(first.agent); setModel(first.model ?? ''); draftKey.current = first.id; const selection = draftStore.read(first.id)?.selection; setEffort(selection && selection.connectionId === first.connectionId && selection.model === first.model ? selection.effort ?? '' : ''); setServiceTier(selection && selection.connectionId === first.connectionId && selection.model === first.model ? selection.serviceTier ?? '' : ''); current.current = { sessionId: first.id, projectId: first.projectId, nativeId: first.nativeId }; void loadMessages(first.id).catch(report); }
      else {
        const agent = agentRef.current;
        draftKey.current = `${p?.id ?? ''}:${agent}`;
        const selection = initialModelSelection(agent, data.profiles ?? [], data.officialAgents ?? [], draftStore.read(draftKey.current), savedWorkspace.fresh);
        setDraftConnectionId(selection?.connectionId); setModel(selection?.model ?? ''); setEffort(selection?.effort ?? ''); setServiceTier(selection?.serviceTier ?? '');
      }
      setInput(drafts.current.get(draftKey.current) ?? ''); setAttachments(attachmentDrafts.current.get(draftKey.current) ?? []); setReady(true);
      if (desktop) {
        void recoverRequests(() => call<RpcEvent[]>('pending_requests')).catch(report);
        void call<boolean>('get_ui_recovery').then(recovered => { if (!disposed && recovered) setCommandMessage('页面已恢复，会话和任务已保留。'); }).catch(report);
      }
    }).catch(error => {
      if (!disposed) { report(error); setStartupFailed(true); }
    });
    void subscribe(event => {
      if (disposed) return;
      linkage.observe(event);
      const p = event.params;
      const native = p.threadId ?? p.thread?.id;
      const childStatus=subagentEventStatus(event);
      if(typeof native==='string'&&subagentThreads.current.has(native)&&childStatus) {
        const parent=current.current.sessionId;
        setSubagentStates(old=>({sessionId:parent,statuses:{...(old.sessionId===parent?old.statuses:{}),[native]:childStatus}}));
      }
      if (event.method === 'agent/commands' && native === current.current.nativeId) {
        setNativeCommands(Array.isArray(p.commands) ? p.commands as string[] : []);
        return;
      }
      if (['thread/goal/updated', 'thread/goal/cleared'].includes(event.method) && native === current.current.nativeId) {
        const goal = p.goal as { objective?: string; status?: string; tokensUsed?: number } | undefined;
        const names: Record<string, string> = { active: '执行中', paused: '已暂停', complete: '已完成', blocked: '等待解决阻碍', budgetLimited: '已达到目标预算', usageLimited: '已达到用量限制' };
        if (goal) setCommandMessage(`目标：${goal.objective}\n状态：${names[goal.status ?? ''] ?? goal.status}\n已用 Token：${goal.tokensUsed ?? 0}`);
        else setCommandMessage(previous => previous.startsWith('目标：') ? '目标已清除。' : previous);
        return;
      }
      const owner = p.appSessionId ?? sessionsRef.current.find(s => s.nativeId === native)?.id;
      const ownerSession = sessionsRef.current.find(s => s.id === owner);
      const boundNative = ownerSession?.nativeId
        ?? (owner === current.current.sessionId ? current.current.nativeId : null);
      // One app-server also emits its children's events. The process owner is
      // not permission to replace an already bound primary native thread.
      if (owner && canBindMainThread({ id: owner, agent: ownerSession?.agent ?? (owner === current.current.sessionId ? agentRef.current : ''), nativeId: boundNative }, event, native)) {
        if (current.current.sessionId === owner) current.current.nativeId = native;
        setSessions(old => old.map(s => s.id === owner ? { ...s, nativeId: native } : s));
      }
      const matches = native === current.current.nativeId && (!owner || owner === current.current.sessionId);
      const ownsPrimary = (session: Session) => session.nativeId === native && (!owner || owner === session.id);
      if (matches && event.method === 'thread/tokenUsage/updated') setUsage(p.tokenUsage);
      requestEvent(event);
      if (event.id !== undefined) { setSessions(old => old.map(s => ownsPrimary(s) ? { ...s, status: 'waiting' } : s)); }
      if (event.method === 'serverRequest/resolved') { setSessions(old => old.map(s => ownsPrimary(s) && s.status === 'waiting' ? { ...s, status: 'running' } : s)); }
      if (event.method === 'turn/started') { setSessions(old => old.map(s => ownsPrimary(s) ? { ...s, status: 'running', turnId: p.turn.id } : s)); if(matches)void loadMessages(current.current.sessionId).catch(report); }
      if (matches && isDisplayEvent(event)) {
        enqueueDisplayEvent(event);
      }
      if (event.method === 'error' && matches && p.willRetry !== true) setError(p.error?.message ?? 'Agent 运行失败');
      if (event.method === 'turn/completed') {
        if (matches) { flush(); void loadMessages(current.current.sessionId).catch(report); void refreshUsage(current.current.sessionId).catch(report); void refreshChanges(current.current.projectId); }
        clearRequestTurn(p.turn.id);
        void refresh().catch(report);
      }
      // Edit/Write snapshots are persisted before the tool event is emitted.
      // Read them during the turn, coalescing rapid edits into one IPC request.
      if (matches && event.method === 'item/completed' && p.item?.type === 'claudeToolCall' && (['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'apply_patch', 'ApplyPatch'].includes(p.item.tool) || p.item.changes?.length)) {
        if (changeTimer) clearTimeout(changeTimer);
        const selectedSession = current.current.sessionId;
        changeTimer = setTimeout(() => {
          if (disposed || current.current.sessionId !== selectedSession) return;
          flush(); void loadMessages(selectedSession).catch(report);
        }, 200);
      }
    }, text => setLogs(old => [...old.slice(-199), text]), () => {
      void recoverRequests(() => call<RpcEvent[]>('pending_requests')).catch(report); void inspectRuntime(); flush(); void refresh().then(() => current.current.sessionId ? loadMessages(current.current.sessionId) : undefined).catch(report);
    }, () => { void sidebarUpdateRef.current().catch(report); }).then(cleanup => { if (disposed) cleanup(); else off = cleanup; }).catch(report);
    return () => { disposed = true; off?.(); if (changeTimer) clearTimeout(changeTimer); discardDisplayEvents(); };
  }, [refresh, loadMessages, refreshChanges, refreshUsage, flush, requestEvent, clearRequestTurn, recoverRequests, enqueueDisplayEvent, discardDisplayEvents]);

  useEffect(() => {
    if ((projectId || sessionId) && showContext && !settingsOpen) void refreshChanges(projectId);
    else setChangesLoading(false);
    return () => { changesRevision.current++; };
  }, [projectId, sessionId, showContext, settingsOpen, refreshChanges]);
  useLayoutEffect(() => { applyPreferences(prefs); const query = window.matchMedia('(prefers-color-scheme: dark)'); const update = () => applyPreferences(prefs); query.addEventListener('change', update); return () => query.removeEventListener('change', update); }, [prefs]);
  useEffect(() => {
    if (desktop) void call('update_notification_preferences', { preferences: notificationPreferences(prefs) }).catch(report);
  }, [prefs]);
  useEffect(() => {
    const changed = (event: StorageEvent) => { if (event.key === 'supercode.preferences') { const next = loadPreferences(); if (JSON.stringify(next) !== JSON.stringify(prefsRef.current)) setPrefs(next); } };
    window.addEventListener('storage', changed); return () => window.removeEventListener('storage', changed);
  }, []);
  useEffect(() => {
    if (!desktop) return;
    const update = () => { void call('update_notification_context', { context: { sessionId: current.current.sessionId, settingsOpen: settingsOpenRef.current } }).catch(report); };
    update(); window.addEventListener('focus', update); document.addEventListener('visibilitychange', update);
    return () => { window.removeEventListener('focus', update); document.removeEventListener('visibilitychange', update); };
  }, [ready, sessionId, settingsOpen]);
  useEffect(() => {
    if (!desktop || detached) return;
    let disposed = false; let off: (() => void) | undefined;
    void listen<{ sessionId?: string }>('notification-open', event => { if (!disposed) void notificationOpenRef.current(event.payload.sessionId).catch(report); }).then(cleanup => { if (disposed) cleanup(); else off = cleanup; }).catch(report);
    return () => { disposed = true; off?.(); };
  }, [detached]);
  useEffect(() => {
    if (!desktop) return;
    let disposed = false; let off: (() => void) | undefined;
    void listen<{ sessionId?: string; newChat?: boolean; search?: boolean }>('desktop-navigate', event => { if (!disposed) void desktopNavigateRef.current(event.payload).catch(report); }).then(cleanup => { if (disposed) cleanup(); else off = cleanup; }).catch(report);
    return () => { disposed = true; off?.(); };
  }, []);
  useEffect(() => {
    if (!desktop) return;
    let disposed = false; let off: (() => void) | undefined;
    void listen('desktop-before-exit', () => { if (!disposed) window.dispatchEvent(new Event('beforeunload')); }).then(cleanup => { if (disposed) cleanup(); else off = cleanup; }).catch(report);
    return () => { disposed = true; off?.(); };
  }, []);
  useEffect(() => {
    if (!desktop) return;
    return watchWindowTheme(prefs.theme, report, prefs.themeColors);
  }, [prefs.theme, prefs.themeColors]);
  useEffect(() => {
    if (settingsOpen && settingsTab === 'resources' && desktop) void inspectRuntime();
  }, [settingsOpen, settingsTab]);
  useEffect(() => { setUsage(undefined); if (!desktop || !sessionId) return; let disposed=false; const revision=usageRevision.current; void call<{records:UsageRecord[]}>('get_usage',{sessionId}).then(r=>{if(!disposed && revision===usageRevision.current)setUsage(latestChatUsage(r.records, sessionsRef.current.find(session => session.id === sessionId)));}).catch(report); return ()=>{disposed=true;}; }, [sessionId, setUsage]);
  useEffect(() => { localStorage.setItem('supercode.agent', agentId); }, [agentId]);
  useEffect(() => { if (ready && !detached) { localStorage.setItem('supercode.session', sessionId); localStorage.setItem('supercode.project', projectId); } }, [ready, sessionId, projectId, detached]);
  useDraftPersistence(draftStore, { ready, key: draftKey.current, text: input, attachments, selection: model ? { connectionId, model, effort, ...(serviceTier ? { serviceTier } : {}) } : undefined }, { text: inputRef, attachments: attachmentsRef });
  useEffect(() => { setCommandSelection(0); if (!input.startsWith('/')) setCommandsDismissed(false); }, [input]);
  useEffect(() => { setCommandsDismissed(false); }, [agentId]);
  useEffect(() => { revealScrollItem(document.getElementById('agent-commands'), document.getElementById(`agent-command-${slashIndex}`)); }, [slashIndex, slashOptions.length]);
  useEffect(() => { setModalError(''); }, [modal, settingsOpen, settingsTab]);
  useEffect(() => {
    if (!ready || navigating.current) return;
    setNavigation(old => visit(old, settingsOpen ? { page: 'settings', tab: settingsTab } : { page: 'chat', projectId, sessionId }));
  }, [ready, settingsOpen, settingsTab, projectId, sessionId]);
  useEffect(() => {
    const remember = (event: FocusEvent) => { const target = event.target as HTMLElement; if (!target.closest('.desktop-titlebar')) editTarget.current = target; };
    document.addEventListener('focusin', remember);
    return () => document.removeEventListener('focusin', remember);
  }, []);
  useLayoutEffect(() => {
    if (settingsOpen) document.querySelector<HTMLInputElement>('.settings-search input')?.focus({ preventScroll: true });
    else if (scrollArea.current) { scrollArea.current.scrollTop = settingsScroll.current; historyScrollTop.current = scrollArea.current.scrollTop; }
  }, [settingsOpen]);
  useEffect(() => { localStorage.setItem('supercode.sidebar', String(sidebar)); localStorage.setItem('supercode.context', String(context)); localStorage.setItem('supercode.expandActivity.compact', String(autoExpand)); localStorage.setItem('supercode.collapsedProjects', JSON.stringify([...collapsedProjects])); }, [sidebar, context, autoExpand, collapsedProjects]);
  useLayoutEffect(() => {
    const el = scrollArea.current;
    if (prependScroll.current && el) { el.scrollTop = prependScroll.current.top + el.scrollHeight - prependScroll.current.height; prependScroll.current = null; }
    else if (stickToBottom.current) scrollToLatest(el);
    // Restoring a reading position is not another upward gesture.
    historyScrollTop.current = el?.scrollTop ?? 0;
  }, [messages, currentRequests.length]);
  useLayoutEffect(() => {
    const area = scrollArea.current;
    const content = area?.querySelector('.messages');
    if (!area || !content) return;
    const observer = new ResizeObserver(() => {
      if (!settingsOpenRef.current && stickToBottom.current) { scrollToLatest(area); setShowJump(false); }
    });
    observer.observe(content);
    return () => observer.disconnect();
  }, [ready, messagesLoading, sessionId]);
  useModalFocus(!!modal && modal !== 'project', modalElement, () => setModal(null), textarea, modalWorking);
  useModalFocus(!!selectionDetail, selectionModalElement, () => setSelectionDetail(''), textarea);
  const appearanceBlocked = !!modal || linkageOpen || !!selectionDetail || sidebarDialog || updateDialog;
  const canOpenDrawer = prefs.drawerEnabled && !appearanceBlocked;
  useEffect(() => {
    if (!canOpenDrawer || settingsOpen) closeDrawer();
  }, [canOpenDrawer, settingsOpen, closeDrawer]);
  useEffect(() => {
    function shortcuts(e: KeyboardEvent) {
      if (canOpenDrawer && e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyP' && !e.isComposing) {
        e.preventDefault();
        if (!e.repeat && !document.querySelector('.image-preview-backdrop')) setDrawerTab(tab => tab ? null : 'current');
        return;
      }
      if (drawerTab && (e.key === 'Escape' || e.composedPath().includes(document.getElementById('codex-prism-dock-host')!))) {
        if (e.key === 'Escape') { e.preventDefault(); closeDrawer(); }
        return;
      }
      if (sidebarDialog || updateDialog || selectionDetail || linkageOpen || modalRef.current === 'project') return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setModal('search'); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') { e.preventDefault(); newSessionRef.current(); }
      if ((e.ctrlKey || e.metaKey) && (e.key === ',' || e.code === 'Comma')) { e.preventDefault(); openSettings(); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') { e.preventDefault(); setSidebar(v => !v); }
      if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !modalRef.current) { e.preventDefault(); navigationAction.current(e.key === 'ArrowLeft' ? -1 : 1); }
      if (e.key === 'Escape' && !modalWorking) { if (modalRef.current) setModal(null); else if (settingsOpenRef.current) setSettingsOpen(false); }
    }
    window.addEventListener('keydown', shortcuts); return () => window.removeEventListener('keydown', shortcuts);
  }, [modalWorking, sidebarDialog, updateDialog, selectionDetail, linkageOpen, canOpenDrawer, drawerTab, closeDrawer]);

  function addProject() { setModal('project'); }
  async function createProject(path: string, name: string) {
    const project = await call<Project>('add_project', { path, name: name || undefined });
    await refresh();
    selectProject(project);
  }
  function selectProject(p: Project | undefined, nextAgent = agentId) {
    setSettingsOpen(false);
    const sameProject = current.current.projectId === (p?.id ?? '');
    draftStore.save(draftKey.current, inputRef.current, attachmentsRef.current);
    draftKey.current = `${(p?.id ?? '')}:${nextAgent}`;
    const selection = initialModelSelection(nextAgent, profiles, officialAgents, draftStore.read(draftKey.current));
    setAgentId(nextAgent); setModels([]); setModelCatalogRevision(''); modelRequest.current++;
    setDraftConnectionId(selection?.connectionId); setModel(selection?.model ?? ''); setModelSource(undefined); setUsage(undefined); setEffort(selection?.effort ?? ''); setServiceTier(selection?.serviceTier ?? '');
    setAttachments(attachmentDrafts.current.get(draftKey.current) ?? []); setInput(drafts.current.get(draftKey.current) ?? '');
    flush(); setProjectId((p?.id ?? '')); setSessionId(''); setMessages([]); setChanges(emptyChanges);
    setHasMore(false); setShowJump(false); setMessagesLoading(false); stickToBottom.current = true; changesRevision.current++;
    current.current = { sessionId: '', projectId: (p?.id ?? ''), nativeId: null }; setError(''); setCommandMessage('');
    if (sameProject && context) void refreshChanges((p?.id ?? ''));
  }
  async function selectSession(s: Session) {
    setSettingsOpen(false);
    draftStore.save(draftKey.current, inputRef.current, attachmentsRef.current);
    const selection = draftStore.read(s.id)?.selection; setAttachments(attachmentDrafts.current.get(s.id) ?? []);
    const editingPayload=followupEditor.payloadFor(s.id);setEffort(editingPayload?.effort??(selection && selection.connectionId === s.connectionId && selection.model === s.model ? selection.effort ?? '' : ''));setServiceTier(editingPayload ? editingPayload.serviceTier??'' : selection && selection.connectionId === s.connectionId && selection.model === s.model ? selection.serviceTier??'' : '');if(editingPayload)setPermissionMode(editingPayload.permissionMode as PermissionMode,s.agent);
    setDraftConnectionId(undefined);
    draftKey.current = s.id; setInput(drafts.current.get(s.id) ?? ''); setHasMore(false); setShowJump(false);
    flush(); setSessionId(s.id); setProjectId(s.projectId); setMessages([]); setAgentId(s.agent); setModels([]); setModelCatalogRevision(''); setModelSource(profiles.find(p => p.id === s.connectionId)?.modelSource); setModel(s.model ?? ''); setUsage(undefined); setError(''); setCommandMessage(''); stickToBottom.current = true;
    current.current = { sessionId: s.id, projectId: s.projectId, nativeId: s.nativeId }; setModal(null);
    try { await loadMessages(s.id); } catch (e) { report(e); }
  }
  notificationOpenRef.current = async id => {
    if (!id) { setSettingsTab('notifications'); openSettings(); return; }
    const data = await refresh(); const target = data.sessions.find(s => s.id === id);
    if (target) { setSidebarDialog(false); await selectSession(target); }
    else setCommandMessage('这条通知对应的对话已归档或移除，可在已归档中查找。');
  };
  desktopNavigateRef.current = async request => {
    setSidebarDialog(false); setSettingsOpen(false);
    if (request.sessionId) await notificationOpenRef.current(request.sessionId);
    else if (request.search) setModal('search');
    else if (request.newChat) await newSession();
  };
  async function newSession(target?: Project) {
    if (configuringLock.current) return;
    const freshPendingDraft = !sessionId && sendLocks.current.has(draftKey.current);
    // Repeated clicks keep the same unsent draft, including its model and attachments.
    if (sessionId || projectId !== (target?.id ?? '') || freshPendingDraft) { selectProject(target, agentId); setPermissionMode(compatiblePermission(agentId === prefsRef.current.defaultAgent ? prefsRef.current.defaultPermission : 'ask', agentId), agentId); }
    if (freshPendingDraft) { draftKey.current = `${target?.id ?? ''}:${agentId}:${crypto.randomUUID()}`; setInput(''); setAttachments([]); }
    if (target) setCollapsedProjects(old => { const next = new Set(old); next.delete(target.id); return next; });
    setModal(null); setError('');
    requestAnimationFrame(() => textarea.current?.focus());
  }
  function followupPayload(text:string,taskAttachments=attachments):FollowupPayload { return {text,model:model||null,readOnly,permissionMode,attachments:taskAttachments,effort:effort||null,serviceTier:serviceTier||null}; }
  const respondPlan = useStableCallback(async (message:Message,decision:PlanDecision,feedback:string) => {
    const id=sessionId;
    if (!session || session.agent!=='codex' || configuringLock.current || busy || sendLocks.current.has(id) || followups.rows.length || message.sessionId!==id) throw new Error('请等待当前任务结束后再确认计划。');
    const mode=decision==='execute'?planExecutionPermission(executionPermissions.current.codex ?? permissionMode,'codex'):'read';
    const payload={...followupPayload(planFollowup(decision,feedback),[]),permissionMode:mode,readOnly:mode==='read'};
    const flight=beginSending();flight.track(id);
    try {
      await requireChatConnection('codex',connectionId,id);
      await call('enqueue_followup',{sessionId:id,payload});
      if(current.current.sessionId===id){setPermissionMode(mode,'codex');stickToBottom.current=true;await followups.reload();await loadMessages(id);}
      await refresh();
    } finally { flight.finish(); }
  });
  async function changeFollowup(id:string,action:string,text?:string){try{await call('change_followup',{id,action,text:text??null});await followups.reload();}catch(e){report(e);throw e;}}
  async function steerFollowup(id:string){try{await call('steer_followup',{id,expectedTurnId:session?.turnId});await followups.reload();await refresh();await loadMessages(sessionId);}catch(e){report(e);}}
  async function openSide(row?:Followup,text='') {
    if(sideDraft && right.tabs.some(tab=>tab.kind==='question')){right.select('question');if(row||text)setError('请先关闭当前侧边提问，再打开新的内容。');return;}
    try{if(row)await changeFollowup(row.id,'pause');setSideDraft({key:crypto.randomUUID(),text:row?.payload.text??text,payload:row?.payload,sourceId:row?.id,projectId,agent:agentId,connectionId});right.open({id:'question',kind:'question',title:'侧边提问'});}catch(e){report(e);}
  }
  async function send() {
    if (configuringLock.current || sendLocks.current.has(sessionId || draftKey.current)) return;
    if (pendingAttachments.current) return;
    if (!input.trim() && !attachments.length) return;
    if(followupEditor.busy)return;
    if(followupEditor.editingId){await followupEditor.save(followupPayload(input.trim()||(attachments.some(a=>a.kind==='skill')?'请执行所选技能。':'请查看附件。')));return;}
    const command = parseCommand(input);
    let availableSkills = skillCatalog.skills;
    if (command && desktop && !slashCommands.some(c => c.name === command.command && (!c.agent || c.agent === agentId))) {
      try { availableSkills = (await loadLocalSkills(projectId)).skills; } catch (e) { report(e); return; }
    }
    const commandSkill = command ? commandMatches('/', agentId, nativeCommands, availableSkills).find(c => c.name === command.command)?.skill : undefined;
    if (command && !commandSkill) { await handleCommand(command.command, command.argument); return; }
    if (sending) return;
    if (!desktop) { setError('当前是浏览器界面预览。运行 npm run desktop 后，可以使用真实的本地 Agent。'); return; }
    const taskAttachments = commandSkill && !attachments.some(a => a.path === commandSkill.path) ? [...attachments, { kind: 'skill' as const, name: commandSkill.name, path: commandSkill.path }] : attachments;
    if (taskAttachments.length > 12) { setError('最多添加 12 个附件，请先移除一个附件。'); return; }
    const originalInput = input;
    const pendingLinkage=linkage.configuration;
    const text = commandSkill ? command!.argument || `请执行所选技能 ${commandSkill.name}。` : input.trim() || (attachments.some(a => a.kind === 'skill') ? '请执行所选技能。' : '请查看附件。'); let id = sessionId;
    const originDraft = draftKey.current;
    const queued = busy || followups.rows.some(row => row.sessionId === id);
    const clientMessageId = queued ? undefined : crypto.randomUUID();
    let submitted = false;
    const flight = beginSending();
    if (clientMessageId) {
      pendingUsers.current.add(clientMessageId);
      draftStore.remove(originDraft);
      setInput(''); setAttachments([]); setError(''); stickToBottom.current = true;
      const optimistic: Message = { seq: 0, id: clientMessageId, sessionId: id, role: 'user', text, kind: 'userMessage', data: { attachments: taskAttachments, clientMessageId } };
      pendingMessages.current.set(clientMessageId, optimistic);
      setMessages(old => [...old, optimistic]);
    }
    try {
      await requireChatConnection(agentId, connectionId, id);
      if (!id) {
        const s = await createChatSession({ projectId, model, agent: agentId, connectionId });
        id = s.id; setSessions(old => [s, ...old]);
        if(pendingLinkage)linkage.saveDraft(id,{...pendingLinkage,controller:linkageController});
        if(clientMessageId){const optimistic=pendingMessages.current.get(clientMessageId);if(optimistic)pendingMessages.current.set(clientMessageId,{...optimistic,sessionId:id});}
        if(current.current.projectId===projectId && draftKey.current===originDraft){setSessionId(id);current.current.sessionId=id;draftKey.current=id;setMessages(old => old.map(message => message.id === clientMessageId ? { ...message, sessionId: id } : message));}
      }
      // Persist before sending, including a previous failed configuration save.
      // The selected pair stays attached to the new chat until the save succeeds.
      if(pendingLinkage&&linkage.state.configuration!==pendingLinkage)await linkage.persist(id,{...pendingLinkage,controller:linkageController});
      if (queued) {
        await call('enqueue_followup',{sessionId:id,payload:followupPayload(text,taskAttachments)});
        if(current.current.sessionId===id){setInput('');setAttachments([]);}
        draftStore.remove(originDraft); draftStore.remove(id);
        await followups.reload();await refresh();return;
      }
      flight.track(id); draftStore.remove(originDraft); draftStore.remove(id); setError('');
      const result = await call<Session>('send_chat_message', { sessionId: id, text, model: model || null, readOnly, permissionMode, attachments: taskAttachments, effort: effort || null, serviceTier: serviceTier || null, clientMessageId });
      submitted = true;
      setSessions(old => old.map(s => s.id === id ? result : s));
      if (current.current.sessionId === id) { current.current.nativeId = result.nativeId; setModel(result.model ?? ''); }
      await loadMessages(id); await refresh();
    } catch (e) {
      report(e);
      if (!submitted) {
        if (clientMessageId) { pendingUsers.current.delete(clientMessageId); pendingMessages.current.delete(clientMessageId); setMessages(old => old.filter(message => message.id !== clientMessageId)); }
        if (current.current.sessionId === id && (id || draftKey.current === originDraft)) {
          draftStore.save(id || originDraft, inputRef.current || originalInput, attachmentsRef.current.length ? attachmentsRef.current : taskAttachments);
          setInput(previous => previous || originalInput); setAttachments(previous => previous.length ? previous : taskAttachments);
        } else {
          const key = id || originDraft;
          draftStore.save(key, drafts.current.get(key) || originalInput, attachmentDrafts.current.get(key)?.length ? attachmentDrafts.current.get(key)! : taskAttachments);
        }
      }
      await refresh().catch(report); if (id) await loadMessages(id).catch(report);
    }
    finally { flight.finish(); }
  }
  async function handleCommand(command: string, argument: string, preserveDraft = false) {
    setError(''); setCommandMessage('');
    if (command === '/stop') { if (busy) await stop(); else setCommandMessage('当前会话没有运行中的任务。'); setInput(''); return; }
    const goalControl = agentId === 'codex' && busy && (command === '/goal-status' || (command === '/goal' && ['', 'status', 'pause', 'resume', 'clear'].includes(argument)));
    if (busy && !goalControl && !['/new', '/clear'].includes(command)) { setError('请先停止或完成当前会话的任务，再使用命令。'); return; }
    if (['/new', '/clear'].includes(command)) { setInput(''); await newSession(); return; }
    if (command === '/compact') {
      if (configuringLock.current || sendLocks.current.has(sessionId)) return;
      if (compactBlocked) { setError(compactBlocked); return; }
      const id = sessionId;
      setConfiguring(true); setCompactingId(id);
      try {
        const saved = await call<Session>('compact_session_context', { sessionId: id });
        if (current.current.sessionId === id) {
          current.current.nativeId = saved.nativeId;
          setUsage(undefined);
          if (!preserveDraft && inputRef.current === input) setInput('');
          await loadMessages(id);
        }
      } catch (e) {
        if (current.current.sessionId === id) report(e);
      } finally {
        await refresh().catch(report);
        setConfiguring(false); setCompactingId(null);
      }
      return;
    }
    if (command === '/model') { setSettingsTab('providers'); openSettings(); setInput(''); return; }
    if (command === '/permissions') { document.querySelector<HTMLButtonElement>('[aria-label="权限模式"]')?.click(); setInput(''); return; }
    if (command === '/status') { await inspectRuntime(); setCommandMessage(`${agentName} · ${statusText[session?.status ?? 'idle']} · ${activeProfile?.name ?? (officialAgents.includes(agentId) ? '官方账号' : '本机 CLI 配置')} · ${model || '默认模型'}`); setInput(''); return; }
    if (command === '/help') { setCommandMessage(commandMatches('/', agentId, nativeCommands, skillCatalog.skills).map(c => `${c.name} — ${c.skill ? '技能 · ' : ''}${c.detail}`).join('\n')); setInput(''); return; }
    if ((agentId === 'claude' || ['opencode', 'opencode-v2', 'pi', 'gemini'].includes(agentId) && command !== '/compact' && !slashCommands.some(c => c.name === command && (!c.agent || c.agent === agentId))) && commandMatches('/', agentId, nativeCommands).some(c => c.name === command)) {
      if (!desktop) { setError('原生命令需要在桌面版运行。'); return; }
      const flight = beginSending();
      try {
        await requireChatConnection(agentId, connectionId, sessionId);
        let id = sessionId;
        if (!id) { const s = await createChatSession({ projectId, model, agent: agentId, connectionId }); id = s.id; setSessionId(id); current.current.sessionId = id; }
        flight.track(id);
        await call('send_message', { sessionId: id, text: `${command}${argument ? ` ${argument}` : ''}`, model: model || null, readOnly, permissionMode }); setInput(''); await refresh();
      } catch (e) { report(e); } finally { flight.finish(); }
      return;
    }
    if (!['/goal', '/goal-create', '/goal-status'].includes(command) || agentId !== 'codex') { setError('当前 Agent 不支持此命令。输入 / 查看可用命令。'); return; }
    if (!desktop) { setError('原生命令需要在桌面版运行。'); return; }
    const flight = beginSending();
    try {
      await requireChatConnection(agentId, connectionId, sessionId);
      let id = sessionId;
      if (!id) { const s = await createChatSession({ projectId, model, agent: agentId, connectionId }); id = s.id; setSessionId(id); current.current.sessionId = id; }
      flight.track(id);
      const result = await call<{ text: string; session: Session }>('execute_agent_command', { sessionId: id, command: command.slice(1), argument, permissionMode });
      if (current.current.sessionId === id) {
        current.current.nativeId = result.session.nativeId; setCommandMessage(result.text); if (!preserveDraft) setInput(''); await loadMessages(id);
      }
      await refresh();
    } catch (e) { report(e); } finally { flight.finish(); }
  }
  const connectionUpdateDraft = draftKey.current;
  async function connectionUpdated(_resetAgent?: string, preferMagpie = false) {
    const requestingDraft = connectionUpdateDraft;
    const data = await refresh();
    setConnectionRevision(value => value + 1);
    const defaultFor = (agent: string) => data.profiles.find(p => p.agent === agent && p.current)?.id ?? (data.officialAgents.includes(agent) ? '@official' : '@local');
    const nextDefault = defaultFor(agentId);
    const removedDraft = !!draftConnectionId && !draftConnectionId.startsWith('@') && !data.profiles.some(p => p.agent === agentId && p.id === draftConnectionId);
    const canPreferMagpie = preferMagpie && agentRef.current === agentId && requestedModelChoiceRevision === modelChoiceRevision.current;
    if (canPreferMagpie) {
      try { for (const p of data.profiles) if (p.providerId === 'magpie' && p.source === 'magpie' && p.model) saveModelSelection(p.agent, { connectionId: p.id, model: p.model, effort: '' }); }
      catch { report('模型偏好暂未保存，请检查可用磁盘空间。'); }
    }
    const magpie = canPreferMagpie && !sessionId && !current.current.sessionId && !sending && requestingDraft === draftKey.current ? data.profiles.find(p => p.agent === agentId && p.providerId === 'magpie' && p.source === 'magpie') : undefined;
    if (magpie?.model) {
      modelRequest.current++; setDraftConnectionId(magpie.id); setModels([]); setModelCatalogRevision(''); setModelSource(magpie.modelSource); setModel(magpie.model); setEffort(''); setUsage(undefined);
      setServiceTier(''); rememberModel(magpie.id, magpie.model, '', '');
    } else if (agentRef.current === agentId && requestedModelChoiceRevision === modelChoiceRevision.current && !sessionId && !current.current.sessionId && requestingDraft === draftKey.current && !sending && (removedDraft || nextDefault !== connectionId && (!draftConnectionId || draftConnectionId === '@local' || _resetAgent === agentId && providerRequiredAgent === agentId))) {
      setDraftConnectionId(undefined); draftModels.current.delete(draftKey.current);
      modelRequest.current++; setModels([]); setModelCatalogRevision(''); setModelSource(undefined); setModel(''); setServiceTier('');
    }
    // A blocked side draft has no conversation binding yet. Let an explicitly
    // added default replace its hidden fallback while preserving the saved text.
    setSideDraft(old => {
      if (!old || sidePendingConnectionRef.current) return old;
      const agent = old.agent ?? agentId, next = defaultFor(agent);
      if (next === '@local' || next === old.connectionId || !(old.connectionId === '@local' || _resetAgent === agent && providerRequiredAgent === agent)) return old;
      return { ...old, connectionId: next, payload: old.payload ? { ...old.payload, model: data.profiles.find(p=>p.id===next)?.model ?? null, serviceTier: null } : old.payload };
    });
  }
  function rememberModel(connectionId: string, model: string, effort: string, tier = serviceTier) {
    modelChoiceRevision.current++;
    const selection = { connectionId, model, effort, ...(tier ? { serviceTier: tier } : {}) };
    draftModels.current.set(draftKey.current, selection);
    try { saveModelSelection(agentId, selection); } catch { report('模型偏好暂未保存，请检查可用磁盘空间。'); }
  }
  function chooseEffort(value: string) {
    setEffort(value);
    if (model) rememberModel(connectionId, model, value);
  }
  function chooseServiceTier(value: string) {
    setServiceTier(value);
    if (model) rememberModel(connectionId, model, effort, value);
  }
  async function chooseModel(option: ModelOption) {
    if (busy || configuringLock.current) return;
    if (option.connectionId === connectionId && option.model === model) { if (!sessionId) setDraftConnectionId(connectionId); rememberModel(connectionId, model, effort); return; }
    setConfiguring(true);
    setHandoffTarget(option.source.providerName || option.displayName);
    const changesConnection = option.connectionId !== connectionId;
    try {
      if (!sessionId) {
        if (changesConnection) {
          modelRequest.current++; setDraftConnectionId(option.connectionId); setModels([]); setModelCatalogRevision('');
        } else setDraftConnectionId(connectionId);
        setModel(option.model); setModelSource(option.source); setUsage(undefined);
        setEffort(option.defaultReasoningEffort ?? ''); setServiceTier('');
        rememberModel(option.connectionId, option.model, option.defaultReasoningEffort ?? '', '');
        return;
      }
      const id = sessionId;
      const saved = await call<Session>('switch_session_model', { sessionId: id, connectionId: option.connectionId, model: option.model });
      if (current.current.sessionId === id) {
        current.current.nativeId = saved.nativeId;
        if (changesConnection) {
          modelRequest.current++; setLoadingModels(false); setModels([]); setModelCatalogRevision('');
        }
        setModel(saved.model ?? option.model); setModelSource(option.source); setUsage(undefined);
        setEffort(option.defaultReasoningEffort ?? ''); setServiceTier('');
        rememberModel(option.connectionId, saved.model ?? option.model, option.defaultReasoningEffort ?? '', '');
        await loadMessages(id);
      }
      await refresh();
    } catch (e) { report(e); await refresh(); }
    finally { setConfiguring(false); setHandoffTarget(''); }
  }
  async function loadModels(force = false) {
    if (modelLoadingRevision.current?.revision === profileRevision && modelLoadingRevision.current.request === modelRequest.current) return;
    if (!force && modelCatalogRevision === profileRevision && Date.now() - modelLoadedAt.current < 60_000) return;
    setLoadingModels(true);
    const requestedAgent = agentId;
    const request = ++modelRequest.current;
    modelLoadingRevision.current = { revision: profileRevision, request };
    try {
      const result = await call<ModelCatalog>('list_models', { agent: requestedAgent, sessionId: sessionId || null, connectionId, forceRefresh: true });
      if (request !== modelRequest.current) return;
      const visible = result.data.filter(m => !('hidden' in m) || !m.hidden);
      setModels(visible); setModelCatalogRevision(profileRevision); setModelCatalogWarning(result.warning || ''); modelLoadedAt.current = Date.now();
      setModelSource(result.source); setModelSourceRevision(profileRevision);
      setModel(previous => previous || visible.find(m => m.isDefault)?.model || '');
    } catch (e) { if (request === modelRequest.current) report(e); }
    finally {
      if (modelLoadingRevision.current?.request === request) modelLoadingRevision.current = null;
      if (request === modelRequest.current) setLoadingModels(false);
    }
  }
  async function stop() { setStopping(true); try { await call('interrupt_turn', { sessionId }); } catch (e) { report(e); } finally { setStopping(false); } }
  const showFile = useCallback(async (path: string, line?: number, workspaceSessionId?: string) => {
    const id = workspaceSessionId ? '' : projectId;
    const owner = workspaceSessionId || sessionId;
    const tab = documentTab({ name: path, text: '', line, loading: true }, owner);
    const revision = ++fileReadRevision.current;
    try {
      if (systemDocument(path) && !/\.(txt|md|csv|html?)$/i.test(path)) { await call('open_project_path', { projectId: id, sessionId: owner || null, path, action: 'open' }); return; }
      fileReads.current.set(tab.id, revision);
      right.open(tab);
      const text = await call<string>('read_project_file', { projectId: id, sessionId: owner || null, path });
      if (fileReads.current.get(tab.id) === revision && current.current.sessionId === sessionId && current.current.projectId === projectId) right.update(documentTab({ name: path, text, line }, owner));
    } catch (e) { if (fileReads.current.get(tab.id) === revision && current.current.sessionId === sessionId) { right.update({ ...tab, preview: { name: path, text: '', error: String(e) } }); report(e); } }
    finally { if (fileReads.current.get(tab.id) === revision) fileReads.current.delete(tab.id); }
  }, [projectId, sessionId, right.open, right.update]);
  const openPath = useCallback(async (path: string, action: 'open' | 'reveal') => { await call('open_project_path', { projectId, sessionId: sessionId || null, path, action }); }, [projectId, sessionId]);
  function reviewFile(path: string) { const file = diffFiles(changes.diff).find(f => f.path === path); if (file) showDiff(path, file.diff); else void showFile(path); }
  function selectCommand(index: number) { const command = slashOptions[index]; if (!command) return; if (command.skill) { if (!addSkill(command.skill)) return; setInput(''); } else setInput(`${command.name}${command.arguments ? ' ' : ''}`); setCommandsDismissed(true); textarea.current?.focus(); }
  function switchAgent(value: string) {
    selectProject(project, value);
    setLoadingModels(false);
  }
  async function applyLinkage(configuration:LinkageConfiguration){
    if(busy||configuringLock.current)throw new Error('请先完成或停止当前任务。');
    setConfiguring(true);
    try{
      const controller=configuration.controller;
      if(controller.agentId!==agentId){
        selectProject(project,controller.agentId);
        setDraftConnectionId(controller.connectionId);setModel(controller.modelId);setEffort(controller.effort??'');setServiceTier(controller.serviceTier??'');
        linkage.saveDraft(draftKey.current,configuration);
      }else if(sessionId){
        if(controller.connectionId!==connectionId||controller.modelId!==model){
          await call<Session>('switch_session_model',{sessionId,connectionId:controller.connectionId,model:controller.modelId});
        }
        await linkage.persist(sessionId,configuration);
        setModel(controller.modelId);setEffort(controller.effort??'');setServiceTier(controller.serviceTier??'');
        const updated=await refresh();
        if(current.current.sessionId===sessionId)current.current.nativeId=updated.sessions.find(item=>item.id===sessionId)?.nativeId??null;
        await loadMessages(sessionId);
      }else{
        setDraftConnectionId(controller.connectionId);setModel(controller.modelId);setEffort(controller.effort??'');setServiceTier(controller.serviceTier??'');
        linkage.saveDraft(draftKey.current,configuration);
      }
      setModels([]);setModelCatalogRevision('');setModelSource(undefined);setLinkageOpen(false);
    }catch(error){await refresh().catch(report);throw error;}finally{setConfiguring(false);}
  }
  async function inspectRuntime() { try { setRuntime(await call<RuntimeInfo>('runtime_info')); } catch (e) { report(e); } }
  async function saveCodex() {
    setConfiguring(true);
    try { await call('configure_codex', { path: codexPath.trim() || null, loadMcp }); setModels([]); setModelCatalogRevision(''); await refresh(); await inspectRuntime(); }
    catch (e) { report(e); } finally { setConfiguring(false); }
  }
  async function archive() {
    if (!session || modalWorking) return;
    setModalWorking(true);
    try { await call('archive_session', { sessionId }); await refresh(); selectProject(project); setModal(null); } catch (e) { report(e); } finally { setModalWorking(false); }
  }
  async function saveRename() {
    if (modalWorking || !rename.trim()) return;
    setModalWorking(true); setModalError('');
    try { await call('rename_session', { sessionId, title: rename.trim() }); await refresh(); setModal(null); } catch (e) { report(e); } finally { setModalWorking(false); }
  }
  async function reconcileSidebar() {
    const data = await refresh();
    const active = current.current;
    const next = data.sessions.find(s => s.id === active.sessionId);
    if (next && (next.connectionId !== sessions.find(s => s.id === active.sessionId)?.connectionId || next.model !== sessions.find(s => s.id === active.sessionId)?.model)) { setModel(next.model ?? ''); setServiceTier(''); setModels([]); setModelCatalogRevision(''); setUsage(undefined); await loadMessages(next.id); }
    if (next && (next.projectId !== active.projectId || next.nativeId !== active.nativeId)) {
      current.current = { sessionId: next.id, projectId: next.projectId, nativeId: next.nativeId };
      setProjectId(next.projectId);
      void refreshChanges(next.projectId);
    } else if (active.sessionId && !next || active.projectId && !data.projects.some(p => p.id === active.projectId)) {
      const p = data.projects.find(p => p.id === active.projectId);
      selectProject(p);
    }
    if(next && current.current.sessionId===next.id)await loadMessages(next.id);
  }
  sidebarUpdateRef.current = reconcileSidebar;
  const shownProjects = projects.filter(p => p.name.toLowerCase().includes(search.toLowerCase()) || sessions.some(s => s.projectId === p.id && s.title.toLowerCase().includes(search.toLowerCase())));
  function addSkill(skill: Skill) { if (skill.error) { report(skill.error); return false; } if (attachments.length >= 12 && !attachments.some(a => a.path === skill.path)) { report('最多添加 12 个附件，请先移除一个附件。'); return false; } setAttachments(old => old.some(a => a.path === skill.path) ? old : [...old, { kind: 'skill' as const, name: skill.name, path: skill.path }]); setModal(null); setSettingsOpen(false); requestAnimationFrame(() => textarea.current?.focus()); return true; }

  function openSettings() {
    if (!settingsOpenRef.current) settingsScroll.current = scrollArea.current?.scrollTop ?? 0;
    setModal(null); setSettingsOpen(true);
  }
  async function navigate(direction: -1 | 1) {
    if (navigating.current || modalRef.current || linkageOpen || sidebarDialog) return;
    if (direction === -1 && settingsOpenRef.current) { setSettingsOpen(false); return; }
    let next = travel(navigation, direction);
    while (next !== navigation) {
      const target = next.entries[next.index];
      const exists = target.page === 'settings' || (target.sessionId ? sessions.some(s => s.id === target.sessionId) : !target.projectId || projects.some(p => p.id === target.projectId));
      if (exists) break;
      const further = travel(next, direction); if (further === next) return; next = further;
    }
    if (next === navigation) return;
    const target = next.entries[next.index];
    navigating.current = true;
    try {
      setNavigation(next);
      if (target.page === 'settings') { setSettingsTab(target.tab as typeof settingsTab); openSettings(); }
      else if (target.sessionId && target.sessionId !== sessionId) await selectSession(sessions.find(s => s.id === target.sessionId)!);
      else if (target.projectId !== projectId || target.sessionId !== sessionId) { const p = projects.find(p => p.id === target.projectId); selectProject(p); }
      else setSettingsOpen(false);
    } finally { navigating.current = false; }
  }
  navigationAction.current = direction => { void navigate(direction); };
  async function edit(command: 'undo' | 'redo' | 'cut' | 'copy' | 'paste' | 'selectAll') {
    const target = editTarget.current;
    if (target?.isConnected && target.offsetParent !== null) target.focus({ preventScroll: true });
    try {
      if (command === 'paste') {
        const images = target === textarea.current ? await readClipboardImages().catch(() => []) : [];
        if (images.length) await addAttachments(images);
        else document.execCommand('insertText', false, await navigator.clipboard.readText());
      }
      else document.execCommand(command);
    } catch (e) { report(e); }
  }
  function addAttachments(items: (Attachment | File)[], paths: string[] = []): Promise<void> {
    if (!desktop) return Promise.reject(new Error('请在桌面版中上传或粘贴图片'));
    if (!items.length && !paths.length) return Promise.resolve();
    const origin = draftKey.current;
    drafts.current.set(origin, inputRef.current);
    pendingAttachments.current++; setImportingImages(true);
    const job = attachmentJobs.current.then(async () => {
      const currentAttachments = () => draftKey.current === origin ? attachmentsRef.current : attachmentDrafts.current.get(origin) ?? [];
      if (items.length + paths.length + currentAttachments().length > MAX_ATTACHMENTS) throw new Error('最多添加 12 个附件，请先移除一个附件');
      const entries = paths.length ? [...items, ...await call<Attachment[]>('resolve_attachment_paths', { paths })] : items;
      for (const item of entries) if (item instanceof File) validateImageFile(item);
      const imported: Attachment[] = [];
      for (const item of entries) {
        if (!(item instanceof File) && item.kind !== 'image') { imported.push(item); continue; }
        const remainingBytes = MAX_TOTAL_IMAGE_BYTES - imageBytes(mergeAttachments(currentAttachments(), imported));
        const args = item instanceof File ? { data: await imageBase64(item), name: item.name, remainingBytes } : { path: item.path, name: item.name, remainingBytes };
        imported.push(await call<Attachment>('import_image_attachment', args));
      }
      const next = mergeAttachments(currentAttachments(), imported);
      attachmentDrafts.current.set(origin, next);
      if (draftKey.current === origin) { attachmentsRef.current = next; setAttachments(next); }
      // Imports can finish after the user has switched conversations. Keep them
      // with their original draft, including when the app is closed afterwards.
      draftStore.save(origin, draftKey.current === origin ? inputRef.current : drafts.current.get(origin) ?? '', next);
    }).finally(() => { pendingAttachments.current--; setImportingImages(pendingAttachments.current > 0); });
    attachmentJobs.current = job.catch(() => {});
    return job;
  }
  const composerDrop = useComposerFileDrop(paths => addAttachments([], paths), report, ready && !sending && !followupEditor.busy);
  function pasteImages(event: React.ClipboardEvent<HTMLTextAreaElement>) {
    const images = clipboardImages(event.clipboardData);
    if (!images.length) return;
    event.preventDefault();
    const text = event.clipboardData.getData('text/plain');
    if (text) {
      const start = event.currentTarget.selectionStart; const end = event.currentTarget.selectionEnd;
      setInput(value => value.slice(0, start) + text + value.slice(end));
      requestAnimationFrame(() => textarea.current?.setSelectionRange(start + text.length, start + text.length));
    }
    void addAttachments(images).catch(report);
  }
  const desktopMenus: DesktopMenu[] = [
    { label: '文件', items: [
      { label: '新建聊天', shortcut: 'Ctrl+N', run: () => void newSession(), disabled: !ready },
      { label: '新窗口', run: () => void call('new_workspace_window').catch(report), disabled: !desktop || !ready },
      { label: '添加项目…', run: addProject, disabled: !ready },
      { label: '搜索会话…', shortcut: 'Ctrl+K', run: () => setModal('search') },
      { label: '设置', shortcut: 'Ctrl+,', divider: true, run: () => { setSettingsTab('general'); openSettings(); } },
      { label: '退出', divider: true, run: () => void call('request_app_exit').catch(report), disabled: !desktop },
    ] },
    { label: '编辑', items: [
      { label: '撤销', shortcut: 'Ctrl+Z', run: () => void edit('undo') },
      { label: '重做', shortcut: 'Ctrl+Y', run: () => void edit('redo') },
      { label: '剪切', shortcut: 'Ctrl+X', divider: true, run: () => void edit('cut') },
      { label: '复制', shortcut: 'Ctrl+C', run: () => void edit('copy') },
      { label: '粘贴', shortcut: 'Ctrl+V', run: () => void edit('paste') },
      { label: '全选', shortcut: 'Ctrl+A', divider: true, run: () => void edit('selectAll') },
    ] },
    { label: '视图', items: [
      { label: '显示侧栏', shortcut: 'Ctrl+B', checked: sidebar, run: () => setSidebar(v => !v) },
      { label: '工作空间', checked: context, disabled: settingsOpen, run: () => context ? right.close('workspace') : openWorkspace() },
      { label: '运行日志', checked: logsOpen, disabled: settingsOpen, run: () => setLogsOpen(v => !v) },
      { label: '外观', divider: true, run: () => { setSettingsTab('appearance'); openSettings(); } },
      { label: '资源与进程', run: () => { setSettingsTab('resources'); openSettings(); } },
    ] },
    { label: '帮助', items: [
      { label: '快捷键', run: () => { setSettingsTab('general'); openSettings(); } },
      { label: '关于 SuperCode', run: () => { setSettingsTab('about'); openSettings(); } },
    ] },
  ];

  return <ReplyTranslationContext.Provider value={prefs.autoTranslateReplies}><PlanDisplayContext.Provider value={planDisplay}>
    <div className="desktop-shell" data-prism-palette={prefs.prism?.themeMode === 'dark' || prefs.prism?.themeMode === 'light'} data-glass={prefs.glassEnabled && prefs.prism?.enabled !== false} data-wallpaper={prefs.prism?.enabled === false ? 'plain' : prefs.wallpaperScene} inert={updateDialog}>
      <Suspense fallback={null}>
        <PrismHost prefs={prefs} setPrefs={setPrefs} tab={appearanceBlocked ? null : drawerTab} close={closeDrawer}/>
      </Suspense>
      <DesktopTitleBar openAppearance={prefs.drawerEnabled ? () => setDrawerTab(tab => tab ? null : 'current') : undefined}
        menus={desktopMenus} back={() => void navigate(-1)} forward={() => void navigate(1)} canBack={settingsOpen || navigation.index > 0} canForward={navigation.index < navigation.entries.length - 1} sidebar={sidebar} toggleSidebar={() => setSidebar(v => !v)} blocked={appearanceBlocked} report={report}/>
      <div className="desktop-workarea" data-app-shell-workspace-row=""><ActivityRail settings={settingsOpen} blocked={appearanceBlocked} home={() => setSettingsOpen(false)} create={() => { setSettingsOpen(false); void newSession(); }} search={() => setModal('search')} projects={() => { setSettingsOpen(false); setSidebar(true); }} preferences={() => { setSettingsTab('general'); openSettings(); }}/><div ref={panels.root} className={`app ${settingsOpen ? 'settings-open' : ''} ${sidebar ? '' : 'sidebar-hidden'} ${right.tabs.length ? '' : 'context-hidden'}`}>
    <aside className={`sidebar ${sidebar ? "" : "pane-collapsed"}`} hidden={settingsOpen} aria-hidden={!sidebar} inert={!sidebar || !!modal || linkageOpen || !!selectionDetail || sidebarDialog}>
      {!settingsOpen ? <div {...panels.handle('left')}/> : null}
      <div className="brand"><span>SuperCode</span><button className="icon-button brand-search" aria-label="搜索会话" title="搜索会话 (Ctrl+K)" onClick={() => setModal('search')}><Search size={16}/></button></div>
      <button className="new-chat" title="新建聊天 (Ctrl+N)" onClick={() => void newSession()}><SquarePen size={15} />新聊天</button>
      <Sidebar activeSessionIds={activeSessionIds} projects={projects} sessions={sessions} state={sidebarState} projectId={projectId} sessionId={sessionId} ready={ready} blocked={!!modal || linkageOpen || !!selectionDetail || settingsOpen || updateDialog} collapsed={collapsedProjects} setCollapsed={setCollapsedProjects} selectProject={selectProject} selectSession={selectSession} addProject={() => void addProject()} createSession={newSession} updated={reconcileSidebar} dialogChanged={setSidebarDialog}/>
    </aside>

    <div className="conversation-surface" hidden={settingsOpen}>
    <main data-app-shell-main-surface="" data-app-shell-active-page={!settingsOpen} className={`workspace${newChat ? ' new-chat-page' : ''}`} hidden={settingsOpen} inert={!!modal || linkageOpen || !!selectionDetail || sidebarDialog}>
      {desktop ? <AppUpdateNotice busy={anyBusy} blocked={!ready || !!modal || linkageOpen || sidebarDialog || !!selectionDetail || settingsOpen || rightMenuOpen} dialogChanged={setUpdateDialog} open={() => { setSettingsTab('about'); openSettings(); }}/> : null}
      <header className="workspace-header"><div className="breadcrumbs">{!sidebar ? <button className="icon-button" title="展开侧栏" onClick={() => setSidebar(true)}><PanelLeftOpen size={18} /></button> : null}<Folder size={15} /><strong title={`${project?.name ?? '工作区'} · ${session?.title ?? '新会话'}`}>{session?.title ?? project?.name ?? '新聊天'}</strong>{!desktop ? <span className="preview-badge">界面预览</span> : null}</div><div className="header-actions">
        <button className={`icon-button ${right.active==='browser' ? 'on' : ''}`} aria-label="打开内置浏览器" aria-pressed={right.active==='browser'} title={right.active==='browser' ? '关闭浏览器' : '内置浏览器'} disabled={!desktop || !sessionId} onClick={()=>right.active==='browser' ? closeRight('browser') : openBrowser()}><Globe size={16}/></button>
        <button className={`icon-button ${visibleSideChat ? 'on' : ''}`} aria-label="打开侧边提问" title="侧边提问" aria-pressed={visibleSideChat} onClick={()=>void openSide()}><MessagesSquare size={16}/></button>
        {session ? <button className="icon-button" title="会话设置" onClick={() => { setRename(session.title); setModal('rename'); }}><MoreHorizontal size={18} /></button> : null}
        {linkage.enabled||linkage.state.worker?<button className={`icon-button ${right.active==='linkage'?'on':''}`} aria-label="查看执行 Agent" title="执行 Agent" onClick={()=>right.open({id:'linkage',kind:'linkage',title:'执行 Agent'})}><Link2 size={16}/></button>:null}
        <button className={`icon-button ${logsOpen ? 'on' : ''}`} title="运行日志" onClick={() => setLogsOpen(v => !v)}><Terminal size={16} /></button>
        <button className="icon-button" aria-label={showContext ? '收起工作空间' : '打开工作空间'} aria-pressed={showContext} title={showContext ? '关闭工作空间' : '打开工作空间'} onClick={() => showContext ? right.close('workspace') : openWorkspace()}>{showContext ? <PanelRightClose size={17} /> : <PanelRightOpen size={17} />}</button>
      </div></header>
      <div className="chat-viewport"><div className="chat-scroll" aria-busy={!ready} ref={scrollArea} onClickCapture={e => { if ((e.target as Element).closest('.activity-row, .activity-group-summary, .activity-toggle-more, .turn-process-toggle, .turn-artifacts, .artifact-feedback, .reply-translation')) stickToBottom.current = false; }} onScroll={() => {
        if (settingsOpenRef.current) return;
        const el = scrollArea.current;
        if (!el) return;
        const upward = el.scrollTop < historyScrollTop.current;
        historyScrollTop.current = el.scrollTop;
        stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 100;
        setShowJump(!stickToBottom.current);
        if (upward) loadEarlierMessages();
      }} onWheel={event => {
        if (event.deltaY >= 0 || event.ctrlKey || event.defaultPrevented) return;
        // Let an inner code/output pane consume its own upward scrolling.
        let target = event.target instanceof Element ? event.target : null;
        while (target && target !== scrollArea.current) {
          if (target.scrollTop > 0 && target.scrollHeight > target.clientHeight) return;
          target = target.parentElement;
        }
        loadEarlierMessages();
      }}>
        {!ready ? <div className="startup-loading" role="status"><span className="pending-text">正在加载工作区…</span></div> : messages.length || busy || messagesLoading || currentRequests.length ? <div className="messages" aria-busy={messagesLoading}>{hasMore ? <div className="history-loading" role="status" aria-live="polite">{messagesLoading ? '正在加载更早的消息…' : null}</div> : null}{messagesLoading && !messages.length ? <div className="working-indicator"><span className="pending-text">正在加载会话…</span></div> : null}<Conversation messages={messages} agentName={agentName} autoExpand={autoExpand} showDiff={showDiff} openFile={showFile} openPath={openPath} projectId={projectId} sessionId={sessionId} sessionStatus={sending && !isActive(session?.status) ? 'starting' : session?.status} pendingLabel={sending && !isActive(session?.status) ? '正在发送…' : undefined} activeTurnId={session?.turnId} openSubagent={openSubagent} onPlanAction={agentId==='codex' && !busy && !configuring && !followups.rows.length ? respondPlan : undefined} />{handoffTarget ? <div className="working-indicator" role="status"><span className="pending-text">{handoffTarget === '@compact' ? '正在压缩上下文…' : `正在切换到 ${handoffTarget}…`}</span></div> : null}{currentRequests.filter(request => request.method !== 'item/tool/requestUserInput').map(request => <Suspense key={String(request.id)} fallback={<div className="working-indicator">正在加载确认请求…</div>}><RequestCard request={request} respond={result => respondRequest(request, result)} openFile={showFile} messages={messages} /></Suspense>)}</div>
          : <NewChat project={project} projects={projects} selectProject={selectProject} addProject={() => void addProject()}/>}
      </div>
      {logsOpen ? <section className="logs-panel"><div><span title="自动保存到文件，保留 30 天"><Terminal size={14} />运行日志 · 保留 30 天</span><button className="quiet-button" disabled={!desktop} onClick={() => void openRuntimeLogFolder().catch(report)}>打开文件夹</button><button className="quiet-button" disabled={!desktop || exportingLogs} onClick={() => void exportLogs()}>{exportingLogs ? '正在导出…' : '导出诊断日志'}</button><button className="quiet-button" title="仅清空当前显示，保留日志文件" onClick={() => setLogs([])}>清空显示</button><button className="icon-button" title="关闭日志" onClick={() => setLogsOpen(false)}><X size={15} /></button></div><pre>{logs.length ? logs.join('\n') : '日志已自动保存到文件。可打开文件夹查看，或导出最近 30 天的诊断日志。'}</pre></section> : null}
      {showJump ? <JumpToLatest onClick={() => { stickToBottom.current = true; setShowJump(false); scrollToLatest(scrollArea.current, !prefs.animations || window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'); }} /> : null}
      </div>
      <div className={`composer-area${questionPending ? ' has-question' : ''}`}>{draftStore.persistenceError ? <div className="error-banner draft-persistence-error" role="alert"><span>{draftStore.persistenceError}</span><button type="button" className="quiet-button" onClick={draftStore.retryPersistence}>重试保存</button></div> : null}{error ? <ChatErrorBanner error={error} dismiss={() => setError('')}/> : null}
        {commandMessage ? <div className="command-feedback" role="status"><pre>{commandMessage}</pre><button className="icon-button" title="关闭命令结果" onClick={() => setCommandMessage('')}><X size={14} /></button></div> : null}
        {questionPending ? <Suspense fallback={<div className="working-indicator">正在加载提问…</div>}><QuestionDock requests={currentRequests} respond={respondRequest} /></Suspense> : null}
        <div className="plan-decision-dock" ref={setPlanDock}/>
        {busy && session?.turnId && messages.some(message => message.kind === 'turnDiff') ? <Suspense fallback={null}><TurnChangesDock key={sessionId} messages={messages} activeTurnId={session.turnId} showDiff={showDiff}/></Suspense> : null}
        {prefs.petEnabled && prefs.prism?.enabled !== false && <div className="composer-pet" aria-hidden="true"/>}
        <FollowupQueue rows={followups.rows.filter(row=>row.sessionId===sessionId)} agent={agentId} turnId={session?.turnId} steeringMode={followups.steeringMode} change={changeFollowup} steer={steerFollowup} openSide={row=>void openSide(row)} edit={followupEditor.begin} editingId={followupEditor.editingId}/>
        <form data-composer-surface-variant="main" data-composer-placement={newChat ? 'home' : 'thread'}
          data-prism-session={sessionId} data-turn-status={busy ? 'running' : session?.status} data-approval-pending={currentRequests.length > 0 || session?.status === 'waiting'}
          ref={composerDrop} className={`composer ${busy ? 'busy' : ''}`} onSubmit={e => { e.preventDefault(); void send(); }}>
          {followupEditor.editingId?<div className="composer-editing"><span>编辑排队消息</span><button type="button" disabled={followupEditor.busy} onClick={()=>void followupEditor.cancel()}>取消编辑</button></div>:null}
          {slashOptions.length || composerFocused && skillQuery && !commandsDismissed && (skillsLoading || skillsError) ? <div className="slash-menu" id="agent-commands" role="listbox" aria-label="命令与技能" aria-busy={skillsLoading}>{slashOptions.map((c, index) => <button id={`agent-command-${index}`} className={index === slashIndex ? 'selected' : ''} type="button" role="option" aria-selected={index === slashIndex} key={c.name} onMouseDown={e => e.preventDefault()} onClick={() => selectCommand(index)}><span className="slash-option-name">{c.skill ? <Sparkles size={14}/> : <Terminal size={14}/>}<code>{c.name}</code></span><span className="slash-option-detail" title={c.detail}>{c.detail}{c.skill ? <small>{skillSource(c.skill)}</small> : null}</span>{c.skill ? <small className="slash-option-kind">技能</small> : null}</button>)}{skillsLoading ? <div className="slash-menu-status" role="status">读取技能…</div> : skillsError ? <div className="slash-menu-status error-text" role="alert">{skillsError}</div> : null}</div> : null}
          <AttachmentStrip attachments={attachments} loading={importingImages} remove={path => setAttachments(old => old.filter(a => a.path !== path))} />
          <div className="composer-input"><ComposerSkills attachments={attachments} remove={path => { setAttachments(old => old.filter(a => a.path !== path)); requestAnimationFrame(() => textarea.current?.focus()); }} /><ComposerTextarea ref={textarea} minHeight={questionPending ? 28 : 48} disabled={!ready||followupEditor.busy} onFocus={() => { setComposerFocused(true); setCommandsDismissed(false); void preloadMarkdown().catch(() => {}); }} onBlur={() => { setComposerFocused(false); setCommandsDismissed(true); }} value={input} onPaste={pasteImages} onChange={e => { setInput(e.target.value); setCommandsDismissed(false); setCommandSelection(0); }} aria-controls={slashOptions.length ? "agent-commands" : undefined} aria-expanded={!!slashOptions.length} aria-autocomplete="list" aria-activedescendant={slashOptions.length ? `agent-command-${slashIndex}` : undefined} placeholder={questionPending ? '随心输入' : planning ? '描述你的任务以生成计划…' : attachments.some(a => a.kind === 'skill') ? '' : project ? '随心输入，输入 / 查看命令与技能' : '描述你的想法，或先选择一个项目…'} aria-label="消息" rows={questionPending ? 1 : 2} onKeyDown={e => { if (e.nativeEvent.isComposing) return; if (e.key === 'Backspace' && !e.repeat && !e.ctrlKey && !e.altKey && !e.metaKey && e.currentTarget.selectionStart === 0 && e.currentTarget.selectionEnd === 0) { const lastSkill = attachments.filter(a => a.kind === 'skill').at(-1); if (lastSkill) { e.preventDefault(); setAttachments(old => old.filter(a => a.path !== lastSkill.path)); return; } } if (slashOptions.length && ['ArrowDown','ArrowUp'].includes(e.key)) { e.preventDefault(); setCommandSelection(commandIndex(e.key, slashIndex, slashOptions.length)); } else if (slashOptions.length && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setCommandsDismissed(true); } else if (slashOptions.length && (e.key === 'Tab' || e.key === 'Enter' && !e.shiftKey)) { e.preventDefault(); selectCommand(slashIndex); } else if (skillsLoading && skillQuery && e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); } else if (e.key === 'Enter' && (prefs.enterSend || e.ctrlKey || e.metaKey) && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }} /></div>
          <div className="composer-toolbar"><div className="composer-options">
            <AddMenu key={`${projectId}:${agentId}`} projectId={projectId} agent={agentId} permissionMode={permissionMode} attachments={attachments}
              addAttachments={addAttachments} busy={!ready || sending || importingImages} modeBusy={busy || configuring} project={() => void addProject()}
              onSkill={addSkill} onPlan={enabled => { setPermissionMode(enabled ? 'read' : executionPermissions.current[agentId] ?? 'ask'); requestAnimationFrame(() => textarea.current?.focus()); }}
              onGoal={objective => void handleCommand('/goal-create', objective, true)} />
            <PermissionMenu value={permissionMode} agent={agentId} busy={busy} onChange={mode => {setPermissionMode(mode);}} />
            <button type="button" className={`composer-chip linkage-entry${linkage.enabled?' enabled':''}`} aria-label="联动设置" aria-haspopup="dialog" aria-expanded={linkageOpen} title={linkage.error||'Agent 联动'} onClick={()=>setLinkageOpen(true)}><Link2 size={14}/><span>{linkage.enabled?'联动中':'联动'}</span></button>
          </div><div className="composer-right">
            <AgentMenu value={agentId} agents={agents} busy={configuring} choose={switchAgent}/>
            <ModelMenu selectionScope={draftKey.current} codexRevision={agents.find(agent => agent.id === 'codex')?.path ?? ''} value={model} models={modelSourceRevision === profileRevision ? models : []} catalogLoaded={modelCatalogRevision === profileRevision} catalogWarning={modelCatalogRevision === profileRevision ? modelCatalogWarning : ''} profiles={profiles} activeProfile={activeProfile} connectionId={connectionId} order={connectionOrder} source={currentModelSource} busy={busy || configuring} loading={loadingModels} agent={agentId} choose={chooseModel} reload={force => void loadModels(force)} manage={() => {setProviderSettingsAgent(agentId);setSettingsTab('providers');openSettings();}} effort={effort} setEffort={chooseEffort} serviceTier={serviceTier} setServiceTier={chooseServiceTier} hasConversation={!!session?.nativeId} />
            <button className={`send-button${stopMode ? ' stop-button' : ''}`} type={stopMode ? 'button' : 'submit'} disabled={stopMode ? !session?.turnId && !linkage.state.active || stopping : configuring || !hasDraft || sending || importingImages || followupEditor.busy} onClick={stopMode ? event=>{event.preventDefault();void stop();} : undefined} aria-label={stopMode ? '停止生成' : followupEditor.editingId ? '发送修改' : busy && hasDraft ? '加入队列' : '发送消息'} title={stopMode ? '停止生成' : followupEditor.editingId ? '发送修改，保留原来的顺序' : busy && hasDraft ? '加入队列，当前任务完成后发送' : '发送消息'}>{stopMode ? <Square size={14} fill="currentColor" /> : <ArrowUp size={18} />}</button></div></div>
        </form><div className="composer-footnote"><span /><div>{showPlatformQuota ? <PlatformUsageIndicator key={`${agentId}:${connectionId}`} agent={agentId} connectionId={agentId === 'codex' && connectionId === '@local' ? '@official' : connectionId} revision={quotaRevision} source={quotaSource} openStats={() => {setSettingsTab('quota');openSettings();}} /> : null}
          <div className="context-tools">
            <UsageIndicator key={`${sessionId}:${agentId}:${connectionId}:${model}`} usage={usage} contextWindow={contextFallbackWindow} />
            <ContextCompaction key={sessionId} usage={usage} contextWindow={contextFallbackWindow} running={compacting}
              unavailable={compactBlocked} compact={() => void handleCommand('/compact', '', true)} />
          </div>
          <span>{prefs.enterSend ? 'Enter 发送' : 'Ctrl Enter 发送'} · Shift Enter 换行</span></div></div>
      </div>
    </main>
    </div>

    <SelectionActions key={sessionId} area={scrollArea} add={text=>{setInput(old=>[old,text.split('\n').map(line=>`> ${line}`).join('\n')].filter(Boolean).join('\n\n'));requestAnimationFrame(()=>textarea.current?.focus());}} details={setSelectionDetail} ask={text=>void openSide(undefined,`关于下面这段内容：\n\n${text}\n\n请帮我进一步解释。`)}/>
    {selectionDetail?<div className="modal-backdrop" onClick={()=>setSelectionDetail('')}><section className="modal" ref={selectionModalElement} tabIndex={-1} role="dialog" aria-modal="true" aria-label="选中内容" onClick={e=>e.stopPropagation()}><div className="modal-header"><h2>选中内容</h2><button className="icon-button" aria-label="关闭选中内容" onClick={()=>setSelectionDetail('')}><X size={16}/></button></div><pre className="selection-detail">{selectionDetail}</pre><CopyButton text={selectionDetail} label="复制选中内容"/></section></div>:null}
    <RightPane tabs={right.tabs} active={right.active} select={right.select} close={closeRight} closeAll={closeRightAll} expanded={workspaceExpanded} expand={()=>setWorkspaceExpanded(value=>!value)} openWorkspace={openWorkspace} openBrowser={openBrowser} openQuestion={()=>void openSide()} browserEnabled={desktop && !!sessionId} hidden={settingsOpen || !right.tabs.length} blocked={!!modal || linkageOpen || !!selectionDetail || sidebarDialog || updateDialog} onMenuVisibility={setRightMenuOpen} resizeHandle={<div {...panels.handle('right')}/> }>
      {context ? <section className="context-panel workspace-panel" aria-label="工作空间" aria-hidden={!showContext} hidden={!showContext} inert={!showContext}>
        <Suspense fallback={<div className="workspace-loading">正在打开工作空间…</div>}><WorkspacePanel embedded active={showContext && !settingsOpen} projectId={projectId} sessionId={sessionId} workspacePath={workspacePath} workspaceName={project?.name ?? session?.title} changes={changes} loading={changesLoading} preview={null} expanded={workspaceExpanded} refresh={() => void refreshChanges(projectId)} close={()=>right.close('workspace')} expand={() => setWorkspaceExpanded(value => !value)} closePreview={()=>{}} openFile={path => void showFile(path)} reviewFile={reviewFile} showDiff={showDiff} reveal={() => void openPath('.', 'reveal').catch(report)}/></Suspense>
      </section> : null}
      {right.tabs.filter(tab=>tab.kind==='document' && tab.preview && tab.id===right.active && !settingsOpen).map(tab=><Suspense key={tab.id} fallback={<section hidden={right.active!==tab.id} className="workspace-loading">正在打开文档…</section>}><DocumentPanel preview={tab.preview!} hidden={right.active!==tab.id} openFile={showFile}/></Suspense>)}
      {showBrowser ? <Suspense fallback={<aside className="browser-panel" hidden={right.active!=='browser'}>正在打开浏览器…</aside>}><BrowserPanel embedded key={sessionId} sessionId={sessionId} visible={right.active==='browser' && !drawerTab && !settingsOpen && !modal && !sidebarDialog && !selectionDetail && !rightMenuOpen && !updateDialog} close={()=>right.close('browser')} expanded={workspaceExpanded} expand={()=>setWorkspaceExpanded(value=>!value)}/></Suspense> : null}
      {sideDraft && right.tabs.some(tab=>tab.kind==='question') ? <Suspense fallback={<aside className="side-chat" hidden={!visibleSideChat}>正在打开侧边聊天…</aside>}><SideChat codexRevision={agents.find(agent => agent.id === 'codex')?.path ?? ''} pendingConnectionChanged={updateSidePendingConnection} embedded hidden={!visibleSideChat} key={sideDraft.key} draft={sideDraft} projectId={sideDraft.projectId??projectId} agent={sideDraft.agent??agentId} connectionId={sideDraft.connectionId??connectionId} defaults={followupPayload('')} profiles={profiles} enterSend={prefs.enterSend} manageProviders={(agent,draft)=>{setSideDraft(draft);setProviderSettingsAgent(agent);setSettingsTab('providers');openSettings();}} close={()=>closeRight('question')} opened={()=>void refresh()} openFile={showFile} showDiff={showDiff} providerRequired={(agent,draft)=>{setSideDraft(draft);showProviderRequired(agent);}}/></Suspense> : null}
      {showSubagents ? <Suspense fallback={<aside className="subagent-panel" hidden={!visibleSubagents}><span className="pending-text">正在打开子智能体...</span></aside>}><SubagentPanel embedded hidden={!visibleSubagents} agents={subagents} onStatus={updateSubagentStatus} selected={subagentSelection?.key??null} select={key=>setSubagentSelection({sessionId,key})} close={closeSubagents} sessionId={sessionId} projectId={projectId} openFile={showFile} showDiff={showDiff} openPath={openPath} expanded={workspaceExpanded} expand={()=>setWorkspaceExpanded(value=>!value)}/></Suspense> : null}
      {right.tabs.some(tab=>tab.kind==='linkage')?<Suspense fallback={<div className="workspace-loading">正在读取执行记录…</div>}><LinkagePanel state={linkage.state} hidden={right.active!=='linkage'} projectId={projectId} openFile={showFile} showDiff={showDiff} openPath={openPath}/></Suspense>:null}
    </RightPane>
    {linkageOpen?<Suspense fallback={<div className="working-indicator">正在打开联动设置…</div>}><LinkageDialog value={linkageValue} catalogs={availableLinkageCatalogs} disabled={busy} onClose={()=>setLinkageOpen(false)} onApply={applyLinkage} manage={agent=>{setLinkageOpen(false);setProviderSettingsAgent(agent);setSettingsTab('providers');openSettings();}}/></Suspense>:null}

    {settingsOpen ? <SettingsPage tab={settingsTab} select={setSettingsTab} blocked={appearanceBlocked}>
      {modalError ? <div className="error-banner modal-error" role="alert"><span>{modalError}</span><button className="icon-button" aria-label="关闭错误提示" onClick={() => setModalError('')}><X size={14} /></button></div> : null}
      {settingsTab === 'agents' ? <Suspense fallback={<SettingsLoading/>}><AgentSettings agents={agents} busy={anyBusy || configuring} loadMcp={loadMcp} setLoadMcp={setLoadMcp} saveMcp={saveCodex}/></Suspense> : null}
      {settingsTab === 'providers' ? <Suspense fallback={<SettingsLoading/>}><ProviderSettings profiles={profiles} officialAgents={officialAgents} order={connectionOrder} runningConnections={runningConnections} updated={connectionUpdated} initialAgent={providerSettingsAgent} /></Suspense> : null}
      {settingsTab === 'general' ? <GeneralSettings prefs={prefs} setPrefs={setPrefs} busy={anyBusy} autoExpand={autoExpand} setAutoExpand={setAutoExpand} agents={agents} /> : null}
      {settingsTab === 'usage' ? <Suspense fallback={<SettingsLoading/>}><UsagePanel /></Suspense> : null}
      {settingsTab === 'quota' ? <Suspense fallback={<SettingsLoading/>}><QuotaPanel profiles={profiles} officialAgents={officialAgents} /></Suspense> : null}
      {settingsTab === 'about' ? <div className="about-settings"><div className="settings-page-heading"><h2>关于</h2></div><div className="about-app"><img className="app-brand-icon" src="/app-icon.png" alt="SuperCode 图标" width={56} height={56} /><div><strong>SuperCode</strong><span>当前版本 {appVersion}</span></div></div><AppUpdateSettings busy={anyBusy}/><Suspense fallback={null}><OpenSourceNotices/></Suspense></div> : null}
      {['appearance','personalization','notifications','skills','plugins','automation'].includes(settingsTab) ? <Suspense fallback={<SettingsLoading/>}><ClientSettings key={settingsTab} tab={settingsTab as ClientTab} prefs={prefs} setPrefs={setPrefs} projectId={projectId} busy={anyBusy} addSkill={addSkill} /></Suspense> : null}
{settingsTab === 'resources' ? <><div className="settings-page-heading"><h2>资源</h2><button className="icon-button" title="刷新内存" onClick={() => void inspectRuntime()}><RefreshCw size={14} /></button></div><div className="settings-section">{runtime && desktop ? <><div className="memory-grid"><div><span>应用与 WebView</span><strong>{(runtime.shellBytes / 1024 / 1024).toFixed(0)}<small> MiB</small></strong></div><div><span>Agent 与工具</span><strong>{(runtime.agentBytes / 1024 / 1024).toFixed(0)}<small> MiB</small></strong></div></div><p className="muted">{runtime.running ? 'Agent 运行中' : 'Agent 未运行'}</p></> : <p className="muted">{desktop ? '正在读取内存…' : '桌面版可查看内存'}</p>}<dl className="resource-info">{runtime && desktop ? <div><dt>空闲释放</dt><dd>{runtime.idleReleaseSeconds % 60 === 0 ? `${runtime.idleReleaseSeconds / 60} 分钟` : `${runtime.idleReleaseSeconds} 秒`}</dd></div> : null}<div><dt>会话保存</dt><dd>本机</dd></div></dl>{desktop ? <button className="quiet-button" disabled={anyBusy} onClick={() => { void call('release_runtime').then(inspectRuntime).catch(report); }}>释放空闲进程</button> : null}</div></> : null}
    </SettingsPage> : null}

    {modal === 'project' ? <ProjectCreateDialog close={() => setModal(null)} create={createProject} fallback={textarea}/> : modal ? <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget && !modalWorking) setModal(null); }}><section className="modal" ref={modalElement} tabIndex={-1} role="dialog" aria-modal="true" aria-label={modal === 'search' ? '搜索会话' : modal === 'rename' ? '会话设置' : '添加模型供应商'}><div className="modal-header"><h2>{modal === 'search' ? '搜索会话' : modal === 'rename' ? '会话设置' : '添加模型供应商'}</h2><button className="icon-button" title="关闭" disabled={modalWorking} onClick={() => setModal(null)}><X size={18}/></button></div>
      {modal === 'provider' ? <><p>{agents.find(a=>a.id===providerRequiredAgent)?.name ?? (({claude:'Claude Code',codex:'Codex',opencode:'OpenCode 1','opencode-v2':'OpenCode 2',pi:'Pi',gemini:'Antigravity CLI'} as Record<string,string>)[providerRequiredAgent] ?? providerRequiredAgent)} 当前对话没有可用的连接。请先添加模型供应商，再发送消息。</p><div className="modal-actions"><button type="button" className="quiet-button" onClick={()=>setModal(null)}>取消</button><button type="button" className="primary-button" onClick={()=>{setProviderSettingsAgent(providerRequiredAgent);setSettingsTab('providers');openSettings();}}>去添加</button></div></> : null}
      {modalError ? <div className="error-banner modal-error" role="alert">{modalError}</div> : null}
      {modal === 'search' ? <><SearchField className="search-field" value={search} onValueChange={setSearch} placeholder="搜索项目或会话…" aria-label="搜索项目或会话"/><div className="search-results">{shownProjects.map(p => <div key={p.id}><button onClick={() => { selectProject(p); setModal(null); }}><Folder size={16} /><strong>{p.name}</strong></button>{sessions.filter(s => s.projectId === p.id && s.title.toLowerCase().includes(search.toLowerCase())).map(s => <button key={s.id} onClick={() => void selectSession(s)}><MessageSquare size={15} /><span>{s.title}</span></button>)}</div>)}{sessions.filter(s => !s.projectId && s.title.toLowerCase().includes(search.toLowerCase())).map(s => <button key={s.id} onClick={() => void selectSession(s)}><MessageSquare size={15}/><span>{s.title}</span></button>)}{!shownProjects.length && !sessions.some(s => !s.projectId && s.title.toLowerCase().includes(search.toLowerCase())) ? <p className="muted">没有找到匹配的会话。</p> : null}</div></> : null}
      {modal === 'rename' ? <><form onSubmit={e => { e.preventDefault(); void saveRename(); }}><label htmlFor="rename">会话名称</label><input id="rename" value={rename} onChange={e => setRename(e.target.value)} maxLength={100} /><div className="modal-actions"><button type="button" className="quiet-button" disabled={busy || modalWorking} onClick={() => void archive()}>归档会话</button><button className="primary-button" disabled={!rename.trim() || modalWorking}>{modalWorking ? '保存中…' : '保存'}</button></div></form></> : null}
    </section></div> : null}
  </div></div></div></PlanDisplayContext.Provider></ReplyTranslationContext.Provider>;
}
