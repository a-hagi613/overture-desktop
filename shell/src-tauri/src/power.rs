//! AC power detection for the keep-awake policy (`docs/SPEC.md` §4.1).
//!
//! `None` means "unknown", and the policy then keeps the assertion: it is safer to hold it than to let a laptop sleep
//! in the middle of a fill.

/// Whether the machine is currently running from wall power.
pub fn on_ac_power() -> Option<bool> {
    platform_ac_power()
}

#[cfg(windows)]
fn platform_ac_power() -> Option<bool> {
    use windows_sys::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};

    let mut status = SYSTEM_POWER_STATUS::default();

    // SAFETY: `GetSystemPowerStatus` writes to the pointer we pass and returns 0 on failure; the struct is a plain
    // C layout and stays valid for the duration of the call.
    if unsafe { GetSystemPowerStatus(&mut status) } == 0 {
        return None;
    }

    match status.ACLineStatus {
        1 => Some(true),
        0 => Some(false),
        _ => None,
    }
}

#[cfg(target_os = "macos")]
fn platform_ac_power() -> Option<bool> {
    let output = std::process::Command::new("/usr/bin/pmset")
        .args(["-g", "batt"])
        .output()
        .ok()?;
    let text = String::from_utf8_lossy(&output.stdout);

    if text.contains("AC Power") {
        return Some(true);
    }

    if text.contains("Battery Power") {
        return Some(false);
    }

    None
}

#[cfg(all(unix, not(target_os = "macos")))]
fn platform_ac_power() -> Option<bool> {
    let directory = std::fs::read_dir("/sys/class/power_supply").ok()?;

    for entry in directory.flatten() {
        let name = entry.file_name();
        let name = name.to_string_lossy();

        if !(name.starts_with("AC") || name.starts_with("ADP")) {
            continue;
        }

        if let Ok(value) = std::fs::read_to_string(entry.path().join("online")) {
            return Some(value.trim() == "1");
        }
    }

    None
}

#[cfg(not(any(windows, unix)))]
fn platform_ac_power() -> Option<bool> {
    None
}
