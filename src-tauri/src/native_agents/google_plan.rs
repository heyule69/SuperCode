//! Use the original CLIs' Google AI Ultra integration and saved authorization.
use super::{probe_request, Client};
use crate::{agents::{self, Launch}, AppState};
use serde_json::{json, Value};
use tauri::{AppHandle, Manager};

pub(crate) mod login;

pub(crate) fn provider(agent: &str) -> Option<&'static str> {
    match agent {
        "opencode-v2" => Some("google-ai-plan"),
        "pi" => Some("google-ai-ultra"),
        _ => None,
    }
}

pub(super) fn launch(app: &AppHandle, agent: &str) -> Result<Launch, String> {
    agents::resolve(app, agent)
}

pub(crate) fn setup_message(agent: &str) -> &'static str {
    if agent == "pi" {
        "Google AI Ultra 需要 Pi 1.9.0 或更新版本。请在设置 → Agent 安装或更新 Pi。"
    } else {
        "请在设置 → Agent 安装或更新支持 Google AI Ultra 的 OpenCode 2。"
    }
}

pub(super) fn supports_version(agent: &str, text: &str) -> bool {
    crate::agent_versions::installed_version(text).is_some_and(|version| match agent {
        "pi" => version >= semver::Version::new(1, 9, 0),
        "opencode-v2" => version.major == 2 && version >= semver::Version::new(2, 5, 0),
        _ => false,
    })
}

fn logged_in(agent: &str, value: &Value) -> bool {
    match agent {
        "pi" => value["status"] == "ready" && value["provider"] == "google-ai-ultra" && value["authType"] == "oauth",
        "opencode-v2" => value.as_array().into_iter().flatten().any(|row| {
            row["id"] == "google-ai-plan" && row["connections"].as_array().into_iter().flatten().any(|connection| {
                connection["type"] == "credential"
            })
        }),
        _ => false,
    }
}

pub(crate) async fn status(app: &AppHandle, agent: &str) -> Result<Value, String> {
    let id = provider(agent).ok_or("此 Agent 不支持 Google AI Ultra 登录")?;
    let launch = launch(app, agent)?;
    let state = app.state::<AppState>();
    let version = agents::capture(&launch, &["--version"], &state.data_dir).await?;
    if !supports_version(agent, &version) {
        return Ok(json!({"loggedIn":false,"setupMessage":setup_message(agent)}));
    }
    let args = if agent == "pi" {
        vec!["auth", "check", "--provider", id, "--json"]
    } else {
        vec!["auth", "list", "--format", "json", "--standalone"]
    };
    let output = agents::capture(&launch, &args, &state.data_dir).await;
    let parsed = output.ok().and_then(|text| serde_json::from_str::<Value>(&text).ok());
    let logged_in = parsed.as_ref().is_some_and(|value| logged_in(agent, value));
    Ok(json!({"loggedIn":logged_in,"plan":logged_in.then_some("Google AI Ultra")}))
}

fn model_id<'a>(agent: &str, model: &'a str) -> Option<&'a str> {
    let (prefix, id) = model.split_once('/')?;
    (Some(prefix) == provider(agent) && !id.is_empty() && id.len() <= 160
        && id.bytes().all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_' | b'.')))
        .then_some(id)
}

pub(super) fn require_model(agent: &str, model: Option<&str>) -> Result<(), String> {
    if model.and_then(|model| model_id(agent, model)).is_none() {
        return Err("请从 Google AI Ultra 连接中选择套餐模型".into());
    }
    Ok(())
}

pub(super) fn opencode_config(config: &Value, permission: &str) -> Value {
    let rule = |action: &str, effect: &str| json!({"action":action,"resource":"*","effect":effect});
    let controller = config["_supercodeController"] == true;
    let single_worker = config["_supercodeSingleWorker"] == true;
    let effect = match permission {
        "full" => "allow",
        "read" | "summary" => "deny",
        _ => "ask",
    };
    let mut rules = vec![rule("*", if controller { "deny" } else { effect })];
    if controller {
        rules.extend(["supercode_linkage_*", "question", "todoread", "todowrite"].map(|action| rule(action, "allow")));
    } else if permission == "read" {
        rules.extend(["read", "glob", "grep", "list"].map(|action| rule(action, "allow")));
    }
    if single_worker {
        rules.push(rule("subagent", "deny"));
    }
    let mut value = json!({"update":"disable","permissions":rules});
    if controller || single_worker || matches!(permission, "read" | "summary") {
        value["agents"] = json!({"build":{"permissions":rules},"plan":{"permissions":rules}});
    }
    value
}

fn insert_model(rows: &mut Vec<Value>, agent: &str, wire: &str, details: &Value) {
    let Some(id) = model_id(agent, wire) else { return };
    if rows.iter().any(|row| row["id"] == wire) { return; }
    let mut row = crate::model_context::metadata(details);
    if row["displayName"].is_null() { row["displayName"] = json!(id); }
    row["id"] = json!(wire);
    row["model"] = json!(wire);
    row["isDefault"] = json!(rows.is_empty());
    rows.push(row);
}

pub(crate) async fn catalog(app: &AppHandle, agent: &str) -> Result<Value, String> {
    let launch = launch(app, agent)?;
    let state = app.state::<AppState>();
    let mut rows = Vec::new();
    if agent == "pi" {
        let args = ["--mode", "rpc", "--no-session", "--no-extensions", "--no-skills", "--no-mcp"]
            .map(str::to_owned);
        let (client, mut events) = Client::start(&launch, &args, &state.data_dir, &[], true, None).await?;
        let result = probe_request(&client, &mut events, "get_available_models", json!({})).await;
        client.close().await;
        let result = result?;
        for model in result["models"].as_array().into_iter().flatten() {
            if model["provider"] == "google-ai-ultra" {
                if let Some(id) = model["id"].as_str() {
                    insert_model(&mut rows, agent, &format!("google-ai-ultra/{id}"), model);
                }
            }
        }
    } else {
        let output = agents::capture(&launch, &["models", "--standalone"], &state.data_dir).await?;
        for model in output.lines() {
            insert_model(&mut rows, agent, model.trim(), &Value::Null);
        }
    }
    if rows.is_empty() {
        return Err("CLI 未返回 Google AI Ultra 模型，请检查版本和本机套餐登录".into());
    }
    Ok(json!({"data":rows,"origin":"native"}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn google_login_requires_the_correct_agent_and_release() {
        assert!(provider("opencode").is_none());
        assert_eq!(provider("opencode-v2"), Some("google-ai-plan"));
        assert!(!supports_version("opencode-v2", "1.19.6"));
        assert!(supports_version("opencode-v2", "opencode v2.5.1"));
        assert!(!supports_version("pi", "1.1.0"));
        assert!(supports_version("pi", "1.9.0"));
        assert!(supports_version("pi", "1.9.1"));
    }

    #[test]
    fn requires_a_native_plan_connection_and_keeps_the_wire_model_id() {
        assert!(!logged_in("opencode-v2", &json!([{"id":"google","connections":[{"type":"credential"}]}])));
        assert!(!logged_in("opencode-v2", &json!([{"id":"google-ai-plan","connections":[{"type":"environment"}]}])));
        assert!(logged_in("opencode-v2", &json!([{"id":"google-ai-plan","connections":[{"type":"credential"}]}])));
        assert!(!logged_in("pi", &json!({"provider":"google-ai-ultra","status":"ready","authType":"api_key"})));
        assert!(logged_in("pi", &json!({"provider":"google-ai-ultra","status":"ready","authType":"oauth"})));
        assert!(require_model("opencode", Some("google/gemini-4")).is_err());
        assert!(require_model("pi", None).is_err());
        let mut rows = Vec::new();
        insert_model(&mut rows, "opencode-v2", "google/gemini-4-neon", &Value::Null);
        insert_model(&mut rows, "opencode-v2", "google-ai-plan/gemini-4-neon", &json!({"name":"Gemini 4 Neon"}));
        assert_eq!(rows, [json!({"id":"google-ai-plan/gemini-4-neon","model":"google-ai-plan/gemini-4-neon","displayName":"Gemini 4 Neon","isDefault":true})]);
    }
}
