pub mod session;

use std::{
    io::{Read, Write},
    net::TcpListener,
    sync::{Arc, Mutex},
    thread,
};
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_notification::NotificationExt;

#[cfg(desktop)]
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Manager, WindowEvent, Wry,
};
#[cfg(desktop)]
use tauri_plugin_autostart::{MacosLauncher, ManagerExt as AutostartExt};

pub struct SharedAppState {
    #[cfg(desktop)]
    status_item: Mutex<Option<MenuItem<Wry>>>,
    api_token: Arc<Mutex<String>>,
    queue_summary_json: Arc<Mutex<String>>,
}

#[tauri::command]
fn update_tray_status(state: State<'_, SharedAppState>, status_text: String) -> Result<(), String> {
    #[cfg(desktop)]
    {
        if let Ok(guard) = state.status_item.lock() {
            if let Some(item) = guard.as_ref() {
                item.set_text(status_text).map_err(|e| e.to_string())?;
            }
        }
    }
    #[cfg(not(desktop))]
    {
        let _ = (&state, status_text);
    }
    Ok(())
}

#[tauri::command]
fn sync_local_api_state(
    state: State<'_, SharedAppState>,
    api_token: String,
    summary_json: String,
) -> Result<(), String> {
    if let Ok(mut tok) = state.api_token.lock() {
        if !api_token.trim().is_empty() {
            *tok = api_token;
        }
    }
    if let Ok(mut sum) = state.queue_summary_json.lock() {
        *sum = summary_json;
    }
    Ok(())
}

#[tauri::command]
fn notify_os(app: AppHandle, title: String, body: String) -> Result<(), String> {
    app.notification()
        .builder()
        .title(title)
        .body(body)
        .show()
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn set_autostart(app: AppHandle, enabled: bool) -> Result<bool, String> {
    #[cfg(desktop)]
    {
        let mgr = app.autolaunch();
        if enabled {
            mgr.enable().map_err(|e| e.to_string())?;
        } else {
            mgr.disable().map_err(|e| e.to_string())?;
        }
        return mgr.is_enabled().map_err(|e| e.to_string());
    }
    #[cfg(not(desktop))]
    {
        let _ = app;
        Ok(enabled)
    }
}

#[tauri::command]
fn get_autostart(app: AppHandle) -> Result<bool, String> {
    #[cfg(desktop)]
    {
        return app.autolaunch().is_enabled().map_err(|e| e.to_string());
    }
    #[cfg(not(desktop))]
    {
        let _ = app;
        Ok(false)
    }
}

fn spawn_local_http_server(
    app: AppHandle,
    token_ref: Arc<Mutex<String>>,
    summary_ref: Arc<Mutex<String>>,
) {
    thread::spawn(move || {
        let Ok(listener) = TcpListener::bind("127.0.0.1:3088") else {
            return;
        };
        for stream in listener.incoming().flatten() {
            let mut stream = stream;
            let mut buf = [0u8; 8192];
            let Ok(n) = stream.read(&mut buf) else {
                continue;
            };
            if n == 0 {
                continue;
            }
            let raw = String::from_utf8_lossy(&buf[..n]);
            let mut parts = raw.split("\r\n\r\n");
            let head = parts.next().unwrap_or("");
            let body = parts.next().unwrap_or("");
            let req_line = head.lines().next().unwrap_or("");
            let mut req_tokens = req_line.split_whitespace();
            let method = req_tokens.next().unwrap_or("GET");
            let path = req_tokens.next().unwrap_or("/");

            if method == "OPTIONS" {
                let _ = stream.write_all(
                    b"HTTP/1.1 204 No Content\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Headers: Authorization, Content-Type\r\n\r\n",
                );
                continue;
            }

            let expected = token_ref
                .lock()
                .map(|g| g.clone())
                .unwrap_or_else(|_| "automsg_local_dev_token".to_string());
            let expected_header = format!("bearer {}", expected).to_lowercase();
            let authorized = head
                .lines()
                .any(|l| l.to_lowercase().ends_with(&expected_header));

            if !authorized {
                let payload = r#"{"ok":false,"error":"Unauthorized"}"#;
                let resp = format!(
                    "HTTP/1.1 401 Unauthorized\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{}",
                    payload.len(),
                    payload
                );
                let _ = stream.write_all(resp.as_bytes());
                continue;
            }

            let (status_line, resp_body) = match (method, path) {
                ("GET", "/api/v1/jobs/status") => {
                    let s = summary_ref
                        .lock()
                        .map(|g| g.clone())
                        .unwrap_or_else(|_| r#"{"ok":true}"#.to_string());
                    ("HTTP/1.1 200 OK", s)
                }
                ("POST", "/api/v1/jobs/schedule") => {
                    if let Ok(val) = serde_json::from_str::<serde_json::Value>(body) {
                        let _ = app.emit("api://schedule-job", val);
                        ("HTTP/1.1 201 Created", r#"{"ok":true,"queued":true}"#.to_string())
                    } else {
                        (
                            "HTTP/1.1 400 Bad Request",
                            r#"{"ok":false,"error":"Invalid JSON"}"#.to_string(),
                        )
                    }
                }
                _ => (
                    "HTTP/1.1 404 Not Found",
                    r#"{"ok":false,"error":"Not found"}"#.to_string(),
                ),
            };

            let http = format!(
                "{}\r\nContent-Type: application/json\r\nAccess-Control-Allow-Origin: *\r\nContent-Length: {}\r\n\r\n{}",
                status_line,
                resp_body.len(),
                resp_body
            );
            let _ = stream.write_all(http.as_bytes());
        }
    });
}

#[cfg(desktop)]
fn show_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let api_token = Arc::new(Mutex::new("automsg_local_dev_token".to_string()));
    let queue_summary_json = Arc::new(Mutex::new(r#"{"ok":true,"total":0}"#.to_string()));

    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .manage(SharedAppState {
            #[cfg(desktop)]
            status_item: Mutex::new(None),
            api_token: Arc::clone(&api_token),
            queue_summary_json: Arc::clone(&queue_summary_json),
        })
        .invoke_handler(tauri::generate_handler![
            update_tray_status,
            sync_local_api_state,
            notify_os,
            set_autostart,
            get_autostart,
            session::open_platform_login,
            session::close_platform_session,
            session::check_session_status,
            session::dispatch_dom_message,
            session::open_external_browser,
            session::fetch_youtube_feed
        ]);

    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec!["--minimized"]),
        ))
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        });

    builder
        .setup(move |app| {
            spawn_local_http_server(
                app.handle().clone(),
                Arc::clone(&api_token),
                Arc::clone(&queue_summary_json),
            );

            #[cfg(desktop)]
            {
                let open_item =
                    MenuItem::with_id(app, "open", "Open Auto Messenger", true, None::<&str>)?;
                let status_item = MenuItem::with_id(
                    app,
                    "status",
                    "Active Jobs: 3 pending",
                    false,
                    None::<&str>,
                )?;
                let pause_item =
                    MenuItem::with_id(app, "pause_all", "Pause All", true, None::<&str>)?;
                let sep = PredefinedMenuItem::separator(app)?;
                let exit_item = MenuItem::with_id(app, "exit", "Exit", true, None::<&str>)?;

                if let Ok(mut guard) = app.state::<SharedAppState>().status_item.lock() {
                    *guard = Some(status_item.clone());
                }

                let menu = Menu::with_items(
                    app,
                    &[&open_item, &status_item, &pause_item, &sep, &exit_item],
                )?;

                let mut tray_builder = TrayIconBuilder::new()
                    .menu(&menu)
                    .tooltip("Auto Messenger")
                    .on_menu_event(|app, event| match event.id().as_ref() {
                        "open" => show_main_window(app),
                        "pause_all" => {
                            let _ = app.emit("tray://pause-all", ());
                        }
                        "exit" => {
                            for (_, win) in app.webview_windows() {
                                let _ = win.destroy();
                            }
                            app.exit(0);
                        }
                        _ => {}
                    })
                    .on_tray_icon_event(|tray, event| {
                        if let TrayIconEvent::Click {
                            button: MouseButton::Left,
                            button_state: MouseButtonState::Up,
                            ..
                        } = event
                        {
                            show_main_window(tray.app_handle());
                        }
                    });

                if let Some(icon) = app.default_window_icon().cloned() {
                    tray_builder = tray_builder.icon(icon);
                }

                tray_builder.build(app)?;

                if std::env::args().any(|a| a == "--minimized") {
                    if let Some(window) = app.get_webview_window("main") {
                        let _ = window.hide();
                    }
                }
            }

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Auto Messenger");
}
