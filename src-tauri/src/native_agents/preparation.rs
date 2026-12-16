//! Overlap OpenCode and Antigravity process start and ACP initialize with typing.
//! No prompt, session/new, MCP list, control lease or database insert here.
use super::*;
use sha2::{Digest, Sha256};
use std::{path::PathBuf, time::Instant};
use uuid::Uuid;

const LIFETIME: Duration = Duration::from_secs(90);

#[derive(PartialEq)]
struct Selection {
    project: String,
    agent: String,
    connection: String,
    model: Option<String>,
}

struct Draft {
    selection: Selection,
    id: Uuid,
    claimed: bool,
    created: Instant,
    project_path: Option<PathBuf>,
    launch: [u8; 32],
    client: Arc<Client>,
    events: mpsc::Receiver<Value>,
}

impl Draft {
    async fn close(self) {
        if !self.claimed {
            if let Some((app, _, Some(id))) = &self.client.diagnostics {
                crate::managed_services::discard_preparation(app, id);
            }
        }
        self.client.close().await;
    }
}

#[derive(Default)]
pub(crate) struct Preparation {
    starting: Mutex<()>,
    slot: std::sync::Mutex<Option<Draft>>,
}

// Includes the exact provider, credentials, permission rules, snapshots,
// selected gateway model and service session id. Never log this input.
fn launch_key(launch: &Launch, args: &[String], env: &[(String, String)]) -> [u8; 32] {
    let mut digest = Sha256::new();
    digest.update(launch.program.as_os_str().as_encoded_bytes());
    digest.update(launch.prefix.len().to_le_bytes());
    digest.update(args.len().to_le_bytes());
    for part in launch
        .prefix
        .iter()
        .chain(args)
        .chain(env.iter().flat_map(|(k, v)| [k, v]))
    {
        digest.update([0]);
        digest.update(part.as_bytes());
    }
    digest.finalize().into()
}

impl Preparation {
    // Only a host-generated, unclaimed id may be used for a new database row.
    pub(crate) async fn claim(
        &self,
        project: &str,
        agent: &str,
        connection: Option<&str>,
        model: Option<&str>,
    ) -> Option<Uuid> {
        if !matches!(agent, "opencode" | "opencode-v2" | "gemini") {
            return None;
        }
        // If a spawn is already in flight, only wait for writing initialize,
        // never for its response. The active turn remains cancellable.
        let _starting = self.starting.lock().await;
        let mut slot = self.slot.lock().unwrap();
        let d = slot.as_mut()?;
        if d.claimed
            || d.created.elapsed() >= LIFETIME
            || d.selection.project != project
            || d.selection.agent != agent
            || Some(d.selection.connection.as_str()) != connection
            || d.selection.model.as_deref() != model
        {
            return None;
        }
        d.claimed = true;
        Some(d.id)
    }

    pub(super) async fn take(
        &self,
        session: &Session,
        cwd: &Path,
        launch: &Launch,
        args: &[String],
        env: &[(String, String)],
    ) -> Option<(Arc<Client>, mpsc::Receiver<Value>)> {
        let draft = {
            let mut slot = self.slot.lock().unwrap();
            let d = slot.as_ref()?;
            if !d.claimed || d.id.to_string() != session.id {
                return None;
            }
            slot.take()?
        };
        if draft.created.elapsed() < LIFETIME
            && draft.client.alive.load(Ordering::Acquire)
            && draft.selection.agent == session.agent
            && draft.selection.project == session.project_id
            && session.connection_id.as_deref() == Some(draft.selection.connection.as_str())
            && draft.project_path.as_deref().is_none_or(|path| path == cwd)
            && draft.launch == launch_key(launch, args, env)
        {
            return Some((draft.client, draft.events));
        }
        draft.client.close().await;
        None
    }

    pub(super) async fn clear(&self) {
        let _starting = self.starting.lock().await;
        let draft = self.slot.lock().unwrap().take();
        if let Some(d) = draft {
            d.close().await;
        }
    }

    pub(super) async fn expire(&self) {
        let expired = self
            .slot
            .lock()
            .unwrap()
            .take_if(|d| d.created.elapsed() >= LIFETIME);
        if let Some(d) = expired {
            d.close().await;
        }
    }
}

#[tauri::command]
pub(crate) async fn prepare_native_chat(
    app: AppHandle,
    agent: String,
    project_id: String,
    connection_id: String,
    model: Option<String>,
    permission: String,
    session_id: Option<String>,
) -> Result<(), String> {
    crate::desktop_lifecycle::ensure_running(&app)?;
    let agents = app.state::<crate::agents::Agents>();
    let _operation = agents.operation.try_read().map_err(|_| "Agent 正忙")?;
    let state = app.state::<AppState>();
    client_features::validate_permission(&agent, &permission)?;
    if !matches!(
        agent.as_str(),
        "codex" | "opencode" | "opencode-v2" | "gemini" | "pi"
    ) {
        return Err("该 Agent 不支持预备连接".into());
    }
    // Official-account checks share the existing account cache and single-flight
    // lock with send. Never run Pi extensions or create Antigravity sessions early.
    let Some(route) = crate::chat_connection::available_route(
        &app,
        &agent,
        session_id.as_deref(),
        Some(&connection_id),
    )
    .await?
    else {
        return Ok(());
    };
    if agent == "codex" {
        return state
            .runtime
            .prepare_chat(&app, project_id, session_id, &route, model)
            .await;
    }
    let agy = agent == "gemini" && route.config["official"] == true;
    if session_id.is_some() || !(agy || matches!(agent.as_str(), "opencode" | "opencode-v2")) {
        return Ok(());
    }
    if route.config["official"] == true && agent == "opencode-v2" {
        google_plan::require_model(&agent, model.as_deref())?;
    }
    let prep = &state.native.preparation;
    let _starting = prep.starting.lock().await;
    let launch = crate::agents::resolve(&app, &agent)?;
    if agy && !antigravity::is_launch(&launch) {
        return Ok(());
    }
    let snapshots = snapshot_preference(&state.store, &agent)?;
    let config = gateway_startup_model(route.config, model.as_deref());
    let selected = Selection {
        project: project_id,
        agent,
        connection: route.id,
        model,
    };
    let project_path = if selected.project.is_empty() {
        None
    } else {
        Some(PathBuf::from(state.store.project(&selected.project)?.path))
    };
    // ACP gets the real workspace with session/new. An unsent projectless
    // draft must never create a chat directory in the user's Documents.
    let cwd = match &project_path {
        Some(path) => path.clone(),
        None => {
            let path = state.data_dir.join("agents/acp-startup");
            tokio::fs::create_dir_all(&path)
                .await
                .map_err(|e| e.to_string())?;
            path
        }
    };
    let (args, mut env) = if agy {
        (antigravity::chat_args(&app, &permission, None)?, vec![])
    } else {
        (
            vec!["acp".into()],
            opencode_environment(&config, &permission, snapshots),
        )
    };
    {
        let slot = prep.slot.lock().unwrap();
        if let Some(draft) = slot.as_ref().filter(|d| {
            !d.claimed
                && d.selection == selected
                && d.created.elapsed() < LIFETIME
                && d.project_path == project_path
                && d.client.alive.load(Ordering::Acquire)
        }) {
            env.insert(0, ("SUPERCODE_SESSION_ID".into(), draft.id.to_string()));
            if draft.launch == launch_key(&launch, &args, &env) {
                return Ok(());
            }
            env.remove(0);
        }
    }
    let id = Uuid::new_v4();
    env.insert(0, ("SUPERCODE_SESSION_ID".into(), id.to_string()));
    let (client, events) = Client::start(
        &launch,
        &args,
        &cwd,
        &env,
        false,
        Some((app.clone(), selected.agent.clone(), Some(id.to_string()))),
    )
    .await
    .map_err(|error| {
        crate::managed_services::discard_preparation(&app, &id.to_string());
        error
    })?;
    if let Err(error) = client.begin_initialize().await {
        crate::managed_services::discard_preparation(&app, &id.to_string());
        client.close().await;
        return Err(error);
    }
    let draft = Draft {
        selection: selected,
        id,
        claimed: false,
        created: Instant::now(),
        project_path,
        launch: launch_key(&launch, &args, &env),
        client,
        events,
    };
    let previous = prep.slot.lock().unwrap().replace(draft);
    if let Some(d) = previous {
        d.close().await;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn early_initialize_is_claimed_once_and_never_crosses_routes() {
        let Some(program) = process::find_program("node") else {
            return;
        };
        let peer = r#"
          let calls = [];
          require('node:readline').createInterface({input:process.stdin}).on('line', line => {
            const {id,method}=JSON.parse(line);
            calls.push(method);
            if(method==='initialize' && calls.length!==1) process.exit(9);
            console.log(JSON.stringify({id,result:{calls}}));
          });
        "#;
        let launch = Launch {
            program,
            prefix: vec!["-e".into(), peer.into()],
            source: "test".into(),
        };
        let prep = Preparation::default();
        let cwd = std::env::current_dir().unwrap();
        for change in ["same", "permission", "key", "expired", "agy", "agy-mode"] {
            let agent = if change.starts_with("agy") {
                "gemini"
            } else {
                "opencode"
            };
            let mut args = if agent == "gemini" {
                antigravity::args("ask")
            } else {
                vec!["acp".into()]
            };
            let id = Uuid::new_v4();
            let mut env = vec![
                ("SUPERCODE_SESSION_ID".into(), id.to_string()),
                ("OPENCODE_CONFIG_CONTENT".into(), "test".into()),
            ];
            let (client, events) = Client::start(&launch, &[], &cwd, &env, false, None)
                .await
                .unwrap();
            client.begin_initialize().await.unwrap();
            let draft = Draft {
                selection: Selection {
                    project: "p".into(),
                    agent: agent.into(),
                    connection: "a".into(),
                    model: Some("m".into()),
                },
                id,
                claimed: false,
                created: Instant::now(),
                project_path: Some(cwd.clone()),
                launch: launch_key(&launch, &args, &env),
                client: client.clone(),
                events,
            };
            *prep.slot.lock().unwrap() = Some(draft);
            assert!(prep
                .claim("q", "opencode", Some("a"), Some("m"))
                .await
                .is_none());
            assert!(prep
                .claim("p", "opencode", Some("b"), Some("m"))
                .await
                .is_none());
            assert!(prep
                .claim("p", "opencode", Some("a"), Some("x"))
                .await
                .is_none());
            if change == "expired" {
                prep.slot.lock().unwrap().as_mut().unwrap().created -= LIFETIME;
                prep.expire().await;
                assert!(prep.slot.lock().unwrap().is_none());
                assert!(!client.alive.load(Ordering::Acquire));
                continue;
            }
            assert_eq!(prep.claim("p", agent, Some("a"), Some("m")).await, Some(id));
            assert!(prep
                .claim("p", "opencode", Some("a"), Some("m"))
                .await
                .is_none());
            let session = Session {
                id: id.to_string(),
                project_id: "p".into(),
                agent: agent.into(),
                connection_id: Some("a".into()),
                title: String::new(),
                workspace_path: None,
                model: Some("m".into()),
                native_id: None,
                status: "starting".into(),
                updated_at: 0,
                turn_id: None,
            };
            if change == "agy-mode" {
                args = antigravity::args("full");
            } else if matches!(change, "permission" | "key") {
                env[1].1 = change.into();
            }
            let connection = prep.take(&session, &cwd, &launch, &args, &env).await;
            if matches!(change, "same" | "agy") {
                let (client, _events) = connection.unwrap();
                let first = client.request("initialize", init(), 5).await.unwrap();
                assert_eq!(first["calls"], json!(["initialize"]));
                let second = client.request("session/new", json!({}), 5).await.unwrap();
                assert_eq!(second["calls"], json!(["initialize", "session/new"]));
                client.close().await;
            } else {
                assert!(connection.is_none());
                assert!(!client.alive.load(Ordering::Acquire));
            }
        }
    }
}
