//! Serialize normal Windows launches until Tauri has registered its instance window.
//! The installer, background workers and isolated test modes do not participate.
use std::{io, mem, ptr};
use windows_sys::Win32::{
    Foundation::{
        CloseHandle, FILETIME, HANDLE, HWND, WAIT_ABANDONED, WAIT_OBJECT_0, WAIT_TIMEOUT,
    },
    Security::{GetTokenInformation, TokenStatistics, TOKEN_QUERY, TOKEN_STATISTICS},
    Storage::FileSystem::{GetFileVersionInfoSizeW, GetFileVersionInfoW, VerQueryValueW},
    System::Threading::{
        CreateMutexW, GetCurrentProcess, GetProcessTimes, OpenProcess, OpenProcessToken,
        QueryFullProcessImageNameW, ReleaseMutex, TerminateProcess, WaitForSingleObject,
        PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SYNCHRONIZE, PROCESS_TERMINATE,
    },
    UI::WindowsAndMessaging::{
        FindWindowW, GetWindowThreadProcessId, MessageBoxW, MB_ICONERROR, MB_OK,
    },
};

// These are the actual identities used by the production app and the three
// preview builds. Never use a filename, a visible title, or a PID from argv.
const DESKTOP_BUILDS: [(&str, &str); 4] = [
    ("dev.supercode.desktop", "SuperCode"),
    ("dev.supercode.prismtest", "SuperCode Prism Test"),
    ("dev.supercode.appearancepreview", "SuperCode"),
    ("dev.supercode.studiopreview", "SuperCode"),
];

fn wide(value: &str) -> Vec<u16> {
    value.encode_utf16().chain(Some(0)).collect()
}

struct Owned(HANDLE);
impl Owned {
    fn checked(raw: HANDLE) -> io::Result<Self> {
        if raw.is_null() {
            Err(io::Error::last_os_error())
        } else {
            Ok(Self(raw))
        }
    }
}
impl Drop for Owned {
    fn drop(&mut self) {
        unsafe {
            CloseHandle(self.0);
        }
    }
}

// Held on the main thread only, including while Builder::build initializes plugins.
pub struct StartupGuard {
    mutex: Owned,
}
impl Drop for StartupGuard {
    fn drop(&mut self) {
        unsafe {
            ReleaseMutex(self.mutex.0);
        }
    }
}

fn lock() -> io::Result<StartupGuard> {
    let name = wide(r"Local\dev.supercode.desktop.launch.v1");
    let mutex = Owned::checked(unsafe { CreateMutexW(ptr::null(), 0, name.as_ptr()) })?;
    match unsafe { WaitForSingleObject(mutex.0, 30_000) } {
        WAIT_OBJECT_0 | WAIT_ABANDONED => Ok(StartupGuard { mutex }),
        WAIT_TIMEOUT => Err(io::Error::new(
            io::ErrorKind::TimedOut,
            "另一个 SuperCode 正在启动",
        )),
        _ => Err(io::Error::last_os_error()),
    }
}

fn created(process: HANDLE) -> io::Result<u64> {
    let mut times = [FILETIME {
        dwLowDateTime: 0,
        dwHighDateTime: 0,
    }; 4];
    if unsafe {
        GetProcessTimes(
            process,
            &mut times[0],
            &mut times[1],
            &mut times[2],
            &mut times[3],
        )
    } == 0
    {
        return Err(io::Error::last_os_error());
    }
    Ok((u64::from(times[0].dwHighDateTime) << 32) | u64::from(times[0].dwLowDateTime))
}

fn logon(process: HANDLE) -> io::Result<(i32, u32)> {
    let mut raw = ptr::null_mut();
    if unsafe { OpenProcessToken(process, TOKEN_QUERY, &mut raw) } == 0 {
        return Err(io::Error::last_os_error());
    }
    let token = Owned::checked(raw)?;
    let mut stats = mem::MaybeUninit::<TOKEN_STATISTICS>::uninit();
    let mut size = 0;
    if unsafe {
        GetTokenInformation(
            token.0,
            TokenStatistics,
            stats.as_mut_ptr().cast(),
            mem::size_of::<TOKEN_STATISTICS>() as u32,
            &mut size,
        )
    } == 0
    {
        return Err(io::Error::last_os_error());
    }
    let id = unsafe { stats.assume_init() }.AuthenticationId;
    Ok((id.HighPart, id.LowPart))
}

fn product_matches(path: &[u16], product: &str) -> bool {
    // Read the version resource as data. Renaming a portable EXE must still work.
    let size = unsafe { GetFileVersionInfoSizeW(path.as_ptr(), ptr::null_mut()) };
    if size == 0 {
        return false;
    }
    let mut resource = vec![0u32; (size as usize).div_ceil(4)];
    let block = resource.as_mut_ptr().cast();
    if unsafe { GetFileVersionInfoW(path.as_ptr(), 0, size, block) } == 0 {
        return false;
    }
    let mut data = ptr::null_mut();
    let mut len = 0;
    if unsafe {
        VerQueryValueW(
            block,
            wide(r"\VarFileInfo\Translation").as_ptr(),
            &mut data,
            &mut len,
        )
    } == 0
        || data.is_null()
        || len < 4
    {
        return false;
    }
    let [lang, page] = unsafe { data.cast::<[u16; 2]>().read_unaligned() };
    for (field, expected) in [("ProductName", product), ("CompanyName", "supercode")] {
        let key = wide(&format!(r"\StringFileInfo\{lang:04x}{page:04x}\{field}"));
        let value = wide(expected);
        if unsafe { VerQueryValueW(block, key.as_ptr(), &mut data, &mut len) } == 0
            || data.is_null()
            || len as usize != value.len()
            || unsafe { std::slice::from_raw_parts(data.cast::<u16>(), value.len()) } != value
        {
            return false;
        }
    }
    true
}

fn is_supercode(process: HANDLE, product: &str) -> io::Result<bool> {
    let mut path = vec![0u16; 32768];
    let mut len = path.len() as u32;
    if unsafe { QueryFullProcessImageNameW(process, 0, path.as_mut_ptr(), &mut len) } == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(product_matches(&path, product))
}

fn owner(window: HWND) -> u32 {
    let mut pid = 0;
    unsafe {
        GetWindowThreadProcessId(window, &mut pid);
    }
    pid
}

struct Previous {
    window: HWND,
    pid: u32,
    process: Owned,
    started: u64,
}

impl Previous {
    fn find(id: &str, product: &str, current: HANDLE) -> io::Result<Option<Self>> {
        // tauri-plugin-single-instance 2.5 registers this pair even while in the tray.
        let class = wide(&format!("{id}-sic"));
        let title = wide(&format!("{id}-siw"));
        let window = unsafe { FindWindowW(class.as_ptr(), title.as_ptr()) };
        if window.is_null() {
            return Ok(None);
        }
        let pid = owner(window);
        if pid == 0 || pid == std::process::id() {
            return Ok(None);
        }
        let access = PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SYNCHRONIZE | PROCESS_TERMINATE;
        let process = Owned::checked(unsafe { OpenProcess(access, 0, pid) })?;
        if logon(process.0)? != logon(current)?
            || !is_supercode(process.0, product)?
            || owner(window) != pid
        {
            return Err(io::Error::other(
                "无法核实已有 SuperCode 的身份，未关闭进程",
            ));
        }
        let started = created(process.0)?;
        Ok(Some(Self {
            window,
            pid,
            process,
            started,
        }))
    }

    fn exit(self) -> io::Result<()> {
        // Keep the verified process handle through termination and wait. A recycled
        // PID must never redirect this action to another program.
        let handle = self.process.0;
        if unsafe { WaitForSingleObject(handle, 0) } == WAIT_OBJECT_0 {
            return Ok(());
        }
        if owner(self.window) != self.pid {
            return Err(io::Error::other("已有窗口的所属进程已改变"));
        }
        if unsafe { TerminateProcess(handle, 0) } == 0 {
            return Err(io::Error::last_os_error());
        }
        match unsafe { WaitForSingleObject(handle, 10_000) } {
            WAIT_OBJECT_0 => Ok(()),
            WAIT_TIMEOUT => Err(io::Error::new(
                io::ErrorKind::TimedOut,
                "等待旧实例退出超时",
            )),
            _ => Err(io::Error::last_os_error()),
        }
    }
}

fn newest(started: u64, mut existing: impl Iterator<Item = u64>) -> bool {
    // When the Windows clock gives launches the same timestamp, lock order wins.
    existing.all(|other| other <= started)
}

pub fn claim() -> io::Result<Option<StartupGuard>> {
    let guard = lock()?;
    let current = unsafe { GetCurrentProcess() };
    let mut previous = Vec::new();
    for (id, product) in DESKTOP_BUILDS {
        if let Some(app) = Previous::find(id, product, current)? {
            previous.push(app);
        }
    }
    // Validate the entire set before touching any older instance. A delayed launch
    // must not close a newer copy which acquired the startup lock first.
    if !newest(created(current)?, previous.iter().map(|app| app.started)) {
        return Ok(None);
    }
    for app in previous {
        app.exit()?;
    }
    Ok(Some(guard))
}

pub fn report(error: &io::Error) {
    let message = wide(&format!("无法切换到新启动的 SuperCode。\n{error}"));
    unsafe {
        MessageBoxW(
            ptr::null_mut(),
            message.as_ptr(),
            wide("SuperCode").as_ptr(),
            MB_OK | MB_ICONERROR,
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn newest_launch_wins_even_when_scheduling_is_reversed() {
        assert!(newest(100, std::iter::empty()));
        assert!(newest(100, [20, 65, 80].into_iter()));
        assert!(newest(100, [100].into_iter()));
        assert!(!newest(100, [30, 101, 42].into_iter()));
    }

    #[test]
    fn reads_current_process_identity_without_closing_anything() {
        let process = unsafe { GetCurrentProcess() };
        assert!(created(process).unwrap() > 0);
        assert!(logon(process).is_ok());
        assert!(is_supercode(process, "SuperCode").unwrap());
        assert!(!is_supercode(process, "SuperCode Prism Test").unwrap());
    }

    #[test]
    fn unrelated_program_is_not_a_supercode_build() {
        let path = std::env::var("SystemRoot").unwrap() + r"\System32\kernel32.dll";
        assert!(!product_matches(&wide(&path), "SuperCode"));
    }

    #[test]
    fn production_identifier_is_covered() {
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert!(DESKTOP_BUILDS.contains(&(
            config["identifier"].as_str().unwrap(),
            config["productName"].as_str().unwrap()
        )));
    }
}
