//! 실제 사이트를 보여 주는 화면. 앱 창 안에 따로 띄운 웹뷰라서 사이트의 쿠키가 브라우저에서처럼 동작한다.
//!
//! 사이트 페이지는 앱 명령을 부를 수 없다(capabilities 는 main 웹뷰에만 준다).
//! 블록을 눌렀다는 것만 `mublo-editor://block/{행 ID}` 로 이동하려는 시도로 알려 오고, 실제 이동은 막는다.

use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tauri::webview::{NewWindowResponse, PageLoadEvent, WebviewBuilder};
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Rect, Webview, WebviewUrl};
use tokio::sync::oneshot;
use url::Url;
use webview2_com::{CallDevToolsProtocolMethodCompletedHandler, CoTaskMemPWSTR};
use windows::Win32::Foundation::{HWND, RECT};
use windows::Win32::Graphics::Gdi::{CreateRoundRectRgn, SetWindowRgn};
use windows::Win32::UI::WindowsAndMessaging::GetClientRect;

use crate::error::{AppError, AppResult};

const LABEL: &str = "site";
const PREVIEW_QUERY: &str = "_mublo_site_preview";

#[derive(Default)]
pub struct SiteView {
    /// 지금 떠 있는 웹뷰의 사이트. 웹뷰를 만드는 동안 잠가 두 개가 생기지 않게 한다.
    origin: Mutex<Option<String>>,
    /// 다음 로딩이 끝나면 이어서 열 주소
    next: Arc<Mutex<Option<Url>>>,
}

/// 앱 화면에서 사이트가 놓일 자리(CSS 픽셀)와 배율.
#[derive(Deserialize, Clone, Copy)]
pub struct Placement {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    zoom: f64,
    /// 모서리를 둥글게 자를 반지름
    radius: f64,
}

/// 바뀐 블록을 찾는 데 쓰는 행 ID. `known` 은 변경 전에 있던 행으로, 여기 없는 행은 새 블록이다.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Changed {
    touched: Vec<i64>,
    known: Vec<i64>,
    /// 바꾼 헤더·푸터(`header`, `footer`)
    frames: Vec<String>,
    /// 라이트와 다크 모습을 모두 찍을지
    both_themes: bool,
}

/// 찍은 사이트 화면
#[derive(Serialize)]
pub struct Shot {
    /// data URL(JPEG)
    images: Vec<String>,
    /// 그림마다 다크 모습인지
    dark: Vec<bool>,
    /// 사이트가 느끼는 화면 너비(CSS 픽셀)
    width: i64,
}

const MAX_SHOTS: usize = 4;
const SHOT_LIMIT: Duration = Duration::from_secs(10);

#[derive(Serialize, Clone)]
#[serde(tag = "type", rename_all = "snake_case")]
enum ViewEvent {
    Loading,
    Loaded { path: String },
    BlockPicked { row_id: i64 },
}

impl SiteView {
    /// `path` 를 연다. `preview` 가 있으면 그 주소로 미리보기를 켜고, 없으면 미리보기를 끈다.
    pub fn open(&self, app: &AppHandle, site: &Url, path: &str, preview: Option<&str>) -> AppResult<()> {
        let target = same_site(site, path)?;
        let (first, next) = match preview {
            // 프로토콜이 준 주소를 먼저 열어야 쿠키가 생겨 다른 화면도 미리보기로 보인다.
            Some(url) => (same_site(site, url)?, Some(target)),
            None => {
                let mut off = target;
                off.query_pairs_mut().append_pair(PREVIEW_QUERY, "off");
                (off, None)
            }
        };

        let origin = site.origin().ascii_serialization();
        let mut current = lock(&self.origin);
        *lock(&self.next) = next;
        if let Some(view) = app.get_webview(LABEL) {
            if current.as_ref() == Some(&origin) {
                return Ok(view.navigate(first)?);
            }
            view.close()?;
        }
        *current = None;
        self.create(app, site.clone(), first)?;
        *current = Some(origin);
        Ok(())
    }

    fn create(&self, app: &AppHandle, site: Url, first: Url) -> AppResult<()> {
        let window = app.get_window("main").ok_or_else(view_failed)?;
        let picked = app.clone();
        let next = self.next.clone();
        let builder = WebviewBuilder::new(LABEL, WebviewUrl::External(first))
            // 관리자 로그인이나 미리보기 쿠키를 PC 에 남기지 않는다.
            .incognito(true)
            .initialization_script(include_str!("site_view.js"))
            .on_navigation(move |url| {
                if url.scheme() == "mublo-editor" {
                    if let Some(row_id) = picked_row(url) {
                        send(&picked, ViewEvent::BlockPicked { row_id });
                    }
                    return false;
                }
                url.as_str() == "about:blank" || url.origin() == site.origin()
            })
            .on_new_window(|_, _| NewWindowResponse::Deny)
            .on_download(|_, _| false)
            .on_page_load(move |view, payload| match payload.event() {
                PageLoadEvent::Started => send(view.app_handle(), ViewEvent::Loading),
                PageLoadEvent::Finished => {
                    let queued = lock(&next).take();
                    match queued {
                        Some(url) if url.path() != payload.url().path() => {
                            let _ = view.navigate(url);
                        }
                        _ => send(view.app_handle(), ViewEvent::Loaded { path: payload.url().path().into() }),
                    }
                }
            });
        // 자리는 화면이 곧 알려 준다.
        window.add_child(builder, LogicalPosition::new(0, 0), LogicalSize::new(0, 0))?;
        Ok(())
    }

    /// 자리를 옮긴다. `None` 이면 숨긴다.
    pub fn place(&self, app: &AppHandle, placement: Option<Placement>) -> AppResult<()> {
        let Some(view) = app.get_webview(LABEL) else { return Ok(()) };
        let Some(p) = placement else { return Ok(view.hide()?) };
        view.set_bounds(Rect {
            position: LogicalPosition::new(p.x, p.y).into(),
            size: LogicalSize::new(p.width.max(0.0), p.height.max(0.0)).into(),
        })?;
        view.set_zoom(p.zoom.clamp(0.25, 1.0))?;
        round(&view, (p.radius.max(0.0) * view.window().scale_factor()?).round() as i32)?;
        Ok(view.show()?)
    }

    /// 블록 고르기를 켜고 끄고, 고른 블록을 표시한다.
    pub fn mark(&self, app: &AppHandle, picking: bool, row_id: Option<i64>) -> AppResult<()> {
        let Some(view) = app.get_webview(LABEL) else { return Ok(()) };
        let row = row_id.map_or("null".into(), |id| id.to_string());
        Ok(view.eval(format!("window.__mubloSiteEditor?.({picking}, {row})"))?)
    }

    pub fn reload(&self, app: &AppHandle) -> AppResult<()> {
        let Some(view) = app.get_webview(LABEL) else { return Ok(()) };
        Ok(view.eval("location.reload()")?)
    }

    /// 보이는 사이트 화면을 찍는다. `changed` 가 있으면 바뀐 블록이 보이는 자리로 옮겨 가며 찍는다.
    pub async fn capture(&self, app: &AppHandle, changed: Option<Changed>) -> AppResult<Shot> {
        let view = app.get_webview(LABEL).ok_or_else(shot_failed)?;
        let mut shot = Shot { images: vec![], dark: vec![], width: 0 };
        let mut seen = json!([]);
        let dark = theme(&view, None).await?;
        let both = changed.as_ref().is_some_and(|c| c.both_themes);
        loop {
            let ready = match &changed {
                Some(c) => prepare(&view, c, &seen).await?,
                None => evaluate(&view, "({width: innerWidth, seen: [], more: false})").await?,
            };
            shot.images.push(photograph(&view).await?);
            shot.dark.push(dark);
            if both {
                theme(&view, Some(!dark)).await?;
                let image = photograph(&view).await;
                // 찍지 못했어도 사용자가 보던 모습으로 돌려놓는다.
                theme(&view, Some(dark)).await?;
                shot.images.push(image?);
                shot.dark.push(!dark);
            }
            shot.width = ready["width"].as_i64().unwrap_or(0);
            seen = ready["seen"].clone();
            if ready["more"] != true || shot.images.len() >= MAX_SHOTS {
                break;
            }
        }
        if let (Some(c), true) = (&changed, shot.images.len() > if both { 2 } else { 1 }) {
            // 사용자가 볼 화면은 첫 번째로 바뀐 블록에 둔다.
            prepare(&view, c, &json!([])).await?;
        }
        Ok(shot)
    }

    /// 그 사이트가 떠 있을 때만 닫는다.
    pub fn close(&self, app: &AppHandle, origin: &str) -> AppResult<()> {
        let mut current = lock(&self.origin);
        if current.as_deref() != Some(origin) {
            return Ok(());
        }
        *current = None;
        app.get_webview(LABEL).as_ref().map_or(Ok(()), Webview::close)?;
        Ok(())
    }
}

/// 웹뷰는 네모난 창이라 앱 화면의 둥근 모서리를 덮는다. 창 모양을 잘라 맞춘다.
fn round(view: &Webview, radius: i32) -> AppResult<()> {
    Ok(view.with_webview(move |platform| {
        let mut window = HWND::default();
        let mut size = RECT::default();
        // SAFETY: 웹뷰를 만든 스레드에서 부른다. SetWindowRgn 이 성공하면 영역은 Windows 가 지운다.
        unsafe {
            if platform.controller().ParentWindow(&mut window).is_err() || GetClientRect(window, &mut size).is_err() {
                return;
            }
            let shape = (radius > 0).then(|| CreateRoundRectRgn(0, 0, size.right + 1, size.bottom + 1, radius * 2, radius * 2));
            SetWindowRgn(window, shape, true);
        }
    })?)
}

async fn photograph(view: &Webview) -> AppResult<String> {
    let taken = devtools(view, "Page.captureScreenshot", json!({"format": "jpeg", "quality": 80})).await?;
    let data = taken["data"].as_str().ok_or_else(shot_failed)?;
    Ok(format!("data:image/jpeg;base64,{data}"))
}

/// 사이트를 다크(`true`)나 라이트로 보이게 하고, 지금 다크인지 알려 준다.
async fn theme(view: &Webview, dark: Option<bool>) -> AppResult<bool> {
    let state = evaluate(view, &format!("({})({})", include_str!("site_theme.js").trim_end(), json!(dark))).await?;
    Ok(state["dark"] == true)
}

async fn prepare(view: &Webview, changed: &Changed, seen: &Value) -> AppResult<Value> {
    let args = json!({"touched": changed.touched, "known": changed.known, "frames": changed.frames, "seen": seen});
    evaluate(view, &format!("({})({args})", include_str!("site_shot.js").trim_end())).await
}

/// 사이트 페이지에서 식을 계산한다. 결과는 사이트가 바꿀 수 있는 값이라 자리와 크기에만 쓴다.
async fn evaluate(view: &Webview, expression: &str) -> AppResult<Value> {
    let result = devtools(view, "Runtime.evaluate", json!({"expression": expression, "awaitPromise": true, "returnByValue": true})).await?;
    match &result["result"]["value"] {
        value @ Value::Object(_) => Ok(value.clone()),
        _ => Err(shot_failed()),
    }
}

/// 창이 최소화돼 있으면 답이 오지 않을 수 있어 시간을 정해 둔다.
async fn devtools(view: &Webview, method: &'static str, params: Value) -> AppResult<Value> {
    let (send, receive) = oneshot::channel();
    view.with_webview(move |platform| {
        let handler = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |result, json| {
            // 부르지 못하면 send 가 버려져 기다리는 쪽이 오류를 받는다.
            if result.is_ok() {
                let _ = send.send(json);
            }
            Ok(())
        }));
        let method = CoTaskMemPWSTR::from(method);
        let params = CoTaskMemPWSTR::from(params.to_string().as_str());
        // SAFETY: with_webview 는 웹뷰를 만든 스레드에서 부르고, 두 글은 호출이 끝날 때까지 살아 있다.
        unsafe {
            if let Ok(core) = platform.controller().CoreWebView2() {
                let _ = core.CallDevToolsProtocolMethod(*method.as_ref().as_pcwstr(), *params.as_ref().as_pcwstr(), &handler);
            }
        }
    })?;
    let answer = tokio::time::timeout(SHOT_LIMIT, receive).await.ok().and_then(Result::ok).ok_or_else(shot_failed)?;
    serde_json::from_str(&answer).map_err(|_| shot_failed())
}

fn shot_failed() -> AppError {
    AppError::new("SITE_SHOT_FAILED", "사이트 화면을 찍지 못했습니다.")
}

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

fn send(app: &AppHandle, event: ViewEvent) {
    let _ = app.emit_to("main", "site-view", event);
}

fn picked_row(url: &Url) -> Option<i64> {
    (url.host_str() == Some("block")).then(|| url.path().trim_start_matches('/').parse().ok()).flatten()
}

/// 사이트가 준 경로를 붙인다. 다른 사이트로 나가는 주소는 거절한다.
fn same_site(site: &Url, path: &str) -> AppResult<Url> {
    site.join(path)
        .ok()
        .filter(|url| url.origin() == site.origin())
        .ok_or_else(|| AppError::new("SITE_PATH_INVALID", "이 사이트의 화면이 아니어서 열 수 없습니다."))
}

fn view_failed() -> AppError {
    AppError::new("SITE_VIEW_FAILED", "사이트 화면을 띄우지 못했습니다. 앱을 다시 실행해 주세요.")
}

impl From<tauri::Error> for AppError {
    fn from(_: tauri::Error) -> Self {
        view_failed()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stays_on_the_site() {
        let site = Url::parse("https://a.example").unwrap();
        assert_eq!(same_site(&site, "/p/about?x=1").unwrap().as_str(), "https://a.example/p/about?x=1");
        for path in ["https://b.example/", "//b.example/", "http://a.example/", "javascript:alert(1)"] {
            assert_eq!(same_site(&site, path).unwrap_err().code, "SITE_PATH_INVALID", "{path}");
        }
    }

    #[test]
    fn reads_only_block_rows() {
        let row = |s: &str| picked_row(&Url::parse(s).unwrap());
        assert_eq!(row("mublo-editor://block/12"), Some(12));
        assert_eq!(row("mublo-editor://block/x"), None);
        assert_eq!(row("mublo-editor://other/12"), None);
    }
}
