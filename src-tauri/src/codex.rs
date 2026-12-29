//! 앱에 담은 Codex 를 `app-server` 로 띄워 AI 요청을 맡긴다. 로그인은 `chatgpt.rs` 가 한다.
//!
//! - 사용자가 따로 쓰는 Codex 와 섞이지 않게 앱 전용 `CODEX_HOME` 을 쓴다.
//! - 대화마다 도구·MCP·파일 접근 없이 글만 주고받고, 대화는 남기지 않는다.
//! - 토큰은 띄울 때 환경 변수로만 준다. 토큰이 바뀌면 다시 띄운다.
//! - 중단하면 프로세스를 끝낸다. 요청이 어느 단계에 있든 확실히 멈춘다. 다음 요청 때 다시 띄운다.

use std::collections::HashMap;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::{Arc, Mutex as SyncMutex, PoisonError};
use std::time::Duration;

use serde_json::{Value, json};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, Command};
use tokio::sync::{Mutex, broadcast, oneshot};
use tokio::time::timeout;

use crate::chatgpt::{Access, http_error};
use crate::error::{AppError, AppResult};

const CALL_LIMIT: Duration = Duration::from_secs(30);

const TOKEN_ENV: &str = "ACCESS_TOKEN";
const CONFIG: [&str; 10] = [
    r#"web_search="disabled""#,
    "analytics.enabled=false",
    "check_for_update_on_startup=false",
    r#"model_provider="chatgpt_plan""#,
    r#"model_providers.chatgpt_plan.name="ChatGPT plan""#,
    r#"model_providers.chatgpt_plan.env_key="ACCESS_TOKEN""#,
    r#"model_providers.chatgpt_plan.wire_api="responses""#,
    "model_providers.chatgpt_plan.requires_openai_auth=false",
    "model_providers.chatgpt_plan.supports_websockets=false",
    r#"cli_auth_credentials_store="ephemeral""#,
];
const WATCHED: [&str; 2] = ["item/completed", "turn/completed"];

pub struct Codex {
    exe: PathBuf,
    home: PathBuf,
    api: String,
    server: Mutex<Option<Arc<Server>>>,
}

struct Server {
    token: String,
    stdin: Mutex<ChildStdin>,
    pending: Pending,
    events: broadcast::Sender<Event>,
    next_id: std::sync::atomic::AtomicU64,
    child: SyncMutex<Child>,
}

/// 답을 기다리는 호출. 프로세스가 끝나면 None 이 되어 새 호출도 바로 실패한다.
type Pending = Arc<SyncMutex<Option<HashMap<u64, oneshot::Sender<Value>>>>>;

#[derive(Clone)]
enum Event {
    Message { method: String, params: Value },
    Closed,
}

impl Codex {
    pub fn new(exe: PathBuf, home: PathBuf, api: &str) -> Self {
        Self { exe, home, api: api.into(), server: Mutex::default() }
    }

    pub async fn ask(&self, access: &Access, system: &str, user: &str, images: &[String], schema: &Value) -> AppResult<String> {
        let server = self.server(&access.token).await?;
        let mut events = server.events.subscribe();
        let thread = server
            .call(
                "thread/start",
                json!({
                    "model": access.model,
                    "baseInstructions": system,
                    "developerInstructions": "도구는 없다. 정해진 형식의 JSON 하나만 답한다.",
                    "isolatedDynamicTools": true, "dynamicTools": [], "environments": [],
                    "ephemeral": true, "approvalPolicy": "never", "sandbox": "read-only",
                }),
            )
            .await?;
        let thread_id = &thread["thread"]["id"];
        let mut input = vec![json!({"type": "text", "text": user})];
        input.extend(images.iter().map(|url| json!({"type": "image", "url": url})));
        server.call("turn/start", json!({"threadId": thread_id, "input": input, "outputSchema": schema})).await?;

        let mut answer = None;
        loop {
            let (method, params) = next(&mut events).await?;
            if &params["threadId"] != thread_id {
                continue;
            }
            match method.as_str() {
                "item/completed" if params["item"]["type"] == "agentMessage" => {
                    answer = params["item"]["text"].as_str().map(String::from);
                }
                "turn/completed" if params["turn"]["status"] == "completed" => {
                    return answer.ok_or_else(|| AppError::new("AI_FAILED", "AI가 답을 주지 않았습니다. 다시 요청해 주세요."));
                }
                "turn/completed" => return Err(turn_error(&params["turn"]["error"])),
                _ => {}
            }
        }
    }

    pub async fn stop(&self) {
        if let Some(server) = self.server.lock().await.take() {
            server.kill();
        }
    }

    async fn server(&self, token: &str) -> AppResult<Arc<Server>> {
        let mut current = self.server.lock().await;
        if let Some(server) = current.take_if(|server| !server.alive() || server.token != token) {
            server.kill();
        }
        if let Some(server) = current.as_ref() {
            return Ok(server.clone());
        }
        let server = Arc::new(self.start(token).map_err(|e| AppError::new("AI_START_FAILED", format!("AI 기능(Codex)을 시작하지 못했습니다. ({e})")))?);
        server
            .call(
                "initialize",
                json!({
                    "clientInfo": {"name": "mublo_site_editor", "title": "MUBLO Site Editor", "version": env!("CARGO_PKG_VERSION")},
                    "capabilities": {"experimentalApi": true},
                }),
            )
            .await?;
        server.send(&json!({"method": "initialized"})).await?;
        *current = Some(server.clone());
        Ok(server)
    }

    fn start(&self, token: &str) -> std::io::Result<Server> {
        std::fs::create_dir_all(&self.home)?;
        let mut command = Command::new(&self.exe);
        for (name, _) in std::env::vars_os() {
            // 사용자가 다른 용도로 둔 API 키나 Codex 설정을 쓰지 않는다.
            if name.to_str().is_some_and(|n| n.starts_with("OPENAI_") || n.starts_with("CODEX_")) {
                command.env_remove(name);
            }
        }
        for value in CONFIG {
            command.args(["-c", value]);
        }
        command
            .args(["-c", &format!(r#"model_providers.chatgpt_plan.base_url="{}""#, self.api)])
            .args(["app-server", "--listen", "stdio://"])
            .env("CODEX_HOME", &self.home)
            .env(TOKEN_ENV, token)
            .current_dir(&self.home)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true);
        #[cfg(windows)]
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        let mut child = command.spawn()?;
        let stdin = child.stdin.take().expect("stdin 을 piped 로 열었다");
        let stdout = child.stdout.take().expect("stdout 을 piped 로 열었다");

        let pending: Pending = Arc::new(SyncMutex::new(Some(HashMap::new())));
        let (events, _) = broadcast::channel(256);
        tokio::spawn(read(BufReader::new(stdout), pending.clone(), events.clone()));
        Ok(Server { token: token.into(), stdin: Mutex::new(stdin), pending, events, next_id: 1.into(), child: SyncMutex::new(child) })
    }
}

async fn read(stdout: BufReader<tokio::process::ChildStdout>, pending: Pending, events: broadcast::Sender<Event>) {
    let mut lines = stdout.lines();
    while let Ok(Some(line)) = lines.next_line().await {
        let Ok(mut message) = serde_json::from_str::<Value>(&line) else { continue };
        match message["method"].as_str().map(String::from) {
            None => {
                let waiter = message["id"].as_u64().and_then(|id| lock(&pending).as_mut()?.remove(&id));
                if let Some(waiter) = waiter {
                    let _ = waiter.send(message);
                }
            }
            // 도구를 주지 않아 승인 요청 같은 것은 오지 않는다. 온다면 답하지 않고 시간 제한에 맡긴다.
            Some(method) if WATCHED.contains(&method.as_str()) => {
                let _ = events.send(Event::Message { method, params: message["params"].take() });
            }
            Some(_) => {}
        }
    }
    // 기다리던 쪽은 보낼 곳이 사라진 것으로 안다.
    lock(&pending).take();
    let _ = events.send(Event::Closed);
}

impl Server {
    async fn call(&self, method: &str, params: Value) -> AppResult<Value> {
        let id = self.next_id.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let (tx, rx) = oneshot::channel();
        lock(&self.pending).as_mut().ok_or_else(stopped)?.insert(id, tx);
        self.send(&json!({"id": id, "method": method, "params": params})).await?;
        let mut reply = timeout(CALL_LIMIT, rx).await.map_err(|_| stopped())?.map_err(|_| stopped())?;
        if let Some(message) = reply["error"]["message"].as_str() {
            return Err(AppError::new("AI_FAILED", format!("AI 기능(Codex)이 요청을 거절했습니다. ({message})")));
        }
        Ok(reply["result"].take())
    }

    async fn send(&self, message: &Value) -> AppResult<()> {
        self.stdin.lock().await.write_all(format!("{message}\n").as_bytes()).await.map_err(|_| stopped())
    }

    fn alive(&self) -> bool {
        lock(&self.pending).is_some()
    }

    fn kill(&self) {
        let _ = lock(&self.child).start_kill();
    }
}

async fn next(events: &mut broadcast::Receiver<Event>) -> AppResult<(String, Value)> {
    match events.recv().await {
        Ok(Event::Message { method, params }) => Ok((method, params)),
        Ok(Event::Closed) | Err(_) => Err(stopped()),
    }
}

fn lock<T>(mutex: &SyncMutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

fn stopped() -> AppError {
    AppError::new("AI_STOPPED", "AI 기능(Codex)이 응답하지 않습니다. 다시 시도해 주세요.")
}

/// `codexErrorInfo` 는 이름이거나 `{이름: 자세한 값}` 이다.
fn turn_error(error: &Value) -> AppError {
    let info = &error["codexErrorInfo"];
    let detail = error["message"].as_str().unwrap_or("");
    if let Some(status) = info.as_object().and_then(|kinds| kinds.values().find_map(|kind| kind["httpStatusCode"].as_u64())) {
        return http_error(status as u16, detail);
    }
    let kind = info.as_str().or_else(|| info.as_object()?.keys().next().map(String::as_str)).unwrap_or("");
    let (code, message) = match kind {
        "unauthorized" => ("AI_SIGNED_OUT", "ChatGPT 로그인이 만료됐습니다."),
        "usageLimitExceeded" | "sessionBudgetExceeded" => ("AI_USAGE_LIMIT", "ChatGPT 요금제의 사용 한도에 닿았습니다."),
        "rateLimitExceeded" | "serverOverloaded" | "policyCapacityUnavailable" => ("AI_BUSY", "AI가 지금 붐빕니다. 잠시 후 다시 요청해 주세요."),
        "contextWindowExceeded" => ("AI_TOO_LONG", "이 화면은 내용이 많아 AI에 한 번에 보낼 수 없습니다."),
        "httpConnectionFailed" | "responseStreamConnectionFailed" | "responseStreamDisconnected" | "responseTooManyFailedAttempts" => {
            ("AI_UNREACHABLE", "AI에 연결하지 못했습니다. 인터넷 연결을 확인해 주세요.")
        }
        _ => ("AI_FAILED", "AI가 요청을 처리하지 못했습니다."),
    };
    AppError::new(code, if detail.is_empty() { message.into() } else { format!("{message} ({detail})") })
}

/// 앱에 담는 실제 Codex 를 가짜 AI 서버에 붙여 확인한다. `npm install` 이 먼저 필요하다.
#[cfg(test)]
mod tests {
    use super::*;
    use wiremock::matchers::{method, path};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    const PIXEL: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

    struct Setup {
        codex: Codex,
        ai: MockServer,
    }

    async fn setup(response: ResponseTemplate) -> Setup {
        let ai = MockServer::start().await;
        Mock::given(method("POST")).and(path("/v1/responses")).respond_with(response).mount(&ai).await;
        let exe = concat!(env!("CARGO_MANIFEST_DIR"), "/../node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe");
        let home = PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/target/codex-test")).join(uuid::Uuid::new_v4().to_string());
        let codex = Codex::new(exe.into(), home, &format!("{}/v1", ai.uri()));
        Setup { codex, ai }
    }

    fn answer(text: &str) -> ResponseTemplate {
        let item = json!({"type": "message", "role": "assistant", "id": "m1", "status": "completed", "content": [{"type": "output_text", "text": text, "annotations": []}]});
        let events = [
            json!({"type": "response.created", "response": {"id": "r1"}}),
            json!({"type": "response.output_item.done", "output_index": 0, "item": item}),
            json!({"type": "response.completed", "response": {"id": "r1", "usage": {"input_tokens": 1, "output_tokens": 1, "total_tokens": 2}}}),
        ];
        let body: String = events.iter().map(|e| format!("event: {}\ndata: {e}\n\n", e["type"].as_str().unwrap())).collect();
        ResponseTemplate::new(200).set_body_raw(body, "text/event-stream")
    }

    fn access(token: &str) -> Access {
        Access { token: token.into(), model: "mock".into() }
    }

    fn schema() -> Value {
        json!({"type": "object", "properties": {"reply": {"type": "string"}}, "required": ["reply"], "additionalProperties": false})
    }

    async fn finish(setup: Setup) {
        let home = setup.codex.home.clone();
        drop(setup);
        tokio::time::sleep(Duration::from_millis(300)).await;
        let _ = std::fs::remove_dir_all(home);
    }

    #[tokio::test]
    async fn asks_without_tools_and_forces_the_schema() {
        let setup = setup(answer(r#"{"reply":"네"}"#)).await;
        assert_eq!(setup.codex.ask(&access("t1"), "지침", "요청", &[PIXEL.into()], &schema()).await.unwrap(), r#"{"reply":"네"}"#);

        let request = &setup.ai.received_requests().await.unwrap()[0];
        assert_eq!(request.headers["authorization"], "Bearer t1");
        let sent: Value = request.body_json().unwrap();
        assert_eq!((&sent["model"], &sent["store"], &sent["stream"]), (&json!("mock"), &json!(false), &json!(true)));
        assert_eq!(sent["tools"], json!([]));
        assert_eq!(sent["text"]["format"]["schema"], schema());
        assert_eq!(sent["text"]["format"]["strict"], true);
        let texts: Vec<_> = sent["input"].as_array().unwrap().iter().map(|m| m["content"][0]["text"].as_str().unwrap()).collect();
        assert_eq!((texts[0], texts[2], texts.len()), ("지침", "요청", 3));
        let image = sent["input"][2]["content"].as_array().unwrap().iter().find(|part| part["type"] == "input_image").unwrap();
        assert!(image["image_url"].as_str().unwrap().starts_with("data:image/"));
        finish(setup).await;
    }

    #[tokio::test]
    async fn restarts_when_the_token_changes_or_it_was_stopped() {
        let setup = setup(answer("{}")).await;
        for (token, stop) in [("t1", false), ("t2", true), ("t2", false)] {
            setup.codex.ask(&access(token), "지침", "요청", &[], &schema()).await.unwrap();
            if stop {
                setup.codex.stop().await;
            }
        }
        let sent = setup.ai.received_requests().await.unwrap();
        assert_eq!(sent.iter().map(|r| r.headers["authorization"].to_str().unwrap()).collect::<Vec<_>>(), ["Bearer t1", "Bearer t2", "Bearer t2"]);
        finish(setup).await;
    }

    #[tokio::test]
    async fn reports_a_failed_request() {
        let ask = async |status, code| {
            let setup = setup(ResponseTemplate::new(status).set_body_json(json!({"error": {"message": "bad"}}))).await;
            assert_eq!(setup.codex.ask(&access("t1"), "지침", "요청", &[], &schema()).await.unwrap_err().code, code);
            finish(setup).await;
        };
        tokio::join!(ask(400, "AI_FAILED"), ask(401, "AI_SIGNED_OUT"), ask(403, "AI_NOT_ELIGIBLE"), ask(429, "AI_USAGE_LIMIT"));
    }

    #[tokio::test]
    async fn reports_a_missing_program() {
        let codex = Codex::new("없는.exe".into(), std::env::temp_dir(), "http://127.0.0.1:9/v1");
        assert_eq!(codex.ask(&access("t1"), "", "", &[], &schema()).await.unwrap_err().code, "AI_START_FAILED");
    }

    #[test]
    fn names_errors() {
        for (info, code) in [
            (json!("usageLimitExceeded"), "AI_USAGE_LIMIT"),
            (json!("unauthorized"), "AI_SIGNED_OUT"),
            (json!({"httpConnectionFailed": {"httpStatusCode": null}}), "AI_UNREACHABLE"),
            (json!({"httpConnectionFailed": {"httpStatusCode": 503}}), "AI_BUSY"),
            (Value::Null, "AI_FAILED"),
        ] {
            assert_eq!(turn_error(&json!({"message": "x", "codexErrorInfo": info})).code, code);
        }
    }
}
