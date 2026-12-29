//! 앱을 제거하며 자료까지 지울 때 설치 프로그램이 부른다(`--forget`, installer.nsh).
//! 자격 증명 관리자에 둔 값만 지운다. 자료 폴더는 설치 프로그램이 지운다.

use std::path::Path;
use std::time::Duration;

use crate::chatgpt::{self, ChatGpt};
use crate::secrets;
use crate::site_api::http_client;
use crate::store::Store;

/// 하나를 못 지워도 나머지는 지운다. 화면이 없어 알릴 곳도 없다.
pub fn run(data: &Path) {
    let db = data.join("app.db");
    if db.exists() {
        for site in Store::open(&db).and_then(|store| store.sites()).unwrap_or_default() {
            let _ = secrets::delete(&site.id);
        }
    }
    if let Ok(http) = http_client() {
        let _ = tauri::async_runtime::block_on(async { tokio::time::timeout(Duration::from_secs(20), ChatGpt::new(http).logout()).await });
    }
    let _ = secrets::delete_login(chatgpt::LOGIN);
}
