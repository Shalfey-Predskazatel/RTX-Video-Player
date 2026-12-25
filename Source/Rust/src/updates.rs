//! Public, anonymous GitHub downloads. There is deliberately no command that
//! accepts a URL, a filename, an executable path or an update version from JS.
use semver::Version;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    env,
    ffi::c_void,
    fs::{self, File, OpenOptions},
    io::{Read, Seek, SeekFrom, Write},
    os::windows::fs::{MetadataExt, OpenOptionsExt},
    path::{Path, PathBuf},
    process::Command,
    ptr::{null, null_mut},
    sync::{
        Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::{Emitter, Manager, WebviewWindow};
use url::Url;
use windows::{
    Win32::{
        Networking::WinHttp::*,
        Storage::FileSystem::GetDiskFreeSpaceExW,
        UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL},
    },
    core::{HSTRING, PCWSTR, w},
};

const OWNER: &str = "Shalfey-Predskazatel";
const VERSION: &str = env!("CARGO_PKG_VERSION");
type ResultU<T> = Result<T, &'static str>;

fn product() -> &'static str {
    match env!("CARGO_PKG_NAME") {
        "rtx-video-player" => "RTX-Video-Player",
        "rtx-screen-enhancer" => "RTX-Screen-Enhancer",
        _ => unreachable!("Unrecognized release target"),
    }
}
fn page() -> String {
    format!("https://github.com/{OWNER}/{}", product())
}
fn feed() -> String {
    format!(
        "https://api.github.com/repos/{OWNER}/{}/releases/latest",
        product()
    )
}
fn main_only(w: &WebviewWindow) -> ResultU<()> {
    if w.label() == "main" {
        Ok(())
    } else {
        Err("restricted")
    }
}
fn open_site(url: &str) -> ResultU<()> {
    let code = unsafe {
        ShellExecuteW(
            None,
            w!("open"),
            &HSTRING::from(url),
            None,
            None,
            SW_SHOWNORMAL,
        )
    };
    if code.0 as isize <= 32 {
        Err("browser")
    } else {
        Ok(())
    }
}
#[tauri::command]
pub fn github_projects(window: WebviewWindow) -> ResultU<()> {
    main_only(&window)?;
    open_site(&format!("https://github.com/{OWNER}?tab=repositories"))
}
#[tauri::command]
pub fn release_notes(window: WebviewWindow) -> ResultU<()> {
    main_only(&window)?;
    open_site(&format!("{}/releases/latest", page()))
}

// Use Windows' TLS stack and proxy settings without a separate runtime or CA bundle.
struct Handle(*mut c_void);
impl Handle {
    fn new(raw: *mut c_void) -> ResultU<Self> {
        if raw.is_null() {
            Err("network")
        } else {
            Ok(Self(raw))
        }
    }
}
impl Drop for Handle {
    fn drop(&mut self) {
        unsafe {
            let _ = WinHttpCloseHandle(self.0);
        }
    }
}

fn authorized_url(raw: &str) -> ResultU<Url> {
    let url = Url::parse(raw).map_err(|_| "invalid")?;
    if url.scheme() != "https"
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.fragment().is_some()
        || !matches!(
            url.host_str(),
            Some(
                "github.com"
                    | "api.github.com"
                    | "objects.githubusercontent.com"
                    | "release-assets.githubusercontent.com"
                    | "github-releases.githubusercontent.com"
            )
        )
    {
        return Err("invalid");
    }
    Ok(url)
}
fn network<T>(x: windows::core::Result<T>) -> ResultU<T> {
    x.map_err(|_| "network")
}
fn receive(
    mut uri: String,
    limit: u64,
    mut sink: impl FnMut(&[u8]) -> ResultU<()>,
) -> ResultU<u64> {
    let session = Handle::new(unsafe {
        WinHttpOpen(
            &HSTRING::from(format!("{}/{VERSION}", product())),
            WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
            PCWSTR::null(),
            PCWSTR::null(),
            0,
        )
    })?;
    unsafe {
        network(WinHttpSetTimeouts(
            session.0, 12_000, 15_000, 25_000, 30_000,
        ))?;
    }
    for _ in 0..5 {
        let parsed = authorized_url(&uri)?;
        let host = HSTRING::from(parsed.host_str().ok_or("invalid")?);
        let path = HSTRING::from(&parsed[url::Position::BeforePath..]);
        let connect = Handle::new(unsafe { WinHttpConnect(session.0, &host, 443, 0) })?;
        let req = Handle::new(unsafe {
            WinHttpOpenRequest(
                connect.0,
                w!("GET"),
                &path,
                PCWSTR::null(),
                PCWSTR::null(),
                null(),
                WINHTTP_FLAG_SECURE | WINHTTP_FLAG_REFRESH,
            )
        })?;
        let mut status = 0u32;
        // Never send cookies, Windows logins or credentials. Check every redirect
        // before following it, including previously signed CDN URLs.
        unsafe {
            let deny = WINHTTP_DISABLE_REDIRECTS
                | WINHTTP_DISABLE_COOKIES
                | WINHTTP_DISABLE_AUTHENTICATION;
            network(WinHttpSetOption(
                Some(req.0),
                WINHTTP_OPTION_DISABLE_FEATURE,
                Some(&deny.to_ne_bytes()),
            ))?;
            let accept = if parsed.host_str() == Some("api.github.com") {
                "Accept: application/vnd.github+json\r\n"
            } else {
                "Accept: application/octet-stream\r\n"
            };
            let headers: Vec<u16> = accept.encode_utf16().collect();
            network(WinHttpSendRequest(req.0, Some(&headers), None, 0, 0, 0))?;
            network(WinHttpReceiveResponse(req.0, null_mut()))?;
            let mut size = 4;
            network(WinHttpQueryHeaders(
                req.0,
                WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                PCWSTR::null(),
                Some((&mut status as *mut u32).cast()),
                &mut size,
                null_mut(),
            ))?;
            if matches!(status, 301 | 302 | 303 | 307 | 308) {
                let mut buf = vec![0u16; 16384];
                size = (buf.len() * 2) as u32;
                network(WinHttpQueryHeaders(
                    req.0,
                    WINHTTP_QUERY_LOCATION,
                    PCWSTR::null(),
                    Some(buf.as_mut_ptr().cast()),
                    &mut size,
                    null_mut(),
                ))?;
                uri = String::from_utf16(&buf[..size as usize / 2]).map_err(|_| "invalid")?;
                continue;
            }
        }
        match status {
            200 => (),
            404 => return Err("missing"),
            403 | 429 => return Err("limit"),
            _ => return Err("network"),
        }
        let mut total = 0u64;
        let mut buf = vec![0u8; 256 * 1024];
        loop {
            let mut n = 0u32;
            unsafe {
                network(WinHttpReadData(
                    req.0,
                    buf.as_mut_ptr().cast(),
                    buf.len() as u32,
                    &mut n,
                ))?;
            }
            if n == 0 {
                break;
            }
            total += n as u64;
            if total > limit {
                return Err("invalid");
            }
            sink(&buf[..n as usize])?;
        }
        return Ok(total);
    }
    Err("invalid")
}
fn small(url: String, maximum: u64) -> ResultU<Vec<u8>> {
    let mut b = Vec::new();
    receive(url, maximum, |chunk| {
        b.extend_from_slice(chunk);
        Ok(())
    })?;
    Ok(b)
}
#[derive(Deserialize)]
struct Release {
    tag_name: String,
    draft: bool,
    prerelease: bool,
    html_url: String,
    assets: Vec<Asset>,
}
#[derive(Clone, Deserialize)]
struct Asset {
    name: String,
    state: String,
    size: u64,
    digest: Option<String>,
    browser_download_url: String,
}
#[derive(Clone)]
struct Offer {
    version: String,
    setup: Asset,
    sums: Asset,
}
#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Info {
    current: &'static str,
    latest: String,
    bytes: u64,
    portable: bool,
    supported: bool,
}
fn digest(a: &Asset) -> ResultU<&str> {
    a.digest
        .as_deref()
        .and_then(|d| d.strip_prefix("sha256:"))
        .filter(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()))
        .ok_or("invalid")
}
fn asset(release: &Release, name: &str, max: u64) -> ResultU<Asset> {
    let mut matches = release.assets.iter().filter(|a| a.name == name);
    let a = matches.next().ok_or("incomplete")?;
    if matches.next().is_some()
        || a.state != "uploaded"
        || a.size == 0
        || a.size > max
        || a.browser_download_url
            != format!("{}/releases/download/{}/{}", page(), release.tag_name, name)
    {
        return Err("incomplete");
    }
    digest(a)?;
    Ok(a.clone())
}
fn inspect(data: &[u8], current: &str) -> ResultU<(String, Option<Offer>)> {
    let r: Release = serde_json::from_slice(data).map_err(|_| "invalid")?;
    let tag = r.tag_name.strip_prefix('v').ok_or("invalid")?;
    let ver = Version::parse(tag).map_err(|_| "invalid")?;
    if r.draft
        || r.prerelease
        || !ver.pre.is_empty()
        || !ver.build.is_empty()
        || r.html_url != format!("{}/releases/tag/{}", page(), r.tag_name)
    {
        return Err("invalid");
    }
    if ver <= Version::parse(current).map_err(|_| "invalid")? {
        return Ok((tag.into(), None));
    }
    let setup = asset(
        &r,
        &format!("{}-{tag}-Setup-win-x64.exe", product()),
        2u64 << 30,
    )?;
    let sums = asset(&r, "SHA256SUMS.txt", 16 * 1024)?;
    Ok((
        tag.into(),
        Some(Offer {
            version: tag.into(),
            setup,
            sums,
        }),
    ))
}
fn hex(hash: Sha256) -> String {
    hash.finalize().iter().map(|b| format!("{b:02x}")).collect()
}
fn validate_sum(o: &Offer, bytes: &[u8]) -> ResultU<()> {
    let mut sha = Sha256::new();
    sha.update(bytes);
    if bytes.len() as u64 != o.sums.size || !hex(sha).eq_ignore_ascii_case(digest(&o.sums)?) {
        return Err("checksum");
    }
    let lines = std::str::from_utf8(bytes).map_err(|_| "checksum")?;
    let mut file = lines
        .lines()
        .filter_map(|s| s.split_once("  "))
        .filter(|(_, name)| *name == o.setup.name);
    let (value, _) = file.next().ok_or("checksum")?;
    if file.next().is_some() || !value.eq_ignore_ascii_case(digest(&o.setup)?) {
        return Err("checksum");
    }
    Ok(())
}

#[tauri::command]
pub fn threads_profile(window: WebviewWindow) -> ResultU<()> {
    main_only(&window)?;
    open_site("https://www.threads.com/@shalfey_predskazatel")
}

fn application_root() -> ResultU<PathBuf> {
    let exe = env::current_exe().map_err(|_| "layout")?;
    exe.parent().map(Path::to_owned).ok_or("layout")
}
fn kind(root: &Path) -> ResultU<bool> {
    let name = format!("{}.exe", product().replace('-', " "));
    let installed = root.join("Uninstall.exe").is_file();
    let portable = root.join("RTX-Portable.json").is_file();
    if installed == portable || !root.join(name).is_file() {
        return Err("layout");
    }
    Ok(portable)
}
fn folder() -> ResultU<PathBuf> {
    let path = PathBuf::from(env::var_os("LOCALAPPDATA").ok_or("disk")?)
        .join(product())
        .join("Updates");
    fs::create_dir_all(&path).map_err(|_| "disk")?;
    for p in path.ancestors().take(2) {
        if p.symlink_metadata().map_err(|_| "disk")?.file_attributes() & 1024 != 0 {
            return Err("disk");
        }
    }
    Ok(path)
}
fn clean_cache(folder: &Path, now: SystemTime) {
    // Only delete our own completed earlier versions or abandoned transfers.
    let Ok(items) = fs::read_dir(folder) else {
        return;
    };
    for item in items.flatten() {
        let name = item.file_name();
        let Some(file) = name.to_str() else { continue };
        let Some(part) = file
            .strip_prefix("rtx-")
            .and_then(|v| v.strip_suffix("-setup.exe"))
        else {
            continue;
        };
        let mut pieces = part.split('_');
        let Some(v) = pieces.next().and_then(|s| Version::parse(s).ok()) else {
            continue;
        };
        if pieces.next().and_then(|s| s.parse::<u32>().ok()).is_none()
            || pieces.next().and_then(|s| s.parse::<u128>().ok()).is_none()
            || pieces.next().is_some()
        {
            continue;
        }
        let Ok(meta) = item.path().symlink_metadata() else {
            continue;
        };
        if !meta.is_file() || meta.file_attributes() & 1024 != 0 {
            continue;
        }
        let age = meta
            .modified()
            .ok()
            .and_then(|m| now.duration_since(m).ok())
            .unwrap_or_default();
        if v <= Version::parse(VERSION).unwrap() || age > Duration::from_secs(86400) {
            let _ = fs::remove_file(item.path());
        }
    }
}
pub fn cleanup_on_launch() {
    std::thread::spawn(|| {
        // The installer can still be releasing its executable when the new UI starts.
        for delay in [4, 20] {
            std::thread::sleep(Duration::from_secs(delay));
            if let Ok(dir) = folder() {
                clean_cache(&dir, SystemTime::now())
            }
        }
    });
}
struct Staged {
    path: PathBuf,
    handed_off: bool,
}
impl Drop for Staged {
    fn drop(&mut self) {
        if !self.handed_off {
            let _ = fs::remove_file(&self.path);
        }
    }
}
struct FileState {
    offer: Option<Offer>,
    ready: Option<Staged>,
}
static JOB: Mutex<FileState> = Mutex::new(FileState {
    offer: None,
    ready: None,
});
static STOP: AtomicBool = AtomicBool::new(false);
fn cancelled() -> ResultU<()> {
    if STOP.load(Ordering::Acquire) {
        Err("cancelled")
    } else {
        Ok(())
    }
}
pub fn on_exit() {
    STOP.store(true, Ordering::Release);
    if let Ok(mut state) = JOB.try_lock() {
        state.ready.take();
    }
}
fn available(dir: &Path) -> ResultU<u64> {
    let mut bytes = 0;
    unsafe {
        GetDiskFreeSpaceExW(
            &HSTRING::from(dir.as_os_str()),
            Some(&mut bytes),
            None,
            None,
        )
    }
    .map_err(|_| "disk")?;
    Ok(bytes)
}
fn transfer(offer: &Offer, mut notify: impl FnMut(u64)) -> ResultU<Staged> {
    let dir = folder()?;
    let root = application_root()?;
    kind(&root)?;
    if available(&dir)? < offer.setup.size + 64 * 1024 * 1024 {
        return Err("space");
    }
    let sums = small(offer.sums.browser_download_url.clone(), 16 * 1024)?;
    validate_sum(offer, &sums)?;
    cancelled()?;
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| "disk")?
        .as_nanos();
    let path = dir.join(format!(
        "rtx-{}_{}_{}-setup.exe",
        offer.version,
        std::process::id(),
        stamp
    ));
    let mut output_handle = OpenOptions::new()
        .write(true)
        .create_new(true)
        .share_mode(0)
        .open(&path)
        .map_err(|_| "disk")?;
    let staged = Staged {
        path,
        handed_off: false,
    };
    let mut hash = Sha256::new();
    let mut n = 0u64;
    let mut last = Instant::now();
    // Close the write handle before any error causes the staged file to be removed.
    let result = receive(
        offer.setup.browser_download_url.clone(),
        offer.setup.size,
        |buf| {
            cancelled()?;
            output_handle.write_all(buf).map_err(|_| "disk")?;
            hash.update(buf);
            n += buf.len() as u64;
            if last.elapsed() >= Duration::from_millis(150) || n == offer.setup.size {
                notify(n);
                last = Instant::now()
            }
            Ok(())
        },
    );
    let flush = output_handle.sync_all();
    drop(output_handle);
    if result? != offer.setup.size || !hex(hash).eq_ignore_ascii_case(digest(&offer.setup)?) {
        return Err("checksum");
    }
    flush.map_err(|_| "disk")?;
    cancelled()?;
    Ok(staged)
}
// Recheck the file with writes and deletions locked right through CreateProcess.
fn locked_setup(path: &Path, offer: &Offer) -> ResultU<File> {
    let asset = &offer.setup;
    let mut file = OpenOptions::new()
        .read(true)
        .share_mode(1)
        .open(path)
        .map_err(|_| "disk")?;
    if file.metadata().map_err(|_| "disk")?.len() != asset.size {
        return Err("checksum");
    }
    let mut hash = Sha256::new();
    let mut buf = vec![0u8; 1024 * 1024];
    loop {
        let n = file.read(&mut buf).map_err(|_| "disk")?;
        if n == 0 {
            break;
        }
        hash.update(&buf[..n])
    }
    if !hex(hash).eq_ignore_ascii_case(digest(asset)?) {
        return Err("checksum");
    }
    // Only the project's own installer format for the advertised app/version.
    let mut tail = [0u8; 44];
    file.seek(SeekFrom::End(-44)).map_err(|_| "invalid")?;
    file.read_exact(&mut tail).map_err(|_| "invalid")?;
    let length = u32::from_le_bytes(tail[32..36].try_into().unwrap()) as usize;
    if &tail[36..] != b"RTXPKG10" || !(1..=4 * 1024 * 1024).contains(&length) {
        return Err("invalid");
    }
    file.seek(SeekFrom::End(-44 - length as i64))
        .map_err(|_| "invalid")?;
    let mut bytes = vec![0u8; length];
    file.read_exact(&mut bytes).map_err(|_| "invalid")?;
    if Sha256::digest(&bytes)[..] != tail[..32] {
        return Err("invalid");
    }
    let manifest: serde_json::Value = serde_json::from_slice(&bytes).map_err(|_| "invalid")?;
    if manifest["app"] != product().replace('-', " ")
        || manifest["version"] != offer.version
        || manifest["remove"] != false
    {
        return Err("invalid");
    }
    Ok(file)
}

#[tauri::command]
pub async fn release_check(window: WebviewWindow) -> Result<Info, String> {
    main_only(&window)?;
    tauri::async_runtime::spawn_blocking(move || -> ResultU<_> {
        let mut job = JOB.try_lock().map_err(|_| "busy")?;
        if job.ready.is_some() {
            return Err("ready");
        }
        job.offer = None;
        let (latest, offer) = inspect(&small(feed(), 1024 * 1024)?, VERSION)?;
        let bytes = offer.as_ref().map_or(0, |o| o.setup.size);
        let mode = kind(&application_root()?);
        job.offer = offer;
        Ok(Info {
            current: VERSION,
            latest,
            bytes,
            portable: mode == Ok(true),
            supported: mode.is_ok(),
        })
    })
    .await
    .map_err(|_| "network")?
    .map_err(String::from)
}
#[tauri::command]
pub fn release_cancel(window: WebviewWindow) -> ResultU<()> {
    main_only(&window)?;
    STOP.store(true, Ordering::Release);
    if let Ok(mut slot) = JOB.try_lock() {
        slot.ready.take();
    }
    Ok(())
}
#[tauri::command]
pub async fn release_download(window: WebviewWindow) -> Result<(), String> {
    main_only(&window)?;
    tauri::async_runtime::spawn_blocking(move || -> ResultU<_> {
        let mut job = JOB.try_lock().map_err(|_| "busy")?;
        if job.ready.is_some() {
            return Ok(());
        }
        let offer = job.offer.as_ref().ok_or("missing")?;
        STOP.store(false, Ordering::Release);
        let staged = transfer(offer, |count| {
            let _ = window.emit("release-progress", count);
        })?;
        job.ready = Some(staged);
        Ok(())
    })
    .await
    .map_err(|_| "network")?
    .map_err(String::from)
}
#[tauri::command]
pub async fn release_apply(window: WebviewWindow, english: bool) -> Result<(), String> {
    main_only(&window)?;
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || -> ResultU<_> {
        let mut job = JOB.try_lock().map_err(|_| "busy")?;
        crate::update_guard(&app)?;
        let root = application_root()?;
        let portable = kind(&root)?;
        let setup = job.ready.as_ref().ok_or("missing")?;
        let info = job.offer.as_ref().ok_or("missing")?;
        let _lock = locked_setup(&setup.path, info)?;
        cancelled()?;
        crate::update_guard(&app)?;
        Command::new(&setup.path)
            .arg("--update-from")
            .arg(std::process::id().to_string())
            .arg(&root)
            .arg(if portable { "portable" } else { "installed" })
            .arg(if english { "en" } else { "ru" })
            .current_dir(setup.path.parent().ok_or("disk")?)
            .env_remove("WEBVIEW2_BROWSER_EXECUTABLE_FOLDER")
            .env_remove("WEBVIEW2_USER_DATA_FOLDER")
            .spawn()
            .map_err(|_| "launch")?;
        job.ready.as_mut().unwrap().handed_off = true;
        drop(job);
        crate::exit_for_update(app);
        Ok(())
    })
    .await
    .map_err(|_| "launch")?
    .map_err(String::from)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{Value, json};

    fn sample(tag: &str) -> Value {
        let version = &tag[1..];
        let asset = |name: &str| {
            json!({
                "name":name, "state":"uploaded","size":10000,
                "browser_download_url":format!("{}/releases/download/{tag}/{name}",page()),
                "digest":format!("sha256:{}","1".repeat(64))
            })
        };
        json!({"tag_name":tag,"prerelease":false,"draft":false,
          "html_url":format!("{}/releases/tag/{tag}",page()),
          "assets":[asset(&format!("{}-{version}-Setup-win-x64.exe",product())),asset("SHA256SUMS.txt")]})
    }
    fn offer(data: Value) -> ResultU<Option<Offer>> {
        inspect(&serde_json::to_vec(&data).unwrap(), "0.10.0").map(|v| v.1)
    }
    #[test]
    fn stable_upgrade_only() {
        assert!(offer(sample("v0.9.9")).unwrap().is_none());
        assert!(offer(sample("v0.10.0")).unwrap().is_none());
        assert!(offer(sample("v0.11.0")).unwrap().is_some());
        assert!(offer(sample("v0.10.1-rc.2")).is_err());
        let mut r = sample("v1.0.0");
        r["draft"] = json!(true);
        assert!(offer(r.clone()).is_err());
        r["draft"] = json!(false);
        r["prerelease"] = json!(true);
        assert!(offer(r).is_err());
    }
    #[test]
    fn rejects_other_products_ambiguous_or_incomplete_uploads() {
        for (field, val) in [
            ("name", json!("different.exe")),
            ("state", json!("starter")),
            ("size", json!(0)),
            ("size", json!(4_000_000_000u64)),
            ("digest", json!(null)),
            ("digest", json!("sha256:not-a-hash")),
            (
                "browser_download_url",
                json!("https://example.org/setup.exe"),
            ),
        ] {
            let mut r = sample("v0.10.1");
            r["assets"][0][field] = val;
            assert!(offer(r).is_err(), "{field}");
        }
        let mut r = sample("v0.11.0");
        let extra = r["assets"][0].clone();
        r["assets"].as_array_mut().unwrap().push(extra);
        assert!(offer(r).is_err());
    }
    #[test]
    fn redirects_stay_on_github_over_https() {
        assert!(authorized_url(&feed()).is_ok());
        assert!(
            authorized_url("https://release-assets.githubusercontent.com/download?sig=x").is_ok()
        );
        for url in [
            "http://github.com/x",
            "https://github.com:8000/x",
            "https://guest@github.com",
            "https://github.com.example.com/x",
            "file:///tmp/download",
            "https://example.org/",
        ] {
            assert!(authorized_url(url).is_err());
        }
    }
    fn checksum(data: &[u8]) -> String {
        let mut h = Sha256::new();
        h.update(data);
        format!("sha256:{}", hex(h))
    }
    #[test]
    fn checksum_list_is_bound_to_the_actual_file() {
        let mut o = offer(sample("v0.10.1")).unwrap().unwrap();
        let correct = format!("{}  {}\r\n", "1".repeat(64), o.setup.name);
        for (i, s) in [
            correct.clone(),
            correct.repeat(2),
            correct.replace(".exe", ".zip"),
            correct.replace('1', "2"),
        ]
        .into_iter()
        .enumerate()
        {
            o.sums.size = s.len() as u64;
            o.sums.digest = Some(checksum(s.as_bytes()));
            assert_eq!(validate_sum(&o, s.as_bytes()).is_ok(), i == 0);
        }
        assert!(validate_sum(&o, correct.as_bytes()).is_err());
    }
    #[test]
    fn validates_local_setup_when_provided() {
        let Some(dir) = env::var_os("RTX_TEST_PACKAGES") else {
            return;
        };
        let base = PathBuf::from(dir);
        let mut o = offer(sample("v0.10.1")).unwrap().unwrap();
        o.version = VERSION.into();
        let name = format!("{}-{VERSION}-Setup-win-x64.exe", product());
        let path = base.join(&name);
        o.setup.size = path.metadata().unwrap().len();
        let sums = fs::read_to_string(base.join(product()).join("SHA256SUMS.txt")).unwrap();
        let hash = sums
            .lines()
            .find(|line| line.ends_with(&name))
            .unwrap()
            .split_whitespace()
            .next()
            .unwrap();
        o.setup.digest = Some(format!("sha256:{hash}"));
        drop(locked_setup(&path, &o).unwrap());
    }
    #[test]
    fn stale_cache_cleanup_is_scoped() {
        let folder = env::temp_dir().join(format!(
            "rtx-clean-test-{}-{}",
            product(),
            std::process::id()
        ));
        fs::create_dir(&folder).unwrap();
        let items = [
            "rtx-0.1.0_2_10-setup.exe",
            "rtx-9.0.0_4_82-setup.exe",
            "other.exe",
            "rtx-setup.exe",
        ];
        for file in items {
            fs::write(folder.join(file), "test").unwrap();
        }
        clean_cache(&folder, SystemTime::now());
        assert!(!folder.join(items[0]).exists());
        for file in &items[1..] {
            assert!(folder.join(file).is_file());
            fs::remove_file(folder.join(file)).unwrap();
        }
        fs::remove_dir(folder).unwrap();
    }
    #[test]
    #[ignore = "explicit network smoke test"]
    fn public_github_transport() {
        let data = small(
            "https://api.github.com/repos/cli/cli/releases/latest".to_string(),
            1024 * 1024,
        )
        .unwrap();
        let rel: Release = serde_json::from_slice(&data).unwrap();
        let sums = rel
            .assets
            .into_iter()
            .find(|a| a.name.ends_with("checksums.txt"))
            .unwrap();
        let bytes = small(sums.browser_download_url.clone(), 256 * 1024).unwrap();
        assert_eq!(checksum(&bytes), sums.digest.unwrap());
    }
    #[test]
    #[ignore = "run after publication against public releases"]
    fn verify_published_update() {
        let data = small(feed(), 1024 * 1024).unwrap();
        assert!(inspect(&data, VERSION).unwrap().1.is_none());
        let o = inspect(&data, "0.0.1").unwrap().1.unwrap();
        validate_sum(
            &o,
            &small(o.sums.browser_download_url.clone(), 16 * 1024).unwrap(),
        )
        .unwrap();
        assert_eq!(o.version, VERSION);
    }
}
