//! The database master key in the OS keychain (`docs/SPEC.md` §4.1, §14.1).
//!
//! The shell never writes the key to disk and never passes it in argv or the environment. A missing entry is created
//! once; a corrupt entry or an unavailable keychain reports the key-loss state and the shell refuses to start the
//! engine, so it never silently encrypts a new database under a key the user cannot recover.

const SERVICE: &str = "com.overture.desktop";
const ACCOUNT: &str = "engine-db-master-key";

/// What the shell found when it looked for the database key.
#[derive(Debug)]
pub enum KeyOutcome {
    /// A usable key, read or freshly created and stored in the keychain.
    Ready(String),
    /// An entry exists but is not a 32-byte base64 key; the user must import the recovery file or start fresh.
    Lost(String),
    /// The keychain is locked or absent, so the engine cannot open the database.
    Unavailable(String),
}

/// Whether a keychain value is the canonical base64 form of a 32-byte master key.
pub fn is_valid_key(value: &str) -> bool {
    use base64::engine::general_purpose::STANDARD;
    use base64::Engine;

    match STANDARD.decode(value) {
        Ok(bytes) => bytes.len() == 32 && STANDARD.encode(&bytes) == value,
        Err(_) => false,
    }
}

fn new_key() -> Result<String, String> {
    use base64::engine::general_purpose::STANDARD;
    use base64::Engine;

    let mut bytes = [0u8; 32];

    getrandom::fill(&mut bytes).map_err(|error| format!("no CSPRNG available: {error}"))?;

    Ok(STANDARD.encode(bytes))
}

/// A fresh key for the recovery-mode engine, before the user imports the real one. It is never written to disk.
pub fn temporary_key() -> Result<String, String> {
    new_key()
}

/// Stores a recovered key after the engine proved the recovery file and passphrase (`docs/SPEC.md` §14.1).
pub fn store(secret: &str) -> Result<(), String> {
    if !is_valid_key(secret) {
        return Err("the recovered key is not a 32-byte base64 key".to_string());
    }

    let entry = keyring::Entry::new(SERVICE, ACCOUNT)
        .map_err(|error| format!("keychain unavailable: {error}"))?;

    entry
        .set_password(secret)
        .map_err(|error| format!("could not store the recovered key: {error}"))
}

/// Reads the key, creating and storing one on first launch.
pub fn load_or_create() -> KeyOutcome {
    let entry = match keyring::Entry::new(SERVICE, ACCOUNT) {
        Ok(entry) => entry,
        Err(error) => return KeyOutcome::Unavailable(format!("keychain unavailable: {error}")),
    };

    match entry.get_password() {
        Ok(secret) if is_valid_key(&secret) => KeyOutcome::Ready(secret),
        Ok(_) => KeyOutcome::Lost("the keychain entry is not a 32-byte base64 key".to_string()),
        Err(keyring::Error::NoEntry) => match new_key() {
            Ok(secret) => match entry.set_password(&secret) {
                Ok(()) => KeyOutcome::Ready(secret),
                Err(error) => {
                    KeyOutcome::Unavailable(format!("could not store the new key: {error}"))
                }
            },
            Err(error) => KeyOutcome::Unavailable(error),
        },
        Err(error) => KeyOutcome::Unavailable(format!("could not read the keychain: {error}")),
    }
}

#[cfg(test)]
mod tests {
    use super::is_valid_key;

    use base64::engine::general_purpose::STANDARD;
    use base64::Engine;

    #[test]
    fn accepts_only_the_canonical_base64_of_a_32_byte_key() {
        let key = STANDARD.encode([7u8; 32]);

        assert!(is_valid_key(&key));
        assert!(!is_valid_key(&STANDARD.encode([7u8; 31])));
        assert!(!is_valid_key(&"a".repeat(64)));
        assert!(!is_valid_key("not-base64"));
        assert!(!is_valid_key(""));
    }

    #[test]
    fn a_temporary_recovery_mode_key_is_a_real_key() {
        let key = super::temporary_key().expect("a CSPRNG is available");

        assert!(is_valid_key(&key));
    }
}
