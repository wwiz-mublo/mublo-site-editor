//! 앱 업데이트. GitHub 최신 릴리즈를 확인하고 설치 파일을 다운로드 폴더에 받아 두기까지만 한다. 실행은 사용자가 한다.

use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};
use std::time::Duration;

use reqwest::{Client, StatusCode};
use semver::Version;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::Notify;

use crate::error::{AppError, AppResult};
use crate::signing::hex;

const LATEST: &str = "https://api.github.com/repos/wwiz-mublo/mublo-site-editor/releases/latest";

pub struct Updates {
    http: Client,
    /// 확인할 때 찾은 새 버전. 화면에 보여 준 그 파일을 받는다.
    found: Mutex<Option<Found>>,
    saved: Mutex<Option<PathBuf>>,
    cancel: Notify,
}

#[derive(Clone)]
struct Found {
    name: String,
    url: String,
    sha256: String,
}

#[derive(Serialize)]
pub struct Available {
    version: String,
    notes: String,
}

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    body: Option<String>,
    assets: Vec<Asset>,
}

#[derive(Deserialize)]
struct Asset {
    name: String,
    browser_download_url: String,
    digest: Option<String>,
}

impl Updates {
    pub fn new() -> reqwest::Result<Self> {
        // 설치 파일은 GitHub 이 다른 주소로 넘겨 주므로 사이트용 클라이언트와 달리 이동을 따라간다. 커서 전체 시간은 제한하지 않는다.
        let http = Client::builder()
            .user_agent("MUBLO-Site-Editor")
            .https_only(!cfg!(debug_assertions))
            .connect_timeout(Duration::from_secs(10))
            .read_timeout(Duration::from_secs(30))
            .build()?;
        Ok(Self { http, found: Mutex::default(), saved: Mutex::default(), cancel: Notify::new() })
    }
}

/// 새 버전이 없으면 null.
#[tauri::command]
pub async fn check_update(app: AppHandle, updates: State<'_, Updates>) -> AppResult<Option<Available>> {
    // 시험할 때만 다른 주소를 본다.
    let latest = std::env::var("MUBLO_UPDATE_URL").ok().filter(|_| cfg!(debug_assertions));
    let result = find(&updates.http, latest.as_deref().unwrap_or(LATEST), &app.package_info().version).await?;
    let (available, found) = result.unzip();
    *updates.found.lock().unwrap_or_else(PoisonError::into_inner) = found;
    Ok(available)
}

/// 확인한 버전의 설치 파일을 받는다. 받은 정도를 `update-progress` 로 알린다.
#[tauri::command]
pub async fn download_update(app: AppHandle, updates: State<'_, Updates>) -> AppResult<()> {
    let found = updates.found.lock().unwrap_or_else(PoisonError::into_inner).clone();
    let found = found.ok_or_else(|| failed("업데이트를 다시 확인해 주세요."))?;
    let folder = app.path().download_dir().map_err(failed)?;
    let mut shown = 0;
    let progress = |percent| {
        if percent != shown {
            shown = percent;
            let _ = app.emit_to("main", "update-progress", percent);
        }
    };
    let part = folder.join(format!("{}.part", found.name));
    let result = tokio::select! {
        result = download(&updates.http, &found, &folder, &part, progress) => result,
        () = updates.cancel.notified() => Err(AppError::new("UPDATE_CANCELLED", "다운로드를 취소했습니다.")),
    };
    if result.is_err() {
        let _ = fs::remove_file(&part);
    }
    *updates.saved.lock().unwrap_or_else(PoisonError::into_inner) = Some(result?);
    Ok(())
}

#[tauri::command]
pub fn cancel_update(updates: State<'_, Updates>) {
    updates.cancel.notify_waiters();
}

/// 받은 파일을 탐색기에서 골라 보여 준다.
#[tauri::command]
pub fn show_update(updates: State<'_, Updates>) -> AppResult<()> {
    use std::os::windows::process::CommandExt;
    let saved = updates.saved.lock().unwrap_or_else(PoisonError::into_inner).clone();
    let saved = saved.filter(|file| file.exists()).ok_or_else(|| failed("받은 파일이 없습니다. 다시 받아 주세요."))?;
    std::process::Command::new("explorer").raw_arg(format!("/select,\"{}\"", saved.display())).spawn().map_err(failed)?;
    Ok(())
}

async fn find(http: &Client, latest: &str, current: &Version) -> AppResult<Option<(Available, Found)>> {
    let response = http.get(latest).header("Accept", "application/vnd.github+json").send().await.map_err(failed)?;
    // 아직 공개한 릴리즈가 없다.
    if response.status() == StatusCode::NOT_FOUND {
        return Ok(None);
    }
    let body = response.error_for_status().map_err(failed)?.bytes().await.map_err(failed)?;
    let release: Release = serde_json::from_slice(&body).map_err(failed)?;
    let version = Version::parse(release.tag_name.trim_start_matches('v')).map_err(failed)?;
    if version <= *current {
        return Ok(None);
    }
    let name = format!("MUBLO-Site-Editor_{version}_x64-setup.exe");
    let found = release.assets.into_iter().find(|asset| asset.name == name).and_then(|asset| {
        let sha256 = asset.digest?.strip_prefix("sha256:")?.to_ascii_lowercase();
        Some(Found { name, url: asset.browser_download_url, sha256 })
    });
    let found = found.ok_or_else(|| failed("업데이트 설치 파일이 아직 준비되지 않았습니다."))?;
    Ok(Some((Available { version: version.to_string(), notes: release.body.unwrap_or_default() }, found)))
}

/// `part` 에 받아 확인값이 맞을 때만 제 이름으로 바꾼다. 실패하면 `part` 는 부른 쪽이 지운다.
async fn download(http: &Client, found: &Found, folder: &Path, part: &Path, mut progress: impl FnMut(u64)) -> AppResult<PathBuf> {
    let mut response = http.get(&found.url).send().await.and_then(|r| r.error_for_status()).map_err(failed)?;
    let total = response.content_length().unwrap_or(0);
    let mut file = File::create(part).map_err(failed)?;
    let (mut hash, mut done) = (Sha256::new(), 0);
    while let Some(chunk) = response.chunk().await.map_err(failed)? {
        file.write_all(&chunk).map_err(failed)?;
        hash.update(&chunk);
        done += chunk.len() as u64;
        progress((done * 100).checked_div(total).unwrap_or(0));
    }
    drop(file);
    if hex(&hash.finalize()) != found.sha256 {
        return Err(AppError::new("UPDATE_UNTRUSTED", "받은 파일이 GitHub에 올라온 파일과 달라 지웠습니다. 다시 받아 주세요."));
    }
    // 브라우저로 받은 파일처럼 인터넷에서 온 것으로 표시해 Windows 의 검사를 그대로 거치게 한다. NTFS 가 아니면 표시할 수 없다.
    let _ = fs::write(format!("{}:Zone.Identifier", part.display()), "[ZoneTransfer]\r\nZoneId=3\r\n");
    let saved = folder.join(&found.name);
    fs::rename(part, &saved).map_err(failed)?;
    Ok(saved)
}

fn failed(reason: impl std::fmt::Display) -> AppError {
    AppError::new("UPDATE_FAILED", format!("업데이트를 확인하거나 받지 못했습니다. ({reason})"))
}

#[cfg(test)]
mod tests {
    use serde_json::json;
    use wiremock::matchers::path;
    use wiremock::{Mock, MockServer, ResponseTemplate};

    use super::*;

    const NAME: &str = "MUBLO-Site-Editor_0.2.0_x64-setup.exe";

    async fn latest(tag: &str, digest: Option<String>) -> MockServer {
        let server = MockServer::start().await;
        let asset = json!({"name": NAME, "browser_download_url": format!("{}/file", server.uri()), "digest": digest});
        let release = json!({"tag_name": tag, "body": "고친 것", "assets": [{"name": "SHA256SUMS.txt", "browser_download_url": "x", "digest": null}, asset]});
        Mock::given(path("/latest")).respond_with(ResponseTemplate::new(200).set_body_json(release)).mount(&server).await;
        Mock::given(path("/file")).respond_with(ResponseTemplate::new(302).insert_header("Location", "/moved")).mount(&server).await;
        Mock::given(path("/moved")).respond_with(ResponseTemplate::new(200).set_body_bytes("installer")).mount(&server).await;
        server
    }

    async fn check(server: &MockServer) -> AppResult<Option<(Available, Found)>> {
        find(&Updates::new().unwrap().http, &format!("{}/latest", server.uri()), &Version::new(0, 1, 0)).await
    }

    #[tokio::test]
    async fn finds_only_a_higher_version() {
        let digest = Some(format!("sha256:{}", "0".repeat(64)));
        assert_eq!(check(&latest("v0.2.0", digest.clone()).await).await.unwrap().unwrap().0.version, "0.2.0");
        assert!(check(&latest("v0.1.0", digest.clone()).await).await.unwrap().is_none());
        assert!(check(&latest("v0.0.9", digest).await).await.unwrap().is_none());
        assert!(check(&MockServer::start().await).await.unwrap().is_none());
        assert_eq!(check(&latest("v0.2.0", None).await).await.err().unwrap().code, "UPDATE_FAILED");
    }

    #[tokio::test]
    async fn keeps_only_a_matching_file() {
        let folder = std::env::temp_dir().join(format!("mublo-update-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&folder).unwrap();
        let part = folder.join("x.part");
        let http = Updates::new().unwrap().http;

        let server = latest("v0.2.0", Some(format!("sha256:{}", "0".repeat(64)))).await;
        let found = check(&server).await.unwrap().unwrap().1;
        assert_eq!(download(&http, &found, &folder, &part, |_| {}).await.unwrap_err().code, "UPDATE_UNTRUSTED");
        assert!(!folder.join(NAME).exists());

        let server = latest("v0.2.0", Some(format!("sha256:{}", hex(&Sha256::digest("installer"))))).await;
        let found = check(&server).await.unwrap().unwrap().1;
        let mut last = 0;
        let saved = download(&http, &found, &folder, &part, |percent| last = percent).await.unwrap();
        assert_eq!((fs::read(&saved).unwrap(), last, part.exists()), (b"installer".to_vec(), 100, false));
        assert!(fs::read_to_string(format!("{}:Zone.Identifier", saved.display())).unwrap().contains("ZoneId=3"));
        fs::remove_dir_all(&folder).unwrap();
    }
}
