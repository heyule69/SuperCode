//! Native Claude CLI, bidirectional JSONL. No shell or resident Node bridge.
use crate::{process, protocol, runtime, storage::Session, AppState};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet},
    path::Path,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc,
    },
};
use tauri::{AppHandle, Manager};
use tokio::{
    io::{AsyncWriteExt, BufReader},
    process::{Child, ChildStdin},
    sync::{oneshot, Mutex, Notify},
};

#[derive(Default)]
pub struct Runtime {
    pub client: Mutex<Option<Arc<Turn>>>,
    sessions: crate::session_runtimes::Sessions<Runtime>,
}
pub struct Turn {
    input: Mutex<ChildStdin>,
    child: Mutex<Child>,
    _job: process::JobGuard,
    pub requests: Mutex<HashMap<String, Value>>,
    pub pid: u32,
    session: String,
    native: String,
    turn: std::sync::Mutex<String>,
    signature: std::sync::Mutex<String>,
    pub active: AtomicBool,
    alive: AtomicBool,
    last_used: AtomicU64,
    controls: Mutex<HashMap<String, oneshot::Sender<Value>>>,
    inputs: std::sync::Mutex<InputState>,
    stopped: AtomicBool,
    finished: Notify,
    _bridge: Option<crate::bridge::Bridge>,
}

#[derive(Default)]
struct InputState {
    awaiting_primary: Option<String>,
    pending: HashSet<String>,
    cancel_queued: bool,
    usage: [u64; 5],
    cost_baseline: Option<f64>,
    turn_cost: Option<f64>,
}
impl InputState {
    fn consume(&mut self, message: &Value) -> Vec<String> {
        let ids = message["user_message_uuids"]
            .as_array()
            .map(|a| a.iter().filter_map(Value::as_str).collect::<Vec<_>>())
            .unwrap_or_default();
        let single = if message["type"] == "user" {
            message["uuid"].as_str()
        } else {
            message["user_message_uuid"].as_str()
        };
        if message["parent_tool_use_id"].is_null()
            && matches!(message["type"].as_str(), Some("user" | "result"))
            && self.awaiting_primary.as_deref().is_some_and(|primary| {
                ids.iter().copied().chain(single).any(|id| id == primary)
            })
        {
            self.awaiting_primary = None;
        }
        ids.into_iter()
            .chain(single)
            .filter(|id| self.pending.remove(*id))
            .map(str::to_owned)
            .collect()
    }
    fn prompt(&mut self, native: &str, content: Vec<Value>) -> Value {
        self.next_turn();
        let id = uuid::Uuid::new_v4().to_string();
        self.awaiting_primary = Some(id.clone());
        let content = crate::client_features::progress_context(content);
        json!({"type":"user","uuid":id,"session_id":native,"parent_tool_use_id":null,"message":{"role":"user","content":content}})
    }
    fn accepts_output(&self, message: &Value) -> bool {
        // --resume can replay a prior result before stdin's new prompt is
        // acknowledged. That result (and its text/usage) is not this UI turn.
        self.awaiting_primary.is_none() || !matches!(message["type"].as_str(),
            Some("assistant" | "stream_event" | "result" | "user" | "tool_progress"))
            && !(message["type"] == "system" && matches!(message["subtype"].as_str(),
                Some("task_started" | "task_progress" | "task_updated" | "task_notification" | "compact_boundary")))
    }
    fn has_unaccepted(&self) -> bool {
        self.awaiting_primary.is_some() || !self.pending.is_empty()
    }
    fn usage(&mut self, message: &Value) -> Value {
        let u = &message["usage"];
        let current = [
            crate::usage_tokens::count(&u["input_tokens"]).unwrap_or(0),
            crate::usage_tokens::count(&u["cache_read_input_tokens"]).unwrap_or(0),
            crate::usage_tokens::count(&u["cache_creation_input_tokens"]).unwrap_or(0),
            crate::usage_tokens::count(&u["output_tokens"]).unwrap_or(0),
            crate::usage_tokens::count(&u["output_tokens_details"]["thinking_tokens"]).unwrap_or(0),
        ];
        for (total, next) in self.usage.iter_mut().zip(current) {
            *total = total.saturating_add(next);
        }
        if let Some(cost) = message["total_cost_usd"]
            .as_f64()
            .filter(|v| v.is_finite() && *v >= 0.0)
        {
            if let Some(base) = self.cost_baseline {
                self.turn_cost = Some(self.turn_cost.unwrap_or(0.0) + (cost - base).max(0.0));
            }
            self.cost_baseline = Some(cost);
        }
        let [input, cached, write, output, reasoning] = self.usage;
        let input = input.saturating_add(cached).saturating_add(write);
        json!({"total":{"inputTokens":input,"cachedInputTokens":cached,"cacheWriteInputTokens":write,"outputTokens":output,"reasoningOutputTokens":reasoning,"totalTokens":input.saturating_add(output)},"costUsd":self.turn_cost})
    }
    fn next_turn(&mut self) {
        self.usage = [0; 5];
        self.turn_cost = None;
    }
}

fn publish(app: &AppHandle, event: Value) {
    runtime::publish_event(app, event);
}

fn is_main_result(message: &Value) -> bool {
    message["type"] == "result" && message["parent_tool_use_id"].is_null()
}

/// Native idle includes intervals while a Monitor waits for its next event or
/// a foreground command continues after being yielded into the background.
enum BackgroundTool { Monitor, ForegroundShell }

#[derive(Default)]
struct RunCompletion {
    state: Option<String>,
    result_received: bool,
    background_tools: HashMap<String, BackgroundTool>,
    background_tasks: HashMap<String, bool>,
}
impl RunCompletion {
    fn observe_background(&mut self, message: &Value) {
        if !message["parent_tool_use_id"].is_null() { return; }
        match message["type"].as_str() {
            Some("assistant") => {
                if let Some(content) = message["message"]["content"].as_array() {
                    for block in content.iter().filter(|block| block["type"] == "tool_use") {
                        // An explicitly detached server is not a command the
                        // current run is waiting to finish. Monitor is a watch.
                        let kind = match block["name"].as_str() {
                            Some("Monitor") => BackgroundTool::Monitor,
                            Some("Bash") if block["input"]["run_in_background"] != true => BackgroundTool::ForegroundShell,
                            _ => continue,
                        };
                        if let Some(id) = block["id"].as_str() { self.background_tools.insert(id.to_owned(), kind); }
                    }
                }
            }
            Some("user") => {
                if let Some(content) = message["message"]["content"].as_array() {
                    for block in content.iter().filter(|block| block["type"] == "tool_result") {
                        if !block["tool_use_id"].as_str().is_some_and(|id| self.background_tools.remove(id).is_some())
                            || block["is_error"] == true { continue; }
                        let metadata = &message["tool_use_result"];
                        if let Some(id) = metadata["backgroundTaskId"].as_str().or_else(|| metadata["taskId"].as_str()) {
                            // A terminal notification can precede the launch
                            // acknowledgement; never revive that task.
                            self.background_tasks.entry(id.to_owned()).or_insert(true);
                        }
                    }
                }
            }
            Some("system") if matches!(message["subtype"].as_str(), Some("task_started" | "task_progress" | "task_updated" | "task_notification")) => {
                let Some(id) = message["task_id"].as_str() else { return; };
                let status = message["patch"]["status"].as_str().or_else(|| message["status"].as_str());
                if matches!(status, Some("completed" | "failed" | "stopped" | "killed")) {
                    self.background_tasks.insert(id.to_owned(), false);
                // Shell task_started also occurs during synchronous commands.
                // Its launch alone is not evidence that a command was yielded.
                } else if message["tool_use_id"].as_str().is_some_and(|id| matches!(self.background_tools.get(id), Some(BackgroundTool::Monitor))) {
                    self.background_tasks.entry(id.to_owned()).or_insert(true);
                }
            }
            _ => {}
        }
    }
    fn observe(&mut self, message: &Value) -> bool {
        self.observe_background(message);
        if message["type"] == "system" && message["subtype"] == "session_state_changed" {
            if let Some(state @ ("running" | "requires_action" | "idle")) = message["state"].as_str() {
                self.state = Some(state.to_owned());
                return true;
            }
            return false;
        }
        if matches!(message["type"].as_str(), Some("assistant" | "stream_event"))
            && message["parent_tool_use_id"].is_null()
        {
            // An old result must not finish a newly started parent response.
            self.result_received = false;
        }
        false
    }
    fn result(&mut self) { self.result_received = true; }
    fn ready(&self, children_pending: bool) -> bool {
        self.result_received && !children_pending && !self.background_tasks.values().any(|pending| *pending)
            && matches!(self.state.as_deref(), None | Some("idle"))
    }
    fn can_finish(&self, children_pending: bool, stopped: bool) -> bool { stopped || self.ready(children_pending) }
    fn finished(&mut self) {
        self.result_received = false;
        self.background_tools.clear();
        self.background_tasks.clear();
    }
}

fn permission_args(read_only: bool, permission: &str, controller: bool) -> Result<Vec<String>, String> {
    let mode = crate::client_features::claude_native_permission(if read_only { "read" } else { permission })?;
    // Native plan mode protects the workspace while allowing its designated
    // plan file, questions, subagents and ExitPlanMode. A Read/Glob/Grep tool
    // whitelist removes the planning workflow itself.
    Ok(vec!["--permission-mode".into(), mode.into(), "--tools".into(), role_tool_args(controller)[1].into()])
}

fn role_tool_args(controller: bool) -> [&'static str; 2] {
    ["--tools", if controller { "AskUserQuestion,EnterPlanMode,ExitPlanMode,ToolSearch,TodoWrite" } else { "default" }]
}

fn worker_tool_args(worker: bool) -> Vec<String> {
    if worker { vec!["--disallowedTools".into(), "Agent,Task".into()] } else { vec![] }
}

fn effort_args(effort: Option<String>) -> Vec<String> {
    match effort.filter(|value| matches!(value.as_str(), "low" | "medium" | "high" | "xhigh" | "max")) {
        Some(value) => vec!["--effort".into(), value],
        None => Vec::new(),
    }
}
fn prompt_snapshot_args(version: Option<&str>) -> Vec<String> {
    if version
        .and_then(crate::agent_versions::installed_version)
        .is_some_and(|version| version >= semver::Version::new(2, 1, 257))
    {
        vec!["--system-prompt-snapshot".into(), "off".into()]
    } else {
        // Older/unknown CLIs still receive the per-turn communication context.
        vec![]
    }
}

fn result_failure(message: &Value) -> Option<String> {
    let subtype = message["subtype"].as_str().unwrap_or("");
    if message["is_error"] != true && !subtype.starts_with("error_") { return None; }
    // SDK error results carry an `errors` array, often without `result` text.
    let errors = message["errors"].as_array().map(|errors| errors.iter()
        .filter_map(Value::as_str).map(str::trim).filter(|s| !s.is_empty()).take(8)
        .map(|s| protocol::bounded(s, 512)).collect::<Vec<_>>()).unwrap_or_default();
    if !errors.is_empty() { return Some(protocol::bounded(&errors.join("\n"), 4096)); }
    let fallback = match subtype {
        "error_max_turns" => "Claude 达到原生任务轮次上限，任务未完成",
        "error_max_budget_usd" => "Claude 达到原生费用上限，任务未完成",
        _ => "Claude 任务执行失败，原生进程未返回错误详情",
    };
    Some(protocol::bounded(message["result"].as_str().map(str::trim)
        .filter(|s| !s.is_empty()).unwrap_or(fallback), 4096))
}
fn event(method: &str, native: &str, turn: &str, mut params: Value) -> Value {
    params["threadId"] = json!(native);
    params["turnId"] = json!(turn);
    json!({"method":method,"params":params})
}
impl Turn {
    fn id(&self) -> String {
        self.turn.lock().unwrap().clone()
    }
    async fn write(&self, value: Value) -> Result<(), String> {
        let mut bytes = serde_json::to_vec(&value).map_err(|e| e.to_string())?;
        bytes.push(b'\n');
        self.input
            .lock()
            .await
            .write_all(&bytes)
            .await
            .map_err(|e| e.to_string())
    }
}
fn tool_response(tool_name: &Value, input: &Value, result: &Value) -> Result<Value, String> {
    if result["decision"] == "accept" {
        let mut response = json!({"behavior":"allow","updatedInput":input});
        if let Some(permission) = plan_execution_permission(tool_name, result)? {
            // Apply the user's execution choice in the same native reply as
            // ExitPlanMode. Allowing only that call leaves subsequent Write
            // requests under the old/manual policy.
            response["updatedPermissions"] = json!([{"type":"setMode","mode":crate::client_features::claude_native_permission(permission)?,"destination":"session"}]);
        }
        return Ok(response);
    }
    if let Some(answers) = result.get("answers") {
        if tool_name != "AskUserQuestion" {
            return Err("此请求不是用户提问".into());
        }
        let mut updated = input.clone();
        let mut values = serde_json::Map::new();
        for (index, question) in input["questions"]
            .as_array()
            .ok_or("问题格式无效")?
            .iter()
            .enumerate()
        {
            let answer = answers[index.to_string()]["answers"]
                .as_array()
                .ok_or("问题回答格式无效")?
                .iter()
                .filter_map(Value::as_str)
                .filter(|a| !a.trim().is_empty())
                .collect::<Vec<_>>()
                .join(", ");
            if answer.is_empty() {
                return Err("请回答所有问题".into());
            }
            values.insert(
                question["question"].as_str().unwrap_or("").into(),
                json!(answer),
            );
        }
        updated["answers"] = Value::Object(values);
        return Ok(json!({"behavior":"allow","updatedInput":updated}));
    }
    let message = if tool_name == "ExitPlanMode" {
        let feedback = result["feedback"].as_str().unwrap_or("").trim();
        let instruction =
            "用户选择继续修改计划，暂不执行。请保持计划模式，完善计划后再次请求用户确认。";
        if feedback.is_empty() {
            instruction.to_owned()
        } else {
            format!(
                "{instruction}\n用户的修改意见：{}",
                protocol::bounded(feedback, 16 * 1024)
            )
        }
    } else {
        "用户拒绝了本次操作".to_owned()
    };
    Ok(json!({"behavior":"deny","message":message}))
}

fn plan_execution_permission<'a>(tool_name: &Value, result: &'a Value) -> Result<Option<&'a str>, String> {
    if tool_name != "ExitPlanMode" || result["decision"] != "accept" { return Ok(None); }
    let permission = match result.get("executionPermission") {
        None => "edit",
        Some(value) => value.as_str().ok_or("计划执行权限格式无效")?,
    };
    crate::client_features::validate_permission("claude", permission)?;
    if permission == "read" { return Err("实施计划需要执行权限，不能继续使用计划模式".into()); }
    Ok(Some(permission))
}

fn execution_signature(signature: &str, permission: &str) -> Result<String, String> {
    let mut value: Value = serde_json::from_str(signature).map_err(|_| "活动任务配置无效")?;
    let fields = value.as_array_mut().filter(|fields| fields.len() >= 3).ok_or("活动任务配置无效")?;
    let len = fields.len();
    fields[len - 3] = json!(false);
    fields[len - 2] = json!(permission);
    Ok(value.to_string())
}

impl Runtime {
    pub fn for_session(&self, id: &str) -> Arc<Runtime> { self.sessions.get(id) }
    pub async fn clients(&self) -> Vec<Arc<Turn>> {
        let mut clients = self.client.lock().await.iter().cloned().collect::<Vec<_>>();
        for (_, runtime) in self.sessions.entries() { clients.extend(runtime.client.lock().await.iter().cloned()); }
        clients
    }
    pub async fn steer(
        &self,
        session: &str,
        expected: &str,
        id: &str,
        content: Vec<Value>,
        permission: &str,
        effort: Option<&str>,
    ) -> Result<(), String> {
        // Serialize admission with the result handler: a late click must never land in a different turn.
        let runtime = self.for_session(session);
        let slot = runtime.client.lock().await;
        let turn = slot.as_ref().ok_or("Claude 连接已关闭")?;
        if turn.session != session
            || turn.id() != expected
            || !turn.active.load(Ordering::Acquire)
            || turn.stopped.load(Ordering::Acquire)
        {
            return Err("当前任务已结束或变化，请继续排队发送".into());
        }
        uuid::Uuid::parse_str(id).map_err(|_| "引导消息 ID 无效")?;
        crate::client_features::validate_steering_settings(&turn.signature.lock().unwrap(), permission, effort)?;
        turn.inputs.lock().unwrap().pending.insert(id.into());
        let content = crate::client_features::progress_context(content);
        let result = turn.write(json!({"type":"user","uuid":id,"priority":"next","session_id":turn.native,"parent_tool_use_id":null,"message":{"role":"user","content":content}})).await;
        if result.is_err() {
            turn.inputs.lock().unwrap().pending.remove(id);
        }
        result
    }
    pub async fn release_idle(&self) {
        for (id, runtime) in self.sessions.entries() {
            runtime.release_idle_local().await;
            if runtime.client.lock().await.is_none() { self.sessions.remove_idle(&id, &runtime); }
        }
        self.release_idle_local().await;
    }
    async fn release_idle_local(&self) {
        let mut slot = self.client.lock().await;
        if slot.as_ref().is_some_and(|c| {
            !c.active.load(Ordering::Acquire)
                && crate::storage::now().saturating_sub(c.last_used.load(Ordering::Relaxed) as i64)
                    >= 300
        }) {
            if let Some(c) = slot.take() {
                let _ = c.child.lock().await.start_kill();
            }
        }
    }
    pub async fn shutdown(&self) {
        for (_, runtime) in self.sessions.entries() { runtime.shutdown_local().await; }
        self.shutdown_local().await;
    }
    async fn shutdown_local(&self) {
        if let Some(turn) = self.client.lock().await.take() {
            turn.stopped.store(true, Ordering::Relaxed);
            let _ = turn.child.lock().await.start_kill();
        }
    }
    pub async fn interrupt(&self, _app: &AppHandle, session: &str) -> Result<(), String> {
        let runtime = self.for_session(session);
        let turn = runtime
            .client
            .lock()
            .await
            .as_ref()
            .cloned()
            .ok_or("Claude 尚未启动")?;
        if turn.session != session {
            return Err("此会话没有运行中的任务".into());
        }
        if !turn.active.load(Ordering::Acquire) {
            return Err("此会话没有运行中的任务".into());
        }
        turn.stopped.store(true, Ordering::Release);
        let id = uuid::Uuid::new_v4().to_string();
        let (tx, rx) = oneshot::channel();
        turn.controls.lock().await.insert(id.clone(), tx);
        let cancel_queued = turn.inputs.lock().unwrap().cancel_queued;
        turn.write(
            json!({"type":"control_request","request_id":id,"request":{"subtype":"interrupt","cancel_queued":true}}),
        )
        .await?;
        let ack = tokio::time::timeout(std::time::Duration::from_secs(10), rx).await;
        turn.controls.lock().await.remove(&id);
        // Older CLIs leave queued input alive after an interrupt. Close only when needed,
        // rather than allowing a supposedly stopped task to restart behind the user's back.
        if !cancel_queued && turn.inputs.lock().unwrap().has_unaccepted() {
            let _ = turn.child.lock().await.start_kill();
        }
        if !matches!(ack, Ok(Ok(ref v)) if v["subtype"] != "error") {
            let _ = turn.child.lock().await.start_kill();
        }
        tokio::time::timeout(std::time::Duration::from_secs(15), async {
            while turn.active.load(Ordering::Acquire) {
                tokio::time::sleep(std::time::Duration::from_millis(30)).await;
            }
        })
        .await
        .map_err(|_| "Claude 停止状态同步超时".to_owned())?;
        Ok(())
    }
    pub async fn respond(&self, app: &AppHandle, id: Value, result: Value) -> Result<(), String> {
        let key = id.as_str().ok_or("请求 ID 无效")?;
        let mut selected = None;
        for turn in self.clients().await { if turn.requests.lock().await.contains_key(key) { selected = Some(turn); break; } }
        let turn = selected.ok_or("该请求已结束")?;
        let mut requests = turn.requests.lock().await;
        let request = requests.get(key).ok_or("该请求已结束")?;
        let raw_id = key.strip_prefix(&format!("claude:{}:", turn.session)).ok_or("请求 ID 无效")?;
        let input = &request["params"]["input"];
        if request["params"]["subtype"] != "can_use_tool" {
            turn.write(json!({"type":"control_response","response":{"subtype":"error","request_id":raw_id,"error":"SuperCode does not support this request yet"}})).await?;
            requests.remove(key);
            publish(
                app,
                event(
                    "serverRequest/resolved",
                    &turn.native,
                    &turn.id(),
                    json!({"requestId":id}),
                ),
            );
            return Ok(());
        }
        let permission = plan_execution_permission(&request["params"]["toolName"], &result)?;
        let signature = permission.map(|permission| execution_signature(&turn.signature.lock().unwrap(), permission)).transpose()?;
        let response = tool_response(&request["params"]["toolName"], input, &result)?;
        if let Some(permission) = permission { crate::managed_services::update_permission(app, &turn.session, &turn.id(), permission); }
        if let Err(error) = turn.write(json!({"type":"control_response","response":{"subtype":"success","request_id":raw_id,"response":response}})).await {
            if permission.is_some() { crate::managed_services::update_permission(app, &turn.session, &turn.id(), "read"); }
            return Err(error);
        }
        if let Some(signature) = signature { *turn.signature.lock().unwrap() = signature; }
        requests.remove(key);
        publish(
            app,
            event(
                "serverRequest/resolved",
                &turn.native,
                &turn.id(),
                json!({"requestId":id}),
            ),
        );
        Ok(())
    }
}

pub async fn send(
    app: &AppHandle,
    session: &Session,
    cwd: &str,
    text: &str,
    model: Option<String>,
    read_only: bool,
    permission: &str,
    content: Vec<Value>,
    metadata: Value,
    effort: Option<String>,
) -> Result<Session, String> {
    let state = app.state::<AppState>();
    let session_runtime = state.claude.for_session(&session.id);
    let route = state.store.route("claude", Some(&session.id))?;
    let fingerprint = route.fingerprint();
    let mut config = route.config;
    crate::runtime_diagnostics::register_secrets(app, &config);
    let model = crate::providers::real_claude_model(&config, model.as_deref());
    crate::claude_models::apply(&mut config, model.as_deref())?;
    let controller = crate::linkage::is_controller(app, Some(&session.id))?;
    let worker = crate::linkage::is_worker(app, Some(&session.id))?;
    let signature = json!([
        fingerprint,
        crate::client_features::tool_configuration(app)?,
        session.id,
        cwd,
        model,
        controller,
        worker,
        read_only,
        permission,
        effort
    ])
    .to_string();
    let mut slot = session_runtime.client.lock().await;
    if let Some(c) = slot.as_ref() {
        if c.active.load(Ordering::Acquire) {
            return Err("Claude 的上一任务尚未结束".into());
        }
        if c.alive.load(Ordering::Acquire) && *c.signature.lock().unwrap() == signature {
            state.store.set_model(&session.id, model.as_deref())?;
            state.store.save_chat_input(&crate::client_features::user_message_id(&metadata),&session.id,text,&metadata)?;
            *c.turn.lock().unwrap() = uuid::Uuid::new_v4().to_string();
            c.stopped.store(false, Ordering::Release);
            let input = c.inputs.lock().unwrap().prompt(&c.native, content);
            c.active.store(true, Ordering::Release);
            c.last_used
                .store(crate::storage::now() as u64, Ordering::Relaxed);
            publish(
                app,
                event(
                    "turn/started",
                    &c.native,
                    &c.id(),
                    json!({"turn":{"id":c.id()}}),
                ),
            );
            if let Err(e) = c.write(input).await {
                c.active.store(false,Ordering::Release);
                c.alive.store(false,Ordering::Release);
                let _ = c.child.lock().await.start_kill();
                publish(app,event("turn/completed",&c.native,&c.id(),json!({"turn":{"id":c.id(),"status":"failed","error":{"message":e}}})));
                return Err(e);
            }
            return state.store.session(&session.id);
        }
    }
    if let Some(c) = slot.take() {
        let _ = c.child.lock().await.start_kill();
    }
    let bridge = if config["protocol"] == "chat" {
        let bridge = crate::bridge::Bridge::start(config.clone()).await?;
        config["env"]["ANTHROPIC_BASE_URL"] = json!(bridge.base_url);
        config["env"]["ANTHROPIC_AUTH_TOKEN"] = json!(bridge.token);
        config["env"]["CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC"] = json!("1");
        Some(bridge)
    } else {
        None
    };

    let launch = crate::agents::resolve(app, "claude")?;
    // Feature detection must not hold up a turn if an external CLI is slow.
    // The per-turn context still works when this bounded probe is unavailable.
    let cli_version = tokio::time::timeout(
        std::time::Duration::from_secs(3),
        crate::agents::capture(&launch, &["--version"], &state.data_dir),
    ).await.ok().and_then(Result::ok);
    let snapshot_args = prompt_snapshot_args(cli_version.as_deref());
    let snapshot_refreshed = !snapshot_args.is_empty();
    let executable = launch.program;
    crate::runtime_diagnostics::register_secrets(app, &config);
    let native = session
        .native_id
        .clone()
        .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    // Validate IDs before passing flags. Prompts and permission replies always travel via stdin.
    uuid::Uuid::parse_str(&native).map_err(|_| "Claude 原生会话 ID 无效")?;
    let permission_args = permission_args(read_only, permission, controller)?;
    let (native_mcp, mut plugin_settings, plugin_args) = if controller {
        (json!({"mcpServers":{}}), json!({"disableAllHooks":true,"enabledPlugins":{}}), vec![])
    } else {
        crate::extensions::claude_config(app, Path::new(cwd))?
    };
    plugin_settings["autoCompactEnabled"] = json!(true);
    let mut args = vec![
        "--print".to_owned(),
        "--input-format".into(),
        "stream-json".into(),
        "--output-format".into(),
        "stream-json".into(),
        "--verbose".into(),
        "--include-partial-messages".into(),
        "--replay-user-messages".into(),
        "--permission-prompt-tool".into(),
        "stdio".into(),
        "--strict-mcp-config".into(),
        "--settings".into(),
        plugin_settings.to_string(),
        "--append-system-prompt".into(),
        crate::client_features::instructions_for_session(app,Some(&session.id))?,
    ];
    // The role limits available tools independently of the user's permission
    // mode. The same permission still authorizes the configured executor.
    args.extend(permission_args);
    args.extend(snapshot_args);
    // This flag permits a later explicit plan confirmation to restore full
    // access; it does not activate bypass while the process is in plan mode.
    if permission == "full" || read_only || permission == "read" {
        args.push("--allow-dangerously-skip-permissions".into());
    }
    args.extend(effort_args(effort));
    args.extend(plugin_args);
    args.extend(worker_tool_args(worker));
    let mcp = crate::client_features::claude_mcp_for_session(app, native_mcp,Some(&session.id))?;
    crate::runtime_diagnostics::register_secrets(app, &mcp);
    if mcp["mcpServers"].as_object().is_some_and(|v| !v.is_empty()) {
        args.extend(["--mcp-config".into(), mcp.to_string()]);
    }
    args.push(format!(
        "--{}={native}",
        if session.native_id.is_some() {
            "resume"
        } else {
            "session-id"
        }
    ));
    let mut command = process::command(
        &executable,
        &args.iter().map(String::as_str).collect::<Vec<_>>(),
    );
    // Use only connection/model data from settings. Permissions remain under the UI's control.
    command.args(["--setting-sources", ""]);
    crate::claude_connection::configure(
        &mut command,
        &app.state::<AppState>().data_dir,
        &route.id,
        &config,
    )?;
    let claude_context=crate::model_context::configure_claude(&mut command,&config,model.as_deref());
    if let Some(launch_model)=&claude_context.launch_model { command.arg(format!("--model={launch_model}")); }
    command.env("SUPERCODE_SESSION_ID", &session.id);
    crate::managed_services::configure(&mut command, app, Some(&session.id));
    command.env("CLAUDE_CODE_SDK_READS_SESSION_STATE", "1");
    if app.state::<AppState>().store.linkage_configuration(&session.id)?.is_some_and(|(config, _)| config.enabled()) {
        command.env("CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS", "0");
    }
    let mut child = command
        .current_dir(cwd)
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .spawn()
        .map_err(|e| format!("Claude 启动失败：{e}"))?;
    let job = process::JobGuard::attach(&child)?;
    let output = child.stdout.take().ok_or("无法读取 Claude 输出")?;
    let stderr = child.stderr.take().ok_or("无法读取 Claude 日志")?;
    let turn = Arc::new(Turn {
        pid: child.id().ok_or("Claude 已退出")?,
        input: Mutex::new(child.stdin.take().ok_or("无法连接 Claude stdin")?),
        child: Mutex::new(child),
        _job: job,
        requests: Mutex::new(HashMap::new()),
        session: session.id.clone(),
        native: native.clone(),
        turn: std::sync::Mutex::new(uuid::Uuid::new_v4().to_string()),
        signature: std::sync::Mutex::new(signature),
        active: AtomicBool::new(true),
        alive: AtomicBool::new(true),
        last_used: AtomicU64::new(crate::storage::now() as u64),
        controls: Mutex::new(HashMap::new()),
        inputs: std::sync::Mutex::new(InputState {
            cost_baseline: if session.native_id.is_none() {
                Some(0.0)
            } else {
                None
            },
            ..InputState::default()
        }),
        stopped: AtomicBool::new(false),
        finished: Notify::new(),
        _bridge: bridge,
    });
    let log_app = app.clone();
    let log_session = session.id.clone();
    crate::runtime_diagnostics::record(app, Some(&session.id), "agent_process_started", json!({"source":"claude","pid":turn.pid,"model":model,"protocol":config["protocol"],"connectionId":route.id,"cliVersion":cli_version.as_deref().and_then(crate::agent_versions::installed_version).map(|version|version.to_string()),"promptSnapshotRefreshed":snapshot_refreshed}));
    tauri::async_runtime::spawn(async move {
        crate::runtime_diagnostics::stderr(Some(log_app), Some(log_session), "claude", stderr).await;
    });
    let mut reader = BufReader::new(output);
    // Native SDK defaults forward only child tool activity. Ask for child text
    // explicitly so independent reports can be rendered in their own panel.
    turn.write(json!({"type":"control_request","request_id":"supercode-init","request":{"subtype":"initialize","hooks":{},"skills":[],"forwardSubagentText":true}})).await?;
    tokio::time::timeout(std::time::Duration::from_secs(60), async {
        loop {
            let frame = runtime::read_frame(&mut reader)
                .await?
                .ok_or("Claude 在初始化时退出，请检查登录或配置")?;
            let value: Value =
                serde_json::from_slice(&frame).map_err(|e| format!("Claude 协议异常：{e}"))?;
            if value["type"] == "control_response"
                && value["response"]["request_id"] == "supercode-init"
            {
                if value["response"]["subtype"] == "error" {
                    return Err(value["response"]["error"]
                        .as_str()
                        .unwrap_or("Claude 初始化失败")
                        .to_owned());
                }
                return Ok::<(), String>(());
            }
        }
    })
    .await
    .map_err(|_| "Claude 初始化超时")??;
    state.store.bind_native(&session.id, &native)?;
    state.store.set_model(&session.id, model.as_deref())?;
    state.store.save_chat_input(&crate::client_features::user_message_id(&metadata),&session.id,text,&metadata)?;
    if session.title == "新会话" {
        state
            .store
            .rename(&session.id, &text.chars().take(24).collect::<String>())?;
    }
    let input = turn.inputs.lock().unwrap().prompt(&native, content);
    turn.write(input).await?;
    publish(
        app,
        event(
            "turn/started",
            &native,
            &turn.id(),
            json!({"turn":{"id":turn.id()}}),
        ),
    );
    *slot = Some(turn.clone());
    drop(slot);
    let reader_app = app.clone();
    tauri::async_runtime::spawn(async move {
        let mut stream = Stream {
            model:model.clone().unwrap_or_default(),
            declared_context:claude_context.launch_model.clone().zip(claude_context.context_window),
            model_context_window:claude_context.context_window,
            ..Stream::default()
        };
        let mut completion = RunCompletion::default();
        let mut failure = Some("Claude 连接在任务完成前关闭".to_owned());
        loop {
            let frame = match runtime::read_frame(&mut reader).await {
                Ok(Some(f)) => f,
                Ok(None) => break,
                Err(e) => {
                    failure = Some(e);
                    break;
                }
            };
            let message: Value = match serde_json::from_slice(&frame) {
                Ok(v) => v,
                Err(e) => {
                    failure = Some(format!("Claude JSONL 格式无效：{e}"));
                    break;
                }
            };
            turn.last_used
                .store(crate::storage::now() as u64, Ordering::Relaxed);
            let (consumed, primary_received, accepts_output) = {
                let mut inputs = turn.inputs.lock().unwrap();
                let primary_pending = inputs.awaiting_primary.is_some();
                let consumed = inputs.consume(&message);
                (consumed, primary_pending && inputs.awaiting_primary.is_none(), inputs.accepts_output(&message))
            };
            for id in consumed {
                crate::outbox::native_consumed(&reader_app, &id);
            }
            if primary_received {
                completion.finished();
                crate::runtime_diagnostics::record(&reader_app, Some(&turn.session), "agent_input_accepted", json!({"turnId":turn.id(),"source":"claude"}));
            }
            if !accepts_output && !turn.stopped.load(Ordering::Acquire) {
                if is_main_result(&message) {
                    crate::runtime_diagnostics::record(&reader_app, Some(&turn.session), "agent_stale_result_ignored", json!({"turnId":turn.id(),"source":"claude","subtype":message["subtype"],"numTurns":message["num_turns"]}));
                }
                continue;
            }
            let session_state_event = completion.observe(&message);
            if session_state_event {
                crate::runtime_diagnostics::record(&reader_app, Some(&turn.session), "agent_session_state", json!({"turnId":turn.id(),"state":message["state"]}));
                if !completion.can_finish(stream.tasks.pending(), turn.stopped.load(Ordering::Acquire)) {
                    continue;
                }
            }
            if message["type"] == "system" && matches!(message["subtype"].as_str(), Some("task_started" | "task_progress" | "task_updated" | "task_notification")) {
                crate::runtime_diagnostics::record(&reader_app, Some(&turn.session), "agent_background_task_event", json!({"turnId":turn.id(),"subtype":message["subtype"],"taskId":message["task_id"],"toolUseId":message["tool_use_id"],"status":message["status"].as_str().or_else(||message["patch"]["status"].as_str())}));
            }
            if message["type"] == "assistant" && message["parent_tool_use_id"].is_string() {
                crate::runtime_diagnostics::record(&reader_app, Some(&turn.session), "agent_child_message", json!({"turnId":turn.id(),"toolUseId":message["parent_tool_use_id"],"contentBlocks":message["message"]["content"].as_array().map(Vec::len)}));
            }
            if message["type"] == "control_response" {
                if let Some(id) = message["response"]["request_id"].as_str() {
                    if let Some(expected_turn) = id.strip_prefix("supercode-context:") {
                        let slot = session_runtime.client.lock().await;
                        if slot.as_ref().is_some_and(|current| Arc::ptr_eq(current, &turn))
                            && context_reply_is_current(expected_turn, &turn.id(), turn.active.load(Ordering::Acquire))
                            && reader_app.state::<AppState>().store.session(&turn.session)
                                .is_ok_and(|current| context_binding_matches(&current, &turn.native, model.as_deref()))
                        {
                            match native_context_usage(&message["response"]) {
                                Ok(data) => {
                                    stream.model_context_window = data["modelContextWindow"].as_u64();
                                    stream.context_window_reported = true;
                                    stream.native_context = Some(data);
                                    publish(&reader_app, stream.usage_event(&turn.native, expected_turn));
                                }
                                Err(error) => crate::runtime_diagnostics::message(&reader_app, Some(&turn.session), "claude", "warn", "native_context_unavailable", &error),
                            }
                        }
                        continue;
                    }
                    if let Some(tx) = turn.controls.lock().await.remove(id) {
                        let _ = tx.send(message["response"].clone());
                    }
                }
                continue;
            }
            if message["type"] == "system" && message["subtype"] == "init" {
                turn.inputs.lock().unwrap().cancel_queued = message["capabilities"]
                    .as_array()
                    .is_some_and(|a| a.iter().any(|v| v == "interrupt_cancel_queued_v1"));
                let commands = message["slash_commands"]
                    .as_array()
                    .map(|a| {
                        a.iter()
                            .filter_map(Value::as_str)
                            .filter(|s| s.len() <= 200)
                            .take(200)
                            .collect::<Vec<_>>()
                    })
                    .unwrap_or_default();
                let data = json!({"commands":commands});
                let _ = reader_app.state::<AppState>().store.save_message(
                    "agent-capabilities",
                    &turn.session,
                    "system",
                    "",
                    "agentCapabilities",
                    &data,
                );
                publish(
                    &reader_app,
                    event("agent/commands", &turn.native, &turn.id(), data),
                );
            } else if message["type"] == "system" && message["subtype"] == "compact_boundary" {
                for notification in stream.compact_boundary(&message,&turn.native,&turn.id()) { publish(&reader_app,notification); }
            } else if message["type"] == "control_request" {
                let id = format!("claude:{}:{}", turn.session, message["request_id"].as_str().unwrap_or(""));
                let request = &message["request"];
                let mut params = json!({"subtype":request["subtype"],"toolName":request["tool_name"],"input":request["input"],"reason":request["decision_reason"]});
                let method = if request["subtype"] == "can_use_tool"
                    && request["tool_name"] == "AskUserQuestion"
                {
                    params["questions"] = json!(request["input"]["questions"]
                        .as_array()
                        .map(|qs| qs
                            .iter()
                            .enumerate()
                            .map(|(i, q)| {
                                let mut q = q.clone();
                                q["id"] = json!(i.to_string());
                                q
                            })
                            .collect::<Vec<_>>())
                        .unwrap_or_default());
                    "item/tool/requestUserInput"
                } else if request["subtype"] == "can_use_tool" {
                    "claude/tool/requestApproval"
                } else {
                    "claude/unsupportedRequest"
                };
                let mut notification = event(method, &turn.native, &turn.id(), params);
                notification["id"] = json!(id);
                turn.requests.lock().await.insert(id, notification.clone());
                publish(&reader_app, notification);
            } else if message["type"] == "control_cancel_request" {
                let id = format!("claude:{}:{}", turn.session, message["request_id"].as_str().unwrap_or(""));
                turn.requests.lock().await.remove(&id);
                publish(
                    &reader_app,
                    event(
                        "serverRequest/resolved",
                        &turn.native,
                        &turn.id(),
                        json!({"requestId":id}),
                    ),
                );
            } else if message["type"] == "result" || session_state_event {
                // Nested agent results belong to the Task tool, not this turn.
                // Keep the main task, pending approvals and stream intact.
                if !session_state_event && !is_main_result(&message) {
                    continue;
                }
                let result_slot = session_runtime.client.lock().await;
                if !turn.active.load(Ordering::Acquire) {
                    drop(result_slot);
                    continue;
                }
                if !session_state_event {
                    completion.result();
                    let u = &message["usage"];
                    if u.is_object() {
                        let data = stream.result_usage(&message, &mut turn.inputs.lock().unwrap());
                        publish(
                            &reader_app,
                            event(
                                "thread/tokenUsage/updated",
                                &turn.native,
                                &turn.id(),
                                json!({"tokenUsage":data}),
                            ),
                        );
                    }
                    if stream.message_id.is_empty() && message["is_error"] != true {
                        if let Some(text) = message["result"].as_str().filter(|s| !s.is_empty()) {
                            let item = json!({"type":"agentMessage","id":format!("command-result-{}",turn.id()),"text":protocol::bounded(text,128*1024)});
                            publish(
                                &reader_app,
                                event(
                                    "item/completed",
                                    &turn.native,
                                    &turn.id(),
                                    json!({"item":item}),
                                ),
                            );
                        }
                    }
                    failure = result_failure(&message);
                    for notification in stream.partial(&turn.native, &turn.id()) {
                        publish(&reader_app, notification);
                    }
                }
                // A result ends one model response. Idle can be an interval
                // between watch events, not completion of the monitored work.
                // Keep the same run, stream and approvals until that work ends.
                if failure.is_none() && !completion.can_finish(stream.tasks.pending(), turn.stopped.load(Ordering::Acquire)) {
                    crate::runtime_diagnostics::record(&reader_app, Some(&turn.session), "background_agents_pending", json!({"turnId":turn.id(),"sessionState":completion.state,"childrenPending":stream.tasks.pending(),"nativeBackgroundPending":completion.background_tasks.values().filter(|pending| **pending).count()}));
                    drop(result_slot);
                    continue;
                }
                let stopped = turn.stopped.load(Ordering::Acquire);
                if stopped {
                    failure = None;
                }
                if !stopped && failure.is_none() && !turn.inputs.lock().unwrap().pending.is_empty()
                {
                    // A text-only response can finish before the queued supplement is replayed.
                    // It is still the same client task until all submitted input has been consumed.
                    drop(result_slot);
                    continue;
                }
                stream = Stream {
                    model: stream.model.clone(),
                    model_context_window: stream.model_context_window,
                    context_window_reported: stream.context_window_reported,
                    declared_context: stream.declared_context.clone(),
                    last_context: stream.context_usage(),
                    ..Stream::default()
                };
                turn.requests.lock().await.clear();
                let unconsumed = turn
                    .inputs
                    .lock()
                    .unwrap()
                    .pending
                    .drain()
                    .collect::<Vec<_>>();
                for id in &unconsumed {
                    crate::outbox::native_failed(&reader_app, id, "任务已停止，补充消息尚未接收");
                }
                if !unconsumed.is_empty() {
                    let _ = turn.child.lock().await.start_kill();
                }
                let status = if stopped {
                    "interrupted"
                } else if failure.is_some() {
                    "failed"
                } else {
                    "completed"
                };
                let completed_id = turn.id();
                turn.last_used
                    .store(crate::storage::now() as u64, Ordering::Relaxed);
                turn.active.store(false, Ordering::Release);
                completion.finished();
                publish(
                    &reader_app,
                    event(
                        "turn/completed",
                        &turn.native,
                        &completed_id,
                        json!({"turn":{"id":completed_id,"status":status,"error":failure.take().map(|e|json!({"message":e}))}}),
                    ),
                );
                // Ask the same live CLI for its /context snapshot after the task
                // settles. The reader keeps running; no model generation or task
                // completion waits for this optional control response.
                if status == "completed" {
                    if let Err(error) = turn.write(json!({"type":"control_request","request_id":format!("supercode-context:{completed_id}"),"request":{"subtype":"get_context_usage"}})).await {
                        crate::runtime_diagnostics::message(&reader_app, Some(&turn.session), "claude", "warn", "native_context_unavailable", &error);
                    }
                }
                turn.finished.notify_one();
                drop(result_slot);
                failure = Some("Claude 连接在任务完成前关闭".to_owned());
                continue;
            } else {
                for notification in stream.translate(&message, &turn.native, &turn.id()) {
                    publish(&reader_app, notification);
                }
            }
        }
        for notification in stream.partial(&turn.native, &turn.id()) {
            publish(&reader_app, notification);
        }
        let exit = turn.child.lock().await.try_wait().ok().flatten();
        let active = turn.active.load(Ordering::Acquire);
        let stopped = turn.stopped.load(Ordering::Acquire);
        if active && !stopped && failure.is_none() {
            // A successful model result deferred for background work is not a
            // successful run if the native connection dies before becoming idle.
            failure = Some("Claude 连接在任务完成前关闭".to_owned());
        }
        crate::runtime_diagnostics::record(&reader_app, Some(&turn.session), "agent_connection_closed",
            json!({"turnId":turn.id(),"active":active,
                "stopRequested":stopped,"pid":turn.pid,"exitCode":exit.and_then(|s| s.code()),"error":failure,
                "errorType":if active && !stopped { failure.as_deref().map(crate::runtime_diagnostics::error_type) } else { None }}));
        let _ = turn.child.lock().await.kill().await;
        let mut slot = session_runtime.client.lock().await;
        if slot.as_ref().is_some_and(|c| c.pid == turn.pid) {
            slot.take();
        }
        drop(slot);
        turn.alive.store(false, Ordering::Release);
        let unconsumed = turn
            .inputs
            .lock()
            .unwrap()
            .pending
            .drain()
            .collect::<Vec<_>>();
        for id in unconsumed {
            crate::outbox::native_failed(&reader_app, &id, "Claude 连接已关闭，消息尚未接收");
        }
        if !turn.active.swap(false, Ordering::AcqRel) {
            return;
        }
        let stopped = turn.stopped.load(Ordering::Relaxed);
        if stopped {
            failure = None;
        }
        let status = if stopped {
            "interrupted"
        } else if failure.is_some() {
            "failed"
        } else {
            "completed"
        };
        publish(
            &reader_app,
            event(
                "turn/completed",
                &turn.native,
                &turn.id(),
                json!({"turn":{"id":turn.id(),"status":status,"error":failure.map(|e|json!({"message":e}))}}),
            ),
        );
        turn.finished.notify_one();
    });
    state.store.session(&session.id)
}

fn context_reply_is_current(expected: &str, current: &str, active: bool) -> bool {
    !active && !expected.is_empty() && expected == current
}

fn context_binding_matches(session: &Session, native: &str, model: Option<&str>) -> bool {
    session.native_id.as_deref() == Some(native) && session.model.as_deref() == model
}

fn native_context_usage(response: &Value) -> Result<Value, String> {
    if response["subtype"] != "success" {
        return Err(protocol::bounded(response["error"].as_str().unwrap_or("Claude 未返回原生上下文状态"), 300));
    }
    let data = &response["response"];
    let used = crate::usage_tokens::count(&data["totalTokens"]).filter(|n| *n <= 100_000_000).ok_or("原生上下文未返回有效用量")?;
    let window = crate::model_context::positive(&data["maxTokens"]).ok_or("原生上下文未返回有效上限")?;
    let percent = data["percentage"].as_f64().filter(|n| n.is_finite() && (0.0..=100.0).contains(n)).ok_or("原生上下文未返回有效百分比")?;
    let measured = ["input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"].iter()
        .any(|key| crate::usage_tokens::count(&data["apiUsage"][*key]).is_some_and(|n| n > 0));
    Ok(json!({"total":{},"last":{},"contextTokens":used,"modelContextWindow":window,"contextPercent":percent,"contextSource":"claude","contextApproximate":!measured,"contextWindowSource":"runtime","cumulative":false}))
}

#[derive(Default)]
struct Stream {
    retrying: bool,
    context_tokens: Option<u64>,
    uncached_input_tokens: Option<u64>,
    cached_input_tokens: Option<u64>,
    cache_write_input_tokens: Option<u64>,
    output_tokens: u64,
    last_usage: Value,
    last_context: Value,
    model: String,
    model_context_window: Option<u64>,
    context_window_reported: bool,
    native_context: Option<Value>,
    declared_context: Option<(String,u64)>,
    message_id: String,
    text: String,
    tools: HashMap<String, Value>,
    blocks: HashMap<usize, Value>,
    streamed_summaries: HashSet<[u8; 32]>,
    tasks: crate::claude_tasks::Tasks,
}
impl Stream {
    fn reset_context(&mut self) {
        self.last_context = Value::Null;
        self.clear_request_usage();
    }
    fn clear_request_usage(&mut self) {
        self.native_context = None;
        self.context_tokens = None;
        self.uncached_input_tokens = None;
        self.cached_input_tokens = None;
        self.cache_write_input_tokens = None;
        self.output_tokens = 0;
        self.last_usage = json!({});
    }
    fn begin_message(&mut self) {
        self.last_context = self.context_usage();
        self.clear_request_usage();
        self.streamed_summaries.clear();
    }
    fn has_streamed_summary(&self, summary: &str) -> bool {
        if summary.is_empty() {
            return false;
        }
        let fingerprint: [u8; 32] = Sha256::digest(summary).into();
        self.streamed_summaries.contains(&fingerprint)
            || self.blocks.values().any(|block| {
                block["type"] == "reasoning"
                    && block["summary"][0].as_str() == Some(summary)
                    && block["id"]
                        .as_str()
                        .and_then(|id| id.rsplit_once("-reasoning-"))
                        .is_some_and(|(message, _)| message == self.message_id)
            })
    }
    fn observe_model(&mut self, model: &str) {
        if !same_context_model(&self.model,model) {
            self.model_context_window = self.declared_context.as_ref().filter(|(id,_)|same_context_model(id,model)).map(|(_,window)|*window);
            self.last_context = Value::Null;
            self.native_context = None;
            self.context_window_reported = false;
        }
        self.model = model.into();
    }
    fn compact_boundary(&mut self,message:&Value,native:&str,turn:&str) -> Vec<Value> {
        self.reset_context();
        let item=json!({"type":"contextCompaction","id":format!("compact-{turn}"),"status":"completed","text":"Claude 已完成原生上下文压缩。","metadata":message["compact_metadata"]});
        vec![event("thread/tokenUsage/updated",native,turn,json!({"tokenUsage":self.context_usage()})),event("item/completed",native,turn,json!({"item":item}))]
    }
    fn observe_usage(&mut self, usage: &Value) -> bool {
        let input = crate::usage_tokens::count(&usage["input_tokens"]);
        let cached = crate::usage_tokens::count(&usage["cache_read_input_tokens"]);
        let write = crate::usage_tokens::count(&usage["cache_creation_input_tokens"]);
        let output = crate::usage_tokens::count(&usage["output_tokens"]);
        let counts = [input, cached, write, output];
        if counts.iter().all(Option::is_none) {
            return false;
        }
        let reported = counts.iter().flatten().any(|n| *n > 0);
        let input_reported = [input, cached, write].iter().flatten().any(|n| *n > 0);
        // Compatible providers and the SDK may emit zero placeholders. Keep
        // fields independent: cache counts can arrive only in message_delta.
        for (old, new) in [
            (&mut self.uncached_input_tokens, input),
            (&mut self.cached_input_tokens, cached),
            (&mut self.cache_write_input_tokens, write),
        ] {
            if new.is_some() && (input_reported || old.is_none()) {
                *old = new;
            }
        }
        if !self.last_usage.is_object() {
            self.last_usage = json!({});
        }
        if let Some(input) = self.uncached_input_tokens {
            let cached = self.cached_input_tokens.unwrap_or(0);
            let write = self.cache_write_input_tokens.unwrap_or(0);
            let input = input.saturating_add(cached).saturating_add(write);
            self.context_tokens = (input > 0).then_some(input);
            self.last_usage["inputTokens"] = json!(input);
            self.last_usage["cachedInputTokens"] = json!(cached);
            self.last_usage["cacheWriteInputTokens"] = json!(write);
        }
        if let Some(output) = output {
            // Per-message output is cumulative. Completed SDK assistant
            // snapshots can contain a smaller placeholder than the stream.
            self.output_tokens = self.output_tokens.max(output);
            self.last_usage["outputTokens"] = json!(self.output_tokens);
        }
        if let Some(context) = self.context_tokens {
            self.last_usage["totalTokens"] = json!(context.saturating_add(self.output_tokens));
        }
        reported
    }
    fn context_window(&self, result: &Value) -> Option<u64> {
        let models = result["modelUsage"].as_object()?;
        let configured=self.declared_context.as_ref().filter(|(id,_)|same_context_model(id,&self.model)).and_then(|(id,_)|models.get(id));
        let usage = configured.or_else(||models.get(&self.model)).or_else(|| {
            (models.len() == 1)
                .then(|| models.values().next())
                .flatten()
        })?;
        crate::usage_tokens::count(&usage["contextWindow"]).filter(|n| *n > 0)
    }
    fn context_usage(&self) -> Value {
        if let Some(native) = &self.native_context {
            let mut data = native.clone();
            data["last"] = self.last_usage.clone();
            return data;
        }
        // Claude's native percentage uses input + cache, never output tokens.
        let known = self.context_tokens;
        let last = if known.is_some() {
            self.last_usage.clone()
        } else {
            self.last_context["last"]
                .as_object()
                .map(|_| self.last_context["last"].clone())
                .unwrap_or_else(|| json!({}))
        };
        if known.is_none() && self.last_context["contextSource"] == "claude" {
            let mut previous = self.last_context.clone();
            previous["total"] = json!({});
            return previous;
        }
        json!({"total":{},"last":last,"contextTokens":known.or_else(||self.last_context["contextTokens"].as_u64()),"modelContextWindow":self.model_context_window,"contextPercent":null,"contextSource":"usage","contextApproximate":true,"contextWindowSource":if self.context_window_reported {"runtime"} else {"catalog"},"cumulative":false})
    }
    fn result_usage(&mut self, result: &Value, inputs: &mut InputState) -> Value {
        if let Some(window) = self.context_window(result) {
            self.model_context_window = Some(window);
            self.context_window_reported = true;
        }
        // Result usage sums all calls in the turn. It describes current context
        // only when the native runner confirms there was a single model call.
        if self.context_tokens.is_none() && result["num_turns"] == 1 {
            self.observe_usage(&result["usage"]);
        }
        let total = inputs.usage(result);
        let mut data = self.context_usage();
        data["total"] = total["total"].clone();
        data["costUsd"] = total["costUsd"].clone();
        data["nativeCumulativeCostUsd"] = result["total_cost_usd"].clone();
        data
    }
    fn usage_event(&self, native: &str, turn: &str) -> Value {
        event(
            "thread/tokenUsage/updated",
            native,
            turn,
            json!({"tokenUsage":self.context_usage()}),
        )
    }
    fn partial(&mut self, native: &str, turn: &str) -> Vec<Value> {
        if self.text.is_empty() {
            return vec![];
        }
        let value = event(
            "item/completed",
            native,
            turn,
            json!({"item":{"type":"agentMessage","id":self.message_id,"text":self.text}}),
        );
        self.text.clear();
        vec![value]
    }
    fn translate(&mut self, message: &Value, native: &str, turn: &str) -> Vec<Value> {
        let mut events = vec![];
        if let Some(item) = self.tasks.observe(message, &self.tools, chrono::Utc::now().timestamp_millis()) {
            events.push(event("item/updated", native, turn, json!({"item":item})));
        }
        if !message["parent_tool_use_id"].is_null() {
            return events;
        }
        if let Some(connection) = crate::run_connection::claude(message, chrono::Utc::now().timestamp_millis().max(0) as u64) {
            self.retrying = true;
            events.push(event("turn/connection/updated", native, turn, json!({"connection":connection})));
            return events;
        }
        // A native model response proves recovery even while its thinking block
        // is empty. Emit the transition so it also reaches the persisted marker.
        let response = match message["type"].as_str() {
            Some("stream_event") if message["event"]["type"] == "message_start" => Some(&message["event"]["message"]),
            Some("assistant") if message["isApiErrorMessage"] != true => Some(&message["message"]),
            _ => None,
        };
        if self.retrying && response.is_some_and(|reply| reply["id"].as_str().is_some_and(|id| !id.is_empty()) && reply["model"] != "<synthetic>") {
            self.retrying = false;
            events.push(event("turn/connection/updated", native, turn, json!({"connection":{"status":"restored","kind":"unknown","at":chrono::Utc::now().timestamp_millis().max(0) as u64}})));
        }
        match message["type"].as_str().unwrap_or("") {
            "stream_event" => {
                let e = &message["event"];
                if e["type"] == "message_start" {
                    self.begin_message();
                    if let Some(model) = e["message"]["model"].as_str() {
                        self.observe_model(model);
                    }
                    self.observe_usage(&e["message"]["usage"]);
                    events.push(self.usage_event(native, turn));
                    events.extend(self.partial(native, turn));
                    self.message_id = e["message"]["id"].as_str().unwrap_or("").into();
                    self.text.clear();
                    self.blocks.clear();
                }
                if e["type"] == "message_delta" && self.observe_usage(&e["usage"]) {
                    events.push(self.usage_event(native, turn));
                }
                let index = e["index"].as_u64().unwrap_or(0) as usize;
                if e["type"] == "content_block_start" && self.blocks.len() < 200 {
                    let block = &e["content_block"];
                    let item = match block["type"].as_str().unwrap_or("") {
                        "thinking" | "redacted_thinking" => Some(
                            json!({"id":format!("{}-reasoning-{index}",self.message_id),"type":"reasoning","summary":[block["thinking"].as_str().unwrap_or("")],"redacted":block["type"]=="redacted_thinking","status":"inProgress"}),
                        ),
                        "tool_use" => Some(
                            json!({"id":block["id"],"type":"claudeToolCall","tool":block["name"],"arguments":block["input"],"inputText":"","status":"preparing"}),
                        ),
                        "text" => Some(
                            json!({"id":self.message_id,"type":"agentMessage","text":self.text,"status":"inProgress"}),
                        ),
                        _ => None,
                    };
                    if let Some(item) = item {
                        if item["type"] == "claudeToolCall" {
                            self.tools
                                .insert(item["id"].as_str().unwrap_or("").into(), item.clone());
                        }
                        events.push(event("item/started", native, turn, json!({"item":item})));
                        self.blocks.insert(index, item);
                    }
                }
                if e["type"] == "content_block_delta" && e["delta"]["type"] == "thinking_delta" {
                    if let Some(item) = self.blocks.get_mut(&index) {
                        let delta = e["delta"]["thinking"].as_str().unwrap_or("");
                        item["summary"][0] = json!(protocol::bounded(
                            &format!("{}{}", item["summary"][0].as_str().unwrap_or(""), delta),
                            protocol::TEXT_LIMIT
                        ));
                        events.push(event(
                            "item/reasoning/summaryTextDelta",
                            native,
                            turn,
                            json!({"itemId":item["id"],"summaryIndex":0,"delta":delta}),
                        ));
                    }
                }
                if e["type"] == "content_block_delta" && e["delta"]["type"] == "input_json_delta" {
                    if let Some(item) = self.blocks.get_mut(&index) {
                        let delta = e["delta"]["partial_json"].as_str().unwrap_or("");
                        item["inputText"] = json!(protocol::bounded(
                            &format!("{}{}", item["inputText"].as_str().unwrap_or(""), delta),
                            protocol::TEXT_LIMIT
                        ));
                        events.push(event(
                            "item/claudeToolCall/inputDelta",
                            native,
                            turn,
                            json!({"itemId":item["id"],"delta":delta}),
                        ));
                    }
                }
                if e["type"] == "content_block_stop" {
                    if let Some(mut item) = self.blocks.remove(&index) {
                        if item["type"] == "reasoning" {
                            if let Some(summary) = item["summary"][0].as_str().filter(|text| {
                                !text.is_empty() && self.streamed_summaries.len() < 200
                            }) {
                                self.streamed_summaries.insert(Sha256::digest(summary).into());
                            }
                            item["status"] = json!("completed");
                            events.push(event(
                                "item/completed",
                                native,
                                turn,
                                json!({"item":item}),
                            ));
                        } else if item["type"] == "claudeToolCall" {
                            if let Ok(input) = serde_json::from_str::<Value>(
                                item["inputText"].as_str().unwrap_or(""),
                            ) {
                                item["arguments"] = input;
                            }
                            item["status"] = json!("inProgress");
                            self.tools
                                .insert(item["id"].as_str().unwrap_or("").into(), item.clone());
                            events.push(event("item/updated", native, turn, json!({"item":item})));
                        }
                    }
                }
                if e["type"] == "content_block_delta" && e["delta"]["type"] == "text_delta" {
                    let delta = e["delta"]["text"].as_str().unwrap_or("");
                    let room = protocol::TEXT_LIMIT.saturating_sub(self.text.len());
                    let mut end = delta.len().min(room);
                    while !delta.is_char_boundary(end) {
                        end -= 1;
                    }
                    let delta = &delta[..end];
                    self.text.push_str(delta);
                    events.push(event(
                        "item/agentMessage/delta",
                        native,
                        turn,
                        json!({"itemId":self.message_id,"delta":delta}),
                    ));
                }
            }
            "assistant" => {
                let id = message["message"]["id"].as_str().unwrap_or("");
                if self.message_id != id {
                    self.begin_message();
                    self.message_id = id.into();
                }
                if let Some(model) = message["message"]["model"].as_str() {
                    self.observe_model(model);
                }
                if self.observe_usage(&message["message"]["usage"]) {
                    events.push(self.usage_event(native, turn));
                }
                if let Some(content) = message["message"]["content"].as_array() {
                    let text = content
                        .iter()
                        .filter_map(|b| {
                            if b["type"] == "text" {
                                b["text"].as_str()
                            } else {
                                None
                            }
                        })
                        .collect::<Vec<_>>()
                        .join("");
                    let media = content
                        .iter()
                        .filter(|b| {
                            matches!(
                                b["type"].as_str(),
                                Some("image" | "image_url" | "audio" | "video" | "resource")
                            )
                        })
                        .take(12)
                        .cloned()
                        .collect::<Vec<_>>();
                    if !text.is_empty() || !media.is_empty() {
                        events.push(event("item/completed",native,turn,json!({"item":{"id":id,"type":"agentMessage","text":protocol::bounded(&text,protocol::TEXT_LIMIT),"contentItems":media}})));
                        self.text.clear();
                    }
                    for (index, block) in content.iter().enumerate().filter(|(_, b)| {
                        b["type"] == "thinking" || b["type"] == "redacted_thinking"
                    }) {
                        let summary = protocol::bounded(block["thinking"].as_str().unwrap_or(""), protocol::TEXT_LIMIT);
                        let redacted = block["type"] == "redacted_thinking";
                        // A snapshot can reindex a streamed block within its own content array.
                        if !redacted && self.has_streamed_summary(&summary) {
                            continue;
                        }
                        events.push(event("item/completed",native,turn,json!({"item":{"id":format!("{id}-reasoning-{index}"),"type":"reasoning","summary":[summary],"redacted":redacted,"status":"completed"}})));
                    }
                    for block in content.iter().filter(|b| b["type"] == "tool_use") {
                        let id = block["id"].as_str().unwrap_or("").to_owned();
                        let method = if self.tools.contains_key(&id) {
                            "item/updated"
                        } else {
                            "item/started"
                        };
                        let item = json!({"id":id,"type":"claudeToolCall","tool":block["name"],"arguments":block["input"],"status":"inProgress"});
                        // These are in-flight tools, removed on tool_result.
                        // A history cache budget must not lose live Agent IDs.
                        self.tools.insert(id.clone(), item.clone());
                        events.push(event(method, native, turn, json!({"item":item})));
                    }
                }
            }
            "user" => {
                if let Some(content) = message["message"]["content"].as_array() {
                    for block in content.iter().filter(|b| b["type"] == "tool_result") {
                        let id = block["tool_use_id"].as_str().unwrap_or("");
                        let mut item = self.tools.remove(id).unwrap_or_else(
                            || json!({"id":id,"type":"claudeToolCall","tool":"Claude 工具"}),
                        );
                        let output =
                            block["content"]
                                .as_str()
                                .map(str::to_owned)
                                .unwrap_or_else(|| {
                                    block["content"]
                                        .as_array()
                                        .map(|content| {
                                            content
                                                .iter()
                                                .filter_map(|b| b["text"].as_str())
                                                .collect::<Vec<_>>()
                                                .join("\n")
                                        })
                                        .unwrap_or_default()
                                });
                        if block["content"].is_array() {
                            item["contentItems"] = block["content"].clone();
                        }
                        item["output"] = json!(protocol::bounded(&output, protocol::TEXT_LIMIT));
                        item["status"] = json!(if block["is_error"] == true {
                            "failed"
                        } else {
                            "completed"
                        });
                        self.tasks.launch(&mut item, &message["tool_use_result"], &output, chrono::Utc::now().timestamp_millis());
                        events.push(event("item/completed", native, turn, json!({"item":item})));
                    }
                }
            }
            "tool_progress" => {
                events.push(event("item/mcpToolCall/progress",native,turn,json!({"itemId":message["tool_use_id"],"message":format!("工具运行 {} 秒",message["elapsed_time_seconds"])})));
            }
            _ => {}
        }
        events
    }
}

fn same_context_model(left: &str, right: &str) -> bool {
    let base=|model:&str| {
        let lower=model.to_ascii_lowercase();
        lower.strip_suffix("[1m]").or_else(||lower.strip_suffix("[256k]")).unwrap_or(&lower).to_owned()
    };
    base(left)==base(right)
}

#[cfg(test)]
mod tests {
    #[test]
    fn supported_claude_efforts_are_passed_to_the_cli_including_xhigh() {
        for level in ["low", "medium", "high", "xhigh", "max"] {
            assert_eq!(super::effort_args(Some(level.into())), vec!["--effort", level]);
        }
        for level in ["ultra", "minimal", "none", "off"] {
            assert!(super::effort_args(Some(level.into())).is_empty());
        }
        assert!(super::effort_args(None).is_empty());
    }
    #[test]
    fn main_api_retry_is_forwarded_but_a_subagent_retry_cannot_replace_primary_status() {
        let mut stream = super::Stream::default();
        let mut message = serde_json::json!({"type":"system","subtype":"api_retry","attempt":2,"max_retries":10,"retry_delay_ms":1000,"error_status":429});
        let events = stream.translate(&message, "native", "turn");
        assert_eq!(events.len(), 1);
        assert_eq!(events[0]["method"], "turn/connection/updated");
        assert_eq!(events[0]["params"]["turnId"], "turn");
        message["parent_tool_use_id"] = serde_json::json!("child-tool");
        assert!(stream.translate(&message, "native", "turn").is_empty());
    }
    #[test]
    fn retry_recovery_is_persisted_at_response_start_before_thinking_has_text() {
        let mut stream = super::Stream::default();
        let mut activity = crate::protocol::ActivityBuffer::default();
        activity.update(&super::event("turn/started", "native", "turn", serde_json::json!({"turn":{"id":"turn"}})));
        let start = serde_json::json!({"type":"stream_event","event":{"type":"message_start","message":{"id":"response","model":"model","usage":{"input_tokens":0}}}});
        assert!(stream.translate(&start, "native", "turn").iter().all(|event| event["method"] != "turn/connection/updated"));
        let retry = serde_json::json!({"type":"system","subtype":"api_retry","attempt":1,"max_retries":10,"retry_delay_ms":591});
        for event in stream.translate(&retry, "native", "turn") { activity.update(&event); }
        let restored = stream.translate(&start, "native", "turn").into_iter()
            .find(|event| event["method"] == "turn/connection/updated")
            .expect("The new model response must end retrying before any thinking or answer text");
        assert_eq!(restored["params"]["connection"]["status"], "restored");
        let saved = activity.update(&restored).expect("Recovery must be returned for persistence");
        let (_, _, kind, data) = crate::protocol::item_message(&saved).unwrap();
        assert_eq!(kind, "runMarker");
        assert_eq!(data["turnId"], "turn");
        assert_eq!(data["connection"]["status"], "restored");
        assert!(data["connection"]["retryAt"].is_null());
        let thinking = serde_json::json!({"type":"stream_event","event":{"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":""}}});
        for event in stream.translate(&thinking, "native", "turn") { activity.update(&event); }
        assert_eq!(activity.snapshot("native")[0]["connection"]["status"], "restored");
        assert!(stream.translate(&start, "native", "turn").iter().all(|event| event["method"] != "turn/connection/updated"));
    }
    #[test]
    fn pending_retry_recovers_on_a_main_assistant_response_but_not_child_or_error_messages() {
        let mut stream = super::Stream::default();
        let retry = serde_json::json!({"type":"system","subtype":"api_retry","attempt":1,"max_retries":10});
        let response = serde_json::json!({"type":"assistant","message":{"id":"new-thinking","model":"model","content":[{"type":"thinking","thinking":""}]}});
        for noise in [
            serde_json::json!({"type":"tool_progress","tool_use_id":"tool","elapsed_time_seconds":10}),
            serde_json::json!({"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"tool","content":"local output"}]}}),
            serde_json::json!({"type":"assistant","isApiErrorMessage":true,"message":{"id":"error","model":"<synthetic>","content":[{"type":"text","text":"API Error"}]}}),
            serde_json::json!({"type":"stream_event","parent_tool_use_id":"child","event":{"type":"message_start","message":{"id":"child-response","model":"model"}}}),
            serde_json::json!({"type":"assistant","parent_tool_use_id":"child","message":{"id":"child-response","model":"model","content":[{"type":"text","text":"child response"}]}}),
        ] {
            stream.translate(&retry, "native", "turn");
            assert!(stream.translate(&noise, "native", "turn").iter().all(|event| event["method"] != "turn/connection/updated"));
            let events = stream.translate(&response, "native", "turn");
            assert!(events.iter().any(|event| event["method"] == "turn/connection/updated" && event["params"]["connection"]["status"] == "restored"));
            assert!(stream.translate(&response, "native", "turn").iter().all(|event| event["method"] != "turn/connection/updated"));
        }
    }
    use super::*;
    #[test]
    fn prompt_snapshot_refresh_requires_a_compatible_cli() {
        for version in [None, Some("unavailable"), Some("2.1.256 (Claude Code)"), Some("2.1.257-rc.1")] {
            assert!(prompt_snapshot_args(version).is_empty(), "{version:?}");
        }
        for version in ["2.1.257 (Claude Code)", "v2.1.287", "Claude Code 2.2.0"] {
            assert_eq!(prompt_snapshot_args(Some(version)), ["--system-prompt-snapshot", "off"]);
        }
    }
    #[test]
    fn primary_prompts_refresh_progress_context_on_a_reused_process() {
        let mut inputs = InputState::default();
        let first = inputs.prompt("resumed-native", vec![json!({"type":"text","text":"检查文件"})]);
        inputs.consume(&json!({"type":"user","uuid":first["uuid"]}));
        let next_content = vec![json!({"type":"text","text":"继续处理，但只返回最终结果"})];
        let second = inputs.prompt("resumed-native", next_content.clone());
        for prompt in [&first, &second] {
            assert_eq!(prompt["session_id"], "resumed-native");
            assert_eq!(prompt["message"]["content"][0]["type"], "text");
            assert!(prompt["message"]["content"][0]["text"].as_str().unwrap().starts_with("[SuperCode communication preference]"));
            assert_eq!(prompt["message"]["content"].as_array().unwrap().len(), 2);
        }
        assert_eq!(&second["message"]["content"].as_array().unwrap()[1..], next_content.as_slice());
        assert_ne!(first["uuid"], second["uuid"]);
        assert!(inputs.has_unaccepted());
    }
    #[tokio::test]
    async fn resumed_jsonl_replay_cannot_finish_new_prompt_before_its_own_response() {
        let mut inputs = InputState::default();
        let prompt = inputs.prompt("native", vec![json!({"type":"text","text":"好了吗"})]);
        uuid::Uuid::parse_str(prompt["uuid"].as_str().unwrap()).unwrap();
        let frames = vec![
            json!({"type":"result","subtype":"success","result":"OLD_RESULT","num_turns":0,"usage":{"input_tokens":99999}}),
            json!({"type":"system","subtype":"session_state_changed","state":"idle"}),
            json!({"type":"system","subtype":"session_state_changed","state":"running"}),
            json!({"type":"assistant","message":{"id":"old","content":[{"type":"text","text":"OLD_REPLAY"}]}}),
            json!({"type":"user","uuid":prompt["uuid"],"isReplay":true}),
            json!({"type":"assistant","message":{"id":"new","content":[{"type":"text","text":"正在执行"},{"type":"tool_use","id":"tool","name":"Read","input":{"file_path":"fixture.txt"}}]}}),
            json!({"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"tool","content":"fixture"}]}}),
            json!({"type":"result","subtype":"success","result":"正在执行","usage":{"input_tokens":32}}),
            json!({"type":"system","subtype":"session_state_changed","state":"idle"}),
            json!({"type":"system","subtype":"session_state_changed","state":"idle"}),
        ];
        let (mut writer, reader) = tokio::io::duplex(4096);
        let writing = tokio::spawn(async move {
            for message in frames {
                let mut bytes = serde_json::to_vec(&message).unwrap();
                bytes.push(b'\n');
                writer.write_all(&bytes).await.unwrap();
            }
        });
        let mut reader = BufReader::new(reader);
        let mut stream = Stream::default();
        let mut completion = RunCompletion::default();
        let mut completed = 0;
        let mut output = vec![];
        let mut usage = Value::Null;
        while let Some(frame) = runtime::read_frame(&mut reader).await.unwrap() {
            let message: Value = serde_json::from_slice(&frame).unwrap();
            inputs.consume(&message);
            if !inputs.accepts_output(&message) { continue; }
            let state_event = completion.observe(&message);
            if is_main_result(&message) {
                completion.result();
                usage = inputs.usage(&message);
            } else if !state_event {
                output.extend(stream.translate(&message, "native", "current"));
            }
            if completion.ready(stream.tasks.pending()) {
                completed += 1;
                assert!(output.iter().any(|event| event["params"]["item"]["id"] == "tool"));
                completion.finished();
            }
        }
        writing.await.unwrap();
        assert_eq!(completed, 1, "one submitted prompt must finish exactly once");
        assert_eq!(usage["total"]["inputTokens"], 32);
        assert!(output.iter().any(|event| event["params"]["item"]["text"] == "正在执行"));
        assert!(!serde_json::to_string(&output).unwrap().contains("OLD_"));
        assert!(!inputs.has_unaccepted());
    }
    #[test]
    fn reused_process_waits_for_each_primary_prompt_and_retains_matching_errors() {
        let mut inputs = InputState::default();
        let first = inputs.prompt("native", vec![]);
        assert!(inputs.has_unaccepted());
        inputs.consume(&json!({"type":"user","uuid":first["uuid"]}));
        assert!(!inputs.has_unaccepted());
        let second = inputs.prompt("native", vec![]);
        assert_ne!(first["uuid"], second["uuid"]);
        let old = json!({"type":"result","user_message_uuid":first["uuid"],"result":"old"});
        inputs.consume(&old);
        assert!(!inputs.accepts_output(&old));
        let failure = json!({"type":"result","user_message_uuid":second["uuid"],"is_error":true,"result":"fixture connection failed"});
        inputs.consume(&failure);
        assert!(inputs.accepts_output(&failure));
        assert_eq!(result_failure(&failure).as_deref(), Some("fixture connection failed"));
        assert!(!inputs.has_unaccepted());
    }
    #[test]
    fn child_and_queued_input_acknowledgements_cannot_accept_the_primary_prompt() {
        let mut inputs = InputState::default();
        let prompt = inputs.prompt("native", vec![]);
        inputs.pending.insert("queued".into());
        assert_eq!(inputs.consume(&json!({"type":"user","uuid":"queued"})), vec!["queued"]);
        inputs.consume(&json!({"type":"user","parent_tool_use_id":"child","uuid":prompt["uuid"]}));
        assert!(inputs.has_unaccepted());
        assert!(!inputs.accepts_output(&json!({"type":"result","subtype":"success"})));
        // Startup metadata and native permissions/control replies remain usable.
        for message in [json!({"type":"system","subtype":"init"}), json!({"type":"control_request"}), json!({"type":"control_response"})] {
            assert!(inputs.accepts_output(&message));
        }
        let result = json!({"type":"result","user_message_uuids":["queued",prompt["uuid"]]});
        inputs.consume(&result);
        assert!(inputs.accepts_output(&result));
        assert!(!inputs.has_unaccepted());
    }
    #[test]
    fn all_inflight_agent_calls_survive_the_tool_history_budget() {
        let mut stream = Stream::default();
        let calls = (0..205).map(|i| json!({"type":"tool_use","id":format!("agent-{i}"),"name":"Agent","input":{"description":format!("agent-{i}")}})).collect::<Vec<_>>();
        stream.translate(&json!({"type":"assistant","message":{"id":"m","content":calls}}),"n","t");
        assert_eq!(stream.tools.len(),205);
        for i in 0..205 {
            let id = format!("agent-{i}");
            let task = format!("task-{i}");
            let events = stream.translate(&json!({"type":"user","tool_use_result":{"status":"async_launched","isAsync":true,"agentId":task},"message":{"content":[{"type":"tool_result","tool_use_id":id,"content":"Async agent launched successfully."}]}}),"n","t");
            assert_eq!(events[0]["params"]["item"]["tool"],"Agent");
            assert_eq!(events[0]["params"]["item"]["subagentStatus"],"running");
        }
        assert!(stream.tools.is_empty());
        assert!(stream.tasks.pending());
        let last = stream.translate(&json!({"type":"system","subtype":"task_notification","task_id":"task-204","tool_use_id":"agent-204","status":"completed","result":"LAST_CHILD_DONE"}),"n","t");
        assert_eq!(last[0]["params"]["item"]["subagentResult"],"LAST_CHILD_DONE");
        assert!(stream.tasks.pending());
    }
    #[test]
    fn native_run_waits_for_idle_after_all_background_children_finish() {
        let mut run = RunCompletion::default();
        run.observe(&json!({"type":"system","subtype":"session_state_changed","state":"running"}));
        run.result();
        assert!(!run.ready(true));
        // All children can settle while their parent's follow-up is still owed.
        assert!(!run.ready(false));
        run.observe(&json!({"type":"system","subtype":"session_state_changed","state":"idle"}));
        assert!(run.ready(false));
        run.finished();
        assert!(!run.ready(false));
    }
    #[test]
    fn idle_before_result_and_old_cli_fallback_both_finish_once() {
        let mut run = RunCompletion::default();
        run.observe(&json!({"type":"system","subtype":"session_state_changed","state":"idle"}));
        assert!(!run.ready(false));
        run.result();
        assert!(run.ready(false));
        let mut old = RunCompletion::default();
        old.result();
        assert!(!old.ready(true));
        assert!(old.ready(false));
    }
    #[test]
    fn parent_followup_needs_its_own_result_but_child_text_does_not() {
        let mut run = RunCompletion::default();
        run.result();
        run.observe(&json!({"type":"assistant","parent_tool_use_id":"child-tool"}));
        assert!(run.ready(false));
        for kind in ["assistant", "stream_event"] {
            run.result();
            run.observe(&json!({"type":kind,"parent_tool_use_id":null}));
            run.observe(&json!({"type":"system","subtype":"session_state_changed","state":"idle"}));
            assert!(!run.ready(false));
        }
        run.result();
        assert!(run.ready(false));
    }
    #[test]
    fn pending_native_permission_does_not_finish_the_run() {
        let mut run = RunCompletion::default();
        run.observe(&json!({"type":"system","subtype":"session_state_changed","state":"requires_action"}));
        run.result();
        assert!(!run.ready(false));
        run.observe(&json!({"type":"system","subtype":"session_state_changed","state":"unexpected"}));
        assert!(!run.ready(false));
        run.observe(&json!({"type":"system","subtype":"session_state_changed","state":"running"}));
        assert!(!run.ready(false));
    }

    #[test]
    fn native_monitor_keeps_progress_in_the_same_run_during_idle_intervals() {
        let mut completion = RunCompletion::default();
        completion.observe(&json!({"type":"assistant","message":{"content":[{"type":"tool_use","id":"watch-tool","name":"Monitor","input":{"command":"watch-fixture","timeout_ms":1800000}}]}}));
        completion.observe(&json!({"type":"system","subtype":"task_started","task_id":"watch-task","tool_use_id":"watch-tool"}));
        completion.observe(&json!({"type":"user","tool_use_result":{"taskId":"watch-task","timeoutMs":1800000,"persistent":false},"message":{"content":[{"type":"tool_result","tool_use_id":"watch-tool","content":"Monitor started"}]}}));
        completion.result();
        completion.observe(&json!({"type":"system","subtype":"session_state_changed","state":"idle"}));
        assert!(!completion.ready(false), "native idle while Monitor is alive is only a waiting interval");
        completion.observe(&json!({"type":"system","subtype":"session_state_changed","state":"running"}));
        completion.observe(&json!({"type":"assistant","message":{"content":[{"type":"text","text":"第一部分已完成，继续处理第二部分。"}]}}));
        completion.result();
        completion.observe(&json!({"type":"system","subtype":"session_state_changed","state":"idle"}));
        assert!(!completion.ready(false), "a second progress reply must not finish the task either");
        completion.observe(&json!({"type":"system","subtype":"task_notification","task_id":"watch-task","status":"completed"}));
        completion.observe(&json!({"type":"system","subtype":"session_state_changed","state":"running"}));
        completion.observe(&json!({"type":"assistant","message":{"content":[{"type":"text","text":"两部分均已完成并核对。"}]}}));
        completion.result();
        completion.observe(&json!({"type":"system","subtype":"session_state_changed","state":"idle"}));
        assert!(completion.ready(false));
    }

    #[test]
    fn foreground_shell_yielded_to_background_waits_for_its_terminal_event() {
        let mut completion = RunCompletion::default();
        completion.observe(&json!({"type":"assistant","message":{"content":[{"type":"tool_use","id":"shell","name":"Bash","input":{"command":"finite-fixture","timeout":300000}}]}}));
        completion.observe(&json!({"type":"system","subtype":"task_started","task_id":"shell-task","tool_use_id":"shell"}));
        completion.observe(&json!({"type":"user","tool_use_result":{"backgroundTaskId":"shell-task","timedOutAfterMs":300000,"interrupted":false},"message":{"content":[{"type":"tool_result","tool_use_id":"shell","content":"Command continues in background"}]}}));
        completion.result();
        completion.observe(&json!({"type":"system","subtype":"session_state_changed","state":"idle"}));
        assert!(!completion.ready(false));
        completion.observe(&json!({"type":"system","subtype":"task_updated","task_id":"shell-task","patch":{"status":"completed"}}));
        completion.observe(&json!({"type":"system","subtype":"session_state_changed","state":"running"}));
        completion.observe(&json!({"type":"assistant","message":{"content":[{"type":"text","text":"命令执行完毕，结果核对通过。"}]}}));
        completion.result();
        assert!(!completion.ready(false), "wait for the parent's idle after its final response");
        completion.observe(&json!({"type":"system","subtype":"session_state_changed","state":"idle"}));
        assert!(completion.ready(false));
    }

    #[test]
    fn normal_commands_and_explicitly_detached_servers_do_not_hold_a_finished_run() {
        for detached in [false, true] {
            let mut completion = RunCompletion::default();
            completion.observe(&json!({"type":"assistant","message":{"content":[{"type":"tool_use","id":"shell","name":"Bash","input":{"command":"fixture","run_in_background":detached}}]}}));
            completion.observe(&json!({"type":"system","subtype":"task_started","task_id":"server","tool_use_id":"shell"}));
            completion.observe(&json!({"type":"user","tool_use_result":if detached {json!({"backgroundTaskId":"server"})} else {json!({"stdout":"done"})},"message":{"content":[{"type":"tool_result","tool_use_id":"shell","content":"done"}]}}));
            completion.result();
            completion.observe(&json!({"type":"system","subtype":"session_state_changed","state":"idle"}));
            assert!(completion.ready(false));
        }
    }

    #[test]
    fn monitor_terminal_events_before_launch_ack_are_not_revived_by_late_progress() {
        for status in ["completed", "failed", "stopped", "killed"] {
            let mut completion = RunCompletion::default();
            completion.observe(&json!({"type":"assistant","message":{"content":[{"type":"tool_use","id":"watch","name":"Monitor","input":{}}]}}));
            completion.observe(&json!({"type":"system","subtype":"task_started","task_id":"watch-task","tool_use_id":"watch"}));
            completion.observe(&json!({"type":"system","subtype":"task_updated","task_id":"watch-task","patch":{"status":status}}));
            completion.observe(&json!({"type":"system","subtype":"task_progress","task_id":"watch-task","tool_use_id":"watch"}));
            completion.observe(&json!({"type":"user","tool_use_result":{"taskId":"watch-task"},"message":{"content":[{"type":"tool_result","tool_use_id":"watch","content":"Watch launched"}]}}));
            completion.result();
            completion.observe(&json!({"type":"system","subtype":"session_state_changed","state":"idle"}));
            assert!(completion.ready(false), "{status} must remain terminal");
        }
    }

    #[test]
    fn all_monitors_must_finish_and_user_stop_can_end_a_waiting_run() {
        let mut completion = RunCompletion::default();
        for id in ["first", "second"] {
            completion.observe(&json!({"type":"assistant","message":{"content":[{"type":"tool_use","id":id,"name":"Monitor","input":{}}]}}));
            // Older launches can be identified by their structured result
            // without a separate task_started event.
            completion.observe(&json!({"type":"user","tool_use_result":{"taskId":id},"message":{"content":[{"type":"tool_result","tool_use_id":id,"content":"Watch started"}]}}));
        }
        completion.result();
        completion.observe(&json!({"type":"system","subtype":"session_state_changed","state":"idle"}));
        completion.observe(&json!({"type":"system","subtype":"task_notification","task_id":"first","status":"completed"}));
        assert!(!completion.can_finish(false, false));
        assert!(completion.can_finish(false, true), "Stop must not wait for a monitor timeout");
        completion.finished();
        completion.observe(&json!({"type":"system","subtype":"task_progress","task_id":"second","tool_use_id":"second"}));
        completion.result();
        assert!(completion.ready(false), "a later turn must not inherit a stopped watch");
    }
    #[test]
    fn native_async_agent_report_updates_the_original_tool_without_main_context_pollution() {
        let mut stream=Stream::default();
        stream.translate(&json!({"type":"assistant","message":{"id":"m","model":"glm-5.3","content":[{"type":"tool_use","id":"a","name":"Agent","input":{"description":"normal-demo"}}]}}),"n","t");
        let launched=stream.translate(&json!({"type":"user","tool_use_result":{"status":"async_launched","isAsync":true,"agentId":"child-a"},"message":{"content":[{"type":"tool_result","tool_use_id":"a","content":"Async agent launched successfully.\nagentId: child-a (internal ID)"}]}}),"n","t");
        assert!(stream.tasks.pending());
        assert_eq!(launched[0]["params"]["item"]["subagentStatus"],"running");
        let child=stream.translate(&json!({"type":"assistant","parent_tool_use_id":"a","message":{"id":"child-message","model":"glm-5.3","content":[{"type":"text","text":"# 子代理报告\nCHILD_TEXT_DONE"}]}}),"n","t");
        assert_eq!(child.len(),1);
        assert_eq!(child[0]["params"]["item"]["subagentResult"],"# 子代理报告\nCHILD_TEXT_DONE");
        assert_ne!(stream.message_id,"child-message");
        // Task progress is lifecycle metadata, not primary-model token usage.
        stream.translate(&json!({"type":"system","subtype":"task_progress","task_id":"child-a","usage":{"total_tokens":99999}}),"n","t");
        assert!(stream.context_tokens.is_none());
        let completed=stream.translate(&json!({"type":"user","origin":{"kind":"task-notification"},"message":{"content":"<task-notification><task-id>child-a</task-id><tool-use-id>a</tool-use-id><status>completed</status><result>完整报告\nCHILD_DONE</result></task-notification>"}}),"n","t");
        assert!(!stream.tasks.pending());
        assert_eq!(completed[0]["params"]["item"]["id"],"a");
        assert_eq!(completed[0]["params"]["item"]["subagentResult"],"完整报告\nCHILD_DONE");
        assert_eq!(completed[0]["params"]["turnId"],"t");
    }
    #[test]
    fn planning_keeps_native_workflow_tools_without_widening_permissions() {
        for (read_only, permission, native) in [(true,"full","plan"),(false,"read","plan"),(false,"ask","manual")] {
            assert_eq!(permission_args(read_only,permission,false).unwrap(), vec!["--permission-mode",native,"--tools","default"]);
        }
        assert!(permission_args(false,"invalid",false).is_err());
    }
    #[test]
    fn only_main_agent_results_can_end_the_turn() {
        for result in [
            json!({"type":"result","subtype":"success"}),
            json!({"type":"result","parent_tool_use_id":null,"is_error":true}),
        ] { assert!(is_main_result(&result)); }
        for result in [
            json!({"type":"result","parent_tool_use_id":"planning-task","subtype":"success"}),
            json!({"type":"result","parent_tool_use_id":"planning-task","is_error":true}),
            json!({"type":"assistant","parent_tool_use_id":null}),
        ] { assert!(!is_main_result(&result)); }
    }
    #[test]
    fn sdk_error_arrays_and_limit_reasons_are_not_lost() {
        let result = json!({"type":"result","subtype":"error_during_execution","is_error":true,
            "errors":["context window exceeded", "provider request failed"]});
        assert_eq!(result_failure(&result).unwrap(), "context window exceeded\nprovider request failed");
        assert!(result_failure(&json!({"subtype":"error_max_turns","is_error":true})).unwrap().contains("轮次上限"));
        assert_eq!(result_failure(&json!({"is_error":true,"result":"network disconnected"})), Some("network disconnected".into()));
        assert!(result_failure(&json!({"type":"result","subtype":"success","result":"done"})).is_none());
        assert!(result_failure(&json!({"is_error":true,"errors":["中文".repeat(10000)]})).unwrap().len() <= 4096);
    }
    #[test]
    fn plan_confirmation_sets_execution_mode_without_rewriting_the_plan() {
        let input = json!({"plan":"# 完整计划\n\n1. 实现\n2. 验证","allowedPrompts":[{"tool":"Bash","prompt":"运行测试"}]});
        let reply = tool_response(
            &json!("ExitPlanMode"),
            &input,
            &json!({"decision":"accept"}),
        )
        .unwrap();
        assert_eq!(reply, json!({"behavior":"allow","updatedInput":input,"updatedPermissions":[{"type":"setMode","mode":"acceptEdits","destination":"session"}]}));
        let revised = tool_response(
            &json!("ExitPlanMode"),
            &input,
            &json!({"decision":"decline","feedback":"  先实现图片预览，视频稍后  "}),
        )
        .unwrap();
        assert_eq!(revised["behavior"], "deny");
        assert!(revised.get("updatedInput").is_none());
        assert!(revised["message"]
            .as_str()
            .unwrap()
            .contains("先实现图片预览，视频稍后"));
        let empty = tool_response(
            &json!("ExitPlanMode"),
            &input,
            &json!({"decision":"decline"}),
        )
        .unwrap();
        assert_eq!(empty["behavior"], "deny");
        assert!(empty["message"].as_str().unwrap().contains("暂不执行"));
    }

    #[test]
    fn explicit_plan_execution_permissions_are_validated_and_session_scoped() {
        for (permission, native) in [("full", "bypassPermissions"), ("edit", "acceptEdits"), ("auto", "auto"), ("ask", "manual"), ("strict", "manual"), ("deny", "dontAsk")] {
            let response = tool_response(&json!("ExitPlanMode"), &json!({"plan":"实现与验证"}), &json!({"decision":"accept","executionPermission":permission})).unwrap();
            assert_eq!(response["updatedPermissions"], json!([{"type":"setMode","mode":native,"destination":"session"}]));
        }
        for permission in [json!("read"), json!("invalid"), json!(null), json!(123)] {
            assert!(tool_response(&json!("ExitPlanMode"), &json!({}), &json!({"decision":"accept","executionPermission":permission})).is_err());
        }
        let ordinary = tool_response(&json!("Write"), &json!({"file_path":"index.html"}), &json!({"decision":"accept","executionPermission":"full"})).unwrap();
        assert!(ordinary.get("updatedPermissions").is_none());
        let denied = tool_response(&json!("ExitPlanMode"), &json!({}), &json!({"decision":"decline","executionPermission":"full"})).unwrap();
        assert!(denied.get("updatedPermissions").is_none());
    }

    #[test]
    fn confirmed_plan_updates_reuse_and_steering_configuration() {
        let before = json!(["route",{"tools":[]},"session","D:/project","model",true,"read","high"]).to_string();
        let after = execution_signature(&before, "full").unwrap();
        let value: Value = serde_json::from_str(&after).unwrap();
        assert_eq!(value, json!(["route",{"tools":[]},"session","D:/project","model",false,"full","high"]));
        assert!(crate::client_features::validate_steering_settings(&after,"full",Some("high")).is_ok());
        assert!(crate::client_features::validate_steering_settings(&after,"read",Some("high")).is_err());
        assert!(execution_signature("{}", "edit").is_err());
        let controller = json!(["route",{},"session","D:/project","model",true,true,"read","high"]).to_string();
        let after = execution_signature(&controller,"full").unwrap();
        assert_eq!(serde_json::from_str::<Value>(&after).unwrap()[5], true);
        assert!(crate::client_features::validate_steering_settings(&after,"full",Some("high")).is_ok());
    }
    #[test]
    fn controller_has_communication_and_coordination_tools_even_with_full_access() {
        for permission in ["read","ask","full"] {
            let args=permission_args(false,permission,true).unwrap();
            assert_eq!(args.iter().filter(|arg|arg.as_str()=="--tools").count(),1);
            let tools=args.last().unwrap().split(',').collect::<Vec<_>>();
            assert!(tools.contains(&"ToolSearch") && tools.contains(&"AskUserQuestion"));
            for project_tool in ["Read","Grep","Glob","Bash","Write","Edit","Agent","Task","Skill"] { assert!(!tools.contains(&project_tool)); }
            assert_eq!(permission_args(false,permission,false).unwrap().last().unwrap(),"default");
        }
    }
    #[test]
    fn linked_worker_disables_subagents_without_removing_project_tools() {
        assert_eq!(worker_tool_args(true), ["--disallowedTools", "Agent,Task"]);
        assert!(worker_tool_args(false).is_empty());
        for permission in ["read", "ask", "full"] {
            let args = permission_args(false, permission, false).unwrap();
            assert_eq!(args.last().unwrap(), "default");
            let mode = crate::client_features::claude_native_permission(permission).unwrap();
            assert_eq!(args[1], mode);
        }
    }

    #[test]
    fn plan_feedback_is_bounded_and_does_not_change_other_tool_responses() {
        let reply = tool_response(
            &json!("ExitPlanMode"),
            &json!({}),
            &json!({"decision":"decline","feedback":"中".repeat(20000)}),
        )
        .unwrap();
        assert!(reply["message"].as_str().unwrap().len() < 17 * 1024);
        let ordinary = tool_response(
            &json!("Bash"),
            &json!({}),
            &json!({"decision":"decline","feedback":"修改意见"}),
        )
        .unwrap();
        assert_eq!(
            ordinary,
            json!({"behavior":"deny","message":"用户拒绝了本次操作"})
        );
        assert!(tool_response(&json!("ExitPlanMode"), &json!({}), &json!({"answers":{}})).is_err());
        let questions = json!({"questions":[{"question":"显示方式？"}]});
        let answered = tool_response(
            &json!("AskUserQuestion"),
            &questions,
            &json!({"answers":{"0":{"answers":["面板"]}}}),
        )
        .unwrap();
        assert_eq!(answered["updatedInput"]["answers"]["显示方式？"], "面板");
        assert!(tool_response(
            &json!("AskUserQuestion"),
            &questions,
            &json!({"answers":{"0":{"answers":[]}}})
        )
        .is_err());
    }

    #[test]
    fn native_context_snapshot_keeps_the_cli_percentage_and_identifies_estimates() {
        // Captured shape from the real non-interactive get_context_usage control
        // response, driven by an isolated local Anthropic fixture.
        let mut response = json!({"subtype":"success","response":{"totalTokens":70000,"maxTokens":1000000,"percentage":7,"model":"claude-sonnet-5-5","apiUsage":{"input_tokens":10000,"cache_read_input_tokens":60000,"output_tokens":2000}}});
        let data = native_context_usage(&response).unwrap();
        assert_eq!(data["contextTokens"], 70000);
        assert_eq!(data["contextPercent"], 7.0);
        assert_eq!(data["contextSource"], "claude");
        assert_eq!(data["contextApproximate"], false);
        response["response"]["percentage"] = json!(8);
        assert_eq!(native_context_usage(&response).unwrap()["contextPercent"], 8.0);
        response["response"]["apiUsage"] = Value::Null;
        assert_eq!(native_context_usage(&response).unwrap()["contextApproximate"], true);
        for (key, value) in [("maxTokens", json!(0)), ("totalTokens", Value::Null), ("percentage", json!(-1)), ("percentage", json!(101))] {
            let mut invalid = response.clone();
            invalid["response"][key] = value;
            assert!(native_context_usage(&invalid).is_err());
        }
        assert!(native_context_usage(&json!({"subtype":"error","error":"unknown control request"})).is_err());
        assert!(context_reply_is_current("turn", "turn", false));
        assert!(!context_reply_is_current("old", "new", false));
        assert!(!context_reply_is_current("turn", "turn", true));
        assert!(!context_reply_is_current("", "", false));
        let store = crate::storage::Store::from_connection(rusqlite::Connection::open_in_memory().unwrap()).unwrap();
        let project = store.add_project(Path::new("D:/context-binding-fixture")).unwrap();
        let session = store.create_session(&project.id, Some("before-model".into())).unwrap();
        store.bind_native(&session.id, "native").unwrap();
        let mut session = store.session(&session.id).unwrap();
        assert!(context_binding_matches(&session, "native", Some("before-model")));
        // A same-connection model switch can retain the native thread ID.
        session.model = Some("after-model".into());
        assert!(!context_binding_matches(&session, "native", Some("before-model")));
        session.native_id = None;
        assert!(!context_binding_matches(&session, "native", Some("after-model")));
    }

    #[test]
    fn native_snapshot_is_retained_until_new_input_is_measured_and_cleared_on_compaction() {
        let native = native_context_usage(&json!({"subtype":"success","response":{"totalTokens":70000,"maxTokens":1000000,"percentage":7,"apiUsage":{"input_tokens":70000}}})).unwrap();
        let mut stream = Stream { model_context_window: Some(1000000), native_context: Some(native), ..Stream::default() };
        assert_eq!(stream.context_usage()["contextPercent"], 7.0);
        stream.begin_message();
        stream.observe_usage(&json!({"input_tokens":0,"output_tokens":0}));
        assert_eq!(stream.context_usage()["contextPercent"], 7.0);
        stream.observe_usage(&json!({"input_tokens":80000,"output_tokens":2000}));
        let data = stream.context_usage();
        assert_eq!(data["contextTokens"], 80000);
        assert!(data["contextPercent"].is_null());
        assert_eq!(data["contextSource"], "usage");
        assert_eq!(data["contextApproximate"], true);
        assert_eq!(data["last"]["totalTokens"], 82000);
        stream.reset_context();
        assert!(stream.context_usage()["contextTokens"].is_null());
        assert!(stream.context_usage()["contextPercent"].is_null());
    }

    #[test]
    fn context_updates_match_claude_input_only_formula_not_aggregate_turn_usage() {
        let mut stream = Stream::default();
        let start = |id: &str, usage: Value| json!({"type":"stream_event","event":{"type":"message_start","message":{"id":id,"model":"glm-fixture","usage":usage}}});
        let updates = stream.translate(&start("one", json!({"input_tokens":10,"cache_read_input_tokens":100,"cache_creation_input_tokens":20,"output_tokens":1})), "n", "t");
        assert_eq!(updates[0]["params"]["tokenUsage"]["contextTokens"], 130);
        let updates = stream.translate(&json!({"type":"stream_event","event":{"type":"message_delta","usage":{"input_tokens":10,"output_tokens":15}}}), "n", "t");
        assert_eq!(updates[0]["params"]["tokenUsage"]["contextTokens"], 130);
        assert_eq!(
            updates[0]["params"]["tokenUsage"]["last"]["inputTokens"],
            130
        );
        let updates = stream.translate(
            &start("two", json!({"input_tokens":20,"output_tokens":0})),
            "n",
            "t",
        );
        assert_eq!(updates[0]["params"]["tokenUsage"]["contextTokens"], 20);
        assert_eq!(stream.context_usage()["last"]["cachedInputTokens"], 0);
        assert_eq!(stream.context_usage()["total"], json!({}));
    }
    #[test]
    fn completed_assistant_context_skips_subagents_and_resets_after_compaction() {
        let mut stream = Stream::default();
        let message = json!({"type":"assistant","message":{"id":"one","usage":{"input_tokens":12,"cache_read_input_tokens":8,"output_tokens":5},"content":[]}});
        let events = stream.translate(&message, "n", "t");
        assert_eq!(events[0]["params"]["tokenUsage"]["contextTokens"], 20);
        let mut child = message;
        child["parent_tool_use_id"] = json!("child");
        child["message"]["usage"]["input_tokens"] = json!(999);
        assert!(stream.translate(&child, "n", "t").is_empty());
        assert_eq!(stream.context_usage()["contextTokens"], 20);
        stream.translate(&json!({"type":"assistant","message":{"id":"two","usage":{"input_tokens":12,"output_tokens":1},"content":[]}}), "n", "t");
        assert_eq!(stream.context_usage()["contextTokens"], 12);
        assert_eq!(stream.context_usage()["last"]["cachedInputTokens"], 0);
        stream.reset_context();
        assert!(stream.context_usage()["contextTokens"].is_null());
        stream.observe_usage(&json!({"input_tokens":0}));
        assert!(stream.context_usage()["contextTokens"].is_null());
    }
    #[test]
    fn native_auto_compaction_resets_usage_and_continues_the_same_turn() {
        let mut stream=Stream {model:"glm-5.3".into(),model_context_window:Some(1_000_000),declared_context:Some(("glm-5.3".into(),1_000_000)),..Stream::default()};
        let assistant=|id:&str,input:u64|json!({"type":"assistant","message":{"id":id,"model":"glm-5.3","usage":{"input_tokens":input,"output_tokens":1},"content":[]}});
        stream.translate(&assistant("before",899999),"native","same-turn");
        let compact=stream.compact_boundary(&json!({"compact_metadata":{"trigger":"auto","pre_tokens":900000}}),"native","same-turn");
        assert!(compact.iter().all(|event|event["params"]["turnId"]=="same-turn" && event["method"]!="turn/completed"));
        assert!(compact[0]["params"]["tokenUsage"]["contextTokens"].is_null());
        assert_eq!(compact[0]["params"]["tokenUsage"]["modelContextWindow"],1_000_000);
        let after=stream.translate(&assistant("after",12000),"native","same-turn");
        assert_eq!(after[0]["params"]["turnId"],"same-turn");
        assert_eq!(after[0]["params"]["tokenUsage"]["contextTokens"],12000);
        assert_eq!(after[0]["params"]["tokenUsage"]["modelContextWindow"],1_000_000);
    }
    #[test]
    fn native_capacity_wins_over_declared_fallback_and_cli_variant_matches_true_api_model() {
        let mut stream=Stream {model:"glm-5.3".into(),declared_context:Some(("glm-5.3[1m]".into(),1_000_000)),model_context_window:Some(1_000_000),..Stream::default()};
        stream.observe_model("GLM-5.3");
        assert_eq!(stream.context_usage()["modelContextWindow"],1_000_000);
        let result=json!({"usage":{},"modelUsage":{"glm-5.3[1m]":{"contextWindow":900000},"glm-5.3":{"contextWindow":200000}}});
        let usage=stream.result_usage(&result,&mut InputState::default());
        assert_eq!(usage["modelContextWindow"],900000);
        stream.observe_model("different-private-model");
        assert!(stream.context_usage()["modelContextWindow"].is_null());
    }
    #[test]
    fn late_cache_counts_and_sdk_placeholders_do_not_zero_measured_context() {
        let mut stream = Stream::default();
        let start = |id: &str| json!({"type":"stream_event","event":{"type":"message_start","message":{"id":id,"model":"provider-model","usage":{"input_tokens":0,"cache_read_input_tokens":0,"output_tokens":0}}}});
        let events = stream.translate(&start("one"), "n", "t");
        assert!(events[0]["params"]["tokenUsage"]["contextTokens"].is_null());
        let delta = json!({"type":"stream_event","event":{"type":"message_delta","usage":{"cache_read_input_tokens":"24000","cache_creation_input_tokens":100,"output_tokens":300}}});
        let events = stream.translate(&delta, "n", "t");
        assert_eq!(events[0]["params"]["tokenUsage"]["contextTokens"], 24100);
        stream.translate(&json!({"type":"assistant","message":{"id":"one","model":"provider-model","usage":{"input_tokens":0,"output_tokens":0},"content":[]}}), "n", "t");
        assert_eq!(stream.context_usage()["contextTokens"], 24100);
        stream.observe_usage(&json!({"input_tokens":0,"cache_read_input_tokens":0,"cache_creation_input_tokens":0,"output_tokens":1}));
        assert_eq!(stream.context_usage()["contextTokens"], 24100);
        let events = stream.translate(&start("two"), "n", "t");
        assert_eq!(events[0]["params"]["tokenUsage"]["contextTokens"], 24100);
        stream.observe_usage(&json!({"input_tokens":12000,"output_tokens":1}));
        assert_eq!(stream.context_usage()["contextTokens"], 12000);
        stream.observe_usage(&json!({"output_tokens":300}));
        stream.observe_usage(&json!({"input_tokens":12000,"output_tokens":1}));
        assert_eq!(stream.context_usage()["contextTokens"], 12000);
        stream.begin_message();
        stream.observe_model("different-model");
        assert!(stream.context_usage()["contextTokens"].is_null());
    }
    #[test]
    fn result_only_usage_is_context_only_for_a_single_request() {
        let mut stream = Stream::default();
        let mut inputs = InputState::default();
        let mut result = json!({"num_turns":1,"usage":{"input_tokens":647,"cache_read_input_tokens":31232,"output_tokens":348},"modelUsage":{"provider-model":{"contextWindow":128000}}});
        let data = stream.result_usage(&result, &mut inputs);
        assert_eq!(data["contextTokens"], 31879);
        assert_eq!(data["modelContextWindow"], 128000);
        assert_eq!(data["total"]["inputTokens"], 31879);
        stream.reset_context();
        result["num_turns"] = json!(4);
        let data = stream.result_usage(&result, &mut inputs);
        assert!(data["contextTokens"].is_null());
        assert_eq!(data["total"]["inputTokens"], 63758);
        stream.observe_usage(&json!({"input_tokens":15000,"output_tokens":12}));
        let data = stream.result_usage(&result, &mut inputs);
        assert_eq!(data["contextTokens"], 15000);
        assert_eq!(data["last"]["inputTokens"], 15000);
    }
    #[test]
    fn context_capacity_matches_the_active_model_instead_of_first_subagent() {
        let stream = Stream {
            model: "glm-fixture".into(),
            ..Stream::default()
        };
        let models = json!({"modelUsage":{"child-model":{"contextWindow":1000000},"glm-fixture":{"contextWindow":128000}}});
        assert_eq!(stream.context_window(&models), Some(128000));
        let unknown = Stream::default();
        assert!(unknown.context_window(&models).is_none());
        assert_eq!(
            unknown.context_window(&json!({"modelUsage":{"one":{"contextWindow":128000}}})),
            Some(128000)
        );
    }
    #[test]
    fn a_result_does_not_consume_a_still_queued_prompt() {
        let mut state = InputState::default();
        state.pending.insert("supplement".into());
        assert!(state
            .consume(&json!({"type":"result","user_message_uuid":"first"}))
            .is_empty());
        assert!(!state.pending.is_empty());
        assert_eq!(
            state.consume(&json!({"type":"user","uuid":"supplement","isReplay":true})),
            vec!["supplement"]
        );
        assert!(state.pending.is_empty());
    }
    #[test]
    fn coalesced_result_consumes_all_our_uuids_once() {
        let mut state = InputState::default();
        state.pending.extend(["a".into(), "b".into()]);
        let consumed = state.consume(&json!({"type":"result","user_message_uuid":"b","user_message_uuids":["a","b","unknown"]}));
        assert_eq!(consumed, vec!["a", "b"]);
        assert!(state.pending.is_empty());
    }
    #[test]
    fn continuation_usage_adds_tokens_but_differences_cumulative_cost() {
        let mut state = InputState {
            cost_baseline: Some(0.0),
            ..InputState::default()
        };
        let result = |cost| json!({"usage":{"input_tokens":20,"output_tokens":12,"output_tokens_details":{"thinking_tokens":3}},"total_cost_usd":cost});
        state.usage(&result(0.2));
        let second = state.usage(&result(0.4));
        assert_eq!(second["total"]["totalTokens"], 64);
        assert_eq!(second["total"]["reasoningOutputTokens"], 6);
        assert_eq!(second["costUsd"], 0.4);
        state.next_turn();
        let third = state.usage(&result(0.6));
        assert_eq!(third["total"]["totalTokens"], 32);
        assert!((third["costUsd"].as_f64().unwrap() - 0.2).abs() < 0.0001);
        let mut resumed = InputState::default();
        assert!(resumed.usage(&result(10.0))["costUsd"].is_null());
        assert_eq!(resumed.usage(&result(10.2))["total"]["totalTokens"], 64);
    }
    #[test]
    fn tool_screenshots_reach_media_normalization_without_entering_plain_text() {
        let mut stream = Stream::default();
        let result = stream.translate(&json!({"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"shot","content":[{"type":"text","text":"已截图"},{"type":"image","source":{"type":"base64","media_type":"image/png","data":"encoded-image"}}]}]}}), "n", "t");
        assert_eq!(result[0]["params"]["item"]["output"], "已截图");
        assert_eq!(
            result[0]["params"]["item"]["contentItems"][1]["source"]["data"],
            "encoded-image"
        );
        let reply = stream.translate(&json!({"type":"assistant","message":{"id":"picture","content":[{"type":"image","data":"encoded-image","mimeType":"image/png"}]}}), "n", "t");
        assert_eq!(reply[0]["params"]["item"]["type"], "agentMessage");
        assert_eq!(reply[0]["params"]["item"]["text"], "");
        assert_eq!(
            reply[0]["params"]["item"]["contentItems"][0]["type"],
            "image"
        );
    }
    #[test]
    fn streamed_chinese_final_and_tool_result_keep_identity() {
        let mut stream = Stream::default();
        stream.translate(
            &json!({"type":"stream_event","event":{"type":"message_start","message":{"id":"m1"}}}),
            "n",
            "t",
        );
        let delta=stream.translate(&json!({"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"你好🧋"}}}),"n","t");
        assert_eq!(delta[0]["params"]["itemId"], "m1");
        let done=stream.translate(&json!({"type":"assistant","message":{"id":"m1","content":[{"type":"text","text":"你好🧋"},{"type":"tool_use","id":"tool1","name":"Read","input":{"file_path":"中文.txt"}}]}}),"n","t");
        assert_eq!(done[0]["params"]["item"]["id"], "m1");
        assert!(stream.partial("n", "t").is_empty());
        let result=stream.translate(&json!({"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"tool1","content":"文件内容"}]}}),"n","t");
        assert_eq!(result[0]["params"]["item"]["output"], "文件内容");
        assert!(stream.tools.is_empty());
    }
    #[test]
    fn streamed_reasoning_and_single_block_snapshots_share_one_activity() {
        for snapshot_before_stop in [false, true] {
            let mut stream = Stream::default();
            let mut activity = protocol::ActivityBuffer::default();
            let partial = |event: Value| json!({"type":"stream_event","event":event});
            let summary = "检查图标与布局";
            let start = partial(json!({"type":"message_start","message":{"id":"fixture-message"}}));
            let thought = partial(json!({"type":"content_block_start","index":1,"content_block":{"type":"thinking","thinking":""}}));
            let delta = partial(json!({"type":"content_block_delta","index":1,"delta":{"type":"thinking_delta","thinking":summary}}));
            let stop = partial(json!({"type":"content_block_stop","index":1}));
            // The stream uses the absolute block index. The assistant snapshot
            // contains just this block, so it appears at index zero.
            let snapshot = json!({"type":"assistant","message":{"id":"fixture-message","content":[{"type":"thinking","thinking":summary}]}});
            let mut inputs = vec![start, thought, delta];
            if snapshot_before_stop {
                inputs.extend([snapshot, stop]);
            } else {
                inputs.extend([stop, snapshot]);
            }
            let mut completed = Vec::new();
            for input in inputs {
                for event in stream.translate(&input, "fixture-thread", "fixture-turn") {
                    if let Some(item) = activity.update(&event).filter(|item| item["type"] == "reasoning" && item["status"] == "completed") {
                        assert_eq!(protocol::reasoning_text(&item), summary);
                        completed.push(item["id"].as_str().unwrap().to_owned());
                    }
                }
            }
            assert_eq!(completed, ["fixture-message-reasoning-1"]);

            for (id, text) in [("fixture-message", "检查剩余细节"), ("another-message", summary)] {
                let snapshot = json!({"type":"assistant","message":{"id":id,"content":[{"type":"thinking","thinking":text}]}});
                let updates = stream.translate(&snapshot, "fixture-thread", "fixture-turn");
                assert_eq!(updates.len(), 1);
                assert_eq!(updates[0]["params"]["item"]["summary"][0], text);
            }
        }
    }

    #[test]
    fn reasoning_and_tool_inputs_are_visible_before_assistant_completion() {
        let mut stream = Stream::default();
        let event = |e: Value| json!({"type":"stream_event","event":e});
        stream.translate(
            &event(json!({"type":"message_start","message":{"id":"m"}})),
            "n",
            "t",
        );
        let start = stream.translate(&event(json!({"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":""}})),"n","t");
        assert_eq!(start[0]["params"]["item"]["type"], "reasoning");
        let delta = stream.translate(&event(json!({"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"先检查中文"}})),"n","t");
        assert_eq!(delta[0]["method"], "item/reasoning/summaryTextDelta");
        let done = stream.translate(
            &event(json!({"type":"content_block_stop","index":0})),
            "n",
            "t",
        );
        assert_eq!(done[0]["params"]["item"]["summary"][0], "先检查中文");
        stream.translate(&event(json!({"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"r","name":"Read","input":{}}})),"n","t");
        let input = stream.translate(&event(json!({"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\"file_path\":\"中文.md\"}"}})),"n","t");
        assert_eq!(input[0]["method"], "item/claudeToolCall/inputDelta");
        let ready = stream.translate(
            &event(json!({"type":"content_block_stop","index":1})),
            "n",
            "t",
        );
        assert_eq!(
            ready[0]["params"]["item"]["arguments"]["file_path"],
            "中文.md"
        );
        let assistant = stream.translate(&json!({"type":"assistant","message":{"id":"m","content":[{"type":"tool_use","id":"r","name":"Read","input":{"file_path":"中文.md"}}]}}),"n","t");
        assert_eq!(assistant[0]["method"], "item/updated");
        let failure = stream.translate(&json!({"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"r","content":"不存在","is_error":true}]}}),"n","t");
        assert_eq!(failure[0]["params"]["item"]["status"], "failed");
    }
}
