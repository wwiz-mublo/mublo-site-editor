//! ChatGPT 로그인과 토큰. OpenAI 의 오픈소스·로컬 앱용 "Sign in with ChatGPT" 를 따른다.
//! <https://developers.openai.com/siwc/token-sharing-open-source>
//!
//! - 갱신 토큰은 Windows 자격 증명 관리자에만, 접근 토큰은 메모리에만 둔다.
//! - 갱신할 때마다 갱신 토큰이 바뀐다. 갱신은 한 번에 하나만 하고, 요청을 중단해도 끝까지 마쳐 저장한다.

use std::sync::Arc;
use std::time::{Duration, Instant};

use base64::Engine;
use base64::prelude::BASE64_URL_SAFE_NO_PAD;
use reqwest::{Client, StatusCode};
use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{Mutex, mpsc};
use tokio::time::timeout;
use url::Url;
use url::form_urlencoded::Serializer;
use uuid::Uuid;

use crate::error::{AppError, AppResult};
use crate::secrets::{self, Login};

pub const API: &str = "https://api.openai.com/v1";
const AUTH: &str = "https://auth.openai.com";
pub const LOGIN: &str = "chatgpt";

const PLAN_SCOPE: &str = "chatgpt.tokens.use.direct";
const SCOPE: &str = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
/// 처음 등록할 때만 쓰는 ID. 로그인을 마치면 이 PC 와 계정에 맞는 ID 를 받는다.
const REGISTER: &str = "dynamic_agent_client";
const APP_NAME: &str = "MUBLO Site Editor";
/// 요청 하나가 끝날 때까지 쓸 수 있게 만료되기 전에 미리 갱신한다.
const MARGIN: Duration = Duration::from_secs(15 * 60);
/// 다시 로그인해야 하는 갱신 오류
const DEAD: [&str; 7] = [
    "invalid_grant",
    "invalid_refresh_token",
    "token_expired",
    "refresh_token_expired",
    "refresh_token_invalidated",
    "refresh_token_reused",
    "invalid_client",
];

#[derive(Serialize)]
pub struct Account {
    signed_in: bool,
    email: Option<String>,
    /// 전에 로그인한 적이 있어 그 계정으로 이어서 로그인하게 된다.
    registered: bool,
}

/// AI 요청 한 번에 쓸 것
#[derive(Clone, Debug)]
pub struct Access {
    pub token: String,
    pub model: String,
}

pub struct ChatGpt {
    http: Client,
    auth: String,
    api: String,
    /// 자격 증명 관리자의 항목 이름
    entry: String,
    /// 저장된 로그인 정보를 바꾸는 동안에도 잡는다.
    session: Mutex<Option<Session>>,
}

struct Session {
    token: String,
    until: Instant,
    model: Option<String>,
}

impl ChatGpt {
    pub fn new(http: Client) -> Self {
        Self { http, auth: AUTH.into(), api: API.into(), entry: LOGIN.into(), session: Mutex::default() }
    }

    pub async fn account(&self) -> AppResult<Account> {
        let _session = self.session.lock().await;
        let login = secrets::load_login(&self.entry)?;
        Ok(match login {
            Some(login) => Account { signed_in: login.refresh_token.is_some(), email: login.email, registered: login.client_id.is_some() },
            None => Account { signed_in: false, email: None, registered: false },
        })
    }

    /// 브라우저로 로그인 화면을 열고 끝날 때까지 기다린다. `other` 면 전에 쓰던 계정과 관계없이 새로 등록한다.
    pub async fn login(&self, other: bool, open_browser: impl FnOnce(&str) -> std::io::Result<()>) -> AppResult<()> {
        let saved = secrets::load_login(&self.entry)?;
        let host = saved.as_ref().map_or_else(|| format!("urn:uuid:{}", Uuid::new_v4()), |login| login.host.clone());
        let known = saved.and_then(|login| login.client_id).filter(|_| !other);

        let listener = TcpListener::bind("127.0.0.1:0").await.map_err(|e| login_failed(&e.to_string()))?;
        let port = listener.local_addr().map_err(|e| login_failed(&e.to_string()))?.port();
        let redirect = format!("http://127.0.0.1:{port}/auth/callback");
        let (state, nonce, verifier) = (random(), random(), random());
        let challenge = BASE64_URL_SAFE_NO_PAD.encode(Sha256::digest(&verifier));
        let mut query = vec![
            ("client_id", known.as_deref().unwrap_or(REGISTER)),
            ("ext_agent_host_id", &host),
            ("response_type", "code"),
            ("redirect_uri", &redirect),
            ("scope", SCOPE),
            ("resource", API),
            ("state", &state),
            ("nonce", &nonce),
            ("code_challenge_method", "S256"),
            ("code_challenge", &challenge),
        ];
        if known.is_none() {
            query.push(("agent_name_hint", APP_NAME));
        }
        let query = Serializer::new(String::new()).extend_pairs(query).finish();
        open_browser(&format!("{}/api/accounts/authorize?{query}", self.auth))
            .map_err(|_| AppError::new("BROWSER_FAILED", "로그인할 브라우저를 열지 못했습니다."))?;

        let (callback, mut browser) = wait_callback(&listener, &state).await?;
        let result = self.finish_login(&callback, known, host, &redirect, &verifier, &nonce).await;
        let text = match &result {
            Ok(()) => "로그인했습니다. 이 창을 닫고 MUBLO 사이트 에디터로 돌아가세요.",
            Err(_) => "로그인하지 못했습니다. 이 창을 닫고 MUBLO 사이트 에디터에서 이유를 확인해 주세요.",
        };
        respond(&mut browser, "200 OK", text).await;
        result
    }

    async fn finish_login(&self, callback: &Url, known: Option<String>, host: String, redirect: &str, verifier: &str, nonce: &str) -> AppResult<()> {
        let param = |name: &str| callback.query_pairs().find(|(key, _)| key == name).map(|(_, value)| value.into_owned());
        if let Some(error) = param("error") {
            return Err(if error == "access_denied" {
                AppError::new("AI_LOGIN_FAILED", "ChatGPT 화면에서 허용하지 않아 로그인하지 않았습니다.")
            } else {
                login_failed(&error)
            });
        }
        let client_id = match (known, param("client_id")) {
            (Some(known), Some(issued)) if known != issued => return Err(login_failed("앱 등록 정보가 다름")),
            (Some(known), _) => known,
            (None, issued) => issued.ok_or_else(|| login_failed("앱 등록 정보를 받지 못함"))?,
        };
        let code = param("code").ok_or_else(|| login_failed("로그인 코드를 받지 못함"))?;
        let tokens = self
            .token(&[
                ("grant_type", "authorization_code"),
                ("client_id", &client_id),
                ("code", &code),
                ("code_verifier", verifier),
                ("redirect_uri", redirect),
                ("resource", API),
            ])
            .await?
            .map_err(|(status, reason)| login_failed(reason.first().map_or(status.as_str(), String::as_str)))?;

        // OpenAI 에서 HTTPS 로 바로 받은 값이라 서명은 따로 보지 않는다(OpenID Connect Core 3.1.3.7).
        let claims = claims(tokens["id_token"].as_str().unwrap_or("")).ok_or_else(|| login_failed("계정 정보를 읽지 못함"))?;
        let audience = claims["aud"] == client_id.as_str() || claims["aud"].as_array().is_some_and(|all| all.iter().any(|aud| aud == client_id.as_str()));
        if claims["iss"] != self.auth.as_str() || !audience || claims["nonce"] != nonce {
            return Err(login_failed("계정 정보가 이 로그인의 것이 아님"));
        }

        let mut session = self.session.lock().await;
        let refresh_token = tokens["refresh_token"].as_str().map(String::from);
        if !tokens["scope"].as_str().unwrap_or("").split(' ').any(|scope| scope == PLAN_SCOPE) {
            // 등록을 남기지 않아 다음 로그인 때 허용 화면이 다시 나오게 한다.
            secrets::save_login(&self.entry, &Login { host, client_id: None, email: None, refresh_token: None })?;
            if let Some(token) = refresh_token {
                self.revoke(&client_id, &token).await;
            }
            return Err(AppError::new("AI_LOGIN_FAILED", "ChatGPT 요금제 사용을 허용하지 않아 로그인하지 않았습니다. 다시 로그인하며 허용해 주세요."));
        }
        let refresh_token = Some(refresh_token.ok_or_else(|| login_failed("로그인을 유지할 정보를 받지 못함"))?);
        secrets::save_login(&self.entry, &Login { host, client_id: Some(client_id), email: claims["email"].as_str().map(String::from), refresh_token })?;
        *session = Session::from(&tokens);
        Ok(())
    }

    /// 이 PC 의 로그인 정보를 지운다. OpenAI 에서도 해제한 것을 확인했으면 true.
    /// 같은 계정으로 다시 로그인할 때 앱이 또 등록되지 않도록 등록 정보는 남긴다.
    pub async fn logout(&self) -> AppResult<bool> {
        let mut session = self.session.lock().await;
        *session = None;
        let Some(login) = secrets::load_login(&self.entry)? else { return Ok(true) };
        let revoked = match (&login.client_id, &login.refresh_token) {
            (Some(client_id), Some(token)) => self.revoke(client_id, token).await,
            _ => true,
        };
        secrets::save_login(&self.entry, &Login { email: None, refresh_token: None, ..login })?;
        Ok(revoked)
    }

    /// AI 요청에 쓸 토큰과 모델. 만료가 가까우면 갱신한다.
    pub async fn access(self: &Arc<Self>) -> AppResult<Access> {
        let this = self.clone();
        // 따로 돌려, 기다리던 쪽이 중단해도 새로 받은 갱신 토큰을 잃지 않는다.
        tokio::spawn(async move { this.renew().await }).await.map_err(|_| AppError::new("AI_FAILED", "AI 요청을 준비하지 못했습니다."))?
    }

    /// OpenAI 가 거절한 토큰을 버려 다음 `access` 가 갱신하게 한다.
    pub async fn reject(&self, token: &str) {
        self.session.lock().await.take_if(|session| session.token == token);
    }

    async fn renew(&self) -> AppResult<Access> {
        let mut session = self.session.lock().await;
        if session.as_ref().is_none_or(|session| session.until <= Instant::now()) {
            *session = None;
            *session = Session::from(&self.refresh().await?);
        }
        let current = session.as_mut().ok_or_else(|| AppError::new("AI_FAILED", "ChatGPT에서 로그인 정보를 받지 못했습니다."))?;
        if current.model.is_none() {
            current.model = Some(self.first_model(&current.token).await?);
        }
        Ok(Access { token: current.token.clone(), model: current.model.clone().unwrap_or_default() })
    }

    async fn refresh(&self) -> AppResult<Value> {
        let signed_out = || AppError::new("AI_SIGNED_OUT", "ChatGPT 로그인이 만료됐습니다.");
        let login = secrets::load_login(&self.entry)?.ok_or_else(signed_out)?;
        let (Some(client_id), Some(token)) = (&login.client_id, &login.refresh_token) else { return Err(signed_out()) };
        let form = [("grant_type", "refresh_token"), ("client_id", client_id), ("refresh_token", token), ("resource", API)];
        match self.token(&form).await? {
            Ok(tokens) => {
                if let Some(next) = tokens["refresh_token"].as_str() {
                    secrets::save_login(&self.entry, &Login { refresh_token: Some(next.into()), ..login })?;
                }
                Ok(tokens)
            }
            Err((_, reason)) if reason.iter().any(|r| DEAD.contains(&r.as_str())) => {
                // 등록이 사라졌으면 다음에는 새로 등록하게 한다.
                let client_id = login.client_id.filter(|_| !reason.iter().any(|r| r == "invalid_client"));
                secrets::save_login(&self.entry, &Login { host: login.host, client_id, email: None, refresh_token: None })?;
                Err(signed_out())
            }
            Err((status, _)) => Err(AppError::new("AI_BUSY", format!("ChatGPT 로그인을 확인하지 못했습니다. 잠시 후 다시 요청해 주세요. ({status})"))),
        }
    }

    /// 계정이 쓸 수 있는 모델 가운데 그림을 볼 수 있는 첫 번째. OpenAI 가 준 차례를 따른다.
    async fn first_model(&self, token: &str) -> AppResult<String> {
        let reply = self.http.get(format!("{}/models", self.api)).bearer_auth(token).send().await.map_err(|_| unreachable_error())?;
        let status = reply.status();
        if !status.is_success() {
            return Err(http_error(status.as_u16(), ""));
        }
        let body: Value = parse(reply).await?;
        body["models"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|model| model["visibility"] == "list")
            .filter(|model| model["input_modalities"].as_array().is_none_or(|kinds| kinds.iter().any(|kind| kind == "image")))
            .find_map(|model| model["slug"].as_str().map(String::from))
            .ok_or_else(|| AppError::new("AI_NOT_ELIGIBLE", "이 ChatGPT 계정으로 쓸 수 있는 AI가 없습니다."))
    }

    /// 실패하면 상태와 오류 이름들을 준다. 연결하지 못한 것은 바깥 오류다.
    async fn token(&self, form: &[(&str, &str)]) -> AppResult<Result<Value, (StatusCode, Vec<String>)>> {
        let reply = self.post(&format!("{}/api/accounts/oauth/token", self.auth), form).await.map_err(|_| unreachable_error())?;
        let status = reply.status();
        if status.is_success() {
            return parse(reply).await.map(Ok);
        }
        let body = parse(reply).await.unwrap_or_default();
        let names = [&body["error"], &body["error"]["code"], &body["error_reason"]];
        Ok(Err((status, names.iter().filter_map(|name| name.as_str().map(String::from)).collect())))
    }

    async fn revoke(&self, client_id: &str, token: &str) -> bool {
        for wait in [0, 1] {
            tokio::time::sleep(Duration::from_secs(wait)).await;
            if self.try_revoke(client_id, token).await.unwrap_or(false) {
                return true;
            }
        }
        false
    }

    async fn try_revoke(&self, client_id: &str, token: &str) -> Option<bool> {
        let reply = self.http.get(format!("{}/.well-known/openid-configuration", self.auth)).send().await.ok()?;
        let config = parse(reply).await.ok()?;
        let form = [("token", token), ("token_type_hint", "refresh_token"), ("client_id", client_id)];
        Some(self.post(config["revocation_endpoint"].as_str()?, &form).await.ok()?.status().is_success())
    }

    async fn post(&self, url: &str, form: &[(&str, &str)]) -> reqwest::Result<reqwest::Response> {
        let body = Serializer::new(String::new()).extend_pairs(form).finish();
        self.http.post(url).header("Content-Type", "application/x-www-form-urlencoded").body(body).send().await
    }
}

impl Session {
    fn from(tokens: &Value) -> Option<Self> {
        let life = Duration::from_secs(tokens["expires_in"].as_u64().unwrap_or(0));
        Some(Self { token: tokens["access_token"].as_str()?.into(), until: Instant::now() + life.saturating_sub(MARGIN), model: None })
    }
}

/// OpenAI 가 준 HTTP 상태를 앱의 오류로 바꾼다.
pub fn http_error(status: u16, detail: &str) -> AppError {
    let (code, message) = match status {
        401 => ("AI_SIGNED_OUT", "ChatGPT 로그인이 만료됐습니다."),
        403 => ("AI_NOT_ELIGIBLE", "이 ChatGPT 계정으로는 AI를 쓸 수 없습니다."),
        429 => ("AI_USAGE_LIMIT", "ChatGPT 요금제의 사용 한도에 닿았습니다."),
        500.. => ("AI_BUSY", "AI가 지금 붐빕니다. 잠시 후 다시 요청해 주세요."),
        _ => ("AI_FAILED", "AI가 요청을 처리하지 못했습니다."),
    };
    let detail = if detail.is_empty() { format!("HTTP {status}") } else { detail.into() };
    AppError::new(code, format!("{message} ({detail})"))
}

fn login_failed(reason: &str) -> AppError {
    AppError::new("AI_LOGIN_FAILED", format!("ChatGPT에 로그인하지 못했습니다. ({reason})"))
}

fn unreachable_error() -> AppError {
    AppError::new("AI_UNREACHABLE", "ChatGPT에 연결하지 못했습니다. 인터넷 연결을 확인해 주세요.")
}

async fn parse(reply: reqwest::Response) -> AppResult<Value> {
    let bytes = reply.bytes().await.map_err(|_| unreachable_error())?;
    serde_json::from_slice(&bytes).map_err(|_| AppError::new("AI_FAILED", "ChatGPT의 응답을 읽지 못했습니다."))
}

fn random() -> String {
    format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple())
}

fn claims(id_token: &str) -> Option<Value> {
    let payload = BASE64_URL_SAFE_NO_PAD.decode(id_token.split('.').nth(1)?).ok()?;
    serde_json::from_slice(&payload).ok()
}

/// 로그인을 마친 브라우저가 돌아올 때까지 기다린다. 다른 요청과 `state` 가 다른 요청은 돌려보낸다.
async fn wait_callback(listener: &TcpListener, state: &str) -> AppResult<(Url, TcpStream)> {
    // 브라우저가 미리 열어 두기만 한 연결이 뒤의 요청을 막지 않도록 따로 읽는다.
    let (found, mut requests) = mpsc::channel(8);
    loop {
        tokio::select! {
            accepted = listener.accept() => {
                let Ok((mut stream, _)) = accepted else { continue };
                let found = found.clone();
                tokio::spawn(async move {
                    if let Ok(Some(url)) = timeout(Duration::from_secs(10), read_request(&mut stream)).await {
                        let _ = found.send((url, stream)).await;
                    }
                });
            }
            Some((url, mut stream)) = requests.recv() => {
                if url.path() == "/auth/callback" && url.query_pairs().any(|(key, value)| key == "state" && value == state) {
                    return Ok((url, stream));
                }
                respond(&mut stream, "404 Not Found", "없는 주소입니다.").await;
            }
        }
    }
}

async fn read_request(stream: &mut TcpStream) -> Option<Url> {
    let mut head = Vec::new();
    while !head.windows(4).any(|end| end == b"\r\n\r\n") {
        if head.len() > 64 * 1024 || stream.read_buf(&mut head).await.ok()? == 0 {
            return None;
        }
    }
    let head = String::from_utf8_lossy(&head);
    let target = head.lines().next()?.strip_prefix("GET ")?.split(' ').next()?;
    Url::parse("http://127.0.0.1").ok()?.join(target).ok()
}

async fn respond(stream: &mut TcpStream, status: &str, text: &str) {
    let body = format!(r#"<!doctype html><html lang="ko"><meta charset="utf-8"><title>MUBLO 사이트 에디터</title><p style="font:18px/1.6 sans-serif;margin:80px auto;max-width:480px">{text}</p></html>"#);
    let head = format!("HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
    let _ = stream.write_all((head + &body).as_bytes()).await;
    let _ = stream.shutdown().await;
}

/// 가짜 OpenAI 서버와 실제 자격 증명 관리자로 확인한다.
#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use serde_json::json;
    use wiremock::matchers::{body_string_contains, method, path};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    struct Setup {
        chatgpt: Arc<ChatGpt>,
        openai: MockServer,
    }

    impl Drop for Setup {
        fn drop(&mut self) {
            let _ = secrets::delete_login(&self.chatgpt.entry);
        }
    }

    async fn setup() -> Setup {
        let openai = MockServer::start().await;
        let config = json!({"revocation_endpoint": format!("{}/revoke", openai.uri())});
        Mock::given(path("/.well-known/openid-configuration")).respond_with(ResponseTemplate::new(200).set_body_json(config)).mount(&openai).await;
        let models = json!({"models": [
            {"slug": "hidden", "visibility": "hide"},
            {"slug": "blind", "visibility": "list", "input_modalities": ["text"]},
            {"slug": "first", "visibility": "list", "input_modalities": ["text", "image"]},
            {"slug": "second", "visibility": "list"},
        ]});
        Mock::given(path("/v1/models")).respond_with(ResponseTemplate::new(200).set_body_json(models)).mount(&openai).await;
        let chatgpt = ChatGpt { auth: openai.uri(), api: format!("{}/v1", openai.uri()), entry: format!("test-{}", Uuid::new_v4()), ..ChatGpt::new(Client::new()) };
        Setup { chatgpt: Arc::new(chatgpt), openai }
    }

    impl Setup {
        async fn on_token(&self, grant: &str, reply: ResponseTemplate) {
            Mock::given(method("POST")).and(path("/api/accounts/oauth/token")).and(body_string_contains(format!("grant_type={grant}"))).respond_with(reply).mount(&self.openai).await;
        }

        fn signed_in(&self) {
            self.save(Some("app_1"), Some("r1"));
        }

        fn save(&self, client_id: Option<&str>, refresh_token: Option<&str>) {
            let login = Login { host: "urn:uuid:h".into(), client_id: client_id.map(Into::into), email: None, refresh_token: refresh_token.map(Into::into) };
            secrets::save_login(&self.chatgpt.entry, &login).unwrap();
        }

        fn saved(&self) -> Login {
            secrets::load_login(&self.chatgpt.entry).unwrap().unwrap()
        }

        /// 브라우저가 하는 일을 흉내 낸다. `answer` 는 콜백에 붙일 값이다.
        async fn login(&self, other: bool, scope: &str, answer: &'static str) -> (AppResult<()>, Url) {
            let (opened, opened_url) = std::sync::mpsc::channel();
            let (uri, scope, openai) = (self.openai.uri(), scope.to_string(), &self.openai);
            let (start, started) = tokio::sync::oneshot::channel::<Url>();
            let browser = async {
                let url = started.await.unwrap();
                let param = |name: &str| url.query_pairs().find(|(k, _)| k == name).unwrap().1.into_owned();
                let claims = json!({"iss": uri, "aud": "app_1", "nonce": param("nonce"), "email": "me@a.example"});
                let id_token = format!("x.{}.x", BASE64_URL_SAFE_NO_PAD.encode(claims.to_string()));
                let tokens = json!({"access_token": "a1", "refresh_token": "r1", "id_token": id_token, "expires_in": 3600, "scope": scope});
                let _tokens = Mock::given(path("/api/accounts/oauth/token")).respond_with(ResponseTemplate::new(200).set_body_json(tokens)).mount_as_scoped(openai).await;
                let redirect = param("redirect_uri");
                // 열어 두기만 한 연결과 엉뚱한 요청이 먼저 와도 기다린다.
                let _idle = TcpStream::connect(redirect.strip_prefix("http://").unwrap().split('/').next().unwrap()).await.unwrap();
                let wrong = reqwest::get(format!("{redirect}?code=c&state=wrong&client_id=app_1")).await.unwrap();
                assert_eq!(wrong.status(), 404);
                let page = reqwest::get(format!("{redirect}?state={}&{answer}", param("state"))).await.unwrap();
                assert_eq!(page.status(), 200);
            };
            let login = self.chatgpt.login(other, |url| {
                let url = Url::parse(url).unwrap();
                opened.send(url.clone()).unwrap();
                start.send(url).map_err(|_| std::io::ErrorKind::Other.into())
            });
            let (result, ()) = timeout(Duration::from_secs(20), async { tokio::join!(login, browser) }).await.unwrap();
            (result, opened_url.recv().unwrap())
        }
    }

    fn has(url: &Url, key: &str, value: &str) -> bool {
        url.query_pairs().any(|(k, v)| k == key && v == value)
    }

    #[tokio::test]
    async fn registers_on_the_first_login_and_reuses_it() {
        let setup = setup().await;
        let (result, url) = setup.login(false, SCOPE, "code=c&client_id=app_1").await;
        result.unwrap();
        assert!(has(&url, "client_id", REGISTER) && has(&url, "agent_name_hint", APP_NAME) && has(&url, "resource", API));
        let account = setup.chatgpt.account().await.unwrap();
        assert_eq!((account.signed_in, account.email.as_deref()), (true, Some("me@a.example")));
        let access = setup.chatgpt.access().await.unwrap();
        assert_eq!((access.token.as_str(), access.model.as_str()), ("a1", "first"));

        // 콜백의 코드가 이 로그인에서 만든 검증 값과 함께 갔는지 본다.
        let sent = setup.openai.received_requests().await.unwrap();
        let body = String::from_utf8(sent.iter().find(|r| r.url.path().ends_with("/token")).unwrap().body.clone()).unwrap();
        let verifier = url::form_urlencoded::parse(body.as_bytes()).find(|(k, _)| k == "code_verifier").unwrap().1.into_owned();
        assert!(has(&url, "code_challenge", &BASE64_URL_SAFE_NO_PAD.encode(Sha256::digest(verifier))));
        assert!(body.contains("client_id=app_1"));

        Mock::given(path("/revoke")).respond_with(ResponseTemplate::new(200)).mount(&setup.openai).await;
        assert!(setup.chatgpt.logout().await.unwrap());
        let host = setup.saved().host;
        let (result, url) = setup.login(false, SCOPE, "code=c").await;
        result.unwrap();
        assert!(has(&url, "client_id", "app_1") && has(&url, "ext_agent_host_id", &host) && !url.as_str().contains("agent_name_hint"));
        let (result, url) = setup.login(true, SCOPE, "code=c&client_id=app_1").await;
        result.unwrap();
        assert!(has(&url, "client_id", REGISTER) && has(&url, "ext_agent_host_id", &host));
    }

    #[tokio::test]
    async fn keeps_nothing_when_login_is_refused() {
        let setup = setup().await;
        let (result, _) = setup.login(false, SCOPE, "error=access_denied").await;
        assert_eq!(result.unwrap_err().code, "AI_LOGIN_FAILED");
        assert!(!setup.chatgpt.account().await.unwrap().signed_in);
        setup.save(Some("app_1"), None);
        let (result, _) = setup.login(false, SCOPE, "code=c&client_id=app_2").await;
        assert_eq!(result.unwrap_err().code, "AI_LOGIN_FAILED");
        // 요금제 사용만 허용하지 않았으면 다음에 허용 화면이 다시 나오도록 등록을 버린다.
        let (result, _) = setup.login(false, "openid email", "code=c").await;
        assert_eq!(result.unwrap_err().code, "AI_LOGIN_FAILED");
        assert!(setup.saved().client_id.is_none() && setup.saved().refresh_token.is_none());
    }

    #[tokio::test]
    async fn refreshes_once_and_keeps_the_new_token() {
        let setup = setup().await;
        setup.signed_in();
        let tokens = json!({"access_token": "a2", "refresh_token": "r2", "expires_in": 3600});
        setup.on_token("refresh_token", ResponseTemplate::new(200).set_body_json(tokens).set_delay(Duration::from_millis(300))).await;
        // 중단한 요청이 시작한 갱신도 끝까지 가고, 뒤의 요청은 그 결과를 쓴다.
        assert!(timeout(Duration::from_millis(100), setup.chatgpt.access()).await.is_err());
        let (a, b) = tokio::join!(setup.chatgpt.access(), setup.chatgpt.access());
        assert_eq!((a.unwrap().token.as_str(), b.unwrap().token.as_str()), ("a2", "a2"));
        assert_eq!(setup.saved().refresh_token.as_deref(), Some("r2"));
        let refreshes = || async { setup.openai.received_requests().await.unwrap().iter().filter(|r| r.url.path().ends_with("/token")).count() };
        assert_eq!(refreshes().await, 1);
        setup.chatgpt.reject("다른 토큰").await;
        setup.chatgpt.access().await.unwrap();
        assert_eq!(refreshes().await, 1);
        setup.chatgpt.reject("a2").await;
        setup.chatgpt.access().await.unwrap();
        assert_eq!(refreshes().await, 2);
    }

    #[tokio::test]
    async fn signs_out_only_when_the_login_is_dead() {
        for (status, body, code, signed_in, registered) in [
            (503, json!({}), "AI_BUSY", true, true),
            (400, json!({"error": "invalid_grant", "error_reason": "refresh_token_invalidated"}), "AI_SIGNED_OUT", false, true),
            (401, json!({"error": {"code": "refresh_token_expired"}}), "AI_SIGNED_OUT", false, true),
            (401, json!({"error": "invalid_client"}), "AI_SIGNED_OUT", false, false),
        ] {
            let setup = setup().await;
            setup.signed_in();
            setup.on_token("refresh_token", ResponseTemplate::new(status).set_body_json(body)).await;
            assert_eq!(setup.chatgpt.access().await.unwrap_err().code, code);
            let account = setup.chatgpt.account().await.unwrap();
            assert_eq!((account.signed_in, account.registered), (signed_in, registered), "{code}");
        }
    }

    #[tokio::test]
    async fn clears_this_pc_even_if_revoking_fails() {
        let setup = setup().await;
        setup.signed_in();
        assert!(!setup.chatgpt.logout().await.unwrap());
        assert!(!setup.chatgpt.account().await.unwrap().signed_in);
        assert_eq!(setup.chatgpt.access().await.unwrap_err().code, "AI_SIGNED_OUT");
    }
}
