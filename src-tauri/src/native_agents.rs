//! Native OpenCode/Gemini ACP and Pi RPC adapters. Prompts/answers are JSONL, never shell commands.
use crate::{
    agents::Launch, client_features, process, protocol, runtime, storage::Session, AppState,
};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    path::Path,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc,
    },
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager};
use tokio::{
    io::{AsyncWriteExt, BufReader},
    process::{Child, ChildStdin},
    sync::{mpsc, oneshot, Mutex, Notify},
};
mod gemini;
pub(crate) mod antigravity;
pub(crate) mod gemini_accounts;
pub(crate) mod google_plan;
mod mapper;
pub(crate) mod preparation;
mod requests;
use mapper::*;
use requests::*;

fn init() -> Value {
    json!({"protocolVersion":1,"clientInfo":{"name":"SuperCode","version":env!("CARGO_PKG_VERSION")},"clientCapabilities":{"fs":{"readTextFile":false,"writeTextFile":false},"terminal":false}})
}
fn is_acp(agent: &str) -> bool {
    matches!(agent, "opencode" | "opencode-v2" | "gemini")
}
fn validate_acp(agent: &str, initialized: &Value) -> Result<(), String> {
    if initialized["protocolVersion"] != 1 {
        return Err(format!(
            "{} ACP 版本不兼容，请更新",
            crate::agents::name(agent)
        ));
    }
    if matches!(agent, "opencode" | "opencode-v2") {
        if let Some(version) = initialized["agentInfo"]["version"].as_str() {
            crate::agents::compatible_version(agent, version)?;
        }
    }
    if agent == "gemini" && initialized["agentInfo"]["name"].as_str().is_some_and(|name| name.to_ascii_lowercase().contains("antigravity")) {
        return antigravity::validate(initialized);
    }
    if agent == "gemini" {
        let version = initialized["agentInfo"]["version"]
            .as_str()
            .ok_or("Gemini CLI 未提供版本，无法验证受管权限；请修复安装后使用")?;
        let parsed = crate::agent_versions::installed_version(version)
            .ok_or("无法识别 Gemini CLI 版本，请修复安装后使用")?;
        if parsed < semver::Version::new(0, 63, 0) {
            return Err("Gemini CLI 需要 0.63.0 或以上版本，请更新或修复安装后使用".into());
        }
    }
    Ok(())
}
pub async fn probe_cancel(
    agent: &str,
    launch: &Launch,
    cwd: &Path,
    cancel: &Arc<AtomicBool>,
) -> Result<(), String> {
    if agent == "pi" {
        let version = crate::agents::capture(launch, &["--version"], cwd).await?;
        crate::agents::compatible_version(agent, &version)?;
    }
    match agent {
        "opencode" | "opencode-v2" | "gemini" | "pi" | "codex" => {
            let pi = agent == "pi";
            let mut env = vec![];
            let args = if agent == "gemini" && antigravity::is_launch(launch) {
                antigravity::args("ask")
            } else if agent == "gemini" {
                let home = gemini::home(
                    &std::env::temp_dir().join("supercode-native-probes"),
                    None,
                    true,
                );
                let (args, values) = gemini::configure(&home, &json!({}), "summary", cwd).await?;
                env = values;
                args
            } else if pi {
                vec![
                    "--mode".into(),
                    "rpc".into(),
                    "--no-session".into(),
                    "--no-extensions".into(),
                    "--no-skills".into(),
                    "--no-mcp".into(),
                ]
            } else if agent == "codex" {
                vec!["app-server".into()]
            } else {
                vec!["acp".into()]
            };
            let (client, mut events) = Client::start(launch, &args, cwd, &env, pi, None).await?;
            let drain = tokio::spawn(async move {
                while let Some(v) = events.recv().await {
                    if v["type"] == "supercode_disconnected" {
                        break;
                    }
                }
            });
            let request = client
                .request(
                    if pi { "get_state" } else { "initialize" },
                    if pi { json!({}) } else if agent=="codex" {json!({"clientInfo":{"name":"supercode","version":env!("CARGO_PKG_VERSION")},"capabilities":{"experimentalApi":true}})}else { init() },
                    45,
                );
            let result = tokio::select! {result=request=>result,_=wait_cancel(cancel)=>Err("已取消连接测试".into())};
            client.close().await;
            drain.abort();
            let data = result?;
            if is_acp(agent) {
                validate_acp(agent, &data)?;
            }
            Ok(())
        }
        "claude" => {
            let help = tokio::select! {v=crate::agents::capture(launch,&["--help"],cwd)=>v?,_=wait_cancel(cancel)=>return Err("已取消连接测试".into())};
            if !help.contains("--input-format") {
                return Err("Claude CLI 不支持双向协议，请更新".into());
            }
            Ok(())
        }
        _ => Err("Agent 无效".into()),
    }
}
async fn wait_cancel(cancel: &AtomicBool) {
    while !cancel.load(Ordering::Relaxed) {
        tokio::time::sleep(Duration::from_millis(150)).await;
    }
}
#[derive(Default)]
pub struct Runtime {
    pub client: Mutex<Option<Arc<Turn>>>,
    warm: Mutex<Option<Warm>>,
    pub(crate) preparation: preparation::Preparation,
    sessions: crate::session_runtimes::Sessions<Runtime>,
}
struct Warm {
    client: Arc<Client>,
    rx: mpsc::Receiver<Value>,
    native: String,
    session: String,
    config: Value,
    defaults: Value,
    signature: String,
    used: i64,
}
pub struct Turn {
    client: Arc<Client>,
    pub requests: Arc<Mutex<HashMap<String, Value>>>,
    session: String,
    native: String,
    turn: String,
    agent: String,
    stopped: AtomicBool,
    accepting: AtomicBool,
    inputs_pending: AtomicU64,
    input_done: Notify,
    settled: AtomicBool,
    prompt_accepted: AtomicBool,
    prompt_ready: Notify,
    started: AtomicBool,
    stop_done: AtomicBool,
    signature: String,
}

fn verified_concurrent_prompt(version: Option<&str>) -> bool {
    // ACP has no advertised steering capability. This exact release was source-audited
    // and exercised with concurrent prompts; newer ACP implementations may reject them.
    version == Some("1.18.23")
}
impl Turn {
    pub fn pid(&self) -> u32 {
        self.client.pid
    }
    fn after_setup(&self, native: String) -> Self {
        Self {
            client: self.client.clone(),
            requests: self.requests.clone(),
            session: self.session.clone(),
            native,
            turn: self.turn.clone(),
            agent: self.agent.clone(),
            stopped: AtomicBool::new(false),
            accepting: AtomicBool::new(true),
            inputs_pending: AtomicU64::new(0),
            input_done: Notify::new(),
            settled: AtomicBool::new(false),
            prompt_accepted: AtomicBool::new(false),
            prompt_ready: Notify::new(),
            started: AtomicBool::new(false),
            stop_done: AtomicBool::new(true),
            signature: self.signature.clone(),
        }
    }
}
fn publish(app: &AppHandle, value: Value) {
    runtime::publish_event(app, value);
}
fn event(t: &Turn, method: &str, mut p: Value) -> Value {
    p["threadId"] = t.native.clone().into();
    p["turnId"] = t.turn.clone().into();
    p["appSessionId"] = t.session.clone().into();
    json!({"method":method,"params":p})
}
impl Runtime {
    pub fn for_session(&self, id: &str) -> Arc<Runtime> {
        self.sessions.get(id)
    }
    pub async fn clients(&self) -> Vec<Arc<Turn>> {
        let mut clients = self.client.lock().await.iter().cloned().collect::<Vec<_>>();
        for (_, runtime) in self.sessions.entries() {
            clients.extend(runtime.client.lock().await.iter().cloned());
        }
        clients
    }
    pub async fn warm_pids(&self) -> Vec<u32> {
        let mut pids = self.warm_pid().await.into_iter().collect::<Vec<_>>();
        for (_, runtime) in self.sessions.entries() {
            pids.extend(runtime.warm_pid().await);
        }
        pids
    }
    pub async fn steering_mode(&self, session: &str) -> &'static str {
        let runtime = self.for_session(session);
        let slot = runtime.client.lock().await;
        if let Some(t) = slot.as_ref().filter(|t| t.session == session) {
            if t.agent == "pi" || t.client.concurrent_prompt.load(Ordering::Acquire) {
                return "native";
            }
        }
        "interrupt"
    }
    pub async fn warm_pid(&self) -> Option<u32> {
        self.warm.lock().await.as_ref().map(|c| c.client.pid)
    }
    pub async fn release_idle(&self) {
        self.preparation.expire().await;
        for (id, runtime) in self.sessions.entries() {
            runtime.release_idle_local().await;
            if runtime.client.lock().await.is_none() && runtime.warm.lock().await.is_none() {
                self.sessions.remove_idle(&id, &runtime);
            }
        }
        self.release_idle_local().await;
    }
    async fn release_idle_local(&self) {
        let mut warm = self.warm.lock().await;
        if warm
            .as_ref()
            .is_some_and(|c| crate::storage::now().saturating_sub(c.used) >= 300)
        {
            if let Some(c) = warm.take() {
                c.client.close().await;
            }
        }
    }
    pub async fn steer(
        &self,
        app: &AppHandle,
        session: &str,
        expected: &str,
        followup_id: &str,
        content: Vec<Value>,
        permission: &str,
        effort: Option<&str>,
    ) -> Result<(), String> {
        let runtime = self.for_session(session);
        let slot = runtime.client.lock().await;
        let t = slot.as_ref().cloned().ok_or("Agent 尚未启动")?;
        if t.session != session
            || t.turn != expected
            || !t.accepting.load(Ordering::Acquire)
            || t.stopped.load(Ordering::Acquire)
        {
            return Err("当前任务已变化，请重新发送".into());
        }
        client_features::validate_steering_settings(&t.signature, permission, effort)?;
        let (method, params) = if t.agent == "pi" {
            let mut p = prompt_content("pi", &content, "");
            // prompt's streamingBehavior also starts a run if the previous run settled
            // just before this JSONL command was read. steer alone leaves an idle queue stranded.
            p["streamingBehavior"] = json!("steer");
            ("prompt", p)
        } else if t.agent == "opencode" && t.client.concurrent_prompt.load(Ordering::Acquire) {
            (
                "session/prompt",
                json!({"sessionId":t.native,"prompt":prompt_content("opencode",&content,"")}),
            )
        } else {
            return Err("本机 OpenCode ACP 版本未验证并行补充消息，请使用停止并引导".into());
        };
        t.inputs_pending.fetch_add(1, Ordering::AcqRel);
        let (id, rx) = match t.client.begin_request(method, params).await {
            Ok(v) => v,
            Err(e) => {
                t.inputs_pending.fetch_sub(1, Ordering::AcqRel);
                t.input_done.notify_one();
                return Err(e);
            }
        };
        let app = app.clone();
        let followup_id = followup_id.to_owned();
        tokio::spawn(async move {
            let reply = tokio::time::timeout(Duration::from_secs(3600), rx).await;
            t.client.pending.lock().await.remove(&id);
            match reply {
                Ok(Ok(Ok(v))) if v["stopReason"] == "cancelled" => {
                    crate::outbox::native_failed(&app, &followup_id, "任务已停止，补充消息尚未完成")
                }
                Ok(Ok(Ok(_))) => crate::outbox::native_consumed(&app, &followup_id),
                Ok(Ok(Err(e))) => crate::outbox::native_failed(&app, &followup_id, &e),
                _ => crate::outbox::native_failed(
                    &app,
                    &followup_id,
                    "Agent 尚未确认补充消息，消息已保留",
                ),
            }
            t.inputs_pending.fetch_sub(1, Ordering::AcqRel);
            t.input_done.notify_one();
        });
        Ok(())
    }
    pub async fn shutdown(&self) {
        self.preparation.clear().await;
        for (_, runtime) in self.sessions.entries() {
            runtime.shutdown_local().await;
        }
        self.shutdown_local().await;
    }
    async fn shutdown_local(&self) {
        if let Some(c) = self.warm.lock().await.take() {
            c.client.close().await;
        }
        if let Some(turn) = self.client.lock().await.take() {
            turn.stopped.store(true, Ordering::Relaxed);
            turn.client.close().await;
        }
    }
    pub async fn interrupt(&self, session: &str) -> Result<(), String> {
        let runtime = self.for_session(session);
        let slot = runtime.client.lock().await;
        let t = slot.clone().ok_or("Agent 尚未启动")?;
        if t.session != session {
            return Err("此会话没有运行中的任务".into());
        }
        if !t.accepting.load(Ordering::Acquire)
            && (t.prompt_accepted.load(Ordering::Acquire)
                || t.started.load(Ordering::Acquire)
                || !t.stop_done.load(Ordering::Acquire))
        {
            // Completion owns the connection now; a late stop must not cancel
            // the next prompt after this client is moved into the warm cache.
            return Err("当前任务已结束或正在停止".into());
        }
        t.stop_done.store(false, Ordering::Release);
        t.stopped.store(true, Ordering::Relaxed);
        let accepting = t.accepting.swap(false, Ordering::AcqRel);
        drop(slot);
        // During setup no prompt exists yet. ACP cancellation before the session
        // loop starts may be ignored, so close early starts rather than let work
        // begin after the user has stopped it.
        if !t.started.load(Ordering::Acquire) && (!accepting || t.agent != "pi") {
            t.client.close().await;
            return Ok(());
        }
        let result = if t.agent == "pi" {
            // Pi input hooks are asynchronous. abort before prompt acceptance
            // can otherwise race with a run that has not started yet.
            let ready = tokio::time::timeout(Duration::from_secs(10), async {
                while !t.prompt_accepted.load(Ordering::Acquire) {
                    t.prompt_ready.notified().await;
                }
            })
            .await;
            if ready.is_err() {
                t.client.close().await;
                return Ok(());
            }
            // Already-submitted steering can still be inside an asynchronous input
            // hook. Let its acceptance settle before clearing, so it cannot refill
            // the native queue after cancellation.
            let admitted = tokio::time::timeout(Duration::from_secs(10), async {
                while t.inputs_pending.load(Ordering::Acquire) > 0 {
                    tokio::time::sleep(Duration::from_millis(20)).await;
                }
            })
            .await;
            if admitted.is_err() || t.client.request("clear_queue", json!({}), 5).await.is_err() {
                t.client.close().await;
                return Ok(());
            }
            // Pi abort otherwise continues queued messages. Clear first, then
            // abort; a final clear also removes work queued by cancellation hooks.
            match t.client.request("abort", json!({}), 10).await {
                Ok(_) => t
                    .client
                    .request("clear_queue", json!({}), 5)
                    .await
                    .map(|_| ()),
                Err(e) => Err(e),
            }
        } else {
            t.client.write(json!({"jsonrpc":"2.0","method":"session/cancel","params":{"sessionId":t.native}})).await
        };
        if result.is_err() {
            t.client.close().await;
        }
        t.stop_done.store(true, Ordering::Release);
        t.input_done.notify_one();
        Ok(())
    }
    pub async fn respond(&self, app: &AppHandle, id: Value, result: Value) -> Result<(), String> {
        let id = id.as_str().ok_or("请求 ID 无效")?;
        let mut selected = None;
        for turn in self.clients().await {
            if turn.requests.lock().await.contains_key(id) {
                selected = Some(turn);
                break;
            }
        }
        let t = selected.ok_or("该请求已结束")?;
        let request = t
            .requests
            .lock()
            .await
            .get(id)
            .cloned()
            .ok_or("该请求已结束")?;
        let wire = permission_reply(&request, &result, &t.agent)?;
        t.client.write(wire).await?;
        t.requests.lock().await.remove(id);
        let current = if let Some(runtime) = self.sessions.existing(&t.session) {
            runtime
                .client
                .lock()
                .await
                .as_ref()
                .filter(|active| {
                    active.turn == t.turn && Arc::ptr_eq(&active.requests, &t.requests)
                })
                .cloned()
        } else {
            None
        };
        publish(
            app,
            event(
                current.as_deref().unwrap_or(&t),
                "serverRequest/resolved",
                json!({"requestId":id}),
            ),
        );
        Ok(())
    }
}
fn permission_reply(request: &Value, result: &Value, agent: &str) -> Result<Value, String> {
    let raw = &request["params"]["nativeRequest"];
    if is_acp(agent) {
        let options = raw["params"]["options"]
            .as_array()
            .ok_or("ACP 审批选项无效")?;
        let accepted = result["decision"] == "accept";
        let option = options.iter().find(|o| {
            o["kind"]
                == if accepted {
                    "allow_once"
                } else {
                    "reject_once"
                }
        });
        let outcome = option
            .map(|o| json!({"outcome":"selected","optionId":o["optionId"]}))
            .unwrap_or(json!({"outcome":"cancelled"}));
        if accepted && option.is_none() {
            return Err("该请求不支持本次允许".into());
        }
        Ok(json!({"jsonrpc":"2.0","id":raw["id"],"result":{"outcome":outcome}}))
    } else {
        let mut wire = json!({"type":"extension_ui_response","id":raw["id"]});
        if raw["method"] == "confirm" {
            wire["confirmed"] = json!(result["decision"] == "accept");
        } else if let Some(value) = result["answers"]["0"]["answers"]
            .as_array()
            .and_then(|v| v.first())
            .and_then(Value::as_str)
        {
            if raw["method"] == "select"
                && !raw["options"]
                    .as_array()
                    .is_some_and(|a| a.iter().any(|o| o == value))
            {
                return Err("请选择提供的选项".into());
            }
            wire["value"] = value.into();
        } else {
            wire["cancelled"] = true.into();
        }
        Ok(wire)
    }
}
fn user_request(t: &Turn, raw: Value) -> Option<Value> {
    let rawid = raw.get("id")?;
    let id = format!(
        "{}:{}:{}",
        t.agent,
        t.session,
        rawid
            .as_str()
            .map(str::to_owned)
            .unwrap_or_else(|| rawid.to_string())
    );
    if is_acp(&t.agent) && raw["method"] == "session/request_permission" {
        if raw["params"]["sessionId"] != t.native && t.accepting.load(Ordering::Acquire) {
            return None;
        }
        return Some(
            json!({"id":id,"method":"claude/tool/requestApproval","params":{"threadId":t.native,"turnId":t.turn,"appSessionId":t.session,"reason":raw["params"]["toolCall"]["title"],"input":raw["params"]["toolCall"],"nativeRequest":raw}}),
        );
    }
    if t.agent == "pi" && raw["type"] == "extension_ui_request" {
        if raw["method"] == "confirm" {
            return Some(
                json!({"id":id,"method":"claude/tool/requestApproval","params":{"threadId":t.native,"turnId":t.turn,"reason":raw["title"],"input":raw["message"],"nativeRequest":raw}}),
            );
        }
        if matches!(raw["method"].as_str(), Some("select" | "input" | "editor")) {
            let options: Vec<Value> = raw["options"]
                .as_array()
                .map(|v| {
                    v.iter()
                        .map(|v| json!({"label":v,"description":""}))
                        .collect()
                })
                .unwrap_or_default();
            return Some(
                json!({"id":id,"method":"item/tool/requestUserInput","params":{"threadId":t.native,"turnId":t.turn,"questions":[{"id":"0","question":raw["title"],"options":options}],"nativeRequest":raw}}),
            );
        }
    }
    None
}
async fn setup_events<T>(
    app: &AppHandle,
    t: &Arc<Turn>,
    rx: &mut mpsc::Receiver<Value>,
    future: impl std::future::Future<Output = Result<T, String>>,
) -> Result<T, String> {
    tokio::pin!(future);
    loop {
        tokio::select! {
            result=&mut future=>{
                let result=result?;
                // The reader queues replay before resolving the session RPC.
                // Consume those queued rows here, preserving requests/commands,
                // so resumed history cannot appear as new turn output.
                while let Ok(value)=rx.try_recv(){consume_setup_event(app,t,value).await?;}
                return Ok(result);
            },
            value=rx.recv()=>{
                let value=value.ok_or("Agent 在准备会话时退出")?;
                consume_setup_event(app,t,value).await?;
            },
            _=tokio::time::sleep(Duration::from_millis(200)),if t.stopped.load(Ordering::Relaxed)=>return Err("已停止准备会话".into()),
        }
    }
}
async fn consume_setup_event(app: &AppHandle, t: &Arc<Turn>, value: Value) -> Result<(), String> {
    native_capabilities(app, &t.session, &value);
    if value["type"] == "supercode_disconnected" {
        return Err("Agent 在准备会话时退出".into());
    }
    if let Some(request) = user_request(t, value.clone()) {
        t.requests
            .lock()
            .await
            .insert(request["id"].as_str().unwrap().into(), request.clone());
        publish(app, request);
    } else if value.get("method").is_some() && value.get("id").is_some() {
        t.client.write(json!({"jsonrpc":"2.0","id":value["id"],"error":{"code":-32601,"message":"Client capability not supported"}})).await?;
    } else if value["type"] == "extension_error" {
        return Err(protocol::bounded(
            value["error"].as_str().unwrap_or("Pi 扩展加载失败"),
            4096,
        ));
    }
    Ok(())
}
fn mcp_for_session(app:&AppHandle,agent:&str,id:Option<&str>)->Result<Value,String>{
    let acp = is_acp(agent);
    let servers = client_features::servers_for_session(app,id)?;
    let mut rows = vec![];
    let mut object = serde_json::Map::new();
    for s in servers.into_iter().filter(|s| s.enabled) {
        let s = crate::desktop_control::wrap(app, s, agent)?;
        let name = format!(
            "supercode_{}",
            s.id.chars()
                .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
                .collect::<String>()
        );
        if acp {
            rows.push(mcp_entry(&s, &name, true));
        } else {
            let entry = mcp_entry(&s, &name, false);
            object.insert(name, entry);
        }
    }
    Ok(if acp {
        json!(rows)
    } else {
        Value::Object(object)
    })
}
fn mcp_entry(s: &client_features::ToolServer, name: &str, acp: bool) -> Value {
    match (acp, &s.url) {
        (true, None) => json!({"name":name,"command":s.command,"args":s.args,"env":[]}),
        (true, Some(url)) => json!({"name":name,"type":"http","url":url,"headers":[]}),
        (false, None) => json!({"command":s.command,"args":s.args,"timeout":120}),
        (false, Some(url)) => json!({"url":url,"timeout":120}),
    }
}
fn opencode_config(config: &Value, permission: &str) -> Value {
    let rule = if permission == "full" { "allow" } else { "ask" };
    let mut value = json!({"autoupdate":false,"compaction":{"auto":true},"permission":{"*":rule}});
    if permission == "read" {
        value["permission"] =
            json!({"*":"deny","read":"allow","glob":"allow","grep":"allow","list":"allow"});
    }
    if permission == "summary" {
        value["permission"] = json!({"*":"deny"});
    }
    if config["_supercodeController"] == true {
        let role = json!({"*":"deny","supercode_linkage_*":"allow","question":"allow","todoread":"allow","todowrite":"allow"});
        value["permission"] = role.clone();
        value["agent"] = json!({"build":{"permission":role},"plan":{"permission":role}});
    } else if config["_supercodeSingleWorker"] == true {
        value["permission"]["task"] = json!("deny");
        value["agent"] = json!({"build":{"permission":{"task":"deny"}},"plan":{"permission":{"task":"deny"}}});
    }
    if config["baseUrl"].is_string() {
        let npm = match config["protocol"].as_str() {
            Some("anthropic") => "@ai-sdk/anthropic",
            Some("responses") => "@ai-sdk/openai",
            Some("gemini") => "@ai-sdk/google",
            _ => "@ai-sdk/openai-compatible",
        };
        let native = &config["opencodeProvider"];
        let models = runtime_model_ids(config)
            .into_iter()
            .map(|m| {
                let mut definition = native["models"]
                    .get(&m)
                    .filter(|v| v.is_object())
                    .cloned()
                    .unwrap_or_else(|| json!({"name":m}));
                // OpenCode's optional limit object requires BOTH context and
                // output. Do not create a partial declaration from context-only
                // metadata: that prevents the CLI from starting at all.
                if !definition["limit"]["context"].is_number() && crate::model_context::positive(&definition["limit"]["output"]).is_some() {
                    if let Some(capacity) = crate::model_context::for_model(config, &m) {
                        if !definition["limit"].is_object() {
                            definition["limit"] = json!({});
                        }
                        definition["limit"]["context"] = json!(capacity);
                    }
                }
                (wire_model(config, &m), definition)
            })
            .collect::<serde_json::Map<String, Value>>();
        let mut options = native["options"].as_object().cloned().unwrap_or_default();
        options.insert(
            "baseURL".into(),
            if native.is_object() && config["protocol"] != "gemini" {
                config["baseUrl"].clone()
            } else {
                json!(sdk_base(config))
            },
        );
        options.insert(
            "apiKey".into(),
            json!(crate::providers::key(config).unwrap_or("")),
        );
        value["provider"] = json!({"supercode":{"npm":npm,"name":native["name"].as_str().unwrap_or("SuperCode"),"options":options,"models":models}});
    }
    value
}
fn snapshot_preference(store: &crate::storage::Store, agent: &str) -> Result<Option<bool>, String> {
    (agent == "opencode-v2").then(|| store.opencode_v2_snapshots()).transpose()
}

fn opencode_environment(
    config: &Value,
    permission: &str,
    snapshots: Option<bool>,
) -> Vec<(String, String)> {
    let official = config["official"] == true;
    let mut settings = if official {
        google_plan::opencode_config(config, permission)
    } else {
        opencode_config(config, permission)
    };
    // Only v2 understands "snapshots". Scope it to this child process, never
    // edit the user's OpenCode config or their project's Git configuration.
    if let Some(enabled) = snapshots {
        settings["snapshots"] = json!(enabled);
        // SuperCode names the chat from the first user message. The native
        // title agent would submit the entire first prompt a second time.
        settings["agents"]["title"]["disabled"] = json!(true);
    } else {
        settings["agent"]["title"]["disable"] = json!(true);
    }
    let mut env = vec![("OPENCODE_CONFIG_CONTENT".into(), settings.to_string())];
    if !official {
        env.push(("OPENCODE_DISABLE_AUTOUPDATE".into(), "true".into()));
        // A parent terminal may disable compaction. Managed chats keep native
        // automatic compaction enabled without changing global/project files.
        env.push(("OPENCODE_DISABLE_AUTOCOMPACT".into(), "false".into()));
    }
    env
}
// AI SDK appends /messages; the other Anthropic SDKs append /v1/messages.
fn sdk_base(config: &Value) -> String {
    let base = config["baseUrl"]
        .as_str()
        .unwrap_or("")
        .trim_end_matches('/');
    if config["protocol"] == "gemini" {
        // OpenCode's Google SDK and Pi set apiVersion="" and append /models.
        // Their base includes the version, unlike Gemini CLI's Google GenAI SDK.
        crate::providers::gemini_api_base(base)
    } else if config["protocol"] == "anthropic" && !base.ends_with("/v1") {
        format!("{base}/v1")
    } else {
        base.to_owned()
    }
}
fn wire_model(config: &Value, id: &str) -> String {
    // Native declarations use literal model IDs, including any suffix.
    if config["providerId"] == "magpie" || config["opencodeProvider"].is_object() || config["piProvider"].is_object() {
        return id.to_owned();
    }
    if config["protocol"] == "anthropic" {
        for suffix in ["[1m]", "[256k]"] {
            if id.to_ascii_lowercase().ends_with(suffix) {
                return id[..id.len() - suffix.len()].to_owned();
            }
        }
    }
    id.to_owned()
}
fn gateway_startup_model(mut config: Value, selected: Option<&str>) -> Value {
    // A live gateway catalog can expose a model added while a task was active,
    // when the persistence guard deliberately deferred saving that directory.
    if config["providerId"] == "magpie" {
        if let Some(selected) = selected {
            let metadata = config["modelMetadata"].get(selected).cloned();
            config["model"] = json!(selected);
            config["models"] = json!([selected]);
            config["modelMetadata"] = metadata.map(|metadata| json!({selected:metadata})).unwrap_or_else(|| json!({}));
        }
    }
    config
}
fn runtime_model_ids(config: &Value) -> Vec<String> {
    // SuperCode owns the gateway picker. Avoid copying a large directory into
    // every native process merely to run one selected model.
    if config["providerId"] == "magpie" {
        return crate::providers::real_claude_model(config, None).into_iter().collect();
    }
    crate::providers::model_ids(config)
}
fn pi_provider_config(config: &Value) -> Option<Value> {
    let base = config["baseUrl"].as_str()?;
    let native = &config["piProvider"];
    let mut provider = native.as_object().cloned().unwrap_or_default();
    let mut seen = std::collections::HashSet::new();
    let models = runtime_model_ids(config)
        .into_iter()
        .filter_map(|m| {
            let id = wire_model(config, &m);
            if !seen.insert(id.clone()) {
                return None;
            }
            let input = if native.is_object() {
                json!(["text"])
            } else {
                json!(["text", "image"])
            };
            let context = crate::model_context::for_model(config, &m).unwrap_or(128000);
            let mut definition = json!({
                "id": id, "name": m, "reasoning": !native.is_object(), "input": input,
                "contextWindow": context, "maxTokens": 8192,
                "cost": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0}
            });
            if let Some(saved) = native["models"]
                .as_array()
                .and_then(|models| models.iter().find(|model| model["id"] == m))
                .and_then(Value::as_object)
            {
                let cost = definition["cost"].as_object().unwrap().clone();
                definition.as_object_mut().unwrap().extend(saved.clone());
                if let Some(saved_cost) = saved.get("cost").and_then(Value::as_object) {
                    let mut cost = cost;
                    cost.extend(saved_cost.clone());
                    definition["cost"] = Value::Object(cost);
                }
            }
            if definition["api"] == "google-generative-ai"
                || (config["protocol"] == "gemini" && definition["api"].is_null())
            {
                if let Some(base) = definition["baseUrl"].as_str() {
                    definition["baseUrl"] = json!(crate::providers::gemini_api_base(base));
                }
            }
            Some(definition)
        })
        .collect::<Vec<_>>();
    provider.insert(
        "baseUrl".into(),
        json!(if config["protocol"] == "gemini" {
            sdk_base(config)
        } else {
            base.to_owned()
        }),
    );
    provider.insert(
        "apiKey".into(),
        json!(crate::providers::key(config).unwrap_or("")),
    );
    provider.insert(
        "api".into(),
        json!(match config["protocol"].as_str() {
            Some("anthropic") => "anthropic-messages",
            Some("responses") => "openai-responses",
            Some("gemini") => "google-generative-ai",
            _ => "openai-completions",
        }),
    );
    provider.insert("models".into(), json!(models));
    Some(Value::Object(provider))
}
const PI_EXTENSION: &str = r#"import * as fs from 'node:fs/promises';
import * as path from 'node:path';
export default function(pi) {
  const config = JSON.parse(process.env.SUPERCODE_PI_CONFIG || '{}');
  const snapshots = new Map();
  let snapshotBytes = 0;
  const limit = 256 * 1024;
  const inside = (root, target) => { const relative=path.relative(root,target); return relative!== '..' && !relative.startsWith('..'+path.sep) && !path.isAbsolute(relative); };
  async function targetPath(cwd, input) {
    if (typeof input.path !== 'string') return null;
    const root=await fs.realpath(cwd), target=path.resolve(root,input.path);
    let ancestor=target, missing=[];
    while (true) {
      try { ancestor=await fs.realpath(ancestor); break; }
      catch (error) { if (error.code!=='ENOENT' || missing.length>=32) throw error; missing.unshift(path.basename(ancestor)); ancestor=path.dirname(ancestor); }
    }
    const resolved=path.join(ancestor,...missing);
    return inside(root,resolved) ? {absolute:resolved,path:path.relative(root,resolved).replaceAll('\\','/')} : null;
  }
  async function readSnapshot(target) {
    try {
      if ((await fs.stat(target)).size>limit) throw new Error('snapshot too large');
      const bytes=await fs.readFile(target);
      if (bytes.length>limit) throw new Error('snapshot too large');
      return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);
    } catch(error) { if(error.code==='ENOENT') return null; throw error; }
  }
  for (const [name, server] of Object.entries(config.mcp || {})) pi.registerMcpServer(name, server);
  if (config.provider) pi.registerProvider('supercode', config.provider);
  pi.on('tool_call', async (event, ctx) => {
    if (config.permission === 'summary') return {block:true,reason:'Summary does not allow tools'};
    if (config.controller) {
      if (!/^(?:mcp(?:__|[_.:/]))?supercode_linkage(?:__|[_.:/])/.test(event.toolName)) return {block:true,reason:'Project search, reading, design and execution belong to the configured executor. Use the linkage tools.'};
      // The dispatcher preserves the user's permission on the worker. Its
      // coordination calls must remain available while designing in read mode.
      return;
    }
    if (config.singleWorker && event.toolName === 'subagent') return {block:true,reason:'This chat uses one executor. Complete the task in this session without creating subagents.'};
    const desktopRead = event.toolName.includes('supercode_computer') && /(?:__|[./:])desktop_(?:list_windows|snapshot)$/.test(event.toolName);
    const read = ['read', 'grep', 'find', 'ls', 'glob'].includes(event.toolName) || desktopRead;
    if (config.permission === 'read' && !read) return {block:true,reason:'Read-only mode'};
    if (config.permission !== 'full' && (!read || config.permission === 'strict')) {
      if (!await ctx.ui.confirm('允许本次工具操作？', event.toolName + '\n' + JSON.stringify(event.input))) return {block:true,reason:'User declined'};
    }
    // Capture inside the native pre-execution hook. A fast write can finish
    // before the desktop consumes its tool_execution_start notification.
    if (['write','edit'].includes(event.toolName) && snapshots.size<64) {
      try {
        const target=await targetPath(ctx.cwd,event.input);
        if (!target) return;
        const before=await readSnapshot(target.absolute), bytes=Buffer.byteLength(before||'','utf8');
        if (snapshotBytes+bytes>2*1024*1024) return;
        snapshots.set(event.toolCallId,{...target,before,bytes}); snapshotBytes+=bytes;
      } catch { /* Keep native execution and the desktop fallback available. */ }
    }
  });
  pi.on('tool_result', async event => {
    const snapshot=snapshots.get(event.toolCallId);
    if (!snapshot) return;
    snapshots.delete(event.toolCallId); snapshotBytes-=snapshot.bytes;
    try {
      const after=await readSnapshot(snapshot.absolute);
      return {details:{...(event.details||{}),supercodeFileChange:{path:snapshot.path,before:snapshot.before,after}}};
    } catch { /* Large/binary files retain their original native result. */ }
  });
  pi.on('agent_end', () => { snapshots.clear(); snapshotBytes=0; });
}"#;
async fn prepare_pi_extension(path: &Path) -> Result<(), String> {
    // Pi instances share this module. Avoid truncating it under a concurrent
    // importer and invalidating the module cache on every new chat.
    static WRITE: Mutex<()> = Mutex::const_new(());
    let _write = WRITE.lock().await;
    match tokio::fs::read(path).await {
        Ok(bytes) if bytes == PI_EXTENSION.as_bytes() => return Ok(()),
        Ok(_) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err(error.to_string()),
    }
    tokio::fs::write(path, PI_EXTENSION.as_bytes()).await.map_err(|e| e.to_string())
}

async fn start_for(
    app: &AppHandle,
    agent: &str,
    cwd: &Path,
    session: Option<&Session>,
    permission: &str,
    startup_model: Option<&str>,
    snapshots: Option<bool>,
) -> Result<(Arc<Client>, mpsc::Receiver<Value>, Value), String> {
    let mut config = app
        .state::<AppState>()
        .store
        .route(agent, session.map(|s| s.id.as_str()))?
        .config;
    let launch = if config["official"] == true && google_plan::provider(agent).is_some() {
        google_plan::require_model(agent, startup_model.or_else(|| session.and_then(|s| s.model.as_deref())))?;
        google_plan::launch(app, agent)?
    } else {
        crate::agents::resolve(app, agent)?
    };
    config = gateway_startup_model(config, startup_model.or_else(|| session.and_then(|s| s.model.as_deref())));
    if agent == "gemini" {
        config = gemini::startup_model(
            config,
            startup_model.or_else(|| session.and_then(|s| s.model.as_deref())),
        );
    }
    start_configured(app, agent, cwd, session, permission, config, &launch, false, snapshots).await
}
async fn start_configured(
    app: &AppHandle,
    agent: &str,
    cwd: &Path,
    session: Option<&Session>,
    permission: &str,
    mut config: Value,
    launch: &Launch,
    connection_test: bool,
    snapshots: Option<bool>,
) -> Result<(Arc<Client>, mpsc::Receiver<Value>, Value), String> {
    let controller = crate::linkage::is_controller(app, session.map(|s| s.id.as_str()))?;
    config["_supercodeController"] = json!(controller);
    config["_supercodeSingleWorker"] = json!(crate::linkage::is_worker(app, session.map(|s| s.id.as_str()))?);
    let mut env = vec![];
    let mut probe_launch = None;
    if let Some(session) = session {
        env.push(("SUPERCODE_SESSION_ID".into(), session.id.clone()));
    }
    let mut args = vec![];
    if matches!(agent, "opencode" | "opencode-v2") {
        args.push("acp".into());
        env.extend(opencode_environment(&config, permission, snapshots));
    } else if agent == "gemini" && antigravity::is_launch(launch) {
        config["_antigravity"] = json!(true);
        if permission != "summary" && (controller || config["_supercodeSingleWorker"] == true) {
            return Err("Antigravity CLI 暂不支持 SuperCode 的 Agent 联动。请为联动任务选择其他 Agent。".into());
        }
        if config["official"] != true {
            let (base, _) = gemini::api_endpoint(&config);
            if !reqwest::Url::parse(&base).ok().is_some_and(|url| url.scheme() == "https" && url.host_str() == Some("generativelanguage.googleapis.com") && url.port().is_none() && url.username().is_empty() && url.password().is_none()) {
                return Err("Antigravity CLI 不支持此 Gemini API 网关。可在 OpenCode 或 Pi 中配置该连接。".into());
            }
            let key = crate::providers::key(&config).ok_or("请先登录 Antigravity，或配置 Gemini API Key。")?;
            env.push(("GEMINI_API_KEY".into(), key.to_owned()));
        }
        args = if connection_test || permission == "summary" {
            antigravity::args(permission)
        } else {
            antigravity::chat_args(app, permission, session.map(|s| s.id.as_str()))?
        };
    } else if agent == "gemini" {
        let home = gemini::home(
            &app.state::<AppState>().data_dir,
            session.map(|s| s.id.as_str()),
            permission == "summary" || session.is_none(),
        );
        let (values, environment) = gemini::configure(&home, &config, permission, cwd).await?;
        args.extend(values);
        env.extend(environment);
        if config["official"] == true {
            gemini_accounts::apply_home(&app.state::<AppState>().data_dir, &config, &mut env)?;
        }
        if connection_test && config["official"] != true {
            probe_launch = gemini::fast_test_launch(launch, &home).await?;
            if probe_launch.is_some() {
                env.push(("GEMINI_CLI_NO_RELAUNCH".into(), "true".into()));
                env.push(("SUPERCODE_GEMINI_PROBE_BASE".into(), gemini::api_endpoint(&config).0));
            }
        }
    } else if agent == "pi" {
        let dir = app.state::<AppState>().data_dir.join("agents/pi-runtime");
        tokio::fs::create_dir_all(&dir)
            .await
            .map_err(|e| e.to_string())?;
        let extension = crate::agents::ordinary(dir.join("supercode.mjs"));
        prepare_pi_extension(&extension).await?;
        args.extend([
            "--mode".into(),
            "rpc".into(),
            "--extension".into(),
            extension.to_string_lossy().into(),
            "--append-system-prompt".into(),
            client_features::native_instructions(app,session.map(|s|s.id.as_str()))?,
        ]);
        if permission == "summary" {
            args.extend([
                "--no-extensions".into(),
                "--no-skills".into(),
                "--no-mcp".into(),
            ]);
        }
        if let Some(s) = session {
            args.extend([
                "--session-id".into(),
                s.native_id
                    .clone()
                    .unwrap_or_else(|| uuid::Uuid::new_v4().to_string()),
                "--session-dir".into(),
                crate::agents::ordinary(dir.join("sessions"))
                    .to_string_lossy()
                    .into(),
            ]);
        } else {
            args.push("--no-session".into());
        }
        let mut settings = json!({"permission":permission,"controller":controller,"singleWorker":config["_supercodeSingleWorker"],"mcp":if permission=="summary"{json!({})}else{mcp_for_session(app,"pi",session.map(|s|s.id.as_str()))?}});
        if let Some(provider) = pi_provider_config(&config) {
            settings["provider"] = provider;
        }
        env.push(("SUPERCODE_PI_CONFIG".into(), settings.to_string()));
    } else if agent == "codex" {
        args.extend(["app-server".into(), "--listen".into(), "stdio://".into()]);
        let mut overrides = crate::ccswitch::codex_overrides(&config)?;
        overrides.extend([
            "mcp_servers={}".into(),
            "features.shell_tool=false".into(),
            "web_search=\"disabled\"".into(),
        ]);
        for value in overrides {
            args.extend(["-c".into(), value]);
        }
        if let Some(key) = crate::providers::key(&config) {
            env.push(("SUPERCODE_PROVIDER_API_KEY".into(), key.to_owned()));
        }
    } else {
        return Err("连接测试不支持此引擎".into());
    }
    crate::runtime_diagnostics::register_secrets(app, &config);
    if !connection_test && permission != "summary"
        && (matches!(agent, "opencode" | "opencode-v2") || config["_antigravity"] == true && config["official"] == true) {
        if let Some(s) = session {
            if let Some((client, events)) = app.state::<AppState>().native.preparation
                .take(s, cwd, launch, &args, &env).await {
                config["_initializedEarly"] = json!(true);
                return Ok((client, events, config));
            }
        }
    }
    let (client, events) = Client::start(
        probe_launch.as_ref().unwrap_or(launch),
        &args,
        cwd,
        &env,
        agent == "pi",
        Some((app.clone(), agent.to_owned(), session.map(|s| s.id.clone()))),
    )
    .await?;
    Ok((client, events, config))
}
// Test an explicitly selected profile in a separate, tool-free process. Never
// replace a chat's runtime or activate the tested profile as the default.
pub async fn test_provider_connection(
    app: &AppHandle,
    profile: &crate::ccswitch::Profile,
    launch: &Launch,
) -> Result<Value, String> {
    let model =
        crate::providers::real_claude_model(&profile.config, None).ok_or("请填写模型 ID")?;
    let cwd = app
        .state::<AppState>()
        .data_dir
        .join("agents/connection-tests");
    tokio::fs::create_dir_all(&cwd)
        .await
        .map_err(|_| "无法创建连接测试目录")?;
    let (client, mut events, config) = start_configured(
        app,
        &profile.agent,
        &cwd,
        None,
        "summary",
        profile.config.clone(),
        launch,
        true,
        snapshot_preference(&app.state::<AppState>().store, &profile.agent)?,
    )
    .await?;
    let result = tokio::time::timeout(
        Duration::from_secs(90),
        probe_completion(&client, &mut events, &profile.agent, &config, &model, &cwd),
    )
    .await;
    client.close().await;
    let text = result
        .map_err(|_| format!("{} 连接测试超时", crate::agents::name(&profile.agent)))??;
    if text.trim().is_empty() {
        return Err("模型没有返回测试回复，请检查模型权限和套餐状态".into());
    }
    Ok(
        json!({"ok":true,"model":model,"protocol":config["protocol"],"verifiedBy":crate::agents::name(&profile.agent)}),
    )
}
async fn probe_request(
    client: &Client,
    events: &mut mpsc::Receiver<Value>,
    method: &str,
    params: Value,
) -> Result<Value, String> {
    let request = client.request(method, params, 60);
    tokio::pin!(request);
    loop {
        tokio::select! {
            result = &mut request => return result,
            event = events.recv() => probe_notification(&event.ok_or("连接测试进程已退出")?)?,
        }
    }
}
fn probe_notification(event: &Value) -> Result<(), String> {
    if event["type"] == "supercode_gemini_probe_failure" {
        let mut message = if event["transportError"] == true {
            "Gemini API 网络请求失败，请检查网络和 API 地址".to_owned()
        } else {
            let status = event["status"].as_u64().filter(|status| (400..=599).contains(status))
                .ok_or("Gemini 连接测试诊断无效")?;
            crate::providers::http_failure(status as u16)
        };
        if let Some(reason) = event["reason"].as_str().filter(|text| !text.is_empty()) {
            message.push_str(&format!("；供应商原因：{}", protocol::bounded(reason, 2048)));
        }
        if let Some(endpoint) = event["endpoint"].as_str() {
            message.push_str(&format!("；请求地址：{}", protocol::bounded(endpoint, 2048)));
        }
        return Err(message);
    }
    if event["type"] == "supercode_disconnected" {
        return Err("连接测试进程已退出，请检查引擎安装和运行日志".into());
    }
    if event["type"] == "extension_error" {
        return Err(protocol::bounded(
            event["error"].as_str().unwrap_or("Pi 扩展加载失败"),
            4096,
        ));
    }
    if event.get("id").is_some()
        && (event.get("method").is_some() || event["type"] == "extension_ui_request")
    {
        return Err("连接测试收到审批请求，测试已停止；请在对话中处理该请求".into());
    }
    Ok(())
}
async fn probe_completion(
    client: &Client,
    events: &mut mpsc::Receiver<Value>,
    agent: &str,
    config: &Value,
    model: &str,
    cwd: &Path,
) -> Result<String, String> {
    let wire = wire_model(config, model);
    let native = if agent == "pi" {
        probe_request(client, events, "get_state", json!({})).await?;
        probe_request(
            client,
            events,
            "set_model",
            json!({"provider":"supercode","modelId":wire}),
        )
        .await?;
        String::new()
    } else if is_acp(agent) {
        let initialized = probe_request(client, events, "initialize", init()).await?;
        validate_acp(agent, &initialized)?;
        if agent == "gemini" && (config["_antigravity"] != true || config["official"] != true) {
            let auth = if config["_antigravity"] == true { json!({"methodId":"gemini-api-key"}) } else { gemini::authentication(config) };
            probe_request(
                client,
                events,
                "authenticate",
                auth,
            )
            .await?;
        }
        let session = probe_request(
            client,
            events,
            "session/new",
            json!({"cwd":cwd,"mcpServers":[]}),
        )
        .await?;
        let id = session["sessionId"]
            .as_str()
            .ok_or("ACP 未返回测试会话 ID")?
            .to_owned();
        if config["_antigravity"] == true {
            antigravity::configure_session(client, &id, &session, "summary", Some(&wire), None).await?;
        } else if agent == "opencode-v2" {
            probe_request(client, events, "session/set_config_option", json!({"sessionId":id,"configId":"model","value":format!("supercode/{wire}")})).await?;
        } else {
            probe_request(
                client,
                events,
                "session/set_model",
                json!({"sessionId":id,"modelId":if agent=="gemini" {wire.clone()}else{format!("supercode/{wire}")}}),
            ).await?;
        }
        id
    } else {
        probe_request(client, events, "initialize", json!({"clientInfo":{"name":"supercode","version":env!("CARGO_PKG_VERSION")},"capabilities":{"experimentalApi":true}})).await?;
        client
            .write(json!({"method":"initialized","params":{}}))
            .await?;
        let table = toml::from_str::<toml::Table>(config["config"].as_str().unwrap_or(""))
            .map_err(|_| "Codex 连接配置无效")?;
        let provider = table.get("model_provider").and_then(toml::Value::as_str);
        let thread = probe_request(client, events, "thread/start", json!({"cwd":cwd,"model":model,"modelProvider":provider,"sandbox":"read-only","approvalPolicy":"untrusted","ephemeral":true,"developerInstructions":"Reply only OK. Do not use tools.","config":{"features.shell_tool":false,"web_search":"disabled"}})).await?;
        thread["thread"]["id"]
            .as_str()
            .ok_or("Codex 未返回测试会话 ID")?
            .to_owned()
    };
    let prompt = "Reply only OK. Do not use tools.";
    let (method, params) = match agent {
        "pi" => ("prompt", json!({"message":prompt,"images":[]})),
        "opencode" | "opencode-v2" | "gemini" => (
            "session/prompt",
            json!({"sessionId":native,"prompt":[{"type":"text","text":prompt}]}),
        ),
        _ => (
            "turn/start",
            json!({"threadId":native,"model":model,"input":[{"type":"text","text":prompt}]}),
        ),
    };
    let request = client.request(method, params, 90);
    tokio::pin!(request);
    let mut acknowledged = false;
    let mut text = String::new();
    let mut failure = None;
    loop {
        tokio::select! {
            result = &mut request, if !acknowledged => {
                let result = result?;
                if is_acp(agent) {
                    if result["stopReason"] == "cancelled" { return Err("ACP 取消了连接测试".into()); }
                    break;
                }
                acknowledged = true;
            },
            event = events.recv() => {
                let event = event.ok_or("连接测试进程已退出")?;
                probe_notification(&event)?;
                if probe_output(&event, agent, &native, &mut text, &mut failure)? { break; }
            },
        }
    }
    while let Ok(event) = events.try_recv() {
        probe_notification(&event)?;
        probe_output(&event, agent, &native, &mut text, &mut failure)?;
    }
    if let Some(error) = failure {
        return Err(error);
    }
    Ok(text)
}
fn probe_output(
    event: &Value,
    agent: &str,
    native: &str,
    text: &mut String,
    failure: &mut Option<String>,
) -> Result<bool, String> {
    if agent == "pi" {
        if event["type"] == "tool_execution_start" {
            return Err("连接测试尝试调用工具，已停止测试".into());
        }
        if event["type"] == "message_update"
            && event["assistantMessageEvent"]["type"] == "text_delta"
        {
            append_probe_text(
                text,
                event["assistantMessageEvent"]["delta"]
                    .as_str()
                    .unwrap_or(""),
            );
        }
        if event["type"] == "message_end" && event["message"]["role"] == "assistant" {
            let message = &event["message"];
            if matches!(message["stopReason"].as_str(), Some("error" | "aborted")) {
                *failure = Some(protocol::bounded(
                    message["errorMessage"]
                        .as_str()
                        .unwrap_or("Pi 模型请求失败"),
                    4096,
                ));
            }
            if text.is_empty() {
                if let Some(parts) = message["content"].as_array() {
                    for part in parts {
                        if part["type"] == "text" {
                            append_probe_text(text, part["text"].as_str().unwrap_or(""));
                        }
                    }
                }
            }
        }
        return Ok(event["type"] == "agent_settled");
    }
    if is_acp(agent) {
        if event["params"]["sessionId"] != native {
            return Ok(false);
        }
        let update = &event["params"]["update"];
        if matches!(
            update["sessionUpdate"].as_str(),
            Some("tool_call" | "tool_call_update")
        ) {
            return Err("连接测试尝试调用工具，已停止测试".into());
        }
        if update["sessionUpdate"] == "agent_message_chunk" && update["content"]["type"] == "text" {
            append_probe_text(text, update["content"]["text"].as_str().unwrap_or(""));
        }
        return Ok(false);
    }
    if event["params"]["threadId"] != native {
        return Ok(false);
    }
    if event["method"] == "error" {
        return Err(protocol::bounded(
            event["params"]["error"]["message"]
                .as_str()
                .unwrap_or("Codex 模型请求失败"),
            4096,
        ));
    }
    if matches!(
        event["method"].as_str(),
        Some("item/started" | "item/completed")
    ) {
        let item = &event["params"]["item"];
        match item["type"].as_str() {
            Some("agentMessage") if event["method"] == "item/completed" => {
                append_probe_text(text, item["text"].as_str().unwrap_or(""))
            }
            Some("userMessage" | "agentMessage" | "reasoning" | "contextCompaction") => {}
            Some(_) => return Err("连接测试尝试调用工具，已停止测试".into()),
            _ => {}
        }
    }
    if event["method"] == "turn/completed" {
        let turn = &event["params"]["turn"];
        if turn["status"] != "completed" {
            *failure = Some(protocol::bounded(
                turn["error"]["message"]
                    .as_str()
                    .unwrap_or("Codex 模型请求失败"),
                4096,
            ));
        }
        return Ok(true);
    }
    Ok(false)
}
fn append_probe_text(text: &mut String, value: &str) {
    let mut end = value.len().min(8192usize.saturating_sub(text.len()));
    while !value.is_char_boundary(end) {
        end -= 1;
    }
    text.push_str(&value[..end]);
}
fn warm_identity_matches(session: &Session, cached_session: &str, cached_native: &str) -> bool {
    // Model handoff and compaction can clear the persisted native binding while
    // the supplier, model and permission signature remain unchanged.
    session.id == cached_session && session.native_id.as_deref() == Some(cached_native)
}
pub async fn send(
    app: &AppHandle,
    s: &Session,
    cwd: &str,
    text: &str,
    model: Option<String>,
    permission: &str,
    content: Vec<Value>,
    metadata: Value,
    effort: Option<String>,
) -> Result<Session, String> {
    let setup_started = std::time::Instant::now();
    let state = app.state::<AppState>();
    let session_runtime = state.native.for_session(&s.id);
    let mut slot = session_runtime.client.lock().await;
    if slot.is_some() {
        return Err("上一任务尚未结束".into());
    }
    let route = state.store.route(&s.agent, Some(&s.id))?;
    // The running ACP process owns its launch settings. Use a single read for
    // both the reuse decision and the new child, even if settings change mid-turn.
    let snapshots = snapshot_preference(&state.store, &s.agent)?;
    let signature = json!([
        route.fingerprint(),
        snapshots,
        client_features::tool_configuration(app)?,
        s.id,
        cwd,
        model.as_ref().or(s.model.as_ref()),
        crate::linkage::is_controller(app, Some(&s.id))?,
        crate::linkage::is_worker(app, Some(&s.id))?,
        permission,
        effort
    ])
    .to_string();
    let cached = session_runtime.warm.lock().await.take();
    let cached = if let Some(c) = cached {
        if warm_identity_matches(s, &c.session, &c.native)
            && c.signature == signature
            && c.client.alive.load(Ordering::Acquire)
        {
            Some(c)
        } else {
            c.client.close().await;
            None
        }
    } else {
        None
    };
    let (client, mut rx, config, resumed) = if let Some(c) = cached {
        (c.client, c.rx, c.config, Some((c.native, c.defaults)))
    } else {
        let (c, r, config) = start_for(
            app,
            &s.agent,
            Path::new(cwd),
            Some(s),
            permission,
            model.as_deref(),
            snapshots,
        )
        .await?;
        (c, r, config, None)
    };
    let reuse = resumed.is_some();
    let startup_kind = if reuse { "reuse" }
        else if config["_initializedEarly"] == true { "prepared" } else { "cold" };
    let boot = Arc::new(Turn {
        client: client.clone(),
        requests: Arc::new(Mutex::new(HashMap::new())),
        session: s.id.clone(),
        native: s.native_id.clone().unwrap_or_else(|| s.id.clone()),
        turn: uuid::Uuid::new_v4().to_string(),
        agent: s.agent.clone(),
        stopped: AtomicBool::new(false),
        accepting: AtomicBool::new(false),
        inputs_pending: AtomicU64::new(0),
        input_done: Notify::new(),
        settled: AtomicBool::new(false),
        prompt_accepted: AtomicBool::new(false),
        prompt_ready: Notify::new(),
        started: AtomicBool::new(false),
        stop_done: AtomicBool::new(true),
        signature: signature.clone(),
    });
    let begin = (|| {
        state.store.bind_native(&s.id, &boot.native)?;
        state.store.set_status(&s.id, "starting", Some(&boot.turn))
    })();
    if let Err(error) = begin {
        client.close().await;
        let _ = state
            .store
            .restore_native_binding(&s.id, s.native_id.as_deref());
        return Err(error);
    }
    *slot = Some(boot.clone());
    drop(slot);
    publish(
        app,
        event(
            &boot,
            "thread/started",
            json!({"thread":{"id":boot.native}}),
        ),
    );
    let agy = config["_antigravity"] == true;
    let remembered = if agy { state.store.antigravity_native(&s.id)? } else { None };
    let resume_native = s.native_id.as_ref().filter(|id| !agy || remembered.as_ref() == Some(*id));
    let startup = if let Some(ready) = resumed {
        Ok(ready)
    } else {
        setup_events(app, &boot, &mut rx, async {
            if s.agent == "pi" {
                let v = client.request("get_state", json!({}), 60).await?;
                let native = v["sessionId"]
                    .as_str()
                    .ok_or("Pi 未返回会话 ID")?
                    .to_owned();
                Ok((native, v))
            } else {
                let init = client.request("initialize", init(), 60).await?;
                client.concurrent_prompt.store(
                    s.agent == "opencode"
                        && verified_concurrent_prompt(init["agentInfo"]["version"].as_str()),
                    Ordering::Release,
                );
                validate_acp(&s.agent, &init)?;
                if s.agent == "gemini" && (!agy || config["official"] != true) {
                    let auth = if agy { json!({"methodId":"gemini-api-key"}) } else { gemini::authentication(&config) };
                    client.request("authenticate", auth, 60).await?;
                }
                let mut p = json!({"cwd":cwd,"mcpServers":mcp_for_session(app,&s.agent,Some(&s.id))?});
                let method = if let Some(native) = resume_native {
                    if init["agentCapabilities"]["loadSession"] != true {
                        return Err(format!(
                            "本机 {} 不支持恢复会话，请更新",
                            crate::agents::name(&s.agent)
                        ));
                    }
                    p["sessionId"] = native.clone().into();
                    "session/load"
                } else {
                    "session/new"
                };
                let v = client.request(method, p, 120).await?;
                let native = resume_native
                    .cloned()
                    .or_else(|| v["sessionId"].as_str().map(str::to_owned))
                    .ok_or("ACP 未返回会话 ID")?;
                Ok((native, v))
            }
        })
        .await
    };
    let (native, defaults) = match startup {
        Ok(v) => v,
        Err(e) => {
            client.close().await;
            session_runtime.client.lock().await.take();
            publish(
                app,
                event(
                    &boot,
                    "turn/completed",
                    json!({"turn":completion_payload(&boot.turn,boot.stopped.load(Ordering::Acquire),false,Some(e.clone()))}),
                ),
            );
            state
                .store
                .restore_native_binding(&s.id, s.native_id.as_deref())?;
            return Err(e);
        }
    };
    // setup_events consumes load replay and preserves pending startup requests.
    let mut selected = model
        .or(s.model.clone())
        .or_else(|| config["model"].as_str().map(str::to_owned))
        .or_else(|| {
            if s.agent == "pi" {
                Some(format!(
                    "{}/{}",
                    defaults["model"]["provider"].as_str()?,
                    defaults["model"]["id"].as_str()?
                ))
            } else {
                defaults["models"]["currentModelId"]
                    .as_str()
                    .map(str::to_owned)
            }
        });
    if agy {
        selected = antigravity::selected_model(&defaults, selected.as_deref());
    }
    let selected_wire = selected.as_ref().map(|m| {
        if s.agent == "gemini" {
            wire_model(&config, m)
        } else if config["baseUrl"].is_string() {
            format!("supercode/{}", wire_model(&config, m))
        } else {
            m.clone()
        }
    });
    let configure = setup_events(app, &boot, &mut rx, async {
        if agy {
            // The warm signature already covers the account, model, effort,
            // permission mode, workspace and tool set of this exact session.
            if reuse { return Ok(()); }
            return antigravity::configure_session(&client, &native, &defaults, permission, selected_wire.as_deref(), effort.as_deref()).await;
        }
        if s.agent == "gemini" {
            let mode = gemini::mode(permission);
            if !defaults["modes"]["availableModes"]
                .as_array()
                .is_some_and(|modes| modes.iter().any(|m| m["id"] == mode))
            {
                return Err(format!("本机 Gemini CLI 不支持 {mode} 模式，请更新"));
            }
            client
                .request(
                    "session/set_mode",
                    json!({"sessionId":native,"modeId":mode}),
                    30,
                )
                .await?;
        }
        if let Some(model) = &selected_wire {
            if s.agent == "pi" {
                let (provider, id) = model
                    .split_once('/')
                    .ok_or("Pi 模型需包含供应商 ID，请从模型列表选择")?;
                client
                    .request("set_model", json!({"provider":provider,"modelId":id}), 30)
                    .await?;
            } else if s.agent == "opencode-v2" || s.agent == "opencode" && defaults["configOptions"].as_array().is_some_and(|options| options.iter().any(|option| option["id"] == "model")) {
                client.request("session/set_config_option", json!({"sessionId":native,"configId":"model","value":model}), 30).await?;
            } else {
                client
                    .request(
                        "session/set_model",
                        json!({"sessionId":native,"modelId":model}),
                        30,
                    )
                    .await?;
            }
        }
        if s.agent == "pi" {
            let commands = client.request("get_commands", json!({}), 30).await?;
            native_capabilities(app, &s.id, &json!({"commands":commands["commands"]}));
            if let Some(effort) = effort.filter(|e| {
                matches!(
                    e.as_str(),
                    "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max"
                )
            }) {
                client
                    .request("set_thinking_level", json!({"level":effort}), 30)
                    .await?;
            }
        }
        Ok::<_, String>(())
    })
    .await;
    if let Err(e) = configure {
        client.close().await;
        session_runtime.client.lock().await.take();
        publish(
            app,
            event(
                &boot,
                "turn/completed",
                json!({"turn":completion_payload(&boot.turn,boot.stopped.load(Ordering::Acquire),false,Some(e.clone()))}),
            ),
        );
        state
            .store
            .restore_native_binding(&s.id, s.native_id.as_deref())?;
        return Err(e);
    }
    let state = app.state::<AppState>();
    if agy && remembered.as_deref() != Some(native.as_str()) {
        state.store.bind_antigravity_native(&s.id, &native)?;
    } else {
        state.store.bind_native(&s.id, &native)?;
    }
    state.store.set_model(&s.id, selected.as_deref())?;
    state.store.save_chat_input(&crate::client_features::user_message_id(&metadata),&s.id,text,&metadata)?;
    if s.title == "新会话" {
        state
            .store
            .rename(&s.id, &text.chars().take(24).collect::<String>())?;
    }
    let turn = Arc::new(boot.after_setup(native));
    // Pi already received its instructions through --append-system-prompt.
    let instructions = if is_acp(&s.agent) {
        client_features::native_instructions(app,Some(&s.id))?
    } else { String::new() };
    let migration_context = if agy && s.native_id.is_some() && resume_native.is_none() {
        antigravity::legacy_context(state.store.messages(&s.id, None)?, text)
    } else { None };
    let mut content = content;
    if let Some(context) = migration_context { content.insert(0, json!({"type":"text","text":context})); }
    let prompt = prompt_content(&s.agent, &content, &instructions);
    let params = if turn.agent == "pi" {
        prompt
    } else {
        json!({"sessionId":turn.native,"prompt":prompt})
    };
    let method = if turn.agent == "pi" {
        "prompt"
    } else {
        "session/prompt"
    };
    let mut slot = session_runtime.client.lock().await;
    if boot.stopped.load(Ordering::Acquire) {
        client.close().await;
        slot.take();
        publish(
            app,
            event(
                &boot,
                "turn/completed",
                json!({"turn":completion_payload(&boot.turn,true,false,None)}),
            ),
        );
        return state.store.session(&s.id);
    }
    // Write before exposing the active turn. Stop/steer must always follow the
    // original prompt on stdin, including immediately after send() returns.
    let prompt_started = std::time::Instant::now();
    let (prompt_id, mut done) = match client.begin_request(method, params).await {
        Ok(v) => v,
        Err(e) => {
            client.close().await;
            slot.take();
            publish(
                app,
                event(
                    &boot,
                    "turn/completed",
                    json!({"turn":completion_payload(&boot.turn,false,false,Some(e.clone()))}),
                ),
            );
            return Err(e);
        }
    };
    let mut pending_requests = turn.requests.lock().await;
    let rebound = rebind_public_requests(
        &mut pending_requests,
        &boot.native,
        &turn.native,
        &turn.session,
    );
    *slot = Some(turn.clone());
    drop(slot);
    publish(
        app,
        event(
            &turn,
            "turn/started",
            json!({"turn":{"id":turn.turn,"status":"running","phase":if turn.agent=="gemini"{Some("awaitingResponse")}else{None}}}),
        ),
    );
    // Re-emit the same IDs after the start notification so restored cards stay
    // visible and unresolved startup requests keep the chat in waiting state.
    for request in rebound {
        publish(app, request);
    }
    drop(pending_requests);
    let model_context_window = if turn.agent == "gemini" {
        selected
            .as_deref()
            .and_then(|model| crate::model_context::for_model(&config, model))
    } else if turn.agent == "pi" {
        selected
            .as_deref()
            .and_then(|model| crate::model_context::for_model(&config, model))
            .or_else(|| {
                defaults["model"]["id"]
                    .as_str()
                    .filter(|id| {
                        selected
                            .as_deref()
                            .is_none_or(|model| model.rsplit('/').next() == Some(*id))
                    })
                    .and_then(|_| {
                        crate::model_context::positive(&defaults["model"]["contextWindow"])
                    })
            })
            .or_else(|| config["baseUrl"].is_string().then_some(128000))
    } else {
        None
    };
    let app = app.clone();
    let workspace = cwd.to_owned();
    tokio::spawn(async move {
        let mut mapped = Mapper {
            workspace: Some(workspace),
            priced: !config["baseUrl"].is_string(),
            model_context_window,
            ..Mapper::default()
        };
        let mut completed = false;
        let mut protocol_finished = false;
        let mut drained = false;
        let mut failure = None;
        let mut response_wait_logged = false;
        let prompt_timeout = tokio::time::sleep(Duration::from_secs(3600));
        tokio::pin!(prompt_timeout);
        let mut checkpoint = tokio::time::interval(Duration::from_secs(1));
        checkpoint.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        loop {
            tokio::select! {
                _=checkpoint.tick()=>{
                    if turn.agent=="gemini" && !response_wait_logged && !completed
                        && !turn.started.load(Ordering::Acquire) && !turn.stopped.load(Ordering::Acquire)
                        && turn.requests.lock().await.is_empty() && prompt_started.elapsed().as_secs()>=15 {
                        response_wait_logged=true;
                        crate::runtime_diagnostics::record(&app,Some(&turn.session),"agent_response_pending",
                            json!({"source":"gemini","pid":client.pid,"turnId":turn.turn,"elapsedSeconds":prompt_started.elapsed().as_secs()}));
                    }
                    for e in mapped.checkpoint(&turn){publish(&app,e);}
                },
                value=rx.recv()=>{let Some(value)=value else{failure=Some("Agent 输出连接已关闭".into());break;};
                    if value["type"]=="supercode_disconnected"{failure=Some("Agent 意外退出".into());break;}
                    if value["type"]=="agent_start" || (value["method"]=="session/update" && value["params"]["sessionId"]==turn.native && matches!(value["params"]["update"]["sessionUpdate"].as_str(),Some("agent_message_chunk"|"agent_thought_chunk"|"tool_call"))) {
                        if !turn.started.swap(true,Ordering::AcqRel) && turn.agent=="gemini" {
                            crate::runtime_diagnostics::record(&app,Some(&turn.session),"agent_first_response",
                                json!({"source":"gemini","pid":client.pid,"turnId":turn.turn,"elapsedSeconds":prompt_started.elapsed().as_secs(),"updateKind":value["params"]["update"]["sessionUpdate"]}));
                        }
                    }
                    if let Some(request)=user_request(&turn,value.clone()){turn.requests.lock().await.insert(request["id"].as_str().unwrap().into(),request.clone());publish(&app,request);continue;}
                    if is_acp(&turn.agent)&&value.get("method").is_some()&&value.get("id").is_some(){let _=client.write(json!({"jsonrpc":"2.0","id":value["id"],"error":{"code":-32601,"message":"Client capability not supported"}})).await;continue;}
                    for e in mapped.map(&turn,&value){if e["method"]!="error" || !turn.stopped.load(Ordering::Relaxed){publish(&app,e);}}
                    native_capabilities(&app,&turn.session,&value);
                    if turn.agent=="pi" {
                        if value["type"]=="agent_start"{turn.settled.store(false,Ordering::Release);}
                        if value["type"]=="agent_settled"{turn.settled.store(true,Ordering::Release);}
                    }
                },
                result=&mut done,if !completed=>{turn.prompt_accepted.store(true,Ordering::Release);turn.prompt_ready.notify_one();match result{Ok(Ok(v))=>{if turn.agent=="gemini"{if let Some(usage)=mapped.observe_gemini_completion(&v){publish(&app,event(&turn,"thread/tokenUsage/updated",json!({"tokenUsage":usage})));}}if is_acp(&turn.agent){if v["stopReason"]=="cancelled"{turn.stopped.store(true,Ordering::Relaxed);}protocol_finished=true;}else if v["disposition"]=="handled"{turn.settled.store(true,Ordering::Release);}}Ok(Err(e))=>{failure=Some(e);break;}Err(_)=>{failure=Some("Agent 请求中断".into());break;}}completed=true;},
                _=&mut prompt_timeout,if !completed=>{failure=Some("Agent 原生 prompt 请求超时".into());break;},
                _=turn.input_done.notified()=>{},
                _=tokio::time::sleep(Duration::from_secs(5)),if turn.stopped.load(Ordering::Relaxed)=>{break;}
            }
            if completed
                && turn.inputs_pending.load(Ordering::Acquire) == 0
                && turn.stop_done.load(Ordering::Acquire)
                && (protocol_finished || turn.settled.load(Ordering::Acquire))
            {
                let slot = session_runtime.client.lock().await;
                turn.accepting.store(false, Ordering::Release);
                if turn.agent == "pi" {
                    let state_request = client.request("get_state", json!({}), 30);
                    tokio::pin!(state_request);
                    let native_state = loop {
                        tokio::select! {
                            _=checkpoint.tick()=>{for e in mapped.checkpoint(&turn){publish(&app,e);}},
                            result=&mut state_request=>break result,
                            value=rx.recv()=>{let Some(value)=value else{break Err("Pi 连接已关闭".into());};
                                if value["type"]=="supercode_disconnected"{break Err("Pi 连接已关闭".into());}
                                if let Some(request)=user_request(&turn,value.clone()){turn.requests.lock().await.insert(request["id"].as_str().unwrap().into(),request.clone());publish(&app,request);}
                                for e in mapped.map(&turn,&value){publish(&app,e);}
                            }
                        }
                    };
                    match native_state {
                        Ok(v)
                            if v["isStreaming"] == true
                                || v["isCompacting"] == true
                                || v["pendingMessageCount"].as_u64().unwrap_or(0) > 0 =>
                        {
                            turn.settled.store(false, Ordering::Release);
                            turn.accepting
                                .store(!turn.stopped.load(Ordering::Acquire), Ordering::Release);
                            drop(slot);
                            continue;
                        }
                        Err(e) => {
                            failure = Some(e);
                            drop(slot);
                            break;
                        }
                        _ => {}
                    }
                }
                drained = true;
                drop(slot);
                break;
            }
        }
        // Ensure queued chunks preceding the prompt response are flushed before final status.
        while let Ok(v) = rx.try_recv() {
            for e in mapped.map(&turn, &v) {
                if e["method"] != "error" || !turn.stopped.load(Ordering::Relaxed) {
                    publish(&app, e);
                }
            }
        }
        for item in mapped.finish(turn.stopped.load(Ordering::Relaxed) || failure.is_some()) {
            publish(&app, event(&turn, "item/completed", json!({"item":item})));
        }
        client.pending.lock().await.remove(&prompt_id);
        turn.requests.lock().await.clear();
        let completion = completion_payload(
            &turn.turn,
            turn.stopped.load(Ordering::Relaxed),
            mapped.failed,
            failure.or(mapped.failure),
        );
        if agy && config["official"] == true && completion["status"] == "completed"
            && mapped.first_text.is_some() && drained {
            app.state::<crate::accounts::Accounts>().antigravity_answered(setup_started).await;
        }
        let mut slot = session_runtime.client.lock().await;
        if slot.as_ref().is_some_and(|v| Arc::ptr_eq(v, &turn)) {
            slot.take();
            if drained
                && matches!(
                    completion["status"].as_str(),
                    Some("completed" | "interrupted")
                )
                && client.alive.load(Ordering::Acquire)
            {
                *session_runtime.warm.lock().await = Some(Warm {
                    client: client.clone(),
                    rx,
                    native: turn.native.clone(),
                    session: turn.session.clone(),
                    config,
                    defaults,
                    signature,
                    used: crate::storage::now(),
                });
            } else {
                client.close().await;
            }
        }
        publish(
            &app,
            event(&turn, "turn/completed", json!({"turn":completion})),
        );
        drop(slot);
        crate::runtime_diagnostics::record(&app, Some(&turn.session), "agent_turn_timing", json!({
            "source":turn.agent, "turnId":turn.turn, "startup":startup_kind,
            "setupMs":prompt_started.duration_since(setup_started).as_millis(),
            "firstTextMs":mapped.first_text.map(|time| time.duration_since(prompt_started).as_millis()),
            "elapsedMs":setup_started.elapsed().as_millis()
        }));
        let _ = app.emit("workspace-updated", ());
    });
    state.store.session(&s.id)
}
fn completion_payload(id: &str, interrupted: bool, failed: bool, error: Option<String>) -> Value {
    let status = if interrupted {
        "interrupted"
    } else if failed || error.is_some() {
        "failed"
    } else {
        "completed"
    };
    json!({"id":id,"status":status,"error":if interrupted {None} else {error}.map(|message|json!({"message":message}))})
}
// A fresh native session generates a portable handoff; no original history/binding is changed.
pub async fn summary(
    app: &AppHandle,
    session: &Session,
    input: &str,
    route: Option<&crate::session_config::Route>,
    purpose: &str,
) -> Result<String, String> {
    let mut fresh = session.clone();
    fresh.native_id = None;
    let cwd = app
        .state::<AppState>()
        .store
        .session_workspace(&session)?
        .path;
    let snapshots = snapshot_preference(&app.state::<AppState>().store, &session.agent)?;
    let (client, mut rx, config) = if let Some(route) = route {
        if route
            .profile
            .as_ref()
            .is_some_and(|profile| profile.agent != session.agent)
        {
            return Err("摘要连接与会话引擎不匹配".into());
        }
        let launch = if route.config["official"] == true && google_plan::provider(&session.agent).is_some() {
            google_plan::require_model(&session.agent, session.model.as_deref())?;
            google_plan::launch(app, &session.agent)?
        } else {
            crate::agents::resolve(app, &session.agent)?
        };
        start_configured(
            app,
            &session.agent,
            Path::new(&cwd),
            Some(&fresh),
            "summary",
            gateway_startup_model(route.config.clone(), fresh.model.as_deref()),
            &launch,
            false,
            snapshots,
        )
        .await?
    } else {
        start_for(
            app,
            &session.agent,
            Path::new(&cwd),
            Some(&fresh),
            "summary",
            None,
            snapshots,
        )
        .await?
    };
    let wait = crate::handoff::wait::SummaryWait::new();
    let progress = wait.progress();
    let result=wait.run(async {
        let native=if session.agent=="pi" {
            summary_request(&client,&mut rx,"get_state",json!({})).await?["sessionId"].as_str().ok_or("Pi 未返回会话 ID")?.to_owned()
        } else {
            let initialized=summary_request(&client,&mut rx,"initialize",init()).await?;validate_acp(&session.agent,&initialized)?;
            let agy = config["_antigravity"] == true;
            if session.agent=="gemini" && (!agy || config["official"] != true) {
                let auth = if agy { json!({"methodId":"gemini-api-key"}) } else { gemini::authentication(&config) };
                summary_request(&client,&mut rx,"authenticate",auth).await?;
            }
            let defaults = summary_request(&client,&mut rx,"session/new",json!({"cwd":cwd,"mcpServers":[]})).await?;
            let native = defaults["sessionId"].as_str().ok_or("ACP 未返回会话 ID")?.to_owned();
            if agy { let model = antigravity::selected_model(&defaults, session.model.as_deref()); antigravity::configure_session(&client, &native, &defaults, "summary", model.as_deref(), None).await?; }
            native
        };
        if session.agent=="gemini" && config["_antigravity"] != true {summary_request(&client,&mut rx,"session/set_mode",json!({"sessionId":native,"modeId":"plan"})).await?;}
        if let Some(model)=session.model.as_deref().filter(|_| config["_antigravity"] != true) {
            let model=if session.agent=="gemini" {wire_model(&config,model)}else if config["baseUrl"].is_string(){format!("supercode/{}",wire_model(&config,model))}else{model.to_owned()};
            if session.agent=="pi" { let(p,id)=model.split_once('/').ok_or("Pi 模型缺少供应商")?;summary_request(&client,&mut rx,"set_model",json!({"provider":p,"modelId":id})).await?; }
            else if session.agent == "opencode-v2" {
                summary_request(&client, &mut rx, "session/set_config_option", json!({"sessionId":native,"configId":"model","value":model})).await?;
            }
            else { summary_request(&client,&mut rx,"session/set_model",json!({"sessionId":native,"modelId":model})).await?; }
        }
        let t=Turn { client:client.clone(),requests:Arc::new(Mutex::new(HashMap::new())),session:session.id.clone(),native,turn:format!("{purpose}-{}",uuid::Uuid::new_v4()),agent:session.agent.clone(),stopped:AtomicBool::new(false),accepting:AtomicBool::new(false),inputs_pending:AtomicU64::new(0),input_done:Notify::new(),settled:AtomicBool::new(false),prompt_accepted:AtomicBool::new(false),prompt_ready:Notify::new(),started:AtomicBool::new(false),stop_done:AtomicBool::new(true),signature:String::new() };
        let mut mapper=Mapper{priced:!config["baseUrl"].is_string(),..Mapper::default()};
        let mut texts=std::collections::BTreeMap::new();
        let prompt=prompt_content(&session.agent,&[json!({"type":"text","text":input})],"");
        let method=if session.agent=="pi"{"prompt"}else{"session/prompt"};
        let params=if session.agent=="pi"{prompt}else{json!({"sessionId":t.native,"prompt":prompt})};
        progress.touch();
        // The progress watchdog owns generation timeouts. The RPC transport
        // must not impose its old two-minute deadline underneath it.
        let request=client.request(method,params,crate::handoff::wait::MAX_SECONDS);tokio::pin!(request);let mut acknowledged=false;
        loop { tokio::select! {
            value=rx.recv()=> {let value=value.ok_or("压缩连接已关闭")?;summary_notification(&value)?;
                for e in mapper.map(&t,&value) {
                    if crate::handoff::is_model_progress(&e) { progress.touch(); }
                    let item = &e["params"]["item"];
                    collect_summary_item(&mut texts, item)?;
                }
                if value["type"]=="agent_settled" {break;}
            },
            value=&mut request,if !acknowledged=>{let value=value?;if session.agent=="gemini"{mapper.observe_gemini_completion(&value);}if is_acp(&session.agent){break;}acknowledged=true;}
        }}
        while let Ok(value)=rx.try_recv(){summary_notification(&value)?;for e in mapper.map(&t,&value){collect_summary_item(&mut texts,&e["params"]["item"])?;}}
        for item in mapper.finish(false){collect_summary_item(&mut texts,&item)?;}
        if mapper.failed {return Err(mapper.failure.unwrap_or("模型未完成压缩".into()));}
        if mapper.usage.is_object(){crate::handoff::record_text_usage(&app.state::<AppState>().store,session,&t.turn,purpose,mapper.usage)?;}
        Ok(texts.into_values().collect::<Vec<_>>().join("\n"))
    }).await;
    client.close().await;
    result
}
fn collect_summary_item(
    texts: &mut std::collections::BTreeMap<String, String>,
    item: &Value,
) -> Result<(), String> {
    if item["type"] == "claudeToolCall" {
        return Err("压缩尝试调用工具，切换已取消".into());
    }
    if item["type"] == "agentMessage" {
        if let (Some(id), Some(text)) = (item["id"].as_str(), item["text"].as_str()) {
            let bytes = texts.iter().filter(|(key, _)| key.as_str() != id).map(|(_, text)| text.len()).sum::<usize>();
            if bytes + text.len() > 24 * 1024 || texts.len() >= 128 && !texts.contains_key(id) {
                return Err("独立文本生成结果过长".into());
            }
            texts.insert(id.to_owned(), text.to_owned());
        }
    }
    Ok(())
}
fn summary_notification(value: &Value) -> Result<(), String> {
    if value["type"] == "supercode_disconnected" {
        return Err("压缩进程退出".into());
    }
    if value["type"] == "extension_error" {
        return Err(protocol::bounded(
            value["error"].as_str().unwrap_or("Pi 扩展加载失败"),
            4096,
        ));
    }
    if value.get("id").is_some()
        && (value.get("method").is_some() || value["type"] == "extension_ui_request")
    {
        return Err("压缩请求需要审批，切换已取消".into());
    }
    Ok(())
}
async fn summary_request(
    client: &Client,
    rx: &mut mpsc::Receiver<Value>,
    method: &str,
    params: Value,
) -> Result<Value, String> {
    let request = client.request(method, params, 60);
    tokio::pin!(request);
    loop {
        tokio::select! {result=&mut request=>return result,value=rx.recv()=>summary_notification(&value.ok_or("压缩连接关闭")?)?}
    }
}
fn native_capabilities(app: &AppHandle, session: &str, value: &Value) {
    let commands = value.get("commands").or_else(|| {
        let u = &value["params"]["update"];
        if u["sessionUpdate"] == "available_commands_update" {
            u.get("availableCommands")
        } else {
            None
        }
    });
    if let Some(commands) = commands.and_then(Value::as_array) {
        let names = commands
            .iter()
            .filter_map(|c| c["name"].as_str())
            .filter(|n| n.len() <= 200 && !n.chars().any(char::is_control))
            .take(200)
            .collect::<Vec<_>>();
        let _ = app.state::<AppState>().store.save_message(
            "agent-capabilities",
            session,
            "system",
            "",
            "agentCapabilities",
            &json!({"commands":names}),
        );
    }
}
fn prompt_content(agent: &str, content: &[Value], instructions: &str) -> Value {
    let text = content
        .iter()
        .filter_map(|c| c["text"].as_str())
        .collect::<Vec<_>>()
        .join("\n\n");
    if agent == "pi" {
        let images=content.iter().filter(|c|c["type"]=="image").map(|c|json!({"type":"image","data":c["source"]["data"],"mimeType":c["source"]["media_type"]})).collect::<Vec<_>>();
        json!({"message":text,"images":images})
    } else {
        let mut blocks = vec![json!({"type":"text","text":format!("{instructions}\n\n{text}")})];
        for c in content.iter().filter(|c| c["type"] == "image") {
            blocks.push(json!({"type":"image","data":c["source"]["data"],"mimeType":c["source"]["media_type"]}));
        }
        json!(blocks)
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn file_references_survive_each_native_agent_prompt_protocol() {
        let path = std::env::temp_dir().join(format!("supercode-reference-{}.unknown", uuid::Uuid::new_v4()));
        let original = [0xff, 0xfe, 0, 0x81];
        std::fs::write(&path, original).unwrap();
        let prepared = crate::client_features::prepare_input("检查附件", &[crate::client_features::Attachment {
            kind: "file".into(), path: path.to_string_lossy().into(), name: "未知格式".into(),
        }]).unwrap();
        let reference = prepared.claude[1]["text"].as_str().unwrap();
        for agent in ["gemini", "opencode", "pi"] {
            let prompt = prompt_content(agent, &prepared.claude, "fixture instructions");
            let text = if agent == "pi" { &prompt["message"] } else { &prompt[0]["text"] };
            assert!(text.as_str().unwrap().contains(reference), "{agent}");
        }
        assert_eq!(std::fs::read(&path).unwrap(), original);
        std::fs::remove_file(path).unwrap();
    }
    #[test]
    fn gemini_probe_returns_the_first_http_failure_without_blaming_credentials_for_503() {
        let error = probe_notification(&json!({"type":"supercode_gemini_probe_failure","status":503,
            "reason":"No available Gemini accounts: no available accounts","endpoint":"https://gateway.example/v1beta/models/test:streamGenerateContent"})).unwrap_err();
        assert!(error.contains("HTTP 503"));
        assert!(error.contains("No available Gemini accounts"));
        assert!(!error.contains("检查地址、Key"));
        assert!(probe_notification(&json!({"type":"supercode_gemini_probe_failure","status":200})).is_err());
        assert!(probe_notification(&json!({"type":"supercode_gemini_probe_failure","transportError":true})).unwrap_err().contains("网络请求失败"));
    }
    #[tokio::test]
    #[ignore = "requires an installed official Gemini CLI and explicitly supplied real-provider credentials"]
    async fn official_gemini_cli_real_provider_fast_probe() {
        let config: Value = serde_json::from_str(&std::env::var("SUPERCODE_GEMINI_REAL_PROBE")
            .expect("Supply the selected profile through the test process environment")).unwrap();
        let script = std::path::PathBuf::from(std::env::var("SUPERCODE_GEMINI_PROBE_CLI_PATH").expect("Supply the official CLI entrypoint"));
        assert!(script.is_absolute() && script.is_file());
        let model = config["model"].as_str().unwrap().to_owned();
        let program = process::find_program("node").expect("Node is required");
        let root = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).parent().unwrap().join(".supercode");
        let stage = root.join(format!("gemini-real-rust-probe-{}", uuid::Uuid::new_v4()));
        let cwd = stage.join("workspace");
        tokio::fs::create_dir_all(cwd.join(".git")).await.unwrap();
        let home = gemini::home(&stage, None, true);
        let (args, mut env) = gemini::configure(&home, &config, "summary", &cwd).await.unwrap();
        env.extend([
            ("GEMINI_CLI_NO_RELAUNCH".into(), "true".into()),
            ("SUPERCODE_GEMINI_PROBE_BASE".into(), gemini::api_endpoint(&config).0),
        ]);
        for name in ["USERPROFILE", "HOME", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP"] {
            let path = if matches!(name, "USERPROFILE" | "HOME") { home.clone() } else { stage.join(name) };
            tokio::fs::create_dir_all(&path).await.unwrap();
            env.push((name.into(), path.to_string_lossy().into_owned()));
        }
        let launch = Launch { program, prefix: vec![script.to_string_lossy().into_owned()], source: "explicit-real-provider-probe".into() };
        let launch = gemini::fast_test_launch(&launch, &home).await.unwrap().unwrap();
        let started = std::time::Instant::now();
        let (client, mut events) = Client::start(&launch, &args, &cwd, &env, false, None).await.unwrap();
        let result = tokio::time::timeout(Duration::from_secs(45), probe_completion(&client, &mut events, "gemini", &config, &model, &cwd)).await;
        client.close().await;
        let mut secrets = Vec::new();
        crate::log_redaction::collect(&config, &mut secrets, 0);
        let (reply, error) = match &result {
            Ok(Ok(reply)) => (Some(crate::log_redaction::text(reply, &secrets)), None),
            Ok(Err(error)) => (None, Some(crate::log_redaction::text(error, &secrets))),
            Err(_) => (None, Some("等待实际引擎结果超时".to_owned())),
        };
        let report = json!({"realProvider":true,"productionRustTransport":true,"model":model,
            "elapsedMs":started.elapsed().as_millis(),"reply":reply,"error":error,"timedOut":result.is_err()});
        tokio::fs::write(stage.join("report.json"), serde_json::to_vec_pretty(&report).unwrap()).await.unwrap();
        println!("{}", report);
        println!("Real-provider probe report: {}", stage.join("report.json").display());
        assert!(result.is_ok(), "The real-provider probe did not receive an engine result within 45 seconds");
    }
    #[tokio::test]
    #[ignore = "requires the downloaded official Gemini CLI bundle; uses only a local fake gateway"]
    async fn official_gemini_cli_connects_through_production_transport_to_a_stream_only_gateway() {
        use tokio::io::AsyncReadExt;
        let root = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).parent().unwrap().to_path_buf();
        let script = root.join(".supercode/gemini-audit/package/bundle/gemini.js");
        assert!(script.is_file(), "Download the official Gemini CLI bundle for this offline check");
        let program = process::find_program("node").expect("Node is required for this offline check");
        let stage = root.join(".supercode").join(format!("gemini-production-transport-{}", uuid::Uuid::new_v4()));
        let cwd = stage.join("workspace");
        tokio::fs::create_dir_all(cwd.join(".git")).await.unwrap();
        let home = gemini::home(&stage, None, true);
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let peer = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut bytes = Vec::new();
            loop {
                let mut block = [0; 8192];
                let count = socket.read(&mut block).await.unwrap();
                assert!(count > 0 && bytes.len() < 1024 * 1024);
                bytes.extend_from_slice(&block[..count]);
                if let Some(end) = bytes.windows(4).position(|window| window == b"\r\n\r\n") {
                    let header = std::str::from_utf8(&bytes[..end]).unwrap();
                    let length = header.lines().find_map(|line| {
                        let (name, value) = line.split_once(':')?;
                        name.eq_ignore_ascii_case("content-length").then(|| value.trim().parse::<usize>().unwrap())
                    });
                    if length.is_some_and(|length| bytes.len() >= end + 4 + length) { break; }
                }
            }
            let request = String::from_utf8(bytes).unwrap();
            assert!(request.starts_with("POST /v1beta/models/gemini-fixture:streamGenerateContent?alt=sse HTTP/1.1"));
            assert!(request.to_ascii_lowercase().contains("x-goog-api-key: controlled-fixture-key"));
            let body = format!("data: {}\n\n", json!({"candidates":[{"content":{"role":"model","parts":[{"text":"OK"}]},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":1,"candidatesTokenCount":1,"totalTokenCount":2},"modelVersion":"gemini-fixture"}));
            let wire = format!("HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
            socket.write_all(wire.as_bytes()).await.unwrap();
        });
        let config = json!({"protocol":"gemini","baseUrl":base,"model":"gemini-fixture","apiKey":"controlled-fixture-key"});
        let (args, mut env) = gemini::configure(&home, &config, "summary", &cwd).await.unwrap();
        for name in ["USERPROFILE", "HOME", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP"] {
            let path = if matches!(name, "USERPROFILE" | "HOME") { home.clone() } else { stage.join(name) };
            tokio::fs::create_dir_all(&path).await.unwrap();
            env.push((name.into(), path.to_string_lossy().into_owned()));
        }
        let launch = Launch { program, prefix:vec![script.to_string_lossy().into_owned()], source:"official-gemini-offline-check".into() };
        let (client, mut events) = Client::start(&launch, &args, &cwd, &env, false, None).await.unwrap();
        let result = tokio::time::timeout(Duration::from_secs(30), probe_completion(&client, &mut events, "gemini", &config, "gemini-fixture", &cwd)).await;
        client.close().await;
        let peer_result = tokio::time::timeout(Duration::from_secs(2), peer).await;
        assert_eq!(result.unwrap().unwrap(), "OK");
        peer_result.unwrap().unwrap();
        tokio::fs::write(stage.join("report.json"), serde_json::to_vec_pretty(&json!({"officialCli":true,"realModel":false,"realUserCredentials":false,"productionTransport":true,"streamOnlyGateway":true,"reply":"OK"})).unwrap()).await.unwrap();
        println!("Offline production-transport report: {}", stage.join("report.json").display());
    }
    #[test]
    fn cleared_or_replaced_native_checkpoint_does_not_resume_old_context() {
        let mut session = Session {
            id: "chat".into(),
            project_id: String::new(),
            workspace_path: None,
            title: "Test".into(),
            agent: "pi".into(),
            model: Some("glm-5.3".into()),
            connection_id: Some("glm".into()),
            native_id: Some("native-before".into()),
            status: "idle".into(),
            updated_at: 0,
            turn_id: None,
        };
        assert!(warm_identity_matches(&session, "chat", "native-before"));
        assert!(!warm_identity_matches(
            &session,
            "other-chat",
            "native-before"
        ));
        session.native_id = None;
        assert!(!warm_identity_matches(&session, "chat", "native-before"));
        session.native_id = Some("native-after".into());
        assert!(!warm_identity_matches(&session, "chat", "native-before"));
        assert!(warm_identity_matches(&session, "chat", "native-after"));
    }
    #[test]
    fn acp_task_identity_survives_native_title_updates_and_completion() {
        let start = json!({"kind":"other","title":"task","rawInput":{"subagent_type":"explore","prompt":"Read fixture files","description":"kimi-opencode-a"}});
        let mut row = json!({"tool":acp_tool(&start),"arguments":start["rawInput"]});
        assert_eq!(row["tool"], "Task");
        update_acp_tool(
            &mut row,
            &json!({"kind":"other","title":"kimi-opencode-a","status":"in_progress"}),
        );
        update_acp_tool(
            &mut row,
            &json!({"kind":"other","title":"kimi-opencode-a","status":"completed"}),
        );
        assert_eq!(row["tool"], "Task");
        assert_eq!(row["arguments"]["prompt"], "Read fixture files");
        let mut generic = json!({"tool":"Tool"});
        update_acp_tool(
            &mut generic,
            &json!({"kind":"read","title":"Read README.md"}),
        );
        assert_eq!(generic["tool"], "Read");
        assert_eq!(
            acp_tool_status(
                &json!({"status":"failed","content":[{"type":"content","content":{"type":"text","text":"Task cancelled"}}]})
            ),
            Some("interrupted")
        );
        assert_eq!(
            acp_tool_status(
                &json!({"status":"failed","content":[{"type":"content","content":{"type":"text","text":"File does not exist"}}]})
            ),
            Some("failed")
        );
    }
    #[tokio::test]
    async fn gemini_acp_peer_restores_models_streams_and_waits_for_user_approval() {
        let Some(program) = process::find_program("node") else {
            return;
        };
        // A deliberately controlled ACP peer, never Gemini CLI or a provider.
        let script = r#"const rl=require('readline').createInterface({input:process.stdin});
const out=v=>process.stdout.write(JSON.stringify(v)+'\n');
const fs=require('fs'),path=require('path');
const settings=JSON.parse(fs.readFileSync(process.env.GEMINI_CLI_SYSTEM_SETTINGS_PATH,'utf8'));
if(settings.security.auth.selectedType!=='gateway'||settings.hooksConfig.enabled!==false||process.env.GOOGLE_GENAI_API_VERSION!=='v1beta'||process.env.GOOGLE_GEMINI_BASE_URL!=='https://fixture.invalid/google')process.exit(11);
let pending=null,model='gemini-fixture';
const update=u=>out({method:'session/update',params:{sessionId:'gemini-native',update:u}});
const modes={availableModes:[{id:'default'},{id:'plan'},{id:'yolo'}],currentModeId:'default'};
rl.on('line',line=>{const v=JSON.parse(line),p=v.params||{},m=v.method;
const reply=result=>out({jsonrpc:'2.0',id:v.id,result});
if(m==='initialize'){if(p.clientCapabilities.fs.readTextFile!==false||p.clientCapabilities.fs.writeTextFile!==false||p.clientCapabilities.terminal!==false)process.exit(12);return reply({protocolVersion:1,agentInfo:{name:'gemini-cli',version:'0.63.0'},agentCapabilities:{loadSession:true,promptCapabilities:{image:true}}});}
if(m==='authenticate'){if(p.methodId!=='gateway'||p._meta['api-key']!=='fixture-key'||p._meta.gateway.baseUrl!=='https://fixture.invalid/google')process.exit(13);return reply({});}
if(m==='session/new')return reply({sessionId:'gemini-native',models:{currentModelId:model},modes});
if(m==='session/load'){if(p.sessionId!=='gemini-native')process.exit(14);update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:'old replay'}});return reply({models:{currentModelId:model},modes});}
if(m==='session/set_model'){if(p.modelId.startsWith('supercode/'))process.exit(15);model=p.modelId;return reply({});}
if(m==='session/set_mode'){if(!modes.availableModes.some(x=>x.id===p.modeId))process.exit(16);return reply({});}
if(m==='session/prompt'){if(p.prompt[1]?.type!=='image')process.exit(17);pending=v.id;update({sessionUpdate:'agent_thought_chunk',content:{type:'text',text:'thinking'}});update({sessionUpdate:'tool_call',toolCallId:'write',kind:'edit',title:'Write fixture.txt',status:'pending',locations:[{path:'fixture.txt'}],content:[{type:'diff',path:'fixture.txt',oldText:'',newText:'test',_meta:{kind:'add'}}]});return out({jsonrpc:'2.0',id:'approval',method:'session/request_permission',params:{sessionId:'gemini-native',toolCall:{title:'Write fixture.txt',kind:'edit'},options:[{kind:'allow_always',optionId:'always'},{kind:'allow_once',optionId:'once'},{kind:'reject_once',optionId:'reject'}]}});}
if(v.id==='approval'&&v.result){if(v.result.outcome.optionId!=='once')process.exit(18);update({sessionUpdate:'tool_call_update',toolCallId:'write',kind:'edit',status:'completed',content:[{type:'content',content:{type:'text',text:'written'}}]});update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:'完成'}});update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:'🧋'}});return out({jsonrpc:'2.0',id:pending,result:{stopReason:'end_turn',_meta:{quota:{token_count:{input_tokens:1200,output_tokens:30}}}}});}
process.exit(19);
});"#;
        let launch = Launch {
            program,
            prefix: vec!["-e".into(), script.into(), "--".into()],
            source: "controlled-gemini-acp-peer".into(),
        };
        let home = gemini::home(
            &std::env::temp_dir().join("supercode-gemini-fixture"),
            Some("controlled-chat"),
            true,
        );
        let config = json!({"protocol":"gemini","baseUrl":"https://fixture.invalid/google/v1beta","apiKey":"fixture-key","model":"gemini-fixture"});
        let (args, env) = gemini::configure(&home, &config, "strict", Path::new(".")).await.unwrap();
        let (client, mut rx) = Client::start(&launch, &args, Path::new("."), &env, false, None)
            .await
            .unwrap();
        let result = async {
            let initialized = probe_request(&client, &mut rx, "initialize", init()).await?;
            assert_eq!(initialized["agentCapabilities"]["loadSession"], true);
            probe_request(
                &client,
                &mut rx,
                "authenticate",
                gemini::authentication(&config),
            )
            .await?;
            let created = probe_request(
                &client,
                &mut rx,
                "session/new",
                json!({"cwd":".","mcpServers":[]}),
            )
            .await?;
            assert_eq!(created["sessionId"], "gemini-native");
            probe_request(
                &client,
                &mut rx,
                "session/load",
                json!({"sessionId":"gemini-native","cwd":".","mcpServers":[]}),
            )
            .await?;
            probe_request(
                &client,
                &mut rx,
                "session/set_model",
                json!({"sessionId":"gemini-native","modelId":"gemini-custom"}),
            )
            .await?;
            probe_request(
                &client,
                &mut rx,
                "session/set_mode",
                json!({"sessionId":"gemini-native","modeId":"default"}),
            )
            .await?;
            let turn = Turn {
                client: client.clone(),
                requests: Arc::new(Mutex::new(HashMap::new())),
                session: "chat".into(),
                native: "gemini-native".into(),
                turn: "turn".into(),
                agent: "gemini".into(),
                stopped: AtomicBool::new(false),
                accepting: AtomicBool::new(true),
                inputs_pending: AtomicU64::new(0),
                input_done: Notify::new(),
                settled: AtomicBool::new(false),
                prompt_accepted: AtomicBool::new(false),
                prompt_ready: Notify::new(),
                started: AtomicBool::new(false),
                stop_done: AtomicBool::new(true),
                signature: String::new(),
            };
            let prompt = prompt_content(
                "gemini",
                &[
                    json!({"type":"text","text":"hello"}),
                    json!({"type":"image","source":{"data":"Zg==","media_type":"image/png"}}),
                ],
                "fixture instructions",
            );
            let (_, mut done) = client
                .begin_request(
                    "session/prompt",
                    json!({"sessionId":"gemini-native","prompt":prompt}),
                )
                .await?;
            let mut mapper = Mapper {
                model_context_window: Some(1_048_576),
                ..Mapper::default()
            };
            let mut tool_started = false;
            loop {
                let value = rx.recv().await.ok_or("fixture closed")?;
                if let Some(request) = user_request(&turn, value.clone()) {
                    assert_eq!(request["params"]["appSessionId"], "chat");
                    assert_eq!(request["params"]["nativeRequest"], value);
                    assert!(
                        matches!(done.try_recv(), Err(oneshot::error::TryRecvError::Empty)),
                        "prompt cannot finish before user decides"
                    );
                    client
                        .write(permission_reply(
                            &request,
                            &json!({"decision":"accept"}),
                            "gemini",
                        )?)
                        .await?;
                    break;
                }
                for mapped in mapper.map(&turn, &value) {
                    if mapped["params"]["item"]["type"] == "claudeToolCall" {
                        assert_eq!(mapped["params"]["item"]["tool"], "Write");
                        assert_eq!(
                            mapped["params"]["item"]["arguments"]["file_path"],
                            "fixture.txt"
                        );
                        tool_started = true;
                    }
                }
            }
            assert!(tool_started);
            let completed = done.await.map_err(|_| "fixture request lost")??;
            assert_eq!(completed["stopReason"], "end_turn");
            let usage = mapper.observe_gemini_completion(&completed).unwrap();
            assert_eq!(usage["total"]["totalTokens"], 1230);
            assert!(usage["contextTokens"].is_null());
            assert_eq!(usage["modelContextWindow"], 1_048_576);
            let mut tool_completed = false;
            while let Ok(value) = rx.try_recv() {
                for mapped in mapper.map(&turn, &value) {
                    if mapped["method"] == "item/completed"
                        && mapped["params"]["item"]["type"] == "claudeToolCall"
                    {
                        assert_eq!(mapped["params"]["item"]["status"], "completed");
                        assert_eq!(mapped["params"]["item"]["tool"], "Write");
                        tool_completed = true;
                    }
                }
            }
            assert!(tool_completed);
            let items = mapper.finish(false);
            assert!(items.iter().any(|item| item["text"] == "完成🧋"));
            let mut summary = std::collections::BTreeMap::new();
            for item in &items {
                collect_summary_item(&mut summary, item)?;
            }
            assert_eq!(
                summary.into_values().collect::<Vec<_>>().join("\n"),
                "完成🧋"
            );
            assert!(user_request(&turn,json!({"id":"foreign","method":"session/request_permission","params":{"sessionId":"different-chat"}})).is_none());
            Ok::<_, String>(())
        };
        let result = tokio::time::timeout(Duration::from_secs(10), result).await;
        client.close().await;
        assert!(
            !home.exists(),
            "transient homes are removed after their controlled process exits"
        );
        result.unwrap().unwrap();
    }

    #[tokio::test]
    async fn gemini_peer_restart_cancel_and_rejection_preserve_other_sessions() {
        let Some(program) = process::find_program("node") else {
            return;
        };
        // Persistent controlled fixture state tests restart/load without running
        // Gemini, network services, user commands, or the advertised MCP command.
        let script = r#"const fs=require('fs'),path=require('path'),rl=require('readline').createInterface({input:process.stdin});
const file=path.join(process.env.GEMINI_CLI_HOME,'.gemini','controlled-record.json');
let record=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):{id:process.env.SUPERCODE_SESSION_ID+'-native',model:'gemini-fixture',history:[]};
let pending=null;
const save=()=>fs.writeFileSync(file,JSON.stringify(record),'utf8'),out=v=>process.stdout.write(JSON.stringify(v)+'\n');
const update=u=>out({method:'session/update',params:{sessionId:record.id,update:u}});
const answer=(id,result)=>out({jsonrpc:'2.0',id,result});
const modes={availableModes:[{id:'default'},{id:'plan'},{id:'yolo'}]};
rl.on('line',line=>{const v=JSON.parse(line),p=v.params||{},m=v.method;
if(m==='initialize')return answer(v.id,{protocolVersion:1,agentInfo:{name:'gemini-cli',version:'0.63.0'},agentCapabilities:{loadSession:true}});
if(m==='authenticate')return answer(v.id,{});
if(m==='session/new'||m==='session/load'){
 if(p.mcpServers[0]?.name!=='fixture-mcp'||p.mcpServers[0]?.command!=='never-executed-fixture')process.exit(21);
 if(m==='session/load'&&p.sessionId!==record.id)process.exit(22);
 if(m==='session/load')for(const text of record.history)update({sessionUpdate:'agent_message_chunk',content:{type:'text',text}});
 save();return answer(v.id,{sessionId:record.id,models:{currentModelId:record.model},modes});
}
if(m==='session/set_model'){record.model=p.modelId;save();return answer(v.id,{});}
if(m==='session/prompt'){
 pending=v.id;const text=p.prompt[0].text;
 if(text==='cancel-fixture'){update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:'waiting'}});return;}
 if(text==='deny-fixture'){return out({jsonrpc:'2.0',id:'same-native-request',method:'session/request_permission',params:{sessionId:record.id,toolCall:{title:'Permission fixture'},options:[{kind:'allow_once',optionId:'once'},{kind:'reject_once',optionId:'reject'}]}});}
 record.history.push('restored answer');save();update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:'restored answer'}});return answer(pending,{stopReason:'end_turn'});
}
if(m==='session/cancel'){if(p.sessionId!==record.id)process.exit(23);return answer(pending,{stopReason:'cancelled'});}
if(v.id==='same-native-request'&&v.result){if(v.result.outcome.optionId!=='reject')process.exit(24);return answer(pending,{stopReason:'end_turn'});}
if(m==='fixture/fail')return out({jsonrpc:'2.0',id:v.id,error:{code:-32000,message:'controlled provider failure'}});
process.exit(25);
});"#;
        let launch = Launch {
            program,
            prefix: vec!["-e".into(), script.into(), "--".into()],
            source: "controlled-gemini-acp-peer".into(),
        };
        let root =
            std::env::temp_dir().join(format!("supercode-gemini-restart-{}", uuid::Uuid::new_v4()));
        let home_a = gemini::home(&root, Some("a"), false);
        let home_b = gemini::home(&root, Some("b"), false);
        let config = json!({"baseUrl":"https://fixture.invalid/v1beta","protocol":"gemini","apiKey":"fixture-key"});
        let (args_a, mut env_a) = gemini::configure(&home_a, &config, "strict", Path::new(".")).await.unwrap();
        let (args_b, mut env_b) = gemini::configure(&home_b, &config, "strict", Path::new(".")).await.unwrap();
        env_a.push(("SUPERCODE_SESSION_ID".into(), "a".into()));
        env_b.push(("SUPERCODE_SESSION_ID".into(), "b".into()));
        let servers =
            json!([{"name":"fixture-mcp","command":"never-executed-fixture","args":[],"env":[]}]);
        let (a, mut rx_a) = Client::start(&launch, &args_a, Path::new("."), &env_a, false, None)
            .await
            .unwrap();
        let (b, mut rx_b) = Client::start(&launch, &args_b, Path::new("."), &env_b, false, None)
            .await
            .unwrap();
        let result=tokio::time::timeout(Duration::from_secs(10),async {
            for (client,rx) in [(&a,&mut rx_a),(&b,&mut rx_b)] {
                probe_request(client,rx,"initialize",init()).await?;
                probe_request(client,rx,"authenticate",gemini::authentication(&config)).await?;
                probe_request(client,rx,"session/new",json!({"cwd":".","mcpServers":servers})).await?;
            }
            probe_request(&a,&mut rx_a,"session/set_model",json!({"sessionId":"a-native","modelId":"gemini-changed"})).await?;
            let (_,cancelled)=a.begin_request("session/prompt",json!({"sessionId":"a-native","prompt":[{"type":"text","text":"cancel-fixture"}]})).await?;
            assert_eq!(rx_a.recv().await.unwrap()["params"]["sessionId"],"a-native");
            let (_,waiting_b)=b.begin_request("session/prompt",json!({"sessionId":"b-native","prompt":[{"type":"text","text":"deny-fixture"}]})).await?;
            let raw_b=rx_b.recv().await.unwrap();
            a.write(json!({"jsonrpc":"2.0","method":"session/cancel","params":{"sessionId":"a-native"}})).await?;
            assert_eq!(cancelled.await.map_err(|_|"cancel lost")??["stopReason"],"cancelled");
            a.close().await;
            assert!(home_a.exists(),"persisted native recordings survive process release");
            assert!(b.alive.load(Ordering::Acquire));
            let request=json!({"params":{"nativeRequest":raw_b}});
            b.write(permission_reply(&request,&json!({"decision":"decline"}),"gemini")?).await?;
            assert_eq!(waiting_b.await.map_err(|_|"deny lost")??["stopReason"],"end_turn");
            assert!(b.request("fixture/fail",json!({}),5).await.unwrap_err().contains("controlled provider failure"));
            // A request failure leaves the transport available for later turns.
            let value=b.request("session/set_model",json!({"sessionId":"b-native","modelId":"gemini-other"}),5).await?;
            assert!(value.is_object());
            Ok::<_,String>(())
        }).await;
        a.close().await;
        b.close().await;
        result.unwrap().unwrap();
        let (restarted, mut replay) =
            Client::start(&launch, &args_a, Path::new("."), &env_a, false, None)
                .await
                .unwrap();
        let result = tokio::time::timeout(Duration::from_secs(10), async {
            probe_request(&restarted, &mut replay, "initialize", init()).await?;
            probe_request(
                &restarted,
                &mut replay,
                "authenticate",
                gemini::authentication(&config),
            )
            .await?;
            let restored = probe_request(
                &restarted,
                &mut replay,
                "session/load",
                json!({"sessionId":"a-native","cwd":".","mcpServers":servers}),
            )
            .await?;
            assert_eq!(restored["sessionId"], "a-native");
            assert_eq!(restored["models"]["currentModelId"], "gemini-changed");
            restarted
                .request(
                    "session/prompt",
                    json!({"sessionId":"a-native","prompt":[{"type":"text","text":"continue"}]}),
                    5,
                )
                .await?;
            assert_eq!(
                replay.recv().await.unwrap()["params"]["update"]["content"]["text"],
                "restored answer"
            );
            Ok::<_, String>(())
        })
        .await;
        restarted.close().await;
        let expected = std::env::temp_dir().canonicalize().unwrap();
        let actual = root.canonicalize().unwrap();
        assert_eq!(actual.parent(), Some(expected.as_path()));
        std::fs::remove_dir_all(&actual).unwrap();
        result.unwrap().unwrap();
    }

    #[tokio::test]
    async fn provider_probes_use_the_configured_model_and_wait_for_actual_completion() {
        let Some(program) = process::find_program("node") else {
            return;
        };
        // Controlled protocol peers exercise adapters without real provider calls.
        let script = r#"const rl=require('readline').createInterface({input:process.stdin});
const out=v=>process.stdout.write(JSON.stringify(v)+'\n');
rl.on('line',line=>{const v=JSON.parse(line),m=v.method||v.type;
const reply=data=>out(v.type?{type:'response',id:v.id,success:true,data}:{jsonrpc:'2.0',id:v.id,result:data});
if(m==='initialized')return;
if(m==='get_state')return reply({sessionId:'test'});
if(m==='initialize')return reply({protocolVersion:1});
if(m==='session/new')return reply({sessionId:'test'});
if(m==='thread/start'){if(v.params.model!=='glm-5.3'||v.params.ephemeral!==true)process.exit(3);return reply({thread:{id:'test'}});}
if(m==='set_model'){if(v.provider!=='supercode'||v.modelId!=='glm-5.3')process.exit(4);return reply({});}
if(m==='session/set_model'){if(v.params.modelId!=='supercode/glm-5.3')process.exit(5);return reply({});}
if(m==='prompt'){reply({});out({type:'message_end',message:{role:'assistant',content:[{type:'text',text:'OK'}],stopReason:'stop'}});return out({type:'agent_settled'});}
if(m==='session/prompt'){out({method:'session/update',params:{sessionId:'test',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'OK'}}}});return reply({stopReason:'end_turn'});}
if(m==='turn/start'){reply({turn:{id:'turn'}});out({method:'item/completed',params:{threadId:'test',item:{type:'userMessage'}}});out({method:'item/completed',params:{threadId:'test',item:{type:'agentMessage',text:'OK'}}});return out({method:'turn/completed',params:{threadId:'test',turn:{id:'turn',status:'completed'}}});}
process.exit(6);
});"#;
        let launch = Launch {
            program,
            prefix: vec!["-e".into(), script.into()],
            source: "protocol-test".into(),
        };
        for agent in ["pi", "opencode", "codex"] {
            let (client, mut events) =
                Client::start(&launch, &[], Path::new("."), &[], agent == "pi", None)
                    .await
                    .unwrap();
            let config = json!({"baseUrl":"https://example.invalid/anthropic","protocol":"anthropic","model":"glm-5.3","config":"model_provider='selected'"});
            let result = tokio::time::timeout(
                Duration::from_secs(5),
                probe_completion(
                    &client,
                    &mut events,
                    agent,
                    &config,
                    "glm-5.3",
                    Path::new("."),
                ),
            )
            .await;
            client.close().await;
            assert_eq!(result.unwrap().unwrap(), "OK", "{agent}");
        }
    }
    #[tokio::test]
    async fn pi_automatic_compaction_keeps_the_native_thread_and_continues_the_turn() {
        let Some(program) = process::find_program("node") else {
            return;
        };
        // A controlled RPC peer streams overflow recovery and its continued
        // answer. No provider or installed agent is started by this test.
        let script = r#"const rl=require('readline').createInterface({input:process.stdin});
const out=v=>process.stdout.write(JSON.stringify(v)+'\n');
rl.on('line',line=>{const v=JSON.parse(line);
if(v.type!=='prompt')process.exit(2);
out({type:'response',id:v.id,command:'prompt',success:true,data:{disposition:'started'}});
out({type:'agent_start'});
out({type:'compaction_start',reason:'overflow'});
out({type:'compaction_end',reason:'overflow',aborted:true,willRetry:false});
out({type:'compaction_start',reason:'overflow'});
out({type:'compaction_end',reason:'overflow',aborted:false,errorMessage:'Provider summary failed',willRetry:false});
out({type:'compaction_start',reason:'overflow'});
out({type:'compaction_end',reason:'overflow',aborted:false,willRetry:true,result:{tokensBefore:900000}});
out({type:'message_start',message:{role:'assistant'}});
out({type:'message_end',message:{role:'assistant',content:[{type:'text',text:'压缩后继续完成任务'}],stopReason:'stop',usage:{input:1200,output:40,totalTokens:1240}}});
out({type:'agent_end'});out({type:'agent_settled'});
});"#;
        let launch = Launch {
            program,
            prefix: vec!["-e".into(), script.into()],
            source: "protocol-test".into(),
        };
        let (client, mut events) = Client::start(&launch, &[], Path::new("."), &[], true, None)
            .await
            .unwrap();
        let turn = Turn {
            client: client.clone(),
            requests: Arc::new(Mutex::new(HashMap::new())),
            session: "chat".into(),
            native: "native-existing".into(),
            turn: "same-turn".into(),
            agent: "pi".into(),
            stopped: AtomicBool::new(false),
            accepting: AtomicBool::new(true),
            inputs_pending: AtomicU64::new(0),
            input_done: Notify::new(),
            settled: AtomicBool::new(false),
            prompt_accepted: AtomicBool::new(false),
            prompt_ready: Notify::new(),
            started: AtomicBool::new(false),
            stop_done: AtomicBool::new(true),
            signature: String::new(),
        };
        let boot = turn.after_setup("temporary-chat-id".into());
        let request = user_request(&boot, json!({"type":"extension_ui_request","method":"confirm","id":"startup","title":"Startup approval"})).unwrap();
        let request_id = request["id"].as_str().unwrap().to_owned();
        turn.requests
            .lock()
            .await
            .insert(request_id.clone(), request);
        let active = boot.after_setup("native-existing".into());
        // Synthetic Pi RPC events: no real Agent or model is invoked here.
        let mut retry_mapper = Mapper::default();
        let transient = retry_mapper.map(&active, &json!({"type":"message_end","message":{"role":"assistant","stopReason":"error","errorMessage":"transient","content":[]}}));
        assert!(transient.iter().all(|e| e["method"] != "error"));
        let retry = retry_mapper.map(&active, &json!({"type":"auto_retry_start","attempt":1,"maxAttempts":3,"delayMs":2000}));
        assert_eq!(retry[0]["params"]["connection"]["status"], "retrying");
        retry_mapper.map(&active, &json!({"type":"auto_retry_end","success":true}));
        assert!(!retry_mapper.failed && retry_mapper.failure.is_none());
        retry_mapper.map(&active, &json!({"type":"auto_retry_end","success":false,"finalError":"exhausted"}));
        assert!(retry_mapper.failed);
        assert_eq!(retry_mapper.failure.as_deref(), Some("exhausted"));

        assert!(Arc::ptr_eq(&turn.requests, &active.requests));
        let rebound = rebind_public_requests(
            &mut *active.requests.lock().await,
            &boot.native,
            &active.native,
            &active.session,
        );
        assert_eq!(rebound.len(), 1);
        assert_eq!(rebound[0]["params"]["threadId"], "native-existing");
        let request = active
            .requests
            .lock()
            .await
            .get(&request_id)
            .cloned()
            .unwrap();
        assert_eq!(
            permission_reply(&request, &json!({"decision":"accept"}), "pi").unwrap(),
            json!({"type":"extension_ui_response","id":"startup","confirmed":true})
        );
        active.requests.lock().await.remove(&request_id);
        assert!(turn.requests.lock().await.is_empty());
        for agent in ["pi", "opencode", "gemini"] {
            let mut t = active.after_setup("native-existing".into());
            t.agent = agent.into();
            let mut mapper = Mapper::default();
            let mut buffer = protocol::ActivityBuffer::default();
            let mut writes = 0;
            for index in 0..50 {
                let value = if agent == "pi" {
                    json!({"type":"message_update","assistantMessageEvent":{"type":"text_delta","delta":"中🧋","contentIndex":0}})
                } else {
                    json!({"method":"session/update","params":{"sessionId":"native-existing","update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"中🧋"}}}})
                };
                for event in mapper.map(&t, &value) {
                    writes += usize::from(buffer.update(&event).is_some());
                }
                if index == 19 || index == 39 {
                    for event in mapper.checkpoint(&t) {
                        writes += usize::from(buffer.update(&event).is_some());
                    }
                    assert!(
                        mapper.checkpoint(&t).is_empty(),
                        "unchanged text cannot write another checkpoint"
                    );
                }
                assert_eq!(
                    writes,
                    1 + usize::from(index >= 19) + usize::from(index >= 39),
                    "chunk {index} must only write at checkpoints"
                );
            }
            for item in mapper.finish(false) {
                let completed = buffer
                    .update(&event(&t, "item/completed", json!({"item":item})))
                    .unwrap();
                assert_eq!(completed["text"], "中🧋".repeat(50));
                writes += 1;
            }
            assert_eq!(writes, 4);
            let mut failure_mapper = Mapper::default();
            let value = if agent == "pi" {
                json!({"type":"message_update","assistantMessageEvent":{"type":"text_delta","delta":"partial","contentIndex":0}})
            } else {
                json!({"method":"session/update","params":{"sessionId":"native-existing","update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"partial"}}}})
            };
            failure_mapper.map(&t, &value);
            let final_rows = failure_mapper.finish(true);
            assert_eq!(final_rows[0]["text"], "partial");
            assert_eq!(final_rows[0]["status"], "interrupted");
        }
        let mut mapper = Mapper {
            model_context_window: Some(1_000_000),
            ..Mapper::default()
        };
        mapper.observe_pi_usage(&json!({"input":900000,"output":20}));
        let accepted = client
            .request("prompt", json!({"message":"继续当前任务"}), 5)
            .await
            .unwrap();
        assert_eq!(accepted["disposition"], "started");
        let mapped = tokio::time::timeout(Duration::from_secs(5), async {
            let mut mapped = Vec::new();
            loop {
                let event = events
                    .recv()
                    .await
                    .expect("RPC peer closed before settling");
                mapped.extend(mapper.map(&turn, &event));
                if event["type"] == "agent_settled" {
                    break;
                }
            }
            mapped
        })
        .await;
        client.close().await;
        let mapped = mapped.unwrap();
        let compact_start = mapped
            .iter()
            .position(|event| {
                event["params"]["item"]["type"] == "contextCompaction"
                    && event["method"] == "item/started"
            })
            .unwrap();
        let compact_end = mapped
            .iter()
            .position(|event| {
                event["params"]["item"]["type"] == "contextCompaction"
                    && event["params"]["item"]["status"] == "completed"
            })
            .unwrap();
        let answer = mapped
            .iter()
            .position(|event| event["params"]["item"]["text"] == "压缩后继续完成任务")
            .unwrap();
        assert!(compact_start < compact_end && compact_end < answer);
        assert!(mapped
            .iter()
            .all(|event| event["params"]["threadId"] == "native-existing"
                && event["params"]["turnId"] == "same-turn"));
        assert!(!mapped.iter().any(|event| matches!(
            event["method"].as_str(),
            Some("thread/started" | "turn/completed")
        )));
        let compactions = mapped
            .iter()
            .filter(|event| event["params"]["item"]["type"] == "contextCompaction")
            .map(|event| event["params"]["item"]["status"].as_str().unwrap())
            .collect::<Vec<_>>();
        assert_eq!(
            compactions,
            vec![
                "inProgress",
                "interrupted",
                "inProgress",
                "failed",
                "inProgress",
                "completed"
            ]
        );
        let failed = mapped
            .iter()
            .find(|event| event["params"]["item"]["status"] == "failed")
            .unwrap();
        assert_eq!(failed["params"]["item"]["error"], "Provider summary failed");
        assert_eq!(mapper.usage["contextTokens"], 1240);
        assert_eq!(mapper.usage["modelContextWindow"], 1_000_000);
    }
    #[test]
    fn provider_probes_preserve_failures_reject_tools_and_bound_unicode_output() {
        let mut text = String::new();
        let mut failure = None;
        probe_output(&json!({"type":"message_end","message":{"role":"assistant","stopReason":"error","errorMessage":"401 invalid key"}}), "pi", "", &mut text, &mut failure).unwrap();
        assert_eq!(failure.as_deref(), Some("401 invalid key"));
        assert!(probe_output(
            &json!({"type":"tool_execution_start"}),
            "pi",
            "",
            &mut text,
            &mut failure
        )
        .is_err());
        assert!(probe_notification(
            &json!({"type":"extension_ui_request","id":1,"method":"confirm"})
        )
        .is_err());
        assert!(probe_output(&json!({"method":"item/started","params":{"threadId":"test","item":{"type":"commandExecution"}}}), "codex", "test", &mut text, &mut failure).is_err());
        failure = None;
        assert!(probe_output(&json!({"method":"turn/completed","params":{"threadId":"test","turn":{"status":"failed","error":{"message":"model unavailable"}}}}), "codex", "test", &mut text, &mut failure).unwrap());
        assert_eq!(failure.as_deref(), Some("model unavailable"));
        let long = "中文".repeat(4000);
        probe_output(&json!({"type":"message_end","message":{"role":"assistant","content":[{"type":"text","text":long},{"type":"text","text":long}]}}), "pi", "", &mut text, &mut failure).unwrap();
        assert!(text.len() <= 8192);
        assert!(text.ends_with('中') || text.ends_with('文'));
    }
    #[tokio::test]
    async fn independent_protocol_processes_do_not_block_or_cancel_each_other() {
        let Some(program) = process::find_program("node") else {
            return;
        };
        // Controlled protocol peers, not real Agent runs or provider requests.
        let script = r#"const rl=require('readline').createInterface({input:process.stdin});
const write=v=>process.stdout.write(JSON.stringify(v)+'\n');
rl.on('line',line=>{const v=JSON.parse(line);const method=v.method||v.type;
if(method==='approval')write(v.type?{type:'extension_ui_request',method:'confirm',id:1,title:'Confirm'}:{jsonrpc:'2.0',method:'session/request_permission',id:1,params:{options:[],toolCall:{title:'Confirm'}}});
if(method==='hold')return;
if(method==='exit')process.exit(0);
write(v.type?{type:'response',command:method,id:v.id,success:true,data:{session:process.env.SUPERCODE_SESSION_ID}}:{jsonrpc:'2.0',id:v.id,result:{session:process.env.SUPERCODE_SESSION_ID}});
});"#;
        let launch = Launch {
            program,
            prefix: vec!["-e".into(), script.into(), "--".into()],
            source: "protocol-test".into(),
        };
        for agent in ["opencode", "pi", "gemini"] {
            let pi = agent == "pi";
            let args = if agent == "gemini" {
                vec!["--acp".into()]
            } else {
                vec![]
            };
            let (a, mut events_a) = Client::start(
                &launch,
                &args,
                Path::new("."),
                &[("SUPERCODE_SESSION_ID".into(), "a".into())],
                pi,
                None,
            )
            .await
            .unwrap();
            let (b, mut events_b) = Client::start(
                &launch,
                &args,
                Path::new("."),
                &[("SUPERCODE_SESSION_ID".into(), "b".into())],
                pi,
                None,
            )
            .await
            .unwrap();
            assert_ne!(a.pid, b.pid);
            let (_, held) = a.begin_request("hold", json!({})).await.unwrap();
            let reply = b.request("ping", json!({}), 5).await.unwrap();
            assert_eq!(reply["session"], "b");
            a.request("approval", json!({}), 5).await.unwrap();
            b.request("approval", json!({}), 5).await.unwrap();
            let raw_a = tokio::time::timeout(Duration::from_secs(5), events_a.recv())
                .await
                .unwrap()
                .unwrap();
            let raw_b = tokio::time::timeout(Duration::from_secs(5), events_b.recv())
                .await
                .unwrap()
                .unwrap();
            assert_eq!(raw_a["id"], raw_b["id"]);
            a.close().await;
            assert!(held.await.unwrap().is_err());
            assert_eq!(
                b.request("ping", json!({}), 5).await.unwrap()["session"],
                "b"
            );
            b.close().await;
        }
    }
    #[test]
    fn concurrency_requires_the_audited_opencode_release() {
        assert!(verified_concurrent_prompt(Some("1.18.23")));
        assert!(!verified_concurrent_prompt(Some("2.0.0")));
        assert!(!verified_concurrent_prompt(Some("1.18.24")));
        assert!(!verified_concurrent_prompt(None));
    }
    #[test]
    fn intentional_stop_has_no_transport_error_but_unexpected_disconnect_remains_failed() {
        let stopped = completion_payload("t", true, false, Some("Agent 意外退出".into()));
        assert_eq!(stopped["status"], "interrupted");
        assert!(stopped["error"].is_null());
        let failed = completion_payload("t", false, false, Some("Agent 意外退出".into()));
        assert_eq!(failed["status"], "failed");
        assert_eq!(failed["error"]["message"], "Agent 意外退出");
    }
    #[test]
    fn automation_mcp_kinds_use_executable_transport_and_remote_connections_use_url() {
        let mut server = client_features::ToolServer {
            id: "browser".into(),
            name: "Browser".into(),
            kind: "browser".into(),
            command: "C:/测试/node.exe".into(),
            args: vec!["C:/测试/mcp/cli.js".into()],
            url: None,
            enabled: true,
        };
        assert_eq!(
            mcp_entry(&server, "supercode_browser", true)["command"],
            server.command
        );
        assert!(mcp_entry(&server, "supercode_browser", true)
            .get("url")
            .is_none());
        assert!(mcp_entry(&server, "supercode_browser", false)["args"].is_array());
        server.url = Some("https://example.com/mcp".into());
        assert_eq!(mcp_entry(&server, "remote", true)["type"], "http");
        assert!(mcp_entry(&server, "remote", false).get("command").is_none());
    }
    #[test]
    fn gemini_initialization_rejects_unknown_or_older_cli_permissions() {
        assert!(validate_acp(
            "gemini",
            &json!({"protocolVersion":1,"agentInfo":{"version":"0.63.0"}})
        )
        .is_ok());
        assert!(validate_acp(
            "gemini",
            &json!({"protocolVersion":1,"agentInfo":{"version":"0.62.0"}})
        )
        .unwrap_err()
        .contains("0.63.0"));
        assert!(validate_acp("gemini", &json!({"protocolVersion":1}))
            .unwrap_err()
            .contains("未提供版本"));
        assert!(validate_acp(
            "gemini",
            &json!({"protocolVersion":2,"agentInfo":{"version":"0.63.0"}})
        )
        .is_err());
        assert!(validate_acp("opencode", &json!({"protocolVersion":1})).is_ok());
    }

    #[test]
    fn google_native_adapters_share_versioned_prefixes_without_changing_chat_routes() {
        for (base, expected) in [
            (
                "https://generativelanguage.googleapis.com",
                "https://generativelanguage.googleapis.com/v1beta",
            ),
            (
                "https://fixture.invalid/proxy",
                "https://fixture.invalid/proxy/v1beta",
            ),
            (
                "https://fixture.invalid/proxy/v1alpha/",
                "https://fixture.invalid/proxy/v1alpha",
            ),
            ("https://fixture.invalid/v1", "https://fixture.invalid/v1"),
        ] {
            let config = json!({"protocol":"gemini","baseUrl":base,"model":"gemini-fixture"});
            assert_eq!(sdk_base(&config), expected);
            assert_eq!(
                opencode_config(&config, "edit")["provider"]["supercode"]["npm"],
                "@ai-sdk/google"
            );
            assert_eq!(
                opencode_config(&config, "edit")["provider"]["supercode"]["options"]["baseURL"],
                expected
            );
            let pi = pi_provider_config(&config).unwrap();
            assert_eq!(pi["api"], "google-generative-ai");
            assert_eq!(pi["baseUrl"], expected);
        }
        let declared = json!({"protocol":"gemini","baseUrl":"https://fixture.invalid","model":"m","opencodeProvider":{"options":{}},"piProvider":{"models":[{"id":"m","baseUrl":"https://specific.invalid/google","api":"google-generative-ai"}]}});
        assert_eq!(
            opencode_config(&declared, "edit")["provider"]["supercode"]["options"]["baseURL"],
            "https://fixture.invalid/v1beta"
        );
        assert_eq!(
            pi_provider_config(&declared).unwrap()["models"][0]["baseUrl"],
            "https://specific.invalid/google/v1beta"
        );
        let chat = json!({"protocol":"chat","baseUrl":"https://fixture.invalid/v1beta/openai","model":"m"});
        assert_eq!(sdk_base(&chat), "https://fixture.invalid/v1beta/openai");
        assert_eq!(
            pi_provider_config(&chat).unwrap()["api"],
            "openai-completions"
        );
    }

    #[test]
    fn handoff_summary_keeps_final_incremental_text_and_rejects_late_tool_rows() {
        let mut texts = std::collections::BTreeMap::new();
        collect_summary_item(
            &mut texts,
            &json!({"id":"message","type":"agentMessage","text":"partial"}),
        )
        .unwrap();
        collect_summary_item(
            &mut texts,
            &json!({"id":"message","type":"agentMessage","text":"complete🧋"}),
        )
        .unwrap();
        assert_eq!(texts.values().next().unwrap(), "complete🧋");
        assert!(collect_summary_item(
            &mut texts,
            &json!({"id":"tool","type":"claudeToolCall","status":"completed"})
        )
        .is_err());
        assert_eq!(texts.len(), 1);
    }

    #[test]
    fn independent_text_generation_bounds_total_output_across_items() {
        let mut texts = std::collections::BTreeMap::new();
        collect_summary_item(&mut texts, &json!({"id":"a","type":"agentMessage","text":"a".repeat(16000)})).unwrap();
        assert!(collect_summary_item(&mut texts, &json!({"id":"b","type":"agentMessage","text":"b".repeat(16000)})).is_err());
        assert!(collect_summary_item(&mut texts, &json!({"id":"a","type":"agentMessage","text":"a".repeat(25000)})).is_err());
        assert_eq!(texts.len(), 1);
        assert_eq!(texts["a"].len(), 16000);
    }

    #[test]
    fn anthropic_endpoints_and_cli_context_annotations_are_translated_without_changing_other_ids() {
        let c = json!({"protocol":"anthropic","baseUrl":"https://api.example/coding/"});
        assert_eq!(sdk_base(&c), "https://api.example/coding/v1");
        assert_eq!(
            sdk_base(&json!({"protocol":"anthropic","baseUrl":"https://api.example/v1/"})),
            "https://api.example/v1"
        );
        assert_eq!(wire_model(&c, "k3[1M]"), "k3");
        let gateway = json!({"providerId":"magpie","protocol":"anthropic","baseUrl":"http://127.0.0.1:3425",
            "model":"fixture/reasoner[1m]","models":["fixture/reasoner[1m]"]});
        assert_eq!(wire_model(&gateway, "fixture/reasoner[1m]"), "fixture/reasoner[1m]");
        assert!(opencode_config(&gateway, "ask")["provider"]["supercode"]["models"].get("fixture/reasoner[1m]").is_some());
        assert_eq!(pi_provider_config(&gateway).unwrap()["models"][0]["id"], "fixture/reasoner[1m]");
        let selected = gateway_startup_model(gateway, Some("fixture/new-model"));
        assert!(opencode_config(&selected, "ask")["provider"]["supercode"]["models"].get("fixture/new-model").is_some());
        assert!(pi_provider_config(&selected).unwrap()["models"].as_array().unwrap().iter().any(|row| row["id"] == "fixture/new-model"));
        assert_eq!(gateway_startup_model(c.clone(), Some("other")), c);
        let models: Vec<_> = (0..5000).map(|i| format!("v/m{i}")).collect();
        let large = gateway_startup_model(json!({"providerId":"magpie","protocol":"responses","baseUrl":"http://127.0.0.1:3425/v1",
            "model":"v/m0","models":models}), Some("v/m4999"));
        assert_eq!(large["models"].as_array().unwrap().len(), 1);
        let open = opencode_config(&large, "ask");
        assert_eq!(open["provider"]["supercode"]["models"].as_object().unwrap().len(), 1);
        assert!(open["provider"]["supercode"]["models"].get("v/m4999").is_some());
        let pi = pi_provider_config(&large).unwrap();
        assert_eq!(pi["models"].as_array().unwrap().len(), 1);
        assert_eq!(pi["models"][0]["id"], "v/m4999");
        assert_eq!(
            wire_model(&json!({"protocol":"chat"}), "literal[1M]"),
            "literal[1M]"
        );
        assert_eq!(
            opencode_config(
                &json!({"protocol":"anthropic","baseUrl":"https://api.example","model":"k3[1M]"}),
                "ask"
            )["provider"]["supercode"]["models"]["k3"]["name"],
            "k3[1M]"
        );
    }
    #[test]
    fn imported_native_declarations_reach_runtime_without_losing_capabilities_or_permissions() {
        let open = crate::ccswitch::sanitize_provider("opencode", "gateway", json!({
            "npm":"@ai-sdk/anthropic", "name":"导入连接",
            "options":{"baseURL":"https://gateway.example/coding","apiKey":"fixture-secret","headers":{"X-Project":"fixture-header"},"setCacheKey":true},
            "models":{"m[1M]":{"name":"真实模型","reasoning":false,"limit":{"context":32768,"output":4096},"modalities":{"input":["text"],"output":["text"]}}},
            "permission":"allow", "plugins":["unsafe"], "mcp":{"unsafe":{}}
        })).unwrap();
        let runtime = opencode_config(&open, "read");
        let provider = &runtime["provider"]["supercode"];
        assert_eq!(
            provider["options"]["baseURL"],
            "https://gateway.example/coding"
        );
        assert_eq!(provider["options"]["apiKey"], "fixture-secret");
        assert_eq!(
            provider["options"]["headers"]["X-Project"],
            "fixture-header"
        );
        assert_eq!(provider["models"]["m[1M]"]["limit"]["context"], 32768);
        assert_eq!(provider["models"]["m[1M]"]["reasoning"], false);
        assert_eq!(runtime["permission"]["*"], "deny");
        assert!(runtime.get("plugins").is_none());
        assert!(runtime.get("mcp").is_none());
        let pi = crate::ccswitch::sanitize_provider("pi", "gateway", json!({
            "api":"openai-completions","baseUrl":"http://localhost:1234/v1","apiKey":"fixture-secret","headers":{"X-Project":"fixture-header"},
            "models":[{"id":"m","name":"中文模型","reasoning":false,"input":["text"],"contextWindow":32768,"maxTokens":2048,"cost":{"input":1,"output":2},"compat":{"supportsDeveloperRole":false}},
                {"id":"other","baseUrl":"https://other.example/v1","api":"openai-responses"}]
        })).unwrap();
        let provider = pi_provider_config(&pi).unwrap();
        assert_eq!(provider["api"], "openai-completions");
        assert_eq!(provider["apiKey"], "fixture-secret");
        assert_eq!(provider["headers"]["X-Project"], "fixture-header");
        assert_eq!(provider["models"][0]["id"], "m");
        assert_eq!(provider["models"][0]["contextWindow"], 32768);
        assert_eq!(provider["models"][0]["reasoning"], false);
        assert_eq!(provider["models"][0]["input"], json!(["text"]));
        assert_eq!(
            provider["models"][0]["compat"]["supportsDeveloperRole"],
            false
        );
        assert_eq!(provider["models"][0]["cost"]["cacheRead"], 0);
        assert_eq!(provider["models"][1]["api"], "openai-responses");
        assert_eq!(provider["models"][1]["baseUrl"], "https://other.example/v1");
        assert!(pi_provider_config(&json!({})).is_none());
    }
    #[test]
    fn usage_accumulates_all_native_messages_but_never_claims_custom_models_are_free() {
        let mut m = Mapper::default();
        let usage = json!({"input":10,"output":4,"cacheRead":5,"cacheWrite":2,"totalTokens":21,"cost":{"total":0.01}});
        m.add_usage(&usage);
        let total = m.add_usage(&usage);
        assert_eq!(total["total"]["totalTokens"], 42);
        assert_eq!(total["total"]["cacheWriteInputTokens"], 4);
        assert_eq!(total["last"]["inputTokens"], 17);
        assert_eq!(total["contextTokens"], 21);
        assert_eq!(total["total"]["inputTokens"], 34);
        assert!(total.get("costUsd").is_none());
        let mut native = Mapper {
            priced: true,
            ..Mapper::default()
        };
        native.add_usage(&usage);
        assert_eq!(native.add_usage(&usage)["costUsd"], 0.02);
    }
    #[test]
    fn streaming_usage_updates_context_without_accumulating_billing_or_erasing_it_with_zero() {
        let mut mapper = Mapper {
            model_context_window: Some(1_000_000),
            ..Mapper::default()
        };
        assert!(!mapper.observe_pi_usage(&json!({"input":0,"output":0,"totalTokens":0})));
        assert!(mapper
            .observe_pi_usage(&json!({"input":100,"cacheRead":50,"output":5,"totalTokens":0})));
        assert_eq!(mapper.usage["contextTokens"], 155);
        assert_eq!(mapper.usage["modelContextWindow"], 1_000_000);
        assert_eq!(mapper.usage["total"], json!({}));
        assert!(mapper.observe_pi_usage(&json!({"input":100,"cacheRead":50,"output":10})));
        assert_eq!(mapper.usage["contextTokens"], 160);
        assert!(!mapper.observe_pi_usage(&json!({"input":100,"cacheRead":50,"output":10})));
        assert!(!mapper.observe_pi_usage(&json!({"input":0,"output":0,"totalTokens":0})));
        assert_eq!(mapper.usage["contextTokens"], 160);
        let data = mapper.add_usage(&json!({"input":100,"cacheRead":50,"output":10}));
        assert_eq!(data["total"]["totalTokens"], 160);
        assert_eq!(data["total"]["inputTokens"], 150);
        assert!(mapper.observe_pi_usage(&json!({"input":20,"output":2})));
        assert_eq!(mapper.usage["contextTokens"], 22);
        assert_eq!(mapper.usage["total"]["totalTokens"], 160);
    }
    #[test]
    fn acp_partial_updates_keep_capacity_and_compaction_can_reduce_context() {
        let mut mapper = Mapper::default();
        let first = mapper.observe_acp_usage(&json!({"used":82300,"size":262144}));
        assert_eq!(first["modelContextWindow"], 262144);
        let next = mapper.observe_acp_usage(&json!({"used":90000}));
        assert_eq!(next["contextTokens"], 90000);
        assert_eq!(next["modelContextWindow"], 262144);
        let compacted = mapper.observe_acp_usage(&json!({"used":10000,"size":0}));
        assert_eq!(compacted["contextTokens"], 10000);
        assert_eq!(compacted["modelContextWindow"], 262144);
        assert_eq!(
            mapper.observe_acp_usage(&json!({"size":1048576}))["modelContextWindow"],
            1048576
        );
    }
    #[test]
    fn pi_limits_are_model_specific_and_opencode_never_gets_incomplete_limits() {
        let config = json!({"baseUrl":"https://api.example","protocol":"anthropic","model":"glm-5.3","models":["glm-5.3","kimi-for-coding","kimi-for-coding-highspeed","MiniMax-M2.7"]});
        let provider = pi_provider_config(&config).unwrap();
        for (id, capacity) in [
            ("glm-5.3", 1000000),
            ("kimi-for-coding", 1048576),
            ("kimi-for-coding-highspeed", 262144),
            ("MiniMax-M2.7", 204800),
        ] {
            let row = provider["models"]
                .as_array()
                .unwrap()
                .iter()
                .find(|row| row["id"] == id)
                .unwrap();
            assert_eq!(row["contextWindow"], capacity);
            assert!(opencode_config(&config, "read")["provider"]["supercode"]["models"][id]["limit"].is_null());
        }
        let declared = json!({"baseUrl":"https://api.example","protocol":"anthropic","model":"glm-5.3","piProvider":{"models":[{"id":"glm-5.3","contextWindow":32768}]}});
        assert_eq!(
            pi_provider_config(&declared).unwrap()["models"][0]["contextWindow"],
            32768
        );
        let output_declared=json!({"baseUrl":"https://api.example","protocol":"anthropic","model":"glm-5.3","opencodeProvider":{"models":{"glm-5.3":{"limit":{"output":8192}}}}});
        assert_eq!(opencode_config(&output_declared,"read")["provider"]["supercode"]["models"]["glm-5.3"]["limit"],json!({"context":1000000,"output":8192}));
    }
    #[test]
    fn native_tool_paths_and_interrupted_items_survive_normalization() {
        assert_eq!(
            tool_args(&json!({"filePath":"中文目录/a.md"}))["file_path"],
            "中文目录/a.md"
        );
        assert_eq!(pi_tool("edit"), "Edit");
        let mut m = Mapper::default();
        m.items.insert(
            "x".into(),
            json!({"id":"x","text":"partial","status":"inProgress"}),
        );
        assert_eq!(m.finish(true)[0]["status"], "interrupted");
        assert!(m.items.is_empty());
    }
    #[test]
    fn failures_and_ids_are_not_mistaken_for_events() {
        assert!(is_response(
            &json!({"id":"1","type":"response","success":false}),
            true
        ));
        assert!(response(
            &json!({"type":"response","success":false,"error":"denied"}),
            true
        )
        .is_err());
        assert!(!is_response(
            &json!({"id":1,"method":"session/request_permission"}),
            false
        ));
    }
    #[test]
    fn approvals_only_allow_selected_once() {
        let request = json!({"params":{"nativeRequest":{"id":7,"params":{"options":[{"optionId":"once","kind":"allow_once"},{"optionId":"always","kind":"allow_always"}]}}}});
        let reply = permission_reply(&request, &json!({"decision":"accept"}), "opencode").unwrap();
        assert_eq!(reply["result"]["outcome"]["optionId"], "once");
        let denied =
            permission_reply(&request, &json!({"decision":"decline"}), "opencode").unwrap();
        assert_eq!(denied["result"]["outcome"]["outcome"], "cancelled");
    }
    #[test]
    fn pi_questions_validate_choices() {
        let request = json!({"params":{"nativeRequest":{"id":"x","method":"select","options":["one","two"]}}});
        assert!(permission_reply(
            &request,
            &json!({"answers":{"0":{"answers":["fake"]}}}),
            "pi"
        )
        .is_err());
        assert_eq!(
            permission_reply(
                &request,
                &json!({"answers":{"0":{"answers":["two"]}}}),
                "pi"
            )
            .unwrap()["value"],
            "two"
        );
    }
    #[test]
    fn read_mode_blocks_mutation_and_credentials_stay_in_config() {
        let c = opencode_config(&json!({}), "read");
        assert_eq!(c["permission"]["*"], "deny");
        assert_eq!(c["permission"]["read"], "allow");
        assert!(PI_EXTENSION.contains("User declined"));
    }
    #[test]
    fn opencode_controller_denies_project_tools_in_both_native_modes() {
        let config=opencode_config(&json!({"_supercodeController":true}),"full");
        for permissions in [&config["permission"],&config["agent"]["build"]["permission"],&config["agent"]["plan"]["permission"]] {
            assert_eq!(permissions["*"],"deny");
            assert_eq!(permissions["supercode_linkage_*"],"allow");
            assert_eq!(permissions["question"],"allow");
            assert!(permissions.get("read").is_none());
        }
        assert_eq!(opencode_config(&json!({}),"full")["permission"]["*"],"allow");
    }
    #[test]
    fn opencode_linked_worker_cannot_delegate_but_keeps_project_permissions() {
        for mode in ["read", "ask", "strict", "full"] {
            let config = opencode_config(&json!({"_supercodeSingleWorker":true}), mode);
            let mut permissions = config["permission"].clone();
            assert_eq!(permissions.as_object_mut().unwrap().remove("task"), Some(json!("deny")));
            assert_eq!(permissions, opencode_config(&json!({}), mode)["permission"]);
            for agent in ["build", "plan"] {
                assert_eq!(config["agent"][agent]["permission"], json!({"task":"deny"}));
            }
        }
    }
    #[tokio::test]
    async fn pi_linked_worker_blocks_subagents_without_blocking_regular_tools() {
        let script = format!(r#"
const extension = await import('data:text/javascript;base64,' + Buffer.from({}).toString('base64'));
for (const singleWorker of [true, false]) {{
 process.env.SUPERCODE_PI_CONFIG = JSON.stringify({{singleWorker,permission:'full'}});
 const callbacks = {{}};
 extension.default({{registerMcpServer(){{}},registerProvider(){{}},on(name,cb){{callbacks[name]=cb}}}});
 const context = {{cwd:process.cwd(),ui:{{confirm:async()=>{{throw Error('Unexpected approval')}}}}}};
 const result = await callbacks.tool_call({{toolName:'subagent',input:{{}},toolCallId:'delegate'}},context);
 if ((result?.block === true) !== singleWorker) throw Error('Wrong delegation policy');
 for (const toolName of ['read','grep','bash','write','edit']) {{
  const result = await callbacks.tool_call({{toolName,input:{{}},toolCallId:'regular'}},context);
  if (result?.block) throw Error('Project tool blocked: ' + toolName);
 }}
}}
"#, serde_json::to_string(PI_EXTENSION).unwrap());
        let node = crate::process::find_program("node").expect("Node is required for the native extension check");
        let result = crate::process::command(&node, &["--input-type=module", "-e", &script]).output().await.unwrap();
        assert!(result.status.success(), "{}", String::from_utf8_lossy(&result.stderr));
    }
    #[tokio::test]
    async fn pi_controller_blocks_project_reads_but_preserves_read_only_delegation() {
        let script=format!(r#"
const callbacks={{}};let confirmations=0;
process.env.SUPERCODE_PI_CONFIG=JSON.stringify({{controller:true,permission:'read'}});
const extension=await import('data:text/javascript;base64,'+Buffer.from({}).toString('base64'));
extension.default({{registerMcpServer(){{}},registerProvider(){{}},on(name,callback){{callbacks[name]=callback}}}});
const context={{ui:{{confirm:async()=>{{confirmations++;return true}}}}}};
for(const toolName of ['read','grep','find','ls','bash','write','edit']){{
 const result=await callbacks.tool_call({{toolName,input:{{}},toolCallId:'test'}},context);
 if(result?.block!==true)throw Error('Controller project tool was allowed: '+toolName);
}}
for(const toolName of ['supercode_linkage_delegate_task','mcp__supercode_linkage__task_plan','mcp_supercode_linkage_executor_wait']){{
 if((await callbacks.tool_call({{toolName,input:{{}},toolCallId:'test'}},context))?.block)throw Error('Coordination blocked');
}}
if(confirmations!==0)throw Error('Internal coordination requested an execution approval');
console.log('controller-role-ok');
"#,serde_json::to_string(PI_EXTENSION).unwrap());
        let node=crate::process::find_program("node").expect("Node is required for the native extension check");
        let result=crate::process::command(&node,&["--input-type=module","-e",&script]).output().await.unwrap();
        assert!(result.status.success(),"{}",String::from_utf8_lossy(&result.stderr));
        assert!(String::from_utf8_lossy(&result.stdout).contains("controller-role-ok"));
    }
    #[test]
    fn opencode_execution_permissions_do_not_keep_the_readonly_policy() {
        for mode in ["ask", "strict", "full"] {
            let config = opencode_config(&json!({}), mode);
            assert_eq!(
                config["permission"]["*"],
                if mode == "full" { "allow" } else { "ask" }
            );
            assert!(config["permission"].get("read").is_none());
        }
        assert_eq!(
            opencode_config(&json!({}), "read")["permission"]["*"],
            "deny"
        );
    }
    #[test]
    fn opencode_v2_snapshots_default_off_and_apply_to_all_v2_connections() {
        let store = crate::storage::Store::from_connection(
            rusqlite::Connection::open_in_memory().unwrap(),
        ).unwrap();
        let config_for = |agent: &str, profile: Value, mode: &str| -> Value {
            let snapshots = snapshot_preference(&store, agent).unwrap();
            let env = opencode_environment(&profile, mode, snapshots);
            let settings = env.iter().find(|(key, _)| key == "OPENCODE_CONFIG_CONTENT").unwrap();
            serde_json::from_str(&settings.1).unwrap()
        };
        assert_eq!(snapshot_preference(&store, "opencode-v2").unwrap(), Some(false));
        for enabled in [false, true, false] {
            store.set_opencode_v2_snapshots(enabled).unwrap();
            assert_eq!(snapshot_preference(&store, "opencode-v2").unwrap(), Some(enabled));
            assert_eq!(snapshot_preference(&store, "opencode").unwrap(), None);
            assert_eq!(snapshot_preference(&store, "gemini").unwrap(), None);
            for mode in ["full", "ask", "read", "summary"] {
                let google = config_for("opencode-v2", json!({"official":true}), mode);
                assert_eq!(google["snapshots"], enabled);
                assert_eq!(google["agents"]["title"]["disabled"], true);
                assert_eq!(config_for("opencode", json!({}), mode)["agent"]["title"]["disable"], true);
                assert_eq!(google["permissions"][0]["effect"], match mode {
                    "full" => "allow", "ask" => "ask", _ => "deny"
                });
                let api = config_for("opencode-v2", json!({"baseUrl":"https://fixture.invalid/v1"}), mode);
                assert_eq!(api["snapshots"], enabled);
                assert_eq!(api["agents"]["title"]["disabled"], true);
                assert!(api["provider"]["supercode"].is_object());
                assert_eq!(api["compaction"]["auto"], true);
                assert!(config_for("opencode", json!({}), mode).get("snapshots").is_none());
            }
        }
    }

    #[test]
    fn managed_opencode_compaction_overrides_disabled_parent_environment() {
        for mode in ["ask", "strict", "full", "read", "summary"] {
            let mut command = std::process::Command::new("controlled-protocol-peer");
            command.env("OPENCODE_DISABLE_AUTOCOMPACT", "true");
            command.envs(opencode_environment(&json!({}), mode, None));
            let env = command
                .get_envs()
                .collect::<std::collections::HashMap<_, _>>();
            assert_eq!(
                env.get(std::ffi::OsStr::new("OPENCODE_DISABLE_AUTOCOMPACT")),
                Some(&Some(std::ffi::OsStr::new("false")))
            );
            let config: Value = serde_json::from_str(
                env[std::ffi::OsStr::new("OPENCODE_CONFIG_CONTENT")]
                    .unwrap()
                    .to_str()
                    .unwrap(),
            )
            .unwrap();
            assert_eq!(config["compaction"]["auto"], true);
            assert!(config["compaction"].get("prune").is_none());
            assert_eq!(
                config["permission"]["*"],
                if mode == "full" {
                    "allow"
                } else if matches!(mode, "read" | "summary") {
                    "deny"
                } else {
                    "ask"
                }
            );
        }
    }
    #[test]
    fn pi_operation_results_keep_native_counts_output_and_command_metadata() {
        let mut edit = json!({"arguments":{"file_path":"a.ts"}});
        apply_pi_result(
            &mut edit,
            &json!({"content":[{"type":"text","text":"Edited a.ts"}],"details":{"patch":"@@ -1 +1 @@\n-old\n+new\n","supercodeFileChange":{"path":"a.ts","before":"old\n","after":"new\n"}}}),
            false,
        );
        assert_eq!(edit["changeSummary"][0]["added"], 1);
        assert_eq!(edit["changeSummary"][0]["removed"], 1);
        assert_eq!(edit["fileSnapshot"]["before"], "old\n");
        assert_eq!(edit["output"], "Edited a.ts");
        let mut command = json!({"arguments":{"command":"node check.js"}});
        apply_pi_result(
            &mut command,
            &json!({"content":[{"type":"text","text":"native output"}],"structuredContent":{"exit_code":1,"wall_time_seconds":1.3}}),
            true,
        );
        assert_eq!(command["exitCode"], 1);
        assert_eq!(command["durationMs"], 1300);
        assert_eq!(command["output"], "native output");
        assert!(command["changes"].is_null());
    }
    #[test]
    fn image_and_history_inputs_are_preserved() {
        let p = prompt_content(
            "pi",
            &[
                json!({"type":"text","text":"history"}),
                json!({"type":"image","source":{"data":"abc","media_type":"image/png"}}),
            ],
            "rules",
        );
        assert_eq!(p["message"], "history");
        assert_eq!(p["images"][0]["data"], "abc");
        let acp = prompt_content(
            "opencode",
            &[
                json!({"type":"text","text":"看图"}),
                json!({"type":"image","source":{"data":"abc","media_type":"image/png"}}),
            ],
            "rules",
        );
        assert_eq!(acp[1]["type"], "image");
        assert_eq!(acp[1]["data"], "abc");
        assert_eq!(acp[1]["mimeType"], "image/png");
    }
}
