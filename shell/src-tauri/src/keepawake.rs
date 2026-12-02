//! Keep-awake policy (`docs/SPEC.md` §4.1).
//!
//! The shell holds an OS no-sleep assertion while the setting is on and the machine is plugged in, or while a fill is
//! running. The assertion is released the moment neither is true, so a laptop on battery still sleeps normally.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use tauri::Manager;

/// The rule the monitor applies. A pure function so the decision is testable without an OS assertion.
pub fn should_hold(enabled: bool, on_ac_power: Option<bool>, fill_running: bool) -> bool {
    if !enabled {
        return false;
    }

    fill_running || on_ac_power.unwrap_or(true)
}

/// The managed keep-awake state: the setting, the fill flag and the live assertion.
pub struct KeepAwakeController {
    enabled: AtomicBool,
    fill_running: AtomicBool,
    stop: AtomicBool,
    assertion: Mutex<Option<keepawake::KeepAwake>>,
}

impl KeepAwakeController {
    pub fn new(enabled: bool) -> Self {
        Self {
            enabled: AtomicBool::new(enabled),
            fill_running: AtomicBool::new(false),
            stop: AtomicBool::new(false),
            assertion: Mutex::new(None),
        }
    }

    /// Changes the setting and applies it immediately.
    pub fn set_enabled(&self, enabled: bool) {
        self.enabled.store(enabled, Ordering::Relaxed);
        self.apply();
    }

    /// Marks whether a fill is running. The executor hook that toggles it lands with P8/P9; the policy already
    /// honours it so the assertion covers a fill even on battery once that hook is wired.
    #[allow(dead_code)]
    pub fn set_fill_running(&self, running: bool) {
        self.fill_running.store(running, Ordering::Relaxed);
        self.apply();
    }

    /// Acquires or releases the OS assertion to match the policy.
    pub fn apply(&self) {
        let hold = should_hold(
            self.enabled.load(Ordering::Relaxed),
            crate::power::on_ac_power(),
            self.fill_running.load(Ordering::Relaxed),
        );
        let mut assertion = self
            .assertion
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);

        if !hold {
            *assertion = None;
            return;
        }

        if assertion.is_some() {
            return;
        }

        let created = keepawake::Builder::default()
            .idle(true)
            .sleep(true)
            .display(false)
            .reason("Overture is preparing or submitting an application")
            .app_name("Overture")
            .app_reverse_domain("com.overture.desktop")
            .create();

        match created {
            Ok(guard) => *assertion = Some(guard),
            Err(error) => eprintln!("overture: could not hold the no-sleep assertion: {error}"),
        }
    }
}

/// Re-evaluates the policy every minute while the app runs.
pub fn start_monitor(app: tauri::AppHandle) {
    std::thread::spawn(move || loop {
        {
            let controller = app.state::<KeepAwakeController>();

            if controller.stop.load(Ordering::Relaxed) {
                break;
            }

            controller.set_enabled(crate::settings::load(&app).keep_awake);
        }

        std::thread::sleep(Duration::from_secs(60));
    });
}

/// Stops the monitor and releases the assertion on exit.
pub fn release(app: &tauri::AppHandle) {
    if let Some(controller) = app.try_state::<KeepAwakeController>() {
        controller.stop.store(true, Ordering::Relaxed);
        let mut assertion = controller
            .assertion
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);

        *assertion = None;
    }
}

#[cfg(test)]
mod tests {
    use super::should_hold;

    #[test]
    fn holds_on_wall_power_and_during_a_fill() {
        assert!(should_hold(true, Some(true), false));
        assert!(should_hold(true, Some(false), true));
        assert!(!should_hold(true, Some(false), false));
    }

    #[test]
    fn holds_when_power_state_is_unknown_and_never_when_disabled() {
        assert!(should_hold(true, None, false));
        assert!(!should_hold(false, Some(true), true));
        assert!(!should_hold(false, None, false));
    }
}
