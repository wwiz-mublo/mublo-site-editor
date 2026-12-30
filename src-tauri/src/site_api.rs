//! 사이트 편집 API 호출. 계약은 mublo 저장소의 docs/reference/site-editor-protocol.md.

use std::time::{Duration, SystemTime, UNIX_EPOCH};

use reqwest::{Client, Method, StatusCode, redirect::Policy};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use url::Url;
use uuid::Uuid;

use crate::error::{AppError, AppResult};
use crate::secrets::Credential;
use crate::signing::sign;

const PROTOCOL_VERSION: i64 = 1;
const CALL_LIMIT: Duration = Duration::from_secs(60);
/// 느린 인터넷에서도 그림 하나를 다 올릴 시간
const UPLOAD_LIMIT: Duration = Duration::from_secs(5 * 60);

pub fn http_client() -> reqwest::Result<Client> {
    Client::builder()
        .user_agent("MubloSiteEditor")
        // 서명한 헤더가 다른 주소로 따라가지 않게 한다.
        .redirect(Policy::none())
        .connect_timeout(Duration::from_secs(10))
        .timeout(CALL_LIMIT)
        .build()
}

pub struct SiteApi<'a> {
    pub http: &'a Client,
    pub site: Url,
    pub credential: Credential,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct Connection {
    pub scopes: Vec<String>,
    pub tools: Vec<Tool>,
    pub max_operations: u32,
    /// 미리보기가 열려 있는 시간(분)
    pub preview_minutes: u32,
    /// 사이트의 MUBLO 버전. 1.13.0 은 알려 주지 않는다. 할 수 있는 일은 이 값이 아니라 `tools` 로 판단한다.
    pub mublo_version: Option<String>,
}

/// 사이트가 쓸 수 있다고 알려 준 도구와 고를 수 있는 값. 설명은 AI 에 그대로 준다.
#[derive(Debug, Serialize, Deserialize, PartialEq)]
pub struct Tool {
    pub tool: String,
    pub target: String,
    pub input: String,
    pub summary: String,
    pub options: Value,
}

impl SiteApi<'_> {
    /// 연결 확인. 앱이 아는 프로토콜 버전인지도 본다.
    pub async fn connection(&self) -> AppResult<Connection> {
        #[derive(Deserialize)]
        struct Capabilities {
            scopes: Vec<String>,
            tools: Vec<Tool>,
            max_operations: u32,
            preview: Preview,
            mublo_version: Option<String>,
        }
        #[derive(Deserialize)]
        struct Preview {
            ttl_minutes: u32,
        }

        let data = self.call(Method::GET, "capabilities", None).await?;
        if data["protocol_version"].as_i64() != Some(PROTOCOL_VERSION) {
            return Err(AppError::new("PROTOCOL_UNSUPPORTED", "이 사이트를 편집하려면 앱을 업데이트해야 합니다."));
        }
        let capabilities: Capabilities = serde_json::from_value(data).map_err(|_| unexpected_response())?;
        Ok(Connection {
            scopes: capabilities.scopes,
            tools: capabilities.tools,
            max_operations: capabilities.max_operations,
            preview_minutes: capabilities.preview.ttl_minutes,
            mublo_version: capabilities.mublo_version,
        })
    }

    /// 이미지 파일을 자료로 올린다. `name` 은 URL 인코딩한 파일 이름이다.
    pub async fn upload(&self, name: &str, bytes: Vec<u8>) -> AppResult<Value> {
        self.send(Method::POST, &format!("assets?name={name}"), "application/octet-stream", bytes, UPLOAD_LIMIT).await
    }

    /// 서명해서 부르고 응답의 `data` 를 돌려준다. `path` 는 `/api/v1/site-editor/` 뒤쪽이다.
    pub async fn call(&self, method: Method, path: &str, body: Option<&Value>) -> AppResult<Value> {
        let body = body.map(Value::to_string).unwrap_or_default().into_bytes();
        self.send(method, path, "application/json", body, CALL_LIMIT).await
    }

    async fn send(&self, method: Method, path: &str, content_type: &str, body: Vec<u8>, limit: Duration) -> AppResult<Value> {
        let url = self.site.join("/api/v1/site-editor/").and_then(|base| base.join(path)).map_err(|_| unexpected_response())?;
        let timestamp = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs().to_string();
        let nonce = Uuid::new_v4().simple().to_string();
        let signature = sign(&self.credential.secret, &timestamp, &nonce, method.as_str(), url.path(), &body);

        let mut request = self
            .http
            .request(method, url)
            .timeout(limit)
            .header("Accept", "application/json")
            .header("X-Mublo-Client", &self.credential.client_id)
            .header("X-Mublo-Timestamp", timestamp)
            .header("X-Mublo-Nonce", nonce)
            .header("X-Mublo-Signature", signature);
        if !body.is_empty() {
            request = request.header("Content-Type", content_type).body(body);
        }

        let response = request.send().await.map_err(network_error)?;
        let status = response.status();
        if status.is_redirection() {
            let target = response.headers().get("Location").and_then(|v| v.to_str().ok()).unwrap_or("다른 주소");
            return Err(AppError::new(
                "SITE_REDIRECTED",
                format!("사이트가 {target}(으)로 넘깁니다. 브라우저 주소창에 보이는 주소를 그대로 입력해 주세요."),
            ));
        }
        if status == StatusCode::PAYLOAD_TOO_LARGE {
            return Err(AppError::new("SITE_TOO_LARGE", "사이트 서버가 받을 수 있는 크기를 넘었습니다."));
        }
        let challenged = response.headers().get("cf-mitigated").is_some_and(|v| v == "challenge");
        let bytes = response.bytes().await.map_err(network_error)?;
        if challenged || is_browser_check(&bytes) {
            return Err(AppError::new(
                "SITE_BLOCKED_BY_HOST",
                "호스팅이나 보안 서비스가 앱의 접속을 막고 있습니다. 브라우저만 들여보내는 일부 무료 호스팅에서는 사이트 에디터를 쓸 수 없습니다.",
            ));
        }
        parse(status.is_success(), &bytes)
    }
}

/// InfinityFree 같은 무료 호스팅이 사이트 대신 보내는 브라우저 확인 페이지인지 본다.
fn is_browser_check(bytes: &[u8]) -> bool {
    let text = String::from_utf8_lossy(bytes);
    text.trim_start().starts_with('<') && text.contains("slowAES.decrypt(") && text.contains("__test=")
}

fn parse(ok: bool, bytes: &[u8]) -> AppResult<Value> {
    #[derive(Deserialize)]
    struct Envelope {
        success: bool,
        #[serde(default)]
        message: Option<String>,
        #[serde(default)]
        data: Value,
    }

    let envelope: Envelope = serde_json::from_slice(bytes).map_err(|_| unexpected_response())?;
    if ok && envelope.success {
        return Ok(envelope.data);
    }
    let code = envelope.data["error_code"].as_str().unwrap_or("SITE_ERROR");
    let message = envelope.message.filter(|m| !m.is_empty()).unwrap_or_else(|| "사이트가 요청을 처리하지 못했습니다.".into());
    Err(AppError::new(code, message))
}

fn unexpected_response() -> AppError {
    AppError::new("SITE_RESPONSE_INVALID", "MUBLO 사이트의 응답이 아닙니다. 주소가 맞는지, 사이트가 MUBLO 1.13.0 이상인지 확인해 주세요.")
}

fn network_error(e: reqwest::Error) -> AppError {
    if e.is_timeout() {
        return AppError::new("SITE_TIMEOUT", "사이트가 제시간에 응답하지 않았습니다. 잠시 후 다시 시도해 주세요.");
    }
    let mut source = std::error::Error::source(&e);
    while let Some(cause) = source {
        if cause.to_string().to_lowercase().contains("certificate") {
            return AppError::new("SITE_CERTIFICATE_INVALID", "사이트의 보안 인증서를 확인할 수 없습니다.");
        }
        source = cause.source();
    }
    AppError::new("SITE_UNREACHABLE", "사이트에 연결하지 못했습니다. 주소와 인터넷 연결을 확인해 주세요.")
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use wiremock::matchers::{body_bytes, header, header_exists, method, path, query_param};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    async fn connection(response: ResponseTemplate) -> AppResult<Connection> {
        let server = MockServer::start().await;
        Mock::given(method("GET"))
            .and(path("/api/v1/site-editor/capabilities"))
            .and(header("X-Mublo-Client", "app_x"))
            .and(header_exists("X-Mublo-Signature"))
            .respond_with(response)
            .mount(&server)
            .await;
        let http = http_client().unwrap();
        SiteApi {
            http: &http,
            site: Url::parse(&server.uri()).unwrap(),
            credential: Credential { client_id: "app_x".into(), secret: "s".into() },
        }
        .connection()
        .await
    }

    fn success(data: Value) -> ResponseTemplate {
        ResponseTemplate::new(200).set_body_json(json!({"result": "success", "success": true, "message": null, "data": data}))
    }

    #[tokio::test]
    async fn reads_capabilities() {
        let tool = json!({"tool": "block.add", "target": "{slot}", "input": "{columns}", "summary": "추가", "options": []});
        let result = connection(success(json!({
            "protocol_version": 1, "scopes": ["site_editor.read"], "tools": [tool], "max_operations": 20,
            "preview": {"query": "_mublo_site_preview", "ttl_minutes": 30}
        })))
        .await;
        assert_eq!(
            result.unwrap(),
            Connection {
                scopes: vec!["site_editor.read".into()],
                tools: vec![serde_json::from_value(tool).unwrap()],
                max_operations: 20,
                preview_minutes: 30,
                mublo_version: None,
            }
        );
    }

    #[tokio::test]
    async fn reads_the_mublo_version() {
        let result = connection(success(json!({
            "protocol_version": 1, "scopes": [], "tools": [], "max_operations": 20, "preview": {"ttl_minutes": 30}, "mublo_version": "1.14.0"
        })))
        .await;
        assert_eq!(result.unwrap().mublo_version.as_deref(), Some("1.14.0"));
    }

    #[tokio::test]
    async fn maps_failures_to_codes() {
        let site_error = ResponseTemplate::new(503).set_body_json(json!({
            "result": "error", "success": false, "message": "꺼져 있습니다.", "data": {"error_code": "SITE_EDITOR_UNAVAILABLE"}
        }));
        for (response, code) in [
            (site_error, "SITE_EDITOR_UNAVAILABLE"),
            (success(json!({"protocol_version": 2, "anything": true})), "PROTOCOL_UNSUPPORTED"),
            (ResponseTemplate::new(200).set_body_string("<html>"), "SITE_RESPONSE_INVALID"),
            (
                ResponseTemplate::new(200).set_body_string(
                    r#"<html><body><script src="/aes.js"></script><script>document.cookie="__test="+toHex(slowAES.decrypt(c,2,a,b));</script></body></html>"#,
                ),
                "SITE_BLOCKED_BY_HOST",
            ),
            (ResponseTemplate::new(403).insert_header("cf-mitigated", "challenge").set_body_string("<html>"), "SITE_BLOCKED_BY_HOST"),
            (ResponseTemplate::new(301).insert_header("Location", "https://www.example.com/"), "SITE_REDIRECTED"),
        ] {
            assert_eq!(connection(response).await.unwrap_err().code, code);
        }
    }

    #[tokio::test]
    async fn uploads_image_bytes() {
        let server = MockServer::start().await;
        Mock::given(method("POST"))
            .and(path("/api/v1/site-editor/assets"))
            .and(query_param("name", "우리 로고&.png"))
            .and(header("Content-Type", "application/octet-stream"))
            .and(body_bytes(b"\x89PNG"))
            .respond_with(success(json!({"asset": {"asset_id": 3}})))
            .mount(&server)
            .await;
        let http = http_client().unwrap();
        let api = SiteApi { http: &http, site: Url::parse(&server.uri()).unwrap(), credential: Credential { client_id: "app_x".into(), secret: "s".into() } };
        let name = "%EC%9A%B0%EB%A6%AC%20%EB%A1%9C%EA%B3%A0%26.png";
        assert_eq!(api.upload(name, b"\x89PNG".to_vec()).await.unwrap()["asset"]["asset_id"], 3);
        // 이름표가 없는 요청은 받지 않는다.
        assert!(api.upload("x.png", b"\x89PNG".to_vec()).await.is_err());
    }

    #[tokio::test]
    async fn reports_unreachable_site() {
        let http = http_client().unwrap();
        let api = SiteApi {
            http: &http,
            site: Url::parse("http://127.0.0.1:1").unwrap(),
            credential: Credential { client_id: "app_x".into(), secret: "s".into() },
        };
        assert_eq!(api.connection().await.unwrap_err().code, "SITE_UNREACHABLE");
    }
}
