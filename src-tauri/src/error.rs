use serde::Serialize;

/// 화면으로 가는 오류. 화면은 `code` 로 분기하고 `message` 를 보여 준다.
/// 사이트가 준 오류는 사이트의 `error_code`·`message` 를 그대로 담는다.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct AppError {
    pub code: String,
    pub message: String,
}

pub type AppResult<T> = Result<T, AppError>;

impl AppError {
    pub fn new(code: &str, message: impl Into<String>) -> Self {
        Self { code: code.into(), message: message.into() }
    }
}

impl std::fmt::Display for AppError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}: {}", self.code, self.message)
    }
}

impl std::error::Error for AppError {}

impl From<rusqlite::Error> for AppError {
    fn from(e: rusqlite::Error) -> Self {
        Self::new("LOCAL_STORE_FAILED", format!("앱 저장소를 읽거나 쓰지 못했습니다. ({e})"))
    }
}

impl From<keyring::Error> for AppError {
    fn from(e: keyring::Error) -> Self {
        Self::new("CREDENTIAL_STORE_FAILED", format!("Windows 자격 증명 관리자를 쓰지 못했습니다. ({e})"))
    }
}
