//! 사이트 접속 정보와 ChatGPT 로그인 정보. Windows 자격 증명 관리자에만 두고 파일·로그·화면으로 내보내지 않는다.

use std::sync::{Mutex, MutexGuard, PoisonError};

use keyring::Entry;
use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};

const SERVICE: &str = "com.mublo.site-editor";

/// 자격 증명 관리자는 여러 곳에서 동시에 쓰면 항목이 달라도 방금 쓴 값을 잃기도 한다. 한 번에 하나씩만 다룬다.
static STORE: Mutex<()> = Mutex::new(());

/// ID 와 비밀값을 한 항목으로 저장해 둘이 어긋나지 않게 한다. Debug 를 만들지 않는다.
#[derive(Serialize, Deserialize)]
pub struct Credential {
    pub client_id: String,
    pub secret: String,
}

/// ChatGPT 로그인 정보. `host` 와 `client_id` 는 로그아웃해도 남겨 다시 로그인할 때 쓴다.
#[derive(Serialize, Deserialize)]
pub struct Login {
    /// 이 PC 를 구분하는 임의의 값
    pub host: String,
    pub client_id: Option<String>,
    pub email: Option<String>,
    pub refresh_token: Option<String>,
}

pub fn save(site_id: &str, credential: &Credential) -> AppResult<()> {
    let json = serde_json::to_string(credential).expect("문자열 두 개는 항상 직렬화된다");
    let _one = one();
    Ok(entry(site_id)?.set_password(&json)?)
}

pub fn load(site_id: &str) -> AppResult<Credential> {
    let missing = || AppError::new("CREDENTIAL_MISSING", "저장된 접속 정보가 없습니다. 사이트를 다시 연결해 주세요.");
    let _one = one();
    match entry(site_id)?.get_password() {
        Ok(json) => serde_json::from_str(&json).map_err(|_| missing()),
        Err(keyring::Error::NoEntry) => Err(missing()),
        Err(e) => Err(e.into()),
    }
}

pub fn delete(site_id: &str) -> AppResult<()> {
    let _one = one();
    match entry(site_id)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.into()),
    }
}

/// 자격 증명 하나에 2560바이트까지 담긴다. UTF-16 으로 바뀌어 반으로 줄지 않도록 바이트로 저장한다.
pub fn save_login(name: &str, login: &Login) -> AppResult<()> {
    let json = serde_json::to_vec(login).expect("문자열만 있어 항상 직렬화된다");
    let _one = one();
    Ok(Entry::new(SERVICE, name)?.set_secret(&json)?)
}

pub fn load_login(name: &str) -> AppResult<Option<Login>> {
    let _one = one();
    match Entry::new(SERVICE, name)?.get_secret() {
        Ok(json) => Ok(serde_json::from_slice(&json).ok()),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e.into()),
    }
}

pub fn delete_login(name: &str) -> AppResult<()> {
    let _one = one();
    match Entry::new(SERVICE, name)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.into()),
    }
}

fn one() -> MutexGuard<'static, ()> {
    STORE.lock().unwrap_or_else(PoisonError::into_inner)
}

fn entry(site_id: &str) -> keyring::Result<Entry> {
    Entry::new(SERVICE, &format!("site:{site_id}"))
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn round_trips_through_credential_manager() {
        let id = format!("test-{}", uuid::Uuid::new_v4());
        save(&id, &Credential { client_id: "app_x".into(), secret: "비밀".into() }).unwrap();
        let loaded = load(&id);
        delete(&id).unwrap();
        let loaded = loaded.unwrap();
        assert_eq!((loaded.client_id.as_str(), loaded.secret.as_str()), ("app_x", "비밀"));
        assert_eq!(load(&id).err().unwrap().code, "CREDENTIAL_MISSING");
        delete(&id).unwrap();
    }

    #[test]
    fn keeps_a_long_login() {
        let name = format!("test-{}", uuid::Uuid::new_v4());
        assert!(load_login(&name).unwrap().is_none());
        let token = "r".repeat(2000);
        save_login(&name, &Login { host: "h".into(), client_id: None, email: None, refresh_token: Some(token.clone()) }).unwrap();
        let loaded = load_login(&name);
        delete_login(&name).unwrap();
        assert_eq!(loaded.unwrap().unwrap().refresh_token, Some(token));
    }

    #[test]
    fn keeps_what_many_write_at_once() {
        std::thread::scope(|scope| {
            for _ in 0..4 {
                scope.spawn(|| {
                    for n in 0..60 {
                        let name = format!("test-{}", uuid::Uuid::new_v4());
                        save_login(&name, &Login { host: n.to_string(), client_id: None, email: None, refresh_token: None }).unwrap();
                        let loaded = load_login(&name);
                        delete_login(&name).unwrap();
                        assert_eq!(loaded.unwrap().unwrap().host, n.to_string());
                    }
                });
            }
        });
    }
}
