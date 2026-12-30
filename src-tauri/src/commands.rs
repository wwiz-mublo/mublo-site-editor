//! 화면이 부르는 명령. 비밀값은 `connect_site` 로 들어오기만 하고 어떤 명령도 돌려주지 않는다.

use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, PoisonError};

use reqwest::{Client, Method};
use serde::Serialize;
use serde_json::{Value, json};
use tauri::ipc::{InvokeBody, Request};
use tauri::{AppHandle, State};
use url::Url;
use uuid::Uuid;

use crate::ai::Ai;
use crate::chatgpt::Account;
use crate::error::{AppError, AppResult};
use crate::secrets::{self, Credential};
use crate::site_api::{Connection, SiteApi, http_client};
use crate::site_url;
use crate::site_view::{Changed, Placement, Shot, SiteView};
use crate::store::{Site, Store};

pub struct AppState {
    store: Mutex<Store>,
    http: Client,
    view: SiteView,
    ai: Ai,
}

impl AppState {
    /// `data` 는 이 PC 의 앱 자료 폴더, `codex` 는 앱에 담은 Codex 실행 파일.
    pub fn new(data: &Path, codex: PathBuf) -> Result<Self, Box<dyn std::error::Error>> {
        let http = http_client()?;
        let ai = Ai::new(http.clone(), codex, data.join("codex"));
        Ok(Self { store: Mutex::new(Store::open(&data.join("app.db"))?), http, view: SiteView::default(), ai })
    }

    fn store(&self) -> MutexGuard<'_, Store> {
        self.store.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn url(&self, id: &str) -> AppResult<Url> {
        let site = self.store().site(id)?;
        Url::parse(&site.origin).map_err(|_| AppError::new("SITE_URL_INVALID", "저장된 사이트 주소가 올바르지 않습니다."))
    }

    fn api(&self, id: &str) -> AppResult<SiteApi<'_>> {
        Ok(SiteApi { http: &self.http, site: self.url(id)?, credential: secrets::load(id)? })
    }
}

#[derive(Serialize)]
pub struct ConnectedSite {
    site: Site,
    connection: Connection,
}

#[tauri::command]
pub fn list_sites(state: State<'_, AppState>) -> AppResult<Vec<Site>> {
    state.store().sites()
}

#[tauri::command]
pub fn reorder_sites(state: State<'_, AppState>, ids: Vec<String>) -> AppResult<()> {
    state.store().reorder(&ids)
}

/// 실제로 연결되는 것을 확인한 뒤에만 저장한다. 이미 있는 사이트면 접속 정보를 바꾼다.
#[tauri::command]
pub async fn connect_site(state: State<'_, AppState>, url: String, client_id: String, secret: String) -> AppResult<ConnectedSite> {
    let url = site_url::normalize(&url)?;
    let credential = Credential { client_id: client_id.trim().into(), secret: secret.trim().into() };
    // 헤더에 넣을 수 없는 문자가 오면 연결 실패로 잘못 안내하게 된다.
    if credential.secret.is_empty()
        || credential.client_id.is_empty()
        || !credential.client_id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    {
        return Err(AppError::new("CREDENTIAL_INVALID", "클라이언트 ID와 비밀값을 확인해 주세요."));
    }
    let origin = site_url::origin(&url);
    let api = SiteApi { http: &state.http, site: url, credential };
    let connection = api.connection().await?;

    let store = state.store();
    let id = store.id_of(&origin)?.unwrap_or_else(|| Uuid::new_v4().to_string());
    let site = Site { id, origin };
    secrets::save(&site.id, &api.credential)?;
    store.add(&site)?;
    Ok(ConnectedSite { site, connection })
}

#[tauri::command]
pub async fn check_site(state: State<'_, AppState>, id: String) -> AppResult<Connection> {
    state.api(&id)?.connection().await
}

/// 이 PC 에서만 지운다. 사이트에 등록된 앱은 사이트 관리자에서 끊는다.
#[tauri::command]
pub fn remove_site(app: AppHandle, state: State<'_, AppState>, id: String) -> AppResult<()> {
    let site = state.store().site(&id)?;
    state.view.close(&app, &site.origin)?;
    secrets::delete(&id)?;
    state.store().remove(&id)
}

#[tauri::command]
pub async fn read_snapshot(state: State<'_, AppState>, id: String) -> AppResult<Value> {
    state.api(&id)?.call(Method::GET, "snapshot", None).await
}

#[tauri::command]
pub async fn list_change_sets(state: State<'_, AppState>, id: String) -> AppResult<Value> {
    state.api(&id)?.call(Method::GET, "change-sets?limit=100", None).await
}

#[tauri::command]
pub async fn read_change_set(state: State<'_, AppState>, id: String, change_set_id: Uuid) -> AppResult<Value> {
    state.api(&id)?.call(Method::GET, &format!("change-sets/{change_set_id}"), None).await
}

/// 그림을 사이트의 이미지 자료에 올린다. 본문이 그림 파일 그대로라, 사이트와 (URL 인코딩한) 이름은 헤더로 받는다.
#[tauri::command]
pub async fn upload_asset(state: State<'_, AppState>, request: Request<'_>) -> AppResult<Value> {
    let header = |name| request.headers().get(name).and_then(|v| v.to_str().ok()).unwrap_or_default();
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err(AppError::new("IMAGE_INVALID", "그림을 읽지 못했습니다."));
    };
    state.api(header("x-site"))?.upload(header("x-name"), bytes.clone()).await
}

/// 변경안을 보내 묶음을 만든다. 사이트는 아직 바뀌지 않는다.
#[tauri::command]
pub async fn validate_plan(state: State<'_, AppState>, id: String, summary: String, revision: i64, operations: Value) -> AppResult<Value> {
    let plan = json!({"schema_version": 1, "summary": summary, "observed_site_revision": revision, "operations": operations});
    state.api(&id)?.call(Method::POST, "plans/validate", Some(&plan)).await
}

#[tauri::command]
pub async fn preview_change_set(state: State<'_, AppState>, id: String, change_set_id: Uuid) -> AppResult<Value> {
    state.api(&id)?.call(Method::POST, &format!("change-sets/{change_set_id}/preview"), None).await
}

#[tauri::command]
pub async fn apply_change_set(state: State<'_, AppState>, id: String, change_set_id: Uuid) -> AppResult<Value> {
    state.api(&id)?.call(Method::POST, &format!("change-sets/{change_set_id}/apply"), None).await
}

#[tauri::command]
pub async fn restore_change_set(state: State<'_, AppState>, id: String, change_set_id: Uuid) -> AppResult<Value> {
    state.api(&id)?.call(Method::POST, &format!("change-sets/{change_set_id}/restore"), None).await
}

// 웹뷰를 다루는 명령은 async 여야 한다. 동기 명령은 메인 스레드에서 돌아 웹뷰를 만들 때 멈춘다.

#[tauri::command]
pub async fn open_site_view(app: AppHandle, state: State<'_, AppState>, id: String, path: String, preview_url: Option<String>) -> AppResult<()> {
    state.view.open(&app, &state.url(&id)?, &path, preview_url.as_deref())
}

#[tauri::command]
pub async fn place_site_view(app: AppHandle, state: State<'_, AppState>, placement: Option<Placement>) -> AppResult<()> {
    state.view.place(&app, placement)
}

#[tauri::command]
pub async fn mark_site_view(app: AppHandle, state: State<'_, AppState>, picking: bool, row_id: Option<i64>) -> AppResult<()> {
    state.view.mark(&app, picking, row_id)
}

#[tauri::command]
pub async fn reload_site_view(app: AppHandle, state: State<'_, AppState>) -> AppResult<()> {
    state.view.reload(&app)
}

#[tauri::command]
pub async fn capture_site_view(app: AppHandle, state: State<'_, AppState>, changed: Option<Changed>) -> AppResult<Shot> {
    state.view.capture(&app, changed).await
}

#[tauri::command]
pub async fn ai_account(state: State<'_, AppState>) -> AppResult<Account> {
    state.ai.account().await
}

#[tauri::command]
pub async fn ai_login(state: State<'_, AppState>, other: bool) -> AppResult<Account> {
    state.ai.login(other, |url| open::that_detached(url)).await
}

/// OpenAI 에서도 해제한 것을 확인했으면 true.
#[tauri::command]
pub async fn ai_logout(state: State<'_, AppState>) -> AppResult<bool> {
    state.ai.logout().await
}

#[tauri::command]
pub async fn ai_ask(state: State<'_, AppState>, system: String, user: String, images: Vec<String>, schema: Value) -> AppResult<String> {
    state.ai.ask(&system, &user, &images, &schema).await
}

#[tauri::command]
pub fn ai_cancel(state: State<'_, AppState>) {
    state.ai.cancel();
}

/// 사용량을 보고 앱별 한도를 정하는 ChatGPT 화면을 브라우저로 연다.
#[tauri::command]
pub fn ai_usage() -> AppResult<()> {
    open::that_detached("https://chatgpt.com/settings/usage").map_err(|_| AppError::new("BROWSER_FAILED", "브라우저를 열지 못했습니다."))
}
