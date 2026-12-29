use url::{Host, Url};

use crate::error::{AppError, AppResult};

/// 사용자가 적은 주소를 `https://example.com` 형태로 맞춘다.
///
/// 서명은 내용을 숨기지 않으므로 이 PC 안의 개발 사이트만 http 를 허용한다.
pub fn normalize(input: &str) -> AppResult<Url> {
    let invalid = || AppError::new("SITE_URL_INVALID", "사이트 주소를 확인해 주세요. 예: https://example.com");
    let input = input.trim();
    let has_scheme = input.contains("://");
    let mut url = Url::parse(&if has_scheme { input.to_owned() } else { format!("https://{input}") }).map_err(|_| invalid())?;
    if !matches!(url.scheme(), "http" | "https") || !url.username().is_empty() || url.password().is_some() {
        return Err(invalid());
    }
    let local = is_local(&url);
    if !has_scheme && local {
        url = Url::parse(&format!("http://{input}")).map_err(|_| invalid())?;
    }
    if url.scheme() == "http" && !local {
        return Err(AppError::new("HTTPS_REQUIRED", "https:// 로 시작하는 사이트만 연결할 수 있습니다."));
    }
    // Mublo 는 도메인 최상위에 설치된다. 관리자 주소를 붙여 넣어도 되게 경로는 버린다.
    url.set_path("/");
    url.set_query(None);
    url.set_fragment(None);
    Ok(url)
}

/// 저장하고 화면에 보여 줄 주소. 끝에 `/` 가 없다.
pub fn origin(url: &Url) -> String {
    url.origin().ascii_serialization()
}

fn is_local(url: &Url) -> bool {
    match url.host() {
        Some(Host::Domain(name)) => name == "localhost" || name.ends_with(".localhost"),
        Some(Host::Ipv4(ip)) => ip.is_loopback(),
        Some(Host::Ipv6(ip)) => ip.is_loopback(),
        None => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_addresses() {
        for (input, expected) in [
            ("example.com", "https://example.com"),
            (" https://Example.com/admin/dashboard?x=1#y ", "https://example.com"),
            ("https://example.com:8443/", "https://example.com:8443"),
            ("localhost:9310", "http://localhost:9310"),
            ("http://127.0.0.1:9310/", "http://127.0.0.1:9310"),
            ("http://[::1]:9310", "http://[::1]:9310"),
            ("https://localhost", "https://localhost"),
        ] {
            assert_eq!(origin(&normalize(input).unwrap()), expected, "{input}");
        }
    }

    #[test]
    fn rejects_unsafe_addresses() {
        for (input, code) in [
            ("", "SITE_URL_INVALID"),
            ("ftp://example.com", "SITE_URL_INVALID"),
            ("https://user:pw@example.com", "SITE_URL_INVALID"),
            ("http://example.com", "HTTPS_REQUIRED"),
            ("http://localhost.example.com", "HTTPS_REQUIRED"),
            ("http://192.168.0.10", "HTTPS_REQUIRED"),
        ] {
            assert_eq!(normalize(input).unwrap_err().code, code, "{input}");
        }
    }
}
