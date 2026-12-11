use super::{launch, provider};
use crate::{accounts::Accounts, agents::Launch, process::JobGuard, AppState};
use serde::Serialize;
use std::{collections::HashMap, path::Path, process::Stdio, sync::Mutex, time::Duration};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_opener::OpenerExt;
use tokio::{
    io::AsyncReadExt,
    sync::{oneshot, watch},
    time::timeout,
};

const OPEN_TIMEOUT: Duration = Duration::from_secs(45);
const LOGIN_TIMEOUT: Duration = Duration::from_secs(600);
const GOOGLE_AUTH_URL: &str = "https://accounts.google.com/o/oauth2/v2/auth?";

#[derive(Clone, Serialize)]
#[serde(tag = "phase", rename_all = "camelCase")]
pub enum LoginStatus {
    Starting,
    Browser,
    Connected,
    Cancelled,
    Failed { message: String },
}

impl LoginStatus {
    fn pending(&self) -> bool {
        matches!(self, Self::Starting | Self::Browser)
    }
}

struct Attempt {
    id: String,
    status: watch::Receiver<LoginStatus>,
    cancel: Option<oneshot::Sender<()>>,
}

#[derive(Default)]
pub struct LoginTasks(Mutex<HashMap<String, Attempt>>);

impl LoginTasks {
    pub(crate) fn cancel_all(&self) {
        if let Ok(mut tasks) = self.0.lock() {
            for attempt in tasks.values_mut() {
                if let Some(cancel) = attempt.cancel.take() {
                    let _ = cancel.send(());
                }
            }
        }
    }
}

#[tauri::command]
pub fn start_google_plan_login(agent: String, app: AppHandle) -> Result<String, String> {
    if agent != "gemini" && provider(&agent).is_none() { return Err("此 Agent 不支持 Google 登录".into()); }
    let tasks = app.state::<LoginTasks>();
    let mut tasks = tasks.0.lock().map_err(|_| "无法启动 Google 登录")?;
    if let Some(attempt) = tasks
        .get(&agent)
        .filter(|attempt| attempt.status.borrow().pending())
    {
        return Ok(attempt.id.clone());
    }
    let id = uuid::Uuid::new_v4().to_string();
    let (status, receiver) = watch::channel(LoginStatus::Starting);
    let (cancel, cancelled) = oneshot::channel();
    tasks.insert(
        agent.clone(),
        Attempt {
            id: id.clone(),
            status: receiver,
            cancel: Some(cancel),
        },
    );
    drop(tasks);
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let outcome = tokio::select! {
            biased;
            _ = cancelled => LoginStatus::Cancelled,
            result = timeout(LOGIN_TIMEOUT, run_login(&app, &agent, &status)) => match result {
                Ok(Ok(())) => LoginStatus::Connected,
                Ok(Err(message)) => LoginStatus::Failed { message },
                Err(_) => LoginStatus::Failed { message: "Google 登录超时，请重新登录。".into() },
            },
        };
        let connected = matches!(outcome, LoginStatus::Connected);
        status.send_replace(outcome);
        if connected {
            let _ = app.emit("workspace-updated", ());
        }
    });
    Ok(id)
}

#[tauri::command]
pub fn get_google_plan_login(
    agent: String,
    attempt_id: String,
    app: AppHandle,
) -> Result<LoginStatus, String> {
    let tasks = app.state::<LoginTasks>();
    let tasks = tasks.0.lock().map_err(|_| "无法查询 Google 登录")?;
    let attempt = tasks
        .get(&agent)
        .filter(|attempt| attempt.id == attempt_id)
        .ok_or("此登录已结束")?;
    let status = attempt.status.borrow().clone();
    Ok(status)
}

#[tauri::command]
pub fn cancel_google_plan_login(
    agent: String,
    attempt_id: String,
    app: AppHandle,
) -> Result<(), String> {
    let tasks = app.state::<LoginTasks>();
    let mut tasks = tasks.0.lock().map_err(|_| "无法取消 Google 登录")?;
    if let Some(attempt) = tasks
        .get_mut(&agent)
        .filter(|attempt| attempt.id == attempt_id)
    {
        if let Some(cancel) = attempt.cancel.take() {
            let _ = cancel.send(());
        }
    }
    Ok(())
}

async fn run_login(
    app: &AppHandle,
    agent: &str,
    status: &watch::Sender<LoginStatus>,
) -> Result<(), String> {
    if agent == "gemini" {
        super::super::antigravity::login(app, || { status.send_replace(LoginStatus::Browser); }).await?;
        if app.state::<Accounts>().get(agent, true, app).await?["loggedIn"] != true { return Err("Antigravity CLI 未确认 Google 登录。".into()); }
        return Ok(());
    }
    let engine = if agent == "opencode-v2" {
        "OpenCode 2"
    } else {
        "Pi"
    };
    let launch = launch(app, agent)
        .map_err(|_| format!("未找到支持 Google AI Ultra 的 {engine}，请安装后重试。"))?;
    let cwd = &app.state::<AppState>().data_dir;
    let version = crate::agents::capture(&launch, &["--version"], cwd).await?;
    if !super::supports_version(agent, &version) {
        return Err(super::setup_message(agent).into());
    }
    let open = |url: &str| {
        app.opener()
            .open_url(url, None::<&str>)
            .map_err(|_| "无法打开 Google 登录页面。".to_owned())?;
        status.send_replace(LoginStatus::Browser);
        Ok(())
    };
    if agent == "opencode-v2" {
        run_opencode(&launch, cwd, open).await?;
    } else {
        run_pi(&launch, cwd, open).await?;
    }
    let account = app.state::<Accounts>().get(agent, true, app).await?;
    if account["loggedIn"] != true {
        return Err(format!(
            "{engine} 未确认 Google AI Ultra 登录，请重新登录。"
        ));
    }
    Ok(())
}


#[derive(Default)]
struct AuthOutput {
    line: Vec<u8>,
    too_long: bool,
}

impl AuthOutput {
    fn read(&mut self, bytes: &[u8]) -> Option<String> {
        for part in bytes.split_inclusive(|byte| matches!(byte, b'\r' | b'\n')) {
            self.too_long |= self.line.len().saturating_add(part.len()) > 8192;
            if !self.too_long {
                self.line.extend_from_slice(part);
            }
            if part.ends_with(b"\n") || part.ends_with(b"\r") {
                let url = (!self.too_long)
                    .then(|| google_auth_url(&self.line))
                    .flatten();
                self.line.clear();
                self.too_long = false;
                if url.is_some() {
                    return url;
                }
            }
        }
        None
    }
}

fn google_auth_url(line: &[u8]) -> Option<String> {
    let line = String::from_utf8_lossy(line);
    let start = line.find(GOOGLE_AUTH_URL)?;
    let raw = &line[start..];
    let end = raw
        .find(|c: char| !c.is_ascii_graphic() || matches!(c, '"' | '<' | '>' | '\''))
        .unwrap_or(raw.len());
    let url = reqwest::Url::parse(&raw[..end]).ok()?;
    if !["client_id", "state", "code_challenge"]
        .into_iter()
        .all(|required| {
            url.query_pairs()
                .any(|(name, value)| name == required && !value.is_empty())
        })
    {
        return None;
    }
    Some(url.into())
}

async fn run_opencode(
    launch: &Launch,
    cwd: &Path,
    open: impl FnOnce(&str) -> Result<(), String>,
) -> Result<(), String> {
    let mut child = launch
        .command(&[
            "auth",
            "login",
            "google-ai-plan",
            "--method",
            "google",
            "--standalone",
        ])
        .current_dir(cwd)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "无法启动 OpenCode 的 Google 登录。")?;
    let _job = JobGuard::attach(&child)?;
    let mut stdout = child.stdout.take().ok_or("无法读取 OpenCode 登录状态。")?;
    let mut scanner = AuthOutput::default();
    let mut bytes = [0; 1024];
    let url = timeout(OPEN_TIMEOUT, async {
        loop {
            let size = stdout
                .read(&mut bytes)
                .await
                .map_err(|_| "无法读取 OpenCode 登录状态。")?;
            if size == 0 {
                return Err(
                    "OpenCode 未返回 Google 登录地址，请确认已安装支持 AI Ultra 的 OpenCode 2。",
                );
            }
            if let Some(url) = scanner.read(&bytes[..size]) {
                return Ok(url);
            }
        }
    })
    .await
    .map_err(|_| "等待 OpenCode 打开 Google 登录页面超时。")??;
    open(&url)?;
    let mut sink = tokio::io::sink();
    let (_, exit) = tokio::try_join!(tokio::io::copy(&mut stdout, &mut sink), child.wait())
        .map_err(|_| "无法读取 OpenCode 登录结果。")?;
    exit.success()
        .then_some(())
        .ok_or_else(|| "OpenCode 的 Google 登录未完成，请重试。".into())
}

#[cfg(windows)]
struct PiTerminal {
    child: Box<dyn portable_pty::Child + Send + Sync>,
    _job: JobGuard,
    _master: Box<dyn portable_pty::MasterPty + Send>,
    _input: Box<dyn std::io::Write + Send>,
}

#[cfg(windows)]
impl Drop for PiTerminal {
    fn drop(&mut self) {
        let _ = self.child.kill();
    }
}

#[cfg(windows)]
fn start_pi(launch: Launch, cwd: &Path) -> Result<(PiTerminal, oneshot::Receiver<String>), String> {
    use portable_pty::{native_pty_system, CommandBuilder, PtySize};
    use std::io::Read;
    let pair = native_pty_system()
        .openpty(PtySize {
            rows: 24,
            cols: 2048,
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|_| "无法启动 Pi 的后台登录终端。")?;
    let mut reader = pair
        .master
        .try_clone_reader()
        .map_err(|_| "无法读取 Pi 登录状态。")?;
    let mut input = pair
        .master
        .take_writer()
        .map_err(|_| "无法初始化 Pi 登录终端。")?;
    // ConPTY asks for the cursor position before starting a hidden terminal.
    input
        .write_all(b"\x1b[1;1R")
        .map_err(|_| "无法初始化 Pi 登录终端。")?;
    let mut command = CommandBuilder::new(launch.program);
    command.cwd(cwd);
    command.args(&launch.prefix);
    command.args(["auth", "login", "google-ai-ultra", "--no-browser"]);
    for key in crate::process::HOST_TASK_ENV {
        command.env_remove(key);
    }
    let mut child = pair
        .slave
        .spawn_command(command)
        .map_err(|_| "无法启动 Pi 的 Google 登录。")?;
    let job = match child
        .process_id()
        .ok_or("Pi 登录进程已经退出。".to_owned())
        .and_then(JobGuard::attach_pid)
    {
        Ok(job) => job,
        Err(error) => {
            let _ = child.kill();
            return Err(error);
        }
    };
    drop(pair.slave);
    let terminal = PiTerminal {
        child,
        _job: job,
        _master: pair.master,
        _input: input,
    };
    let (send, receive) = oneshot::channel();
    std::thread::Builder::new()
        .name("pi-google-login".into())
        .spawn(move || {
            let mut send = Some(send);
            let mut scanner = AuthOutput::default();
            let mut bytes = [0; 1024];
            while let Ok(size) = reader.read(&mut bytes) {
                if size == 0 {
                    break;
                }
                if send.is_some() {
                    if let Some(url) = scanner.read(&bytes[..size]) {
                        if let Some(send) = send.take() {
                            let _ = send.send(url);
                        }
                    }
                }
            }
        })
        .map_err(|_| "无法读取 Pi 登录状态。")?;
    Ok((terminal, receive))
}

#[cfg(windows)]
async fn run_pi(
    launch: &Launch,
    cwd: &Path,
    open: impl FnOnce(&str) -> Result<(), String>,
) -> Result<(), String> {
    let launch = launch.clone();
    let cwd = cwd.to_owned();
    let (mut terminal, url) = tokio::task::spawn_blocking(move || start_pi(launch, &cwd))
        .await
        .map_err(|_| "无法启动 Pi 的 Google 登录。")??;
    let url = timeout(OPEN_TIMEOUT, url)
        .await
        .map_err(|_| "等待 Pi 打开 Google 登录页面超时。")?
        .map_err(|_| "Pi 未返回 Google 登录地址，请确认已安装支持 AI Ultra 的 Pi。")?;
    open(&url)?;
    loop {
        if let Some(exit) = terminal
            .child
            .try_wait()
            .map_err(|_| "无法读取 Pi 登录结果。")?
        {
            return exit
                .success()
                .then_some(())
                .ok_or_else(|| "Pi 的 Google 登录未完成，请重试。".into());
        }
        tokio::time::sleep(Duration::from_millis(150)).await;
    }
}

#[cfg(not(windows))]
async fn run_pi(
    _: &Launch,
    _: &Path,
    _: impl FnOnce(&str) -> Result<(), String>,
) -> Result<(), String> {
    Err("此版本仅在 Windows 支持从应用打开 Pi 登录。".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cli_fixture(require_tty: bool) -> Launch {
        let program = crate::process::find_program("node").expect("Node.js test fixture");
        let script = format!(
            "if (!!process.stdin.isTTY !== {require_tty}) process.exit(1); console.log('{GOOGLE_AUTH_URL}client_id=fixture&state=fixture&code_challenge=fixture'); setTimeout(() => {{}}, 150);"
        );
        Launch {
            program,
            prefix: vec!["-e".into(), script],
            source: "fixture".into(),
        }
    }

    #[test]
    fn extracts_only_an_official_google_authorization_url_from_cli_output() {
        let mut output = AuthOutput::default();
        assert!(output.read(b"https://example.invalid/?state=a\n").is_none());
        assert!(output
            .read(b"https://accounts.google.com/o/oauth2/v2/auth?client_id=1\n")
            .is_none());
        assert!(output
            .read(b"\x1b[32mhttps://accounts.google.com/o/oauth2/")
            .is_none());
        let url = output
            .read(b"v2/auth?client_id=1&state=a&code_challenge=b\x1b[0m\r\n")
            .unwrap();
        assert_eq!(
            url,
            "https://accounts.google.com/o/oauth2/v2/auth?client_id=1&state=a&code_challenge=b"
        );
    }

    #[tokio::test]
    async fn opencode_login_opens_the_url_emitted_by_the_original_process() {
        let mut opened = false;
        run_opencode(&cli_fixture(false), Path::new("."), |url| {
            assert!(url.starts_with(GOOGLE_AUTH_URL));
            opened = true;
            Ok(())
        })
        .await
        .unwrap();
        assert!(opened);
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn pi_login_provides_a_hidden_terminal_and_opens_its_authorization_url() {
        let mut opened = false;
        run_pi(&cli_fixture(true), Path::new("."), |url| {
            assert!(url.starts_with(GOOGLE_AUTH_URL));
            opened = true;
            Ok(())
        })
        .await
        .unwrap();
        assert!(opened);
    }
}
