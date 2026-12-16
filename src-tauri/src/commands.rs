use crate::{
    process, protocol,
    storage::{Message, Project, Session},
    AppState,
};
use serde::Serialize;
use serde_json::{json, Value};
use std::{
    path::{Path, PathBuf},
    sync::atomic::Ordering,
};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_opener::OpenerExt;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentInfo {
    id: String,
    name: String,
    installed: bool,
    path: Option<String>,
    connected: bool,
}

#[derive(Serialize)]
pub struct Bootstrap {
    projects: Vec<Project>,
    sessions: Vec<Session>,
    agents: Vec<AgentInfo>,
    #[serde(rename = "codexPath")]
    codex_path: Option<String>,
    #[serde(rename = "loadMcp")]
    load_mcp: bool,
    profiles: Vec<crate::ccswitch::Summary>,
    #[serde(rename = "officialAgents")]
    official_agents: Vec<String>,
    #[serde(rename = "connectionOrder")]
    connection_order: std::collections::BTreeMap<String, Vec<String>>,
    #[serde(rename = "runningConnections")]
    running_connections: std::collections::BTreeMap<String, Vec<String>>,
    #[serde(rename = "activeSessionIds")]
    active_session_ids: Vec<String>,
    sidebar: crate::sidebar::SidebarState,
}

#[tauri::command]
pub fn bootstrap(state: State<'_, AppState>, app: AppHandle) -> Result<Bootstrap, String> {
    let codex_path = state.store.codex_path()?;
    let connection_order = state.store.connection_orders()?;
    let profiles = state
        .store
        .profiles_for_display()?
        .iter()
        .map(|p| {
            p.summary(connection_order.get(&p.agent).and_then(|ids| ids.first()) == Some(&p.id))
        })
        .collect();
    let official_agents = connection_order
        .iter()
        .filter(|(_, ids)| {
            ids.first()
                .is_some_and(|id| id == crate::session_config::OFFICIAL)
        })
        .map(|(agent, _)| agent.clone())
        .collect();
    let agents = crate::agents::IDS
        .into_iter()
        .map(|id| {
            let s = crate::agents::status(&app, id);
            AgentInfo {
                id: s.id,
                name: s.name,
                installed: s.installed,
                path: s.path,
                connected: s.connected,
            }
        })
        .collect();
    Ok(Bootstrap {
        projects: state.store.projects()?,
        sessions: state.store.sessions()?,
        sidebar: state.store.sidebar()?,
        agents,
        codex_path,
        load_mcp: state.store.load_mcp()?,
        connection_order,
        running_connections: state.store.running_connections()?,
        active_session_ids: state.store.active_session_ids()?,
        official_agents,
        profiles,
    })
}

#[tauri::command]
pub async fn configure_codex(
    path: Option<String>,
    load_mcp: bool,
    app: AppHandle,
) -> Result<(), String> {
    let path = path
        .filter(|p| !p.trim().is_empty())
        .map(|p| {
            let path =
                std::fs::canonicalize(p.trim()).map_err(|e| format!("无法找到 CLI 文件：{e}"))?;
            if !path.is_file() {
                return Err("请选择 Codex CLI 的程序文件".to_owned());
            }
            if cfg!(windows)
                && !path
                    .extension()
                    .is_some_and(|e| e.eq_ignore_ascii_case("exe") || e.eq_ignore_ascii_case("cmd"))
            {
                return Err("Windows 下请选择 codex.exe 或 codex.cmd".to_owned());
            }
            Ok(path.to_string_lossy().into_owned())
        })
        .transpose()?;
    let state = app.state::<AppState>();
    let agents = app.state::<crate::agents::Agents>();
    let _operation = agents
        .operation
        .try_write()
        .map_err(|_| "Agent 正在启动或配置，请稍后更改")?;
    state.runtime.release(&app).await?;
    state.store.configure_codex(path.as_deref(), load_mcp)
}

#[tauri::command]
pub fn add_project(
    path: String,
    name: Option<String>,
    state: State<'_, AppState>,
    app: AppHandle,
) -> Result<Project, String> {
    let path = std::fs::canonicalize(path).map_err(|e| format!("无法访问项目文件夹：{e}"))?;
    if !path.is_dir() {
        return Err("请选择文件夹".into());
    }
    let project = state.store.add_named_project(&path, name.as_deref())?;
    let _ = app.emit("workspace-updated", ());
    Ok(project)
}

#[tauri::command]
pub async fn create_session(
    project_id: String,
    model: Option<String>,
    agent: Option<String>,
    connection_id: Option<String>,
    state: State<'_, AppState>,
    app: AppHandle,
) -> Result<Session, String> {
    let agent = agent.as_deref().unwrap_or("codex");
    let id = if agent == "codex" {
        state.runtime.claim_draft(&project_id, connection_id.as_deref(), model.as_deref()).await
    } else {
        state.native.preparation.claim(&project_id, agent, connection_id.as_deref(), model.as_deref()).await
    }.unwrap_or_else(uuid::Uuid::new_v4);
    let session = if project_id.is_empty() {
        let root = if std::env::args().any(|a| a == "--smoke-test") {
            state.data_dir.join("workspaces")
        } else {
            app.path()
                .document_dir()
                .map_err(|e| e.to_string())?
                .join("SuperCode")
        };
        state.store.insert_projectless_session(
            &root,
            model,
            agent,
            connection_id.as_deref(),
            id,
        )?
    } else {
        state.store.insert_configured_session(
            &project_id,
            model,
            agent,
            connection_id.as_deref(),
            id,
        )?
    };
    let _ = app.emit("workspace-updated", ());
    Ok(session)
}

#[tauri::command]
pub fn list_messages(
    session_id: String,
    before: Option<i64>,
    state: State<'_, AppState>,
) -> Result<Vec<Message>, String> {
    let session_activity = state.activity.existing(&session_id);
    let activity = session_activity
        .as_ref()
        .map(|slot| slot.lock().map_err(|e| e.to_string()))
        .transpose()?;
    let mut messages = state.store.messages(&session_id, before)?;
    if before.is_none() {
        if let Some(native) = state.store.session(&session_id)?.native_id {
            for item in activity
                .as_ref()
                .map(|buffer| buffer.snapshot(&native))
                .unwrap_or_default()
            {
                if let Some(message) = messages.iter_mut().find(|m| item["id"] == m.id) {
                    if let Some((role, text, kind, data)) = protocol::item_message(&item) {
                        message.role = role;
                        message.text = text;
                        message.kind = kind;
                        message.data = data;
                    }
                }
            }
        }
    }
    Ok(messages)
}

#[tauri::command]
pub async fn list_models(
    agent: Option<String>,
    session_id: Option<String>,
    connection_id: Option<String>,
    force_refresh: Option<bool>,
    app: AppHandle,
) -> Result<Value, String> {
    let agent = agent.as_deref().unwrap_or("codex");
    let route = crate::chat_connection::available_route(
        &app,
        agent,
        session_id.as_deref(),
        connection_id.as_deref(),
    )
    .await?;
    let source = crate::chat_connection::model_source(route.as_ref(), agent);
    let Some(route) = route else {
        return Ok(json!({"data":[],"source":source}));
    };
    if let Some(profile) = route.profile.as_ref().filter(|p| p.config["providerId"] == "magpie") {
        let (mut catalog, metadata) = crate::providers::magpie_catalog(profile).await;
        if let Some((models, metadata)) = metadata {
            // Existing guards reject a late response for an active task,
            // deleted connection or newer settings.
            if let Err(error) = app.state::<AppState>().store.save_model_catalog(profile, &metadata, Some(&models)) {
                catalog["warning"] = json!(format!("Magpie 模型已获取，但目录信息未保存：{error}"));
            }
        }
        catalog["source"] = source;
        return Ok(catalog);
    }
    if agent == "gemini" && route.config["official"] == true {
        let mut catalog = app.state::<crate::accounts::Accounts>()
            .antigravity_models(force_refresh == Some(true), crate::native_agents::antigravity::catalog(&app))
            .await?;
        catalog["source"] = source;
        return Ok(catalog);
    }
    if route.config["official"] == true && crate::native_agents::google_plan::provider(agent).is_some() {
        let mut catalog = crate::native_agents::google_plan::catalog(&app, agent).await?;
        catalog["source"] = source;
        return Ok(catalog);
    }
    if matches!(agent, "opencode" | "opencode-v2" | "pi" | "gemini") {
        let mut catalog = crate::providers::catalog_models(&route.config);
        catalog["source"] = source;
        return Ok(catalog);
    }
    if agent == "claude" {
        let official = route.config["official"] == true
            || route
                .profile
                .as_ref()
                .is_some_and(crate::ccswitch::Profile::is_official);
        let config = route.config;
        let mut catalog = crate::providers::catalog_models(&config);
        catalog["source"] = source.clone();
        if catalog["data"].as_array().is_some_and(|a| !a.is_empty()) {
            return Ok(catalog);
        }
        if !official {
            return Ok(json!({"data":[],"needsModel":true,"source":source}));
        }
        return Ok(
            json!({"data":[{"id":"sonnet","model":"sonnet","displayName":"Claude Sonnet","isDefault":true},{"id":"opus","model":"opus","displayName":"Claude Opus","isDefault":false},{"id":"haiku","model":"haiku","displayName":"Claude Haiku","isDefault":false}],"source":source}),
        );
    }
    let profile = route.profile;
    if let Some(profile) = &profile {
        if !profile.is_official() {
            let mut catalog = crate::providers::catalog_models(&profile.config);
            catalog["source"] = source;
            return Ok(catalog);
        }
    }
    let mut catalog = crate::official_models::catalog(
        &app,
        route.config["accountId"].as_str(),
        force_refresh.unwrap_or(false),
    )
    .await?;
    catalog["source"] = source;
    Ok(catalog)
}

#[tauri::command]
pub async fn send_message(
    session_id: String,
    text: String,
    model: Option<String>,
    read_only: bool,
    permission_mode: Option<String>,
    app: AppHandle,
) -> Result<Session, String> {
    send_chat_message(
        session_id,
        text,
        model,
        read_only,
        permission_mode,
        None,
        None,
        None,
        None,
        app,
    )
    .await
}

#[tauri::command]
pub async fn send_chat_message(
    session_id: String,
    text: String,
    model: Option<String>,
    read_only: bool,
    permission_mode: Option<String>,
    attachments: Option<Vec<crate::client_features::Attachment>>,
    effort: Option<String>,
    client_message_id: Option<String>,
    service_tier: Option<String>,
    app: AppHandle,
) -> Result<Session, String> {
    send_chat_message_inner(
        session_id,
        text,
        model,
        read_only,
        permission_mode,
        attachments,
        effort,
        client_message_id,
        None,
        service_tier,
        None,
        app,
    )
    .await
}
pub(crate) async fn send_chat_message_inner(
    session_id: String,
    text: String,
    model: Option<String>,
    read_only: bool,
    permission_mode: Option<String>,
    attachments: Option<Vec<crate::client_features::Attachment>>,
    effort: Option<String>,
    client_message_id: Option<String>,
    followup_id: Option<String>,
    service_tier: Option<String>,
    internal_review: Option<crate::linkage::ReviewControl>,
    app: AppHandle,
) -> Result<Session, String> {
    crate::desktop_lifecycle::ensure_running(&app)?;
    let agents = app.state::<crate::agents::Agents>();
    let _agent_operation = agents
        .operation
        .try_read()
        .map_err(|_| "Agent 正在安装、更新或测试，请稍后发送")?;
    let text = text.trim().to_string();
    if text.is_empty() {
        return Err("请输入消息".into());
    }
    if text.len() > 128 * 1024 {
        return Err("消息过长，请将内容保存为项目文件后引用".into());
    }
    crate::client_features::validate_client_message_id(client_message_id.as_deref())?;
    let state = app.state::<AppState>();
    let session = state.store.session(&session_id)?;
    if let Some(control)=&internal_review { crate::linkage::validate_review_control(&app,&session_id,control)?; }
    if service_tier.is_some() {
        let route = state.store.route(&session.agent, Some(&session_id))?;
        crate::codex_speed::tier(&session.agent, route.config["official"] == true || route.profile.as_ref().is_some_and(crate::ccswitch::Profile::is_official), service_tier.as_deref())?;
    }
    crate::chat_connection::check(&app, &session.agent, Some(&session_id), None).await?;
    if session.native_id.is_some()
        && model
            .as_deref()
            .is_some_and(|m| session.model.as_deref() != Some(m))
    {
        return Err("请先在模型菜单中切换，切换完成后再发送消息".into());
    }
    if internal_review.is_some() || followup_id.is_some() {
        state.store.claim_chat(&session_id, false)?;
    } else {
        state.store.claim(&session_id)?;
    }
    // The persisted starting state now blocks installation. Release before native
    // startup so an immediately completed turn can dispatch its queued successor.
    drop(_agent_operation);
    let permission = permission_mode
        .as_deref()
        .unwrap_or(if read_only { "read" } else { "ask" });
    if let Err(error) = crate::client_features::validate_permission(&session.agent, permission) {
        let _ = state.store.set_status(&session_id, "failed", None);
        return Err(error);
    }
    let mut prepared =
        match crate::client_features::prepare_input(&text, &attachments.unwrap_or_default()) {
            Ok(v) => v,
            Err(e) => {
                let _ = state.store.set_status(&session_id, "failed", None);
                return Err(e);
            }
        };
    if let Some(id) = followup_id {
        prepared.metadata["followupId"] = json!(id);
    }
    if let Some(id) = client_message_id {
        prepared.metadata["clientMessageId"] = json!(id);
    }
    if let Some(control)=&internal_review {
        if let Some(cursor)=control.update_cursor {prepared.metadata["linkageProgress"]=json!({"round":control.round,"cursor":cursor});}
        else {prepared.metadata["linkageReview"]=json!({"round":control.round});}
    }
    if effort.as_deref().is_some_and(|v| {
        !(v == "off" && session.agent == "pi") && !matches!(
            v,
            "none" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max" | "ultra"
        )
    }) {
        let _ = state.store.set_status(&session_id, "failed", None);
        return Err("推理档位无效".into());
    }
    if let Err(error) = crate::control_policy::prepare(&app, &mut prepared) {
        let _ = state.store.set_status(&session_id, "failed", None);
        return Err(error);
    }
    let prepare_linkage=if let Some(control)=&internal_review {crate::linkage::prepare_review(&app,&session_id,control,permission)}else{crate::linkage::prepare(&app,&session_id,permission)};
    if let Err(error)=prepare_linkage.and_then(|_|crate::linkage::add_prompt(&app,&session_id,&mut prepared)) {
        let _=state.store.set_status(&session_id,"failed",None);return Err(error);
    }
    let service_attempt = crate::managed_services::prepare(&app, &session_id, if read_only { "read" } else { permission });
    let saved_options=(effort.clone(),service_tier.clone());
    let result = send_inner(
        &session_id,
        &text,
        model,
        read_only || permission == "read",
        permission,
        prepared,
        effort,
        service_tier,
        &app,
    )
    .await;
    if internal_review.is_none() {
        if let Ok(saved)=&result {
            if let Err(error)=crate::linkage::remember_controller_options(&app,saved,permission,saved_options.0,saved_options.1){crate::runtime_diagnostics::message(&app,Some(&session_id),"linkage","error","acceptance_options_error",&error);}
        }
    }
    if result.is_err() {
        crate::managed_services::failed(&app, &session_id, &service_attempt);
        if state
            .store
            .session(&session_id)
            .is_ok_and(|s| s.status == "starting")
        {
            let _ = state.store.set_status(&session_id, "failed", None);
        }
    }
    result
}

async fn send_inner(
    session_id: &str,
    text: &str,
    model: Option<String>,
    read_only: bool,
    permission: &str,
    mut prepared: crate::client_features::PreparedInput,
    effort: Option<String>,
    service_tier: Option<String>,
    app: &AppHandle,
) -> Result<Session, String> {
    let state = app.state::<AppState>();
    let session = state.store.session(session_id)?;
    if session.native_id.is_none() {
        if let Some(context) = state.store.history_context(session_id)? {
            let context = json!({"type":"text","text":context});
            prepared.codex.insert(0, context.clone());
            prepared.claude.insert(0, context);
        }
    }
    let project = state.store.session_workspace(&session)?;
    if !Path::new(&project.path).is_dir() {
        return Err("项目文件夹已不存在，请重新添加项目".into());
    }
    // Only accepted user turns receive a new input lease. A revoked client
    // cannot reuse its transport to reclaim control on a late tool request.
    crate::browser::authorize_session(app, &session.agent, session_id);
    if crate::desktop_control::authorize_session(app, &session.agent, session_id)? {
        match session.agent.as_str() {
            "codex" => state.runtime.for_session(session_id).shutdown().await,
            "claude" => state.claude.for_session(session_id).shutdown().await,
            _ => state.native.for_session(session_id).shutdown().await,
        }
    }
    if matches!(session.agent.as_str(), "opencode" | "opencode-v2" | "pi" | "gemini") {
        return crate::native_agents::send(
            app,
            &session,
            &project.path,
            text,
            model.or(session.model.clone()),
            permission,
            prepared.claude,
            prepared.metadata,
            effort,
        )
        .await;
    }
    if session.agent == "claude" {
        return crate::claude::send(
            app,
            &session,
            &project.path,
            text,
            model.or(session.model.clone()),
            read_only,
            permission,
            prepared.claude,
            prepared.metadata,
            effort,
        )
        .await;
    }
    let route = state.store.route("codex", Some(session_id))?;
    let profile_model = route.config["model"].as_str().map(str::to_owned);
    let model = match model.or(session.model.clone()).or(profile_model) {
        Some(model) => Some(model),
        None => {
            let catalog = if route.config["official"] == true
                || route
                    .profile
                    .as_ref()
                    .is_some_and(crate::ccswitch::Profile::is_official)
            {
                crate::official_models::catalog(app, route.config["accountId"].as_str(), false)
                    .await?
            } else {
                crate::providers::catalog_models(&route.config)
            };
            catalog["data"]
                .as_array()
                .and_then(|models| models.iter().find(|m| m["isDefault"] == true))
                .and_then(|m| m["model"].as_str())
                .map(str::to_owned)
        }
    };
    let context = crate::codex_context::Configuration::for_route(&route, model.as_deref());
    let client = state
        .runtime
        .get_for_session_context(app, session_id, context)
        .await?;
    let tier = crate::codex_speed::tier("codex", route.config["official"] == true || route.profile.as_ref().is_some_and(crate::ccswitch::Profile::is_official), service_tier.as_deref())?;
    if matches!(tier, Some("fast" | "ultrafast")) {
        let selected_model = model.as_deref().ok_or("请选择模型后再设置速度")?;
        // Verify with the installed native client only after the user explicitly
        // selects Fast. Opening the model picker never starts an agent process.
        let mut cursor = Value::Null;
        let mut supported = false;
        let mut model_found = false;
        for _ in 0..10 {
            let catalog = client.request("model/list", json!({"cursor":cursor,"limit":100})).await
                .map_err(|error| format!("无法核对速度支持，请更新 Codex 或选择标准速度：{error}"))?;
            if let Some(row) = crate::codex_speed::find_model(&catalog, selected_model) {
                model_found = true;
                supported = crate::codex_speed::supports(row, tier.unwrap());
                break;
            }
            cursor = catalog["nextCursor"].clone();
            if cursor.as_str().is_none_or(str::is_empty) { break; }
        }
        if !model_found { return Err(crate::codex_speed::missing_model(selected_model)); }
        if !supported { return Err(format!("当前所选模型未提供{}，请检查账号可用档位或选择其他速度", if tier == Some("ultrafast") { "超快" } else { "Fast" })); }
    }
    let mode = if read_only { "read" } else { permission };
    let (sandbox, approval, mut policy) = crate::client_features::permission(mode)?;
    let reviewer = crate::client_features::approvals_reviewer(mode);
    // Read this capability only when the user requests planning, and cache it
    // with the process. Older installations retain ordinary turn behavior.
    let mut planning_supported = client.planning_supported.lock().await;
    if mode == "read" && planning_supported.is_none() {
        let presets = client
            .request("collaborationMode/list", json!({}))
            .await
            .map_err(|error| {
                format!("无法启用 Codex 原生计划模式，请更新 Codex 后重试：{error}")
            })?;
        *planning_supported = Some(crate::client_features::has_plan_preset(&presets));
    }
    if mode == "read" && *planning_supported != Some(true) {
        return Err("本机 Codex 不支持原生计划模式，请更新 Codex 后重试".into());
    }
    let use_collaboration = *planning_supported == Some(true);
    drop(planning_supported);
    let already_loaded = session.native_id.as_ref().is_some_and(|_| false);
    let already_loaded = if let Some(id) = &session.native_id {
        client.loaded_threads.lock().await.contains(id)
    } else {
        already_loaded
    };
    let controller = crate::linkage::is_controller(app, Some(session_id))?;
    let mut thread_options = json!({"cwd":project.path,"approvalPolicy":approval,"approvalsReviewer":reviewer,"sandbox":sandbox,"model":model,"modelProvider":route.provider(),"developerInstructions":crate::client_features::instructions_for_session(app,Some(session_id))?,"serviceName":"supercode"});
    if controller { crate::linkage::restrict_codex_controller(&mut thread_options, false); }
    let opened = crate::codex_recovery::open(
        session.native_id.as_deref(),
        already_loaded,
        crate::linkage::is_worker(app, Some(session_id))?,
        thread_options,
        |method, parameters| client.request(method, parameters),
    ).await?;
    let result = opened.result;
    let native = result["thread"]["id"]
        .as_str()
        .ok_or("Codex 未返回会话 ID")?;
    {
        let mut loaded = client.loaded_threads.lock().await;
        if !loaded.iter().any(|id| id == native) {
            if loaded.len() >= 64 {
                loaded.remove(0);
            }
            loaded.push(native.to_owned());
        }
    }
    state.store.bind_native(session_id, native)?;
    state.store.set_model(session_id, model.as_deref())?;
    let user_id = crate::client_features::user_message_id(&prepared.metadata);
    state.store.save_chat_input(&user_id,session_id,text,&prepared.metadata)?;
    if let Some(source) = opened.recovered_from {
        let data = json!({"sourceThreadId":source,"threadId":native,"reason":"active_writer","historyPreserved":true,"status":"completed"});
        state.store.save_message(&format!("native-recovery-{}",uuid::Uuid::new_v4()),session_id,"activity",
            "原 Codex 会话被另一客户端占用，已保留历史并在独立延续会话中继续。","nativeRecovery",&data)?;
        crate::runtime_diagnostics::record(app,Some(session_id),"codex_writer_recovered",data);
    }
    if session.title == "新会话" {
        state
            .store
            .rename(session_id, &text.chars().take(24).collect::<String>())?;
    }
    if policy["type"] == "workspaceWrite" {
        policy["writableRoots"] = json!([project.path]);
    }
    let inputs = if prepared.codex.iter().any(|v| v["type"] == "skill") {
        let catalog = client
            .request(
                "skills/list",
                json!({"cwds":[project.path],"forceReload":false}),
            )
            .await
            .unwrap_or(Value::Null);
        crate::client_features::resolve_codex_skills(&prepared, &catalog)
    } else {
        prepared.codex
    };
    let collaboration = if use_collaboration {
        crate::client_features::codex_collaboration_mode(
            mode,
            model
                .as_deref()
                .or_else(|| result["thread"]["model"].as_str()),
            effort.as_deref(),
        )?
    } else {
        None
    };
    let mut turn = json!({"threadId":native,"input":inputs,"cwd":project.path,"model":model,"effort":effort,"summary":"auto","approvalPolicy":approval,"approvalsReviewer":reviewer,"sandboxPolicy":policy});
    if controller { crate::linkage::restrict_codex_controller(&mut turn, true); }
    if let Some(collaboration) = collaboration {
        turn["collaborationMode"] = collaboration;
    }
    crate::codex_speed::apply(&mut turn, tier);
    let reply = client.request("turn/start", turn).await?;
    let turn_id = reply["turn"]["id"].as_str().ok_or("Codex 未返回任务 ID")?;
    client.expect_turn(native, turn_id).await;
    *client.turn_settings.lock().await = Some((
        native.to_owned(),
        turn_id.to_owned(),
        json!([tier.unwrap_or("default"), mode, effort]).to_string(),
    ));
    state.store.acknowledge_turn_start(session_id, turn_id)?;
    state.store.session(session_id)
}

pub(crate) fn codex_thread_request(
    native: Option<&str>,
    loaded: bool,
    mut parameters: Value,
) -> Option<(&'static str, Value)> {
    if let Some(native) = native {
        if loaded {
            return None;
        }
        parameters["threadId"] = json!(native);
        // Codex keeps the execution history on its side. The UI already reads
        // its bounded SQLite history; replaying thread.turns here can exceed
        // the JSONL frame limit and make this same thread impossible to resume.
        parameters["excludeTurns"] = json!(true);
        if let Some(object) = parameters.as_object_mut() {
            object.remove("developerInstructions");
            object.remove("serviceName");
        }
        Some(("thread/resume", parameters))
    } else {
        Some(("thread/start", parameters))
    }
}

#[tauri::command]
pub async fn interrupt_turn(session_id: String, app: AppHandle) -> Result<(), String> {
    let children=crate::linkage::stop_scope(&app,&session_id)?;
    let mut errors=Vec::new();
    for child in children { if crate::linkage::worker_needs_stop(&child,app.state::<AppState>().store.session_has_native_tasks(&child.id)?) { if let Err(error)=crate::linkage::stop_worker(&app,&child).await { errors.push(error); } } }
    let current=app.state::<AppState>().store.session(&session_id)?;
    if matches!(current.status.as_str(),"starting"|"running"|"waiting") { if let Err(error)=interrupt_one(session_id,app).await { errors.push(error); } }
    if errors.is_empty(){Ok(())}else{Err(errors.join("；"))}
}
pub(crate) async fn interrupt_one(session_id:String,app:AppHandle)->Result<(),String>{
    crate::browser::stop(&app, &session_id);
    crate::desktop_control::stop_session(&app, &session_id);
    crate::managed_services::interrupt(&app, &session_id);
    let state = app.state::<AppState>();
    let session = state.store.session(&session_id)?;
    crate::runtime_diagnostics::record(
        &app,
        Some(&session_id),
        "interrupt_requested",
        json!({"turnId":session.turn_id}),
    );
    if matches!(session.agent.as_str(), "opencode" | "opencode-v2" | "pi" | "gemini") {
        return state.native.interrupt(&session_id).await;
    }
    if session.agent == "claude" {
        return state.claude.interrupt(&app, &session_id).await;
    }
    let client = state
        .runtime
        .session_client(&session_id)
        .await
        .ok_or("当前没有运行中的 agent")?;
    let native = session.native_id.ok_or("会话尚未启动，请稍后再试")?;
    let turn = session.turn_id.ok_or("任务正在启动，请稍后再试")?;
    client.interrupt_turn(&native, &turn).await?;
    // Interrupt first; a slow goal/status query must not delay the user's Stop.
    if client
        .request("thread/goal/get", json!({"threadId":native}))
        .await
        .is_ok_and(|v| v["goal"]["status"] == "active")
    {
        client
            .request(
                "thread/goal/set",
                json!({"threadId":native,"status":"paused"}),
            )
            .await?;
    }
    Ok(())
}

#[tauri::command]
pub async fn respond_request(id: Value, result: Value, app: AppHandle) -> Result<(), String> {
    if let Some(id) = id.as_str().filter(|id| id.starts_with("service-approval:")) {
        return crate::managed_services::respond(&app,id,&result);
    }
    let state = app.state::<AppState>();
    if id.as_str().is_some_and(|id| {
        id.starts_with("opencode:") || id.starts_with("opencode-v2:") || id.starts_with("pi:") || id.starts_with("gemini:")
    }) {
        return state.native.respond(&app, id, result).await;
    }
    if id.as_str().is_some_and(|id| id.starts_with("claude:")) {
        return state.claude.respond(&app, id, result).await;
    }
    for client in state.runtime.clients().await {
        if client.requests.lock().await.contains_key(&id.to_string()) {
            return client.respond(id, result).await;
        }
    }
    Err("该请求已结束，请刷新会话".into())
}

#[tauri::command]
pub fn rename_session(
    session_id: String,
    title: String,
    state: State<'_, AppState>,
    app: AppHandle,
) -> Result<(), String> {
    state.store.rename(&session_id, &title)?;
    let _ = app.emit("workspace-updated", ());
    Ok(())
}

#[tauri::command]
pub fn archive_session(
    session_id: String,
    state: State<'_, AppState>,
    app: AppHandle,
) -> Result<(), String> {
    state.store.archive(&session_id)?;
    let _ = app.emit("workspace-updated", ());
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Changes {
    is_git: bool,
    branch: String,
    files: Vec<ChangedFile>,
    diff: String,
}

#[derive(Serialize)]
pub struct ChangedFile {
    path: String,
    status: String,
}

fn chat_files(root: &Path) -> Vec<ChangedFile> {
    fn collect(
        root: &Path,
        directory: &Path,
        depth: usize,
        files: &mut Vec<ChangedFile>,
        visited: &mut usize,
    ) {
        if depth > 4 || files.len() >= 200 || *visited >= 1000 {
            return;
        }
        let Ok(entries) = std::fs::read_dir(directory) else {
            return;
        };
        for entry in entries.flatten() {
            if files.len() >= 200 || *visited >= 1000 {
                break;
            }
            *visited += 1;
            let name = entry.file_name();
            let Some(name) = name.to_str() else {
                continue;
            };
            if name.starts_with('.') || matches!(name, "node_modules" | "target" | "__pycache__") {
                continue;
            }
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            if kind.is_dir() {
                collect(root, &entry.path(), depth + 1, files, visited);
            } else if kind.is_file() {
                if let Ok(path) = entry.path().strip_prefix(root) {
                    files.push(ChangedFile {
                        path: path.to_string_lossy().replace('\\', "/"),
                        status: "??".into(),
                    });
                }
            }
        }
    }
    let mut files = Vec::new();
    collect(root, root, 0, &mut files, &mut 0);
    files.sort_by(|a, b| a.path.cmp(&b.path));
    files
}

async fn git(root: &str, args: &[&str]) -> Result<Vec<u8>, String> {
    let executable = process::find_program("git").ok_or("未安装 Git")?;
    tokio::time::timeout(std::time::Duration::from_secs(15), async {
        let mut child = process::command(&executable, args)
            .current_dir(root)
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .spawn()
            .map_err(|e| e.to_string())?;
        let stdout = child.stdout.take().ok_or("无法读取 Git stdout")?;
        let stderr = child.stderr.take().ok_or("无法读取 Git stderr")?;
        let (out, err, status) = tokio::join!(
            read_limited(stdout, 2 * 1024 * 1024),
            read_limited(stderr, 64 * 1024),
            child.wait()
        );
        let status = status.map_err(|e| e.to_string())?;
        if !status.success() {
            return Err(
                String::from_utf8(err?).unwrap_or_else(|_| "Git 返回非 UTF-8 错误信息".into())
            );
        }
        out
    })
    .await
    .map_err(|_| "Git 请求超时")?
}

async fn read_limited<R: tokio::io::AsyncRead + Unpin>(
    mut reader: R,
    limit: usize,
) -> Result<Vec<u8>, String> {
    use tokio::io::AsyncReadExt;
    let mut bytes = Vec::new();
    let mut buffer = [0u8; 8192];
    let mut overflow = false;
    loop {
        let count = reader.read(&mut buffer).await.map_err(|e| e.to_string())?;
        if count == 0 {
            break;
        }
        if bytes.len() + count <= limit {
            bytes.extend_from_slice(&buffer[..count]);
        } else {
            overflow = true;
        }
    }
    if overflow {
        Err("Git 输出过大，请缩小变更范围后再查看".into())
    } else {
        Ok(bytes)
    }
}

#[tauri::command]
pub async fn workspace_changes(
    project_id: String,
    session_id: Option<String>,
    app: AppHandle,
) -> Result<Changes, String> {
    let root = app
        .state::<AppState>()
        .store
        .workspace(&project_id, session_id.as_deref())?
        .path;
    if git(&root, &["rev-parse", "--is-inside-work-tree"])
        .await
        .is_err()
    {
        return Ok(Changes {
            is_git: false,
            branch: String::new(),
            files: if project_id.is_empty() {
                chat_files(Path::new(&root))
            } else {
                vec![]
            },
            diff: String::new(),
        });
    }
    let status = git(
        &root,
        &["status", "--porcelain=v1", "-z", "--untracked-files=normal"],
    )
    .await?;
    let status =
        String::from_utf8(status).map_err(|_| "Git 文件名不是 UTF-8，无法展示；未修改文件编码")?;
    let mut files = vec![];
    let mut entries = status.split('\0');
    while let Some(entry) = entries.next() {
        if entry.len() < 4 {
            continue;
        }
        let code = &entry[..2];
        let path = &entry[3..];
        files.push(ChangedFile {
            path: path.into(),
            status: code.trim().into(),
        });
        if code.contains('R') || code.contains('C') {
            entries.next();
        }
        if files.len() >= 200 {
            break;
        }
    }
    let branch = git(&root, &["branch", "--show-current"])
        .await
        .unwrap_or_default();
    let diff = git(&root, &["diff", "--no-ext-diff", "--no-color", "--", "."]).await?;
    let staged = git(
        &root,
        &["diff", "--cached", "--no-ext-diff", "--no-color", "--", "."],
    )
    .await?;
    let diff = String::from_utf8([diff, staged].concat())
        .map_err(|_| "Diff 包含非 UTF-8 内容，无法展示；未修改文件编码")?;
    Ok(Changes {
        is_git: true,
        branch: String::from_utf8(branch).unwrap_or_default().trim().into(),
        files,
        diff: protocol::bounded(&diff, 256 * 1024),
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceEntry {
    name: String,
    path: String,
    is_directory: bool,
}

#[derive(Serialize)]
pub struct WorkspaceDirectory {
    entries: Vec<WorkspaceEntry>,
    truncated: bool,
}

fn workspace_directory(root: &Path, path: &str) -> Result<WorkspaceDirectory, String> {
    let root = std::fs::canonicalize(root).map_err(|e| e.to_string())?;
    let directory = contained_workspace_path(&root, path, true)?;
    if !directory.is_dir() {
        return Err("请选择工作空间内的文件夹".into());
    }
    let mut entries = Vec::new();
    let mut truncated = false;
    // Read one level on demand, with bounded scanning and output for large directories.
    for (scanned, entry) in std::fs::read_dir(directory)
        .map_err(|e| e.to_string())?
        .enumerate()
    {
        if scanned >= 4096 {
            truncated = true;
            break;
        }
        let entry = entry.map_err(|e| e.to_string())?;
        let name = entry
            .file_name()
            .into_string()
            .map_err(|_| "文件名不是 UTF-8，未修改文件编码")?;
        if matches!(name.as_str(), ".git" | ".supercode") {
            continue;
        }
        let kind = entry.file_type().map_err(|e| e.to_string())?;
        if kind.is_symlink() || !(kind.is_file() || kind.is_dir()) {
            continue;
        }
        // Do not follow symlinks or Windows junctions outside the workspace.
        let resolved = match std::fs::canonicalize(entry.path()) {
            Ok(resolved) if resolved.starts_with(&root) => resolved,
            _ => continue,
        };
        if !(resolved.is_file() || resolved.is_dir()) {
            continue;
        }
        entries.push(WorkspaceEntry {
            name,
            path: entry
                .path()
                .strip_prefix(&root)
                .map_err(|e| e.to_string())?
                .to_string_lossy()
                .replace('\\', "/"),
            is_directory: resolved.is_dir(),
        });
    }
    entries.sort_by(|a, b| {
        b.is_directory
            .cmp(&a.is_directory)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
            .then_with(|| a.name.cmp(&b.name))
    });
    truncated |= entries.len() > 500;
    entries.truncate(500);
    Ok(WorkspaceDirectory { entries, truncated })
}

#[tauri::command]
pub async fn list_workspace_directory(
    project_id: String,
    session_id: Option<String>,
    path: String,
    state: State<'_, AppState>,
) -> Result<WorkspaceDirectory, String> {
    let root = state
        .store
        .workspace(&project_id, session_id.as_deref())?
        .path;
    tauri::async_runtime::spawn_blocking(move || workspace_directory(Path::new(&root), &path))
        .await
        .map_err(|e| e.to_string())?
}

fn contained_workspace_path(root: &Path, path: &str, directory: bool) -> Result<PathBuf, String> {
    let root = std::fs::canonicalize(root).map_err(|e| e.to_string())?;
    let candidate = std::fs::canonicalize(root.join(path)).map_err(|e| e.to_string())?;
    if !candidate.starts_with(&root) || !(candidate.is_file() || directory && candidate.is_dir()) {
        return Err("只能查看当前工作目录内的文件".into());
    }
    Ok(candidate)
}

fn referenced_path(
    store: &crate::storage::Store,
    project_id: &str,
    session_id: Option<&str>,
    value: &str,
    directory: bool,
) -> Result<PathBuf, String> {
    let path = if value.to_ascii_lowercase().starts_with("file:") {
        tauri::Url::parse(value)
            .map_err(|_| "文件路径无效")?
            .to_file_path()
            .map_err(|_| "文件路径无效")?
    } else {
        PathBuf::from(value)
    };
    // An explicit file reference can point outside the chat's workspace.
    // Absolute references also work without an existing project/session.
    let candidate = if path.is_absolute() {
        path
    } else {
        Path::new(&store.workspace(project_id, session_id)?.path).join(path)
    };
    let resolved = std::fs::canonicalize(candidate).map_err(|e| e.to_string())?;
    if !(resolved.is_file() || directory && resolved.is_dir()) {
        return Err(if directory {
            "请选择文件或文件夹"
        } else {
            "请选择普通文件"
        }
        .into());
    }
    Ok(resolved)
}

fn read_file_preview(path: &Path) -> Result<String, String> {
    use std::io::Read;
    const LIMIT: u64 = 1024 * 1024;
    let file = std::fs::File::open(path).map_err(|e| e.to_string())?;
    if file.metadata().map_err(|e| e.to_string())?.len() > LIMIT {
        return Err("文件超过 1 MB，请在外部编辑器中查看".into());
    }
    // Bound the actual read as well: a referenced file can grow after metadata.
    let mut bytes = Vec::new();
    file.take(LIMIT + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() as u64 > LIMIT {
        return Err("文件超过 1 MB，请在外部编辑器中查看".into());
    }
    if bytes.starts_with(&[0xef, 0xbb, 0xbf]) {
        return Err("该文件使用 UTF-8 BOM，未转换或修改文件编码".into());
    }
    let text = String::from_utf8(bytes)
        .map_err(|_| "该文件不是有效的 UTF-8 文本，未转换或修改文件编码")?;
    if text.contains('\0') {
        return Err("该文件是二进制内容，不能作为文本预览".into());
    }
    Ok(text)
}

fn system_document(path: &Path) -> bool {
    let extension = path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    matches!(
        extension.as_str(),
        "pdf"
            | "doc"
            | "docx"
            | "xls"
            | "xlsx"
            | "ppt"
            | "pptx"
            | "odt"
            | "odp"
            | "ods"
            | "odf"
            | "rtf"
            | "txt"
            | "md"
            | "csv"
            | "png"
            | "jpg"
            | "jpeg"
            | "gif"
            | "webp"
            | "svg"
            | "bmp"
            | "ico"
            | "mp3"
            | "mp4"
            | "wav"
            | "ogg"
            | "flac"
            | "mkv"
            | "mov"
            | "webm"
            | "htm"
            | "html"
    )
}

#[tauri::command]
pub async fn open_project_path(
    project_id: String,
    session_id: Option<String>,
    path: String,
    action: String,
    app: AppHandle,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let file = referenced_path(
            &app.state::<AppState>().store,
            &project_id,
            session_id.as_deref(),
            &path,
            action == "reveal" || action == "open",
        )?;
        match action.as_str() {
            "reveal" => app
                .opener()
                .reveal_item_in_dir(file)
                .map_err(|error| error.to_string()),
            "open" if file.is_dir() || system_document(&file) => app
                .opener()
                .open_path(file.to_string_lossy().into_owned(), None::<&str>)
                .map_err(|error| error.to_string()),
            "open" => Err("请在应用中查看源代码，不能直接运行程序或脚本".into()),
            _ => Err("不支持的文件操作".into()),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn read_project_file(
    project_id: String,
    session_id: Option<String>,
    path: String,
    app: AppHandle,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = referenced_path(
            &app.state::<AppState>().store,
            &project_id,
            session_id.as_deref(),
            &path,
            false,
        )?;
        read_file_preview(&path)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn runtime_info(app: AppHandle) -> Result<Value, String> {
    let state = app.state::<AppState>();
    let requests = pending_requests(app.clone()).await?;
    let mut agent_pids = state.native.warm_pids().await;
    agent_pids.extend(
        state
            .runtime
            .clients()
            .await
            .into_iter()
            .filter(|c| c.alive.load(Ordering::Relaxed))
            .map(|c| c.pid),
    );
    agent_pids.extend(state.claude.clients().await.into_iter().map(|c| c.pid));
    agent_pids.extend(state.native.clients().await.into_iter().map(|c| c.pid()));
    agent_pids.sort_unstable();
    agent_pids.dedup();
    let pid = std::process::id();
    let agent_pid = agent_pids.first().copied();
    let running = !agent_pids.is_empty();
    let process_count = agent_pids.len();
    let memory = tauri::async_runtime::spawn_blocking(move || {
        let mut system = sysinfo::System::new();
        system.refresh_processes_specifics(
            sysinfo::ProcessesToUpdate::All,
            true,
            sysinfo::ProcessRefreshKind::nothing().with_memory(),
        );
        let mut shell = 0u64;
        let mut agent = 0u64;
        for (process_id, process) in system.processes() {
            let mut cursor = Some(*process_id);
            let mut is_agent = false;
            let mut in_app = false;
            for _ in 0..20 {
                let Some(current) = cursor else {
                    break;
                };
                if agent_pids.contains(&current.as_u32()) {
                    is_agent = true;
                }
                if current.as_u32() == pid {
                    in_app = true;
                    break;
                }
                cursor = system.process(current).and_then(|p| p.parent());
            }
            if in_app {
                if is_agent {
                    agent += process.memory();
                } else {
                    shell += process.memory();
                }
            }
        }
        (shell, agent)
    })
    .await
    .map_err(|e| e.to_string())?;
    Ok(
        json!({"running":running,"pid":agent_pid,"processCount":process_count,"shellBytes":memory.0,"agentBytes":memory.1,"requests":requests,"idleReleaseSeconds":300,"memoryMetric":"workingSet"}),
    )
}

#[tauri::command]
pub async fn release_runtime(app: AppHandle) -> Result<(), String> {
    let state = app.state::<AppState>();
    state.runtime.release(&app).await?;
    state.claude.shutdown().await;
    state.native.shutdown().await;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn system_open_accepts_documents_without_running_code_or_executables() {
        for name in [
            "报告.PDF",
            "diagram.png",
            "notes.txt",
            "report.docx",
            "data.xlsx",
        ] {
            assert!(system_document(Path::new(name)));
        }
        for name in [
            "app.exe",
            "run.cmd",
            "start.bat",
            "script.ps1",
            "script.js",
            "script.py",
            "App.tsx",
            "file",
        ] {
            assert!(!system_document(Path::new(name)));
        }
    }
    #[test]
    fn file_references_can_resolve_outside_workspace_while_the_directory_tree_stays_scoped() {
        let base = std::env::temp_dir().join(format!("supercode-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(base.join("project")).unwrap();
        std::fs::write(base.join("project/中文.txt"), "中文").unwrap();
        std::fs::write(base.join("目录外 with spaces.txt"), "目录外的文件内容").unwrap();
        let store =
            crate::storage::Store::from_connection(rusqlite::Connection::open_in_memory().unwrap())
                .unwrap();
        let project = store.add_project(&base.join("project")).unwrap();
        let session = store.create_session(&project.id, None).unwrap();
        let outside = base.join("目录外 with spaces.txt");
        let absolute = outside.to_str().unwrap();
        let uri = tauri::Url::from_file_path(&outside).unwrap().to_string();
        assert!(referenced_path(&store, &project.id, None, "中文.txt", false).is_ok());
        for (project_id, path) in [
            (&project.id[..], "../目录外 with spaces.txt"),
            ("", absolute),
            ("deleted-project", uri.as_str()),
        ] {
            let resolved = referenced_path(&store, project_id, None, path, false).unwrap();
            assert_eq!(resolved, outside.canonicalize().unwrap());
            assert_eq!(read_file_preview(&resolved).unwrap(), "目录外的文件内容");
        }
        assert!(referenced_path(&store, "", None, "relative.txt", false).is_err());
        assert!(referenced_path(&store, &project.id, None, "missing.txt", false).is_err());
        assert_eq!(
            referenced_path(
                &store,
                "",
                Some(&session.id),
                "../目录外 with spaces.txt",
                false
            )
            .unwrap(),
            outside.canonicalize().unwrap()
        );
        assert!(contained_workspace_path(&base.join("project"), ".", true).is_ok());
        assert!(contained_workspace_path(&base.join("project"), "..", true).is_err());
        assert!(referenced_path(&store, &project.id, None, ".", false).is_err());
        assert_eq!(
            referenced_path(&store, &project.id, None, "..", true).unwrap(),
            base.canonicalize().unwrap()
        );
        std::fs::create_dir_all(base.join("project/nested")).unwrap();
        std::fs::create_dir_all(base.join("project/node_modules")).unwrap();
        std::fs::write(base.join("project/nested/result.html"), "<p>result</p>").unwrap();
        std::fs::write(base.join("project/node_modules/hidden.js"), "x").unwrap();
        assert_eq!(
            chat_files(&base.join("project"))
                .iter()
                .map(|f| f.path.as_str())
                .collect::<Vec<_>>(),
            ["nested/result.html", "中文.txt"]
        );
        // The resolved UUID test directory must be directly inside the temp root.
        assert_eq!(
            base.canonicalize().unwrap().parent(),
            Some(std::env::temp_dir().canonicalize().unwrap().as_path())
        );
        std::fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn external_preview_keeps_utf8_binary_and_size_handling_without_rewriting_files() {
        let base = std::env::temp_dir().join(format!("supercode-preview-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&base).unwrap();
        for (name, bytes, error) in [
            ("bom.txt", vec![0xef, 0xbb, 0xbf, b'x'], "UTF-8 BOM"),
            ("invalid.txt", vec![0xff], "有效的 UTF-8"),
            ("binary.dat", vec![b'x', 0, b'y'], "二进制"),
            ("large.txt", vec![b'x'; 1024 * 1024 + 1], "1 MB"),
        ] {
            let path = base.join(name);
            std::fs::write(&path, &bytes).unwrap();
            assert!(read_file_preview(&path).unwrap_err().contains(error));
            assert_eq!(std::fs::read(&path).unwrap(), bytes);
        }
        assert_eq!(
            base.canonicalize().unwrap().parent(),
            Some(std::env::temp_dir().canonicalize().unwrap().as_path())
        );
        std::fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn directory_browsing_is_lazy_sorted_bounded_and_contained() {
        let base = std::env::temp_dir().join(format!("supercode-tree-{}", uuid::Uuid::new_v4()));
        let root = base.join("workspace");
        std::fs::create_dir_all(root.join("文件夹")).unwrap();
        std::fs::create_dir_all(root.join(".git")).unwrap();
        std::fs::write(root.join("文件夹/child.txt"), "中文").unwrap();
        std::fs::write(root.join("report.md"), "content").unwrap();
        let listing = workspace_directory(&root, ".").unwrap();
        assert_eq!(
            listing
                .entries
                .iter()
                .map(|entry| entry.name.as_str())
                .collect::<Vec<_>>(),
            ["文件夹", "report.md"]
        );
        assert!(!listing.truncated);
        assert!(listing.entries[0].is_directory);
        let nested = workspace_directory(&root, "文件夹").unwrap();
        assert_eq!(nested.entries[0].path, "文件夹/child.txt");
        assert!(workspace_directory(&root, "..").is_err());
        assert!(workspace_directory(&root, "report.md").is_err());
        for number in 0..510 {
            std::fs::write(root.join(format!("file-{number:03}.txt")), "x").unwrap();
        }
        let listing = workspace_directory(&root, ".").unwrap();
        assert_eq!(listing.entries.len(), 500);
        assert!(listing.truncated);
        std::fs::remove_dir_all(base).unwrap();
    }
}

#[tauri::command]
pub async fn pending_requests(app: AppHandle) -> Result<Vec<Value>, String> {
    let state = app.state::<AppState>();
    let mut requests = crate::managed_services::pending(&app);
    for client in state.runtime.clients().await {
        requests.extend(client.requests.lock().await.values().cloned());
    }
    for client in state.claude.clients().await {
        requests.extend(client.requests.lock().await.values().cloned());
    }
    for client in state.native.clients().await {
        requests.extend(client.requests.lock().await.values().cloned());
    }
    for request in &mut requests {crate::linkage::annotate(&app,request);}
    Ok(requests)
}
