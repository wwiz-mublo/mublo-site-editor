//! AI 요청의 흐름. 로그인(`chatgpt.rs`)에서 받은 토큰으로 Codex(`codex.rs`)에 묻는다.

use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use reqwest::Client;
use serde_json::Value;
use tokio::sync::Notify;
use tokio::time::timeout;

use crate::chatgpt::{API, Account, ChatGpt};
use crate::codex::Codex;
use crate::error::{AppError, AppResult};

const LIMIT: Duration = Duration::from_secs(10 * 60);

pub struct Ai {
    chatgpt: Arc<ChatGpt>,
    codex: Codex,
    cancel: Notify,
}

impl Ai {
    /// `exe` 는 앱에 담은 Codex 실행 파일, `home` 은 앱 전용 Codex 자료 폴더.
    pub fn new(http: Client, exe: PathBuf, home: PathBuf) -> Self {
        Self { chatgpt: Arc::new(ChatGpt::new(http)), codex: Codex::new(exe, home, API), cancel: Notify::new() }
    }

    pub async fn account(&self) -> AppResult<Account> {
        self.chatgpt.account().await
    }

    pub async fn login(&self, other: bool, open_browser: impl FnOnce(&str) -> std::io::Result<()>) -> AppResult<Account> {
        self.cancellable(self.chatgpt.login(other, open_browser)).await?;
        self.account().await
    }

    pub async fn logout(&self) -> AppResult<bool> {
        self.codex.stop().await;
        self.chatgpt.logout().await
    }

    /// 한 번 묻고 `schema` 에 맞는 JSON 글을 받는다. `images` 는 함께 보여 줄 그림의 data URL이다. 앞 대화는 이어지지 않는다.
    pub async fn ask(&self, system: &str, user: &str, images: &[String], schema: &Value) -> AppResult<String> {
        let result = self
            .cancellable(async {
                let access = self.chatgpt.access().await?;
                match self.codex.ask(&access, system, user, images, schema).await {
                    Err(e) if e.code == "AI_SIGNED_OUT" => {}
                    result => return result,
                }
                // 만료되기 전에 막힌 토큰일 수 있으니 한 번만 갱신해 다시 묻는다.
                self.chatgpt.reject(&access.token).await;
                let access = self.chatgpt.access().await?;
                self.codex.ask(&access, system, user, images, schema).await
            })
            .await;
        if result.as_ref().is_err_and(|e| e.code == "AI_CANCELLED" || e.code == "AI_TIMEOUT") {
            self.codex.stop().await;
        }
        result
    }

    /// 진행 중인 로그인이나 요청을 멈춘다.
    pub fn cancel(&self) {
        self.cancel.notify_waiters();
    }

    async fn cancellable<T>(&self, work: impl Future<Output = AppResult<T>>) -> AppResult<T> {
        tokio::select! {
            result = timeout(LIMIT, work) => result.unwrap_or_else(|_| Err(AppError::new("AI_TIMEOUT", "너무 오래 걸려 멈췄습니다. 다시 시도해 주세요."))),
            () = self.cancel.notified() => Err(AppError::new("AI_CANCELLED", "중단했습니다.")),
        }
    }
}
