//! Optional watcher for item text copied in game (Windows and macOS).
//!
//! The clipboard is only read while the game window is focused, so copies made anywhere
//! else are never looked at. It only listens: nothing is sent to the game.

use std::sync::atomic::{AtomicBool, Ordering};

#[derive(Default)]
pub struct Watch(pub std::sync::Arc<AtomicBool>);

pub const SUPPORTED: bool = cfg!(any(windows, target_os = "macos"));

const GAME: &str = "Path of Exile 2";

/// Changes every time something is copied; reading it doesn't read the clipboard.
#[cfg(windows)]
fn change_count() -> i64 {
    unsafe { windows_sys::Win32::System::DataExchange::GetClipboardSequenceNumber() }.into()
}

#[cfg(windows)]
fn game_focused() -> bool {
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowTextW};
    let window = unsafe { GetForegroundWindow() };
    let mut title = [0u16; 64];
    let len = unsafe { GetWindowTextW(window, title.as_mut_ptr(), title.len() as i32) };
    String::from_utf16_lossy(&title[..len.max(0) as usize]) == GAME && game_process(window)
}

/// An Explorer window on the game's folder has the same title, so check the program too.
#[cfg(windows)]
fn game_process(window: windows_sys::Win32::Foundation::HWND) -> bool {
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::Threading::{OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION};
    use windows_sys::Win32::UI::WindowsAndMessaging::GetWindowThreadProcessId;
    let mut pid = 0;
    unsafe { GetWindowThreadProcessId(window, &mut pid) };
    let process = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
    if process.is_null() {
        return false;
    }
    let mut path = [0u16; 1024];
    let mut len = path.len() as u32;
    let ok = unsafe { QueryFullProcessImageNameW(process, 0, path.as_mut_ptr(), &mut len) };
    unsafe { CloseHandle(process) };
    let path = String::from_utf16_lossy(&path[..len as usize]);
    // PathOfExile.exe, PathOfExileSteam.exe and their variants.
    ok != 0 && path.rsplit('\\').next().is_some_and(|exe| exe.to_ascii_lowercase().starts_with("pathofexile"))
}

#[cfg(target_os = "macos")]
fn change_count() -> i64 {
    objc2::rc::autoreleasepool(|_| objc2_app_kit::NSPasteboard::generalPasteboard().changeCount() as i64)
}

/// By application name: window titles need the screen recording permission on macOS.
#[cfg(target_os = "macos")]
fn game_focused() -> bool {
    objc2::rc::autoreleasepool(|_| {
        objc2_app_kit::NSWorkspace::sharedWorkspace()
            .frontmostApplication()
            .and_then(|app| app.localizedName())
            .is_some_and(|name| name.to_string() == GAME)
    })
}

#[cfg(any(windows, target_os = "macos"))]
pub fn spawn(app: tauri::AppHandle, enabled: std::sync::Arc<AtomicBool>) {
    use std::time::Duration;
    use tauri::Emitter;
    std::thread::spawn(move || {
        let mut seen = 0;
        let mut was_focused = false;
        loop {
            std::thread::sleep(Duration::from_millis(200));
            let seq = change_count();
            if !enabled.load(Ordering::Relaxed) {
                (seen, was_focused) = (seq, false);
                continue;
            }
            // Focused on the previous tick too, so something copied elsewhere right
            // before switching to the game isn't picked up.
            let focused = game_focused();
            let in_game = focused && was_focused;
            was_focused = focused;
            if seq == seen {
                continue;
            }
            if !in_game {
                seen = seq;
                continue;
            }
            match arboard::Clipboard::new().and_then(|mut c| c.get_text()) {
                // Something else has the clipboard open: try again next tick.
                Err(arboard::Error::ClipboardOccupied) => continue,
                Ok(text) if text.contains("Rarity:") => {
                    let _ = app.emit("game-item-copied", text);
                }
                _ => {}
            }
            seen = seq;
        }
    });
}

#[cfg(not(any(windows, target_os = "macos")))]
pub fn spawn(_app: tauri::AppHandle, _enabled: std::sync::Arc<AtomicBool>) {}

#[tauri::command]
pub fn set_clipboard_watch(watch: tauri::State<Watch>, on: bool) {
    watch.0.store(on, Ordering::Relaxed);
}
