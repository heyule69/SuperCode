//! Start the selected Codex executable while the user types. Its stdin stays
//! untouched until send. No thread, workspace, tool lease or prompt is created.
use super::{process, AppHandle, AppState, Child, Client, Manager, Runtime};
use crate::{codex_context::Configuration, session_config::Route};
use sha2::{Digest, Sha256};
use std::{
    path::{Path, PathBuf},
    time::{Duration, Instant},
};
use tokio::process::Command;
use uuid::Uuid;

const LIFETIME: Duration = Duration::from_secs(90);
type Process = (Child, process::JobGuard);

pub(super) struct Launch {
    command: Command,
    key: [u8; 32],
}

impl Launch {
    // Rebuild on send. A profile edit, tool change, account switch or different
    // session token must invalidate a waiting process. Never log this material.
    pub(super) fn new(command: Command, route: &Route, global: &str, project: &str) -> Self {
        let cmd = command.as_std();
        let mut hash = Sha256::new();
        let mut add = |value: &[u8]| {
            hash.update(value.len().to_le_bytes());
            hash.update(value);
        };
        add(&route.fingerprint().to_le_bytes());
        add(global.as_bytes());
        add(project.as_bytes());
        add(cmd.get_program().as_encoded_bytes());
        add(&cmd.get_args().len().to_le_bytes());
        for arg in cmd.get_args() {
            add(arg.as_encoded_bytes());
        }
        for (key, value) in cmd.get_envs() {
            add(key.as_encoded_bytes());
            add(&[value.is_some() as u8]);
            if let Some(value) = value {
                add(value.as_encoded_bytes());
            }
        }
        Self {
            command,
            key: hash.finalize().into(),
        }
    }

    pub(super) fn spawn(mut self) -> Result<Process, String> {
        let child = self
            .command
            .spawn()
            .map_err(|e| format!("Codex 启动失败：{e}"))?;
        let job = process::JobGuard::attach(&child)?;
        Ok((child, job))
    }
}

#[derive(PartialEq)]
struct Selection {
    project: String,
    connection: String,
    model: Option<String>,
}

pub(super) struct Draft {
    selection: Selection,
    id: String,
    unclaimed: Option<Uuid>,
    path: Option<PathBuf>,
    key: [u8; 32],
    started: Instant,
    process: Process,
    cleanup: Option<crate::managed_services::DraftToken>,
}

impl Draft {
    pub(super) fn expired(&self) -> bool {
        self.started.elapsed() >= LIFETIME
    }

    fn matches(&self, project: Option<&Path>, key: &[u8; 32]) -> bool {
        let same_workspace = match (&self.path, project) {
            (Some(path), Some(actual)) => actual == path,
            // Only a brand new projectless chat can lack a working directory
            // at preparation. Both thread/start and turn/start supply its cwd.
            (None, Some(actual)) => {
                self.selection.project.is_empty()
                    && actual.file_name().and_then(|name| name.to_str())
                        == Some(format!("chat-{}", self.id).as_str())
            }
            _ => false,
        };
        same_workspace && !self.expired() && self.unclaimed.is_none() && &self.key == key
    }
}

impl Runtime {
    pub(crate) async fn prepare_chat(
        &self,
        app: &AppHandle,
        project: String,
        session: Option<String>,
        route: &Route,
        model: Option<String>,
    ) -> Result<(), String> {
        let state = app.state::<AppState>();
        let (id, unclaimed, path) = if let Some(id) = session {
            let chat = state.store.session(&id)?;
            if chat.agent != "codex"
                || chat.project_id != project
                || matches!(chat.status.as_str(), "starting" | "running" | "waiting")
                || self
                    .session_client(&id)
                    .await
                    .is_some_and(|c| c.alive.load(std::sync::atomic::Ordering::Acquire))
                || crate::linkage::is_controller(app, Some(&id))?
                || crate::linkage::is_worker(app, Some(&id))?
            {
                return Ok(());
            }
            (
                id,
                None,
                Some(PathBuf::from(state.store.session_workspace(&chat)?.path)),
            )
        } else {
            let id = Uuid::new_v4();
            let path = if project.is_empty() {
                None
            } else {
                Some(PathBuf::from(state.store.project(&project)?.path))
            };
            (id.to_string(), Some(id), path)
        };
        let selection = Selection {
            project,
            connection: route.id.clone(),
            model,
        };
        let mut slot = self.draft.lock().await;
        if slot.as_ref().is_some_and(|d| {
            !d.expired()
                && d.selection == selection
                && d.path == path
                && (d.id == id || (unclaimed.is_some() && d.unclaimed.is_some()))
        }) {
            return Ok(());
        }
        let context = Configuration::for_route(route, selection.model.as_deref());
        let mut launch = Client::launch(
            app.clone(),
            route,
            path.as_deref(),
            Some(id.clone()),
            &context,
        )?;
        let cleanup = unclaimed.map(|_| crate::managed_services::draft_token(app, &id));
        if path.is_none() {
            let neutral = state.data_dir.join("agents/codex-startup");
            std::fs::create_dir_all(&neutral).map_err(|e| e.to_string())?;
            launch.command.current_dir(neutral);
        }
        let key = launch.key;
        let process = launch.spawn()?;
        *slot = Some(Draft {
            selection,
            id,
            unclaimed,
            path,
            key,
            started: Instant::now(),
            process,
            cleanup,
        });
        Ok(())
    }

    pub(crate) async fn claim_draft(
        &self,
        project: &str,
        connection: Option<&str>,
        model: Option<&str>,
    ) -> Option<Uuid> {
        let mut slot = self.draft.lock().await;
        let draft = slot.as_mut()?;
        if draft.expired()
            || draft.selection.project != project
            || Some(draft.selection.connection.as_str()) != connection
            || draft.selection.model.as_deref() != model
        {
            return None;
        }
        draft.unclaimed.take()
    }

    pub(super) async fn take_draft(
        &self,
        session: Option<&str>,
        project: Option<&Path>,
        launch: &Launch,
    ) -> Result<Option<Process>, String> {
        let Some(id) = session else { return Ok(None) };
        let Some(mut draft) = self.draft.lock().await.take_if(|d| d.id == id) else {
            return Ok(None);
        };
        if !draft.matches(project, &launch.key) {
            return Ok(None);
        }
        if let Some(status) = draft.process.0.try_wait().map_err(|e| e.to_string())? {
            return Err(format!("Codex 预启动进程已经退出：{status}"));
        }
        if let Some(token) = draft.cleanup.take() {
            token.claim();
        }
        Ok(Some(draft.process))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::process::Stdio;
    use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

    fn launch(path: &Path, secret: &str, config: &str) -> Launch {
        let mut command = process::command(path, &["-e", "process.stdin.once('data',d=>{console.log(process.pid+':'+d.toString().trim());process.exit(0)})"]);
        command
            .env("SUPERCODE_PROVIDER_API_KEY", secret)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        let route = Route {
            id: "provider".into(),
            profile: None,
            config: json!({"model":"test"}),
        };
        Launch::new(command, &route, config, "")
    }

    #[tokio::test]
    async fn only_the_claimed_chat_can_use_the_untouched_codex_process() {
        let Some(node) = process::find_program("node") else {
            return;
        };
        let runtime = Runtime::default();
        for case in ["same", "projectless", "expired", "secret", "path", "config"] {
            let uuid = Uuid::new_v4();
            let id = uuid.to_string();
            let path = PathBuf::from(format!("test/chat-{id}"));
            let project = if case == "projectless" { "" } else { "project" };
            let start = launch(&node, "one", "config");
            let key = start.key;
            let process = start.spawn().unwrap();
            let pid = process.0.id().unwrap();
            *runtime.draft.lock().await = Some(Draft {
                selection: Selection {
                    project: project.into(),
                    connection: "account".into(),
                    model: Some("model".into()),
                },
                id: id.clone(),
                unclaimed: Some(uuid),
                path: (!project.is_empty()).then_some(path.clone()),
                key,
                process,
                started: Instant::now(),
                cleanup: None,
            });
            for (p, c, m) in [
                ("other", "account", "model"),
                (project, "different", "model"),
                (project, "account", "different"),
            ] {
                assert!(runtime.claim_draft(p, Some(c), Some(m)).await.is_none());
            }
            assert_eq!(
                runtime
                    .claim_draft(project, Some("account"), Some("model"))
                    .await,
                Some(uuid)
            );
            assert!(runtime
                .claim_draft(project, Some("account"), Some("model"))
                .await
                .is_none());
            if case == "expired" {
                runtime.draft.lock().await.as_mut().unwrap().started -= LIFETIME;
            }
            let send = launch(
                &node,
                if case == "secret" { "two" } else { "one" },
                if case == "config" {
                    "changed"
                } else {
                    "config"
                },
            );
            assert!(runtime
                .take_draft(Some("another"), Some(&path), &send)
                .await
                .unwrap()
                .is_none());
            let current = if case == "path" {
                Path::new("other")
            } else {
                &path
            };
            let taken = runtime
                .take_draft(Some(&id), Some(current), &send)
                .await
                .unwrap();
            if matches!(case, "same" | "projectless") {
                let (mut child, _job) = taken.unwrap();
                let mut output = BufReader::new(child.stdout.take().unwrap()).lines();
                child
                    .stdin
                    .take()
                    .unwrap()
                    .write_all(b"initialize\n")
                    .await
                    .unwrap();
                let line = tokio::time::timeout(Duration::from_secs(10), output.next_line())
                    .await
                    .unwrap()
                    .unwrap()
                    .unwrap();
                assert_eq!(line, format!("{pid}:initialize"));
                child.wait().await.unwrap();
            } else {
                assert!(taken.is_none());
            }
            assert!(runtime.draft.lock().await.is_none());
        }
    }
}
