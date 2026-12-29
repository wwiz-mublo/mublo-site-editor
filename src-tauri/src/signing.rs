//! AppConnect 플러그인의 요청 서명. 규격은 mublo 저장소의 plugins/AppConnect/README.md.

use hmac::{Hmac, KeyInit, Mac};
use sha2::{Digest, Sha256};

/// `path` 는 쿼리를 뺀 경로다.
pub fn sign(secret: &str, timestamp: &str, nonce: &str, method: &str, path: &str, body: &[u8]) -> String {
    let payload = [timestamp, nonce, method, path, &hex(&Sha256::digest(body))].join("\n");
    let mut mac = Hmac::<Sha256>::new_from_slice(secret.as_bytes()).expect("HMAC 은 모든 길이의 키를 받는다");
    mac.update(payload.as_bytes());
    hex(&mac.finalize().into_bytes())
}

pub fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

#[cfg(test)]
mod tests {
    /// 플러그인의 AppAuthenticatorTest::testSignatureVectorIsStable 과 같은 값.
    #[test]
    fn matches_plugin_vector() {
        let signature = super::sign(
            "test-secret",
            "1800000000",
            "0123456789abcdef0123456789abcdef",
            "POST",
            "/api/v1/site-editor/plans/validate",
            br#"{"schema_version":1}"#,
        );
        assert_eq!(signature, "c4405e795e099d9172ca5f9f4c056c6b950f0635f863903ac1d5b68dc8e37ce6");
    }
}
