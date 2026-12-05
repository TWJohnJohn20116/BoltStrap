//! Multi-instance support via the two Win32 objects Roblox uses for its
//! singleton check.
//!
//! Holding `ROBLOX_singletonMutex` (and signalling `ROBLOX_singletonEvent`)
//! makes every additional client believe it is the only instance. Nothing here
//! touches the Roblox process, its memory or its binary.

use windows::core::w;
use windows::Win32::Foundation::{CloseHandle, HANDLE};
use windows::Win32::System::Threading::{CreateEventW, CreateMutexW};

use crate::error::{AppError, ErrorCode};
use crate::state::AppState;

pub const SINGLETON_MUTEX: &str = "ROBLOX_singletonMutex";
pub const SINGLETON_EVENT: &str = "ROBLOX_singletonEvent";

/// Owns the two kernel handles for as long as multi-instance is enabled.
pub struct MultiInstanceGuard {
    mutex: HANDLE,
    event: HANDLE,
}

// HANDLE is a raw pointer wrapper; the handles are owned by this guard and only
// ever closed from Drop, so moving them across threads is sound.
unsafe impl Send for MultiInstanceGuard {}
unsafe impl Sync for MultiInstanceGuard {}

impl MultiInstanceGuard {
    /// Create (or open) both singleton objects and keep them alive.
    pub fn acquire() -> Result<Self, AppError> {
        unsafe {
            let mutex = CreateMutexW(None, true, w!("ROBLOX_singletonMutex")).map_err(|err| {
                AppError::with_details(
                    ErrorCode::ProcessLaunchFailed,
                    format!("CreateMutexW({SINGLETON_MUTEX}): {}", err.message()),
                )
            })?;

            let event =
                CreateEventW(None, true, false, w!("ROBLOX_singletonEvent")).map_err(|err| {
                    let _ = CloseHandle(mutex);
                    AppError::with_details(
                        ErrorCode::ProcessLaunchFailed,
                        format!("CreateEventW({SINGLETON_EVENT}): {}", err.message()),
                    )
                })?;

            Ok(Self { mutex, event })
        }
    }
}

impl Drop for MultiInstanceGuard {
    fn drop(&mut self) {
        unsafe {
            let _ = CloseHandle(self.mutex);
            let _ = CloseHandle(self.event);
        }
    }
}

/// Acquire the guard and remember the holder PID. Idempotent.
pub fn enable(state: &AppState) -> Result<(), AppError> {
    let mut slot = AppState::lock(&state.multi_instance);
    if slot.is_some() {
        return Ok(());
    }

    *slot = Some(MultiInstanceGuard::acquire()?);
    *AppState::lock(&state.singleton_holder_pid) = Some(std::process::id());
    Ok(())
}

/// Release the guard so the next client behaves like a normal single instance.
pub fn disable(state: &AppState) {
    let mut slot = AppState::lock(&state.multi_instance);
    *slot = None;
    *AppState::lock(&state.singleton_holder_pid) = None;
}

/// Apply the `multiInstanceEnabled` configuration flag.
pub fn apply_setting(state: &AppState, enabled: bool) -> Result<(), AppError> {
    if enabled {
        enable(state)
    } else {
        disable(state);
        Ok(())
    }
}
