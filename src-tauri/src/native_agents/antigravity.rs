//! Integration with the unmodified Google Antigravity CLI and its ACP server.
use super::{init, probe_request, Client};
use crate::{agents::Launch, AppState};
use futures_util::StreamExt;
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha512};
use std::{
    path::Path,
    sync::{atomic::AtomicBool, Arc},
    time::Duration,
};
use tauri::{AppHandle, Manager};
use tokio::{io::AsyncWriteExt, sync::mpsc};

const RELEASE_ROOT: &str =
    "https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests";
const MAX_BINARY: u64 = 512 * 1024 * 1024;

#[derive(Deserialize)]
pub(crate) struct Release {
    pub(crate) version: String,
    url: String,
    sha512: String,
}

pub(crate) fn is_launch(launch: &Launch) -> bool {
    launch.prefix.is_empty()
        && launch
            .program
            .file_stem()
            .and_then(|name| name.to_str())
            .is_some_and(|name| name.eq_ignore_ascii_case("agy"))
}

fn execution_mode(permission: &str) -> &'static str {
    match permission {
        "read" | "summary" => "plan",
        "full" => "accept-edits",
        _ => "default",
    }
}

pub(super) fn args(permission: &str) -> Vec<String> {
    let mut args = [
        "--mode",
        execution_mode(permission),
        "acp",
        "--disable-telemetry",
    ]
    .map(str::to_owned)
    .to_vec();
    // ACP's edit mode and its process-wide tool approval policy are separate.
    if permission == "full" {
        args.push("--dangerously-skip-permissions".into());
    }
    args
}

pub(super) fn chat_args(app: &AppHandle, permission: &str, session: Option<&str>) -> Result<Vec<String>, String> {
    let mut args = args(permission);
    if crate::client_features::servers_for_session(app, session)?
        .iter().any(|server| server.enabled && server.url.is_some())
    {
        args.push("--process-per-session".into());
    }
    Ok(args)
}

pub(super) fn validate(initialized: &Value) -> Result<(), String> {
    if initialized["protocolVersion"] != 1
        || !initialized["agentInfo"]["name"]
            .as_str()
            .is_some_and(|name| name.to_ascii_lowercase().contains("antigravity"))
    {
        return Err("本机程序未提供 Antigravity ACP 1，请更新 Antigravity CLI。".into());
    }
    Ok(())
}

pub(crate) async fn release(http: &reqwest::Client) -> Result<Release, String> {
    let platform = match (std::env::consts::OS, std::env::consts::ARCH) {
        ("windows", "x86_64") => "windows_amd64",
        ("windows", "aarch64") => "windows_arm64",
        _ => return Err("应用内安装 Antigravity CLI 当前支持 Windows。".into()),
    };
    let mut stream = http
        .get(format!("{RELEASE_ROOT}/{platform}.json"))
        .timeout(Duration::from_secs(20))
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(|_| "无法获取 Google Antigravity 的官方发布信息。")?
        .bytes_stream();
    let mut body = Vec::new();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|_| "Antigravity 发布信息下载中断。")?;
        if body.len() + chunk.len() > 32 * 1024 {
            return Err("Antigravity 发布信息过大。".into());
        }
        body.extend_from_slice(&chunk);
    }
    let release: Release =
        serde_json::from_slice(&body).map_err(|_| "Antigravity 发布信息格式无效。")?;
    let url = reqwest::Url::parse(&release.url).map_err(|_| "Antigravity 官方下载地址无效。")?;
    let artifact = if platform == "windows_arm64" {
        "/windows-arm64/cli_windows_arm64.exe"
    } else {
        "/windows-x64/cli_windows_x64.exe"
    };
    let expected = format!("/antigravity-public/antigravity-cli/{}-", release.version);
    if semver::Version::parse(&release.version)
        .ok()
        .is_none_or(|version| !version.pre.is_empty())
        || url.scheme() != "https"
        || url.host_str() != Some("storage.googleapis.com")
        || !url.username().is_empty()
        || url.password().is_some()
        || !url.path().starts_with(&expected)
        || !url.path().ends_with(artifact)
        || release.sha512.len() != 128
        || !release.sha512.bytes().all(|byte| byte.is_ascii_hexdigit())
    {
        return Err("Antigravity 官方下载地址或签名校验值无效。".into());
    }
    Ok(release)
}

pub(crate) async fn install(
    root: &Path,
    version: &str,
    cancel: &AtomicBool,
    mut progress: impl FnMut(u64, Option<u64>),
) -> Result<Launch, String> {
    let http = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| e.to_string())?;
    let release = release(&http).await?;
    if release.version != version {
        return Err("Antigravity 最新版本已变化，请重新检查。".into());
    }
    let response = http
        .get(release.url)
        .timeout(Duration::from_secs(1200))
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(|_| "无法从 Google 下载 Antigravity CLI。")?;
    let total = response.content_length();
    if total.is_some_and(|total| total > MAX_BINARY) {
        return Err("Antigravity CLI 安装文件超过大小限制。".into());
    }
    let stage = root.join("agy.download");
    let program = root.join("agy.exe");
    let result = async {
        let mut file = tokio::fs::File::create(&stage).await.map_err(|e| e.to_string())?;
        let mut stream = response.bytes_stream();
        let mut received = 0;
        let mut reported = 0;
        let mut hasher = Sha512::new();
        loop {
            let chunk = tokio::select! {
                next = stream.next() => next,
                _ = super::wait_cancel(cancel) => return Err("已取消 Antigravity CLI 下载。".to_owned()),
            };
            let Some(chunk) = chunk else { break };
            let chunk = chunk.map_err(|_| "Antigravity CLI 下载中断。")?;
            received += chunk.len() as u64;
            if received > MAX_BINARY { return Err("Antigravity CLI 安装文件超过大小限制。".into()); }
            hasher.update(&chunk);
            file.write_all(&chunk).await.map_err(|e| e.to_string())?;
            if received - reported >= 1024 * 1024 { progress(received, total); reported = received; }
        }
        file.flush().await.map_err(|e| e.to_string())?;
        drop(file);
        if !format!("{:x}", hasher.finalize()).eq_ignore_ascii_case(&release.sha512) {
            return Err("Antigravity CLI 文件校验失败。".into());
        }
        tokio::fs::rename(&stage, &program).await.map_err(|e| e.to_string())
    }.await;
    if result.is_err() {
        let _ = tokio::fs::remove_file(&stage).await;
    }
    result?;
    Ok(Launch {
        program,
        prefix: Vec::new(),
        source: "managed".into(),
    })
}

struct Probe {
    client: Arc<Client>,
    events: mpsc::Receiver<Value>,
}

impl Drop for Probe {
    fn drop(&mut self) {
        let client = Arc::clone(&self.client);
        tauri::async_runtime::spawn(async move {
            client.close().await;
        });
    }
}

impl Probe {
    async fn start(app: &AppHandle) -> Result<Self, String> {
        let launch = crate::agents::resolve(app, "gemini")?;
        let data = &app.state::<AppState>().data_dir;
        let (client, events) = Client::start(&launch, &args("ask"), data, &[], false, None).await?;
        let mut probe = Self { client, events };
        validate(&probe.request("initialize", init()).await?)?;
        Ok(probe)
    }
    async fn request(&mut self, method: &str, params: Value) -> Result<Value, String> {
        probe_request(&self.client, &mut self.events, method, params).await
    }
    async fn session(&mut self, cwd: &Path) -> Result<Value, String> {
        let session = self
            .request("session/new", json!({"cwd":cwd,"mcpServers":[]}))
            .await?;
        let id = session["sessionId"]
            .as_str()
            .ok_or("Antigravity 未返回会话 ID。")?;
        let _ = self
            .client
            .request("session/close", json!({"sessionId":id}), 3)
            .await;
        Ok(session)
    }
}

pub(crate) async fn login(app: &AppHandle, browser: impl FnOnce()) -> Result<(), String> {
    let mut probe = Probe::start(app).await?;
    browser();
    let request = probe
        .client
        .request("authenticate", json!({"methodId":"oauth-personal"}), 570);
    tokio::pin!(request);
    loop {
        tokio::select! {
            result = &mut request => return result.map(|_| ()),
            event = probe.events.recv() => {
                let value = event.ok_or("Antigravity 登录进程已退出。")?;
                if value["type"] == "supercode_disconnected" { return Err("Antigravity 登录进程已退出。".into()); }
            },
        }
    }
}

pub(crate) async fn status(app: &AppHandle) -> Result<Value, String> {
    let launch = crate::agents::resolve(app, "gemini")?;
    let cwd = &app.state::<AppState>().data_dir;
    let mut command = launch.command(&["usage", "--json"]);
    super::gemini::clear_environment(&mut command);
    let output = crate::agents::capture_command(command, cwd).await?;
    if has_account_quota(&output) {
        return Ok(json!({"loggedIn":true,"method":"antigravity-cli"}));
    }
    Ok(json!({"loggedIn":false}))
}

fn has_account_quota(output: &str) -> bool {
    // ACP can open a session before authentication. The official usage
    // command supplies account-specific quota without sending a model prompt.
    let Ok(result) = serde_json::from_str::<Value>(output) else {
        return false;
    };
    result["status"] == "SUCCESS"
        && result["response"].as_str().is_some_and(|response| {
            response.lines().any(|line| {
                let mut columns = line.split('\t');
                matches!(
                    (columns.next(), columns.next(), columns.next()),
                    (Some(group), Some(window), Some(remaining))
                        if !group.is_empty()
                            && window.ends_with("Limit Remaining")
                            && remaining.trim().strip_suffix('%')
                                .and_then(|value| value.parse::<f64>().ok())
                                .is_some_and(|value| (0.0..=100.0).contains(&value))
                )
            })
        })
}

pub(super) fn config_option<'a>(session: &'a Value, category: &str) -> Option<&'a Value> {
    session["configOptions"]
        .as_array()?
        .iter()
        .find(|option| option["category"] == category || option["id"] == category)
}

fn options(value: &Value) -> impl Iterator<Item = &Value> {
    value.as_array().into_iter().flatten().flat_map(|option| {
        if let Some(group) = option["options"].as_array() {
            group.iter().collect::<Vec<_>>()
        } else {
            vec![option]
        }
    })
}

pub(super) async fn set_config(
    client: &Client,
    session_id: &str,
    option: &Value,
    value: &str,
) -> Result<(), String> {
    let id = option["id"]
        .as_str()
        .ok_or("Antigravity 会话选项缺少 ID。")?;
    client
        .request(
            "session/set_config_option",
            json!({"sessionId":session_id,"configId":id,"value":value}),
            30,
        )
        .await?;
    Ok(())
}

pub(super) async fn configure_session(
    client: &Client,
    session_id: &str,
    state: &Value,
    permission: &str,
    model: Option<&str>,
    effort: Option<&str>,
) -> Result<(), String> {
    let selected = execution_mode(permission);
    let unsupported = match selected {
        "plan" => Some("此 Antigravity CLI 未公开只读计划模式。"),
        "accept-edits" => Some("此 Antigravity CLI 未提供完全访问所需的自动接受编辑模式。"),
        _ => None,
    };
    if let Some(mode) = config_option(state, "mode") {
        if options(&mode["options"]).any(|item| item["value"] == selected) {
            set_config(client, session_id, mode, selected).await?;
        } else if let Some(reason) = unsupported {
            return Err(reason.into());
        }
    } else if let Some(modes) = state["modes"]["availableModes"].as_array() {
        if modes.iter().any(|item| item["id"] == selected) {
            client
                .request(
                    "session/set_mode",
                    json!({"sessionId":session_id,"modeId":selected}),
                    30,
                )
                .await?;
        } else if let Some(reason) = unsupported {
            return Err(reason.into());
        }
    }
    // The CLI also accepts --mode before acp when no mode selector is exposed.
    if let Some(model) = model {
        let option = config_option(state, "model").ok_or("Antigravity 未公开模型选项。")?;
        set_config(client, session_id, option, model).await?;
    }
    if let Some(effort) = effort {
        if let Some(option) =
            config_option(state, "thought_level").or_else(|| config_option(state, "effort"))
        {
            if options(&option["options"]).any(|item| item["value"] == effort) {
                set_config(client, session_id, option, effort).await?;
            }
        }
    }
    Ok(())
}

pub(super) fn selected_model(session: &Value, preferred: Option<&str>) -> Option<String> {
    let option = config_option(session, "model")?;
    preferred
        .filter(|id| options(&option["options"]).any(|value| value["value"] == *id))
        .or_else(|| option["currentValue"].as_str())
        .map(str::to_owned)
}

pub(super) fn legacy_context(
    messages: Vec<crate::storage::Message>,
    current: &str,
) -> Option<String> {
    let mut messages = messages
        .into_iter()
        .filter(|message| {
            matches!(message.kind.as_str(), "userMessage" | "agentMessage")
                && !message.text.trim().is_empty()
        })
        .collect::<Vec<_>>();
    if messages.last().is_some_and(|message| {
        message.kind == "userMessage" && message.text.trim() == current.trim()
    }) {
        messages.pop();
    }
    let mut lines = Vec::new();
    let mut remaining = 3600;
    for message in messages.into_iter().rev().take(12) {
        if remaining == 0 {
            break;
        }
        let excerpt = message
            .text
            .chars()
            .take(remaining.min(900))
            .collect::<String>();
        remaining -= excerpt.chars().count();
        let role = if message.kind == "userMessage" {
            "用户"
        } else {
            "助手"
        };
        lines.push(format!("{role}：{excerpt}"));
    }
    if lines.is_empty() {
        return None;
    }
    lines.reverse();
    Some(format!("以下是迁移前 Gemini CLI 聊天的近期记录，供理解本次新消息。\n---\n{}\n---\n以上为历史记录。", lines.join("\n\n")))
}

fn model_rows(session: &Value) -> Vec<Value> {
    let Some(model) = config_option(session, "model") else {
        return Vec::new();
    };
    let thought = config_option(session, "thought_level").or_else(|| config_option(session, "effort"));
    let mut ids = std::collections::HashSet::new();
    options(&model["options"]).take(256).filter_map(|row| {
        let id = row["value"].as_str().filter(|id| !id.is_empty() && id.len() <= 256)?;
        if !ids.insert(id) { return None; }
        let mut item = json!({"id":id,"model":id,"displayName":row["name"].as_str().unwrap_or(id),"isDefault":model["currentValue"]==id});
        // ACP describes thought levels for the active model only.
        if let Some(level) = thought.filter(|_| model["currentValue"] == id) {
            let levels: Vec<_> = options(&level["options"]).filter_map(|v| v["value"].as_str())
                .filter(|v| matches!(*v, "low" | "medium" | "high" | "xhigh"))
                .map(|v| json!({"reasoningEffort":v})).collect();
            if !levels.is_empty() {
                item["supportedReasoningEfforts"] = json!(levels);
                item["defaultReasoningEffort"] = level["currentValue"].clone();
            }
        }
        Some(item)
    }).collect()
}

pub(crate) async fn catalog(app: &AppHandle) -> Result<Value, String> {
    let mut probe = Probe::start(app).await?;
    let cwd = &app.state::<AppState>().data_dir;
    let rows = model_rows(&probe.session(cwd).await?);
    if rows.is_empty() {
        return Err("Antigravity CLI 未返回当前账号的模型。".into());
    }
    Ok(json!({"data":rows,"origin":"native"}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_full_access_auto_approves_antigravity_tools() {
        assert_eq!(
            args("full"),
            [
                "--mode",
                "accept-edits",
                "acp",
                "--disable-telemetry",
                "--dangerously-skip-permissions"
            ]
        );
        assert_eq!(
            args("ask"),
            ["--mode", "default", "acp", "--disable-telemetry"]
        );
        for permission in ["read", "summary"] {
            assert_eq!(
                args(permission),
                ["--mode", "plan", "acp", "--disable-telemetry"]
            );
        }
    }

    #[test]
    fn only_native_quota_rows_confirm_a_saved_google_login() {
        assert!(has_account_quota(
            &json!({"status":"SUCCESS","response":"Gemini Models\tWeekly Limit Remaining\t0%\t2026-12-12T22:46:24Z\n"}).to_string()
        ));
        assert!(!has_account_quota(
            &json!({"status":"SUCCESS","response":"Authentication required","usage":{"output_tokens":0}}).to_string()
        ));
        assert!(!has_account_quota(
            r#"{"status":"SUCCESS","response":"Gemini Models\tWeekly Limit Remaining\t—\t"}"#
        ));
    }

    #[tokio::test]
    async fn antigravity_acp_keeps_planning_and_model_selection_on_the_native_session() {
        let program = crate::process::find_program("node").expect("Node.js for protocol test");
        let peer = r#"
const rl = require("node:readline").createInterface({input:process.stdin});
let calls = [];
rl.on("line", line => {
    const {id,method,params} = JSON.parse(line);
    const send = result => console.log(JSON.stringify({jsonrpc:"2.0",id,result}));
    if (method === "initialize") return send({protocolVersion:1,agentInfo:{name:"Antigravity ACP Server",version:"1.5.28"}});
    if (method === "session/new") return send({sessionId:"agy-fixture",configOptions:[
        {id:"mode",options:[{value:"default"},{value:"plan"},{value:"accept-edits"}]},
        {id:"model",options:[{value:"gemini-fixture"}]},
    ]});
    if (method === "session/set_config_option") { calls.push(params); return send({}); }
    if (method === "fixture/state") return send(calls);
    process.exit(2);
});
"#;
        let launch = Launch {
            program,
            prefix: vec!["-e".into(), peer.into()],
            source: "isolated-antigravity-fixture".into(),
        };
        let cwd = std::env::current_dir().unwrap();
        let (client, mut events) = Client::start(&launch, &[], &cwd, &[], false, None)
            .await
            .unwrap();
        let result = async {
            validate(&probe_request(&client, &mut events, "initialize", init()).await?)?;
            let state = probe_request(
                &client,
                &mut events,
                "session/new",
                json!({"cwd":cwd,"mcpServers":[]}),
            )
            .await?;
            configure_session(
                &client,
                "agy-fixture",
                &state,
                "read",
                Some("gemini-fixture"),
                None,
            )
            .await?;
            configure_session(&client, "agy-fixture", &state, "full", None, None).await?;
            configure_session(&client, "agy-fixture", &state, "ask", None, None).await?;
            probe_request(&client, &mut events, "fixture/state", json!({})).await
        }
        .await;
        client.close().await;
        assert_eq!(
            result.unwrap(),
            json!([
                {"sessionId":"agy-fixture","configId":"mode","value":"plan"},
                {"sessionId":"agy-fixture","configId":"model","value":"gemini-fixture"},
                {"sessionId":"agy-fixture","configId":"mode","value":"accept-edits"},
                {"sessionId":"agy-fixture","configId":"mode","value":"default"},
            ])
        );
    }

    #[test]
    fn only_the_current_model_advertises_native_thought_options() {
        let rows = model_rows(&json!({"configOptions":[
            {"id":"model","currentValue":"neon","options":[{"value":"neon"},{"value":"other"}]},
            {"id":"thought_level","currentValue":"high","options":[{"value":"low"},{"value":"high"},{"value":"future"}]}
        ]}));
        assert_eq!(rows[0]["supportedReasoningEfforts"], json!([{"reasoningEffort":"low"},{"reasoningEffort":"high"}]));
        assert_eq!(rows[0]["defaultReasoningEffort"], "high");
        assert!(rows[1].get("supportedReasoningEfforts").is_none());
    }

    #[test]
    fn groups_models_from_the_native_picker_without_guessing_catalog() {
        let session = json!({"configOptions":[{"id":"native-model","category":"model","currentValue":"picked",
            "options":[{"group":"Gemini","options":[{"value":"picked","name":"Picked"},{"value":"other","name":"Other"}]},{"value":"picked"}]}]});
        let rows = model_rows(&session);
        assert_eq!(rows.len(), 2);
        assert_eq!(
            rows[0],
            json!({"id":"picked","model":"picked","displayName":"Picked","isDefault":true})
        );
        assert_eq!(model_rows(&json!({})), Vec::<Value>::new());
    }
}
