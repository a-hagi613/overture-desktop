//! The Overture account server the desktop talks to (`docs/SPEC.md` §4.2, §11.1).
//!
//! One build-config value, not a literal in every file: a local build defaults to the live `overture-next` Worker,
//! and `OVERTURE_SERVER_ORIGIN` overrides it for a development Worker. The shell passes the same origin to the
//! engine over stdin and injects it into the UI.

/// The live `overture-next` Worker.
pub const DEFAULT_SERVER_ORIGIN: &str = "https://overture-next.abdullahi-hagi98.workers.dev";

/// Overrides the account origin for a development Worker.
pub const SERVER_ORIGIN_ENV: &str = "OVERTURE_SERVER_ORIGIN";

fn normalise(value: &str) -> Option<String> {
    let url = tauri::Url::parse(value.trim()).ok()?;

    if url.scheme() != "http" && url.scheme() != "https" {
        return None;
    }

    if url.host().is_none() {
        return None;
    }

    Some(url.origin().ascii_serialization())
}

/// Reads the account origin from one configured value.
///
/// An http(s) origin is normalised to scheme, host and port; anything else falls back to the live Worker, so a
/// typo can never point the desktop at an unexpected host.
pub fn server_origin_from(configured: Option<String>) -> String {
    configured
        .and_then(|value| normalise(&value))
        .unwrap_or_else(|| DEFAULT_SERVER_ORIGIN.to_string())
}

/// The account origin this run uses: the environment override, else the live Worker.
pub fn server_origin() -> String {
    server_origin_from(std::env::var(SERVER_ORIGIN_ENV).ok())
}

#[cfg(test)]
mod tests {
    use super::{server_origin_from, DEFAULT_SERVER_ORIGIN};

    #[test]
    fn defaults_to_the_live_worker() {
        assert_eq!(server_origin_from(None), DEFAULT_SERVER_ORIGIN);
    }

    #[test]
    fn normalises_a_valid_origin() {
        assert_eq!(
            server_origin_from(Some(
                "https://overture-next.example.workers.dev/".to_string()
            )),
            "https://overture-next.example.workers.dev"
        );
        assert_eq!(
            server_origin_from(Some("http://127.0.0.1:8787".to_string())),
            "http://127.0.0.1:8787"
        );
    }

    #[test]
    fn refuses_a_value_that_is_not_an_http_origin() {
        assert_eq!(
            server_origin_from(Some("file:///etc/passwd".to_string())),
            DEFAULT_SERVER_ORIGIN
        );
        assert_eq!(
            server_origin_from(Some("not a url".to_string())),
            DEFAULT_SERVER_ORIGIN
        );
    }
}
