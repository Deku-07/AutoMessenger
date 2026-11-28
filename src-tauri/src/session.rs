use tauri::AppHandle;

#[cfg(desktop)]
use std::{
    collections::HashMap,
    sync::{Mutex, OnceLock},
    time::Duration,
};
#[cfg(desktop)]
use tauri::{webview::Color, Manager, WebviewUrl, WebviewWindowBuilder};

#[cfg(desktop)]
fn last_recipient_map() -> &'static Mutex<HashMap<String, String>> {
    static MAP: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();
    MAP.get_or_init(|| Mutex::new(HashMap::new()))
}

const CHROME_USER_AGENT: &str =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

#[cfg(desktop)]
const GMAIL_CLOSE_GUARD_JS: &str =
    "try { window.close = function() { console.log('[AutoMessenger] Prevented window.close() from killing WebView2 session'); window.location.href = 'https://mail.google.com/mail/u/0/#inbox'; }; } catch(e){}";

#[cfg(desktop)]
fn portal_url(platform: &str) -> Result<(&'static str, &'static str), String> {
    match platform {
        "whatsapp" => Ok(("WhatsApp Web", "https://web.whatsapp.com")),
        "instagram" => Ok(("Instagram", "https://www.instagram.com/accounts/login/")),
        "facebook" => Ok(("Facebook Messenger", "https://www.messenger.com/login/")),
        "tiktok" => Ok(("TikTok", "https://www.tiktok.com/login")),
        "x" => Ok(("X", "https://x.com/i/flow/login")),
        "gmail" => Ok(("Gmail", "https://mail.google.com")),
        "youtube" => Ok(("YouTube", "https://www.youtube.com")),
        _ => Err(format!("Unsupported platform: {}", platform)),
    }
}

#[cfg(desktop)]
fn destroy_existing_session_window(app: &AppHandle, label: &str) {
    if let Some(platform) = label.strip_prefix("session-") {
        if let Ok(mut map) = last_recipient_map().lock() {
            map.remove(platform);
        }
    }
    if let Some(existing) = app.get_webview_window(label) {
        if existing.destroy().is_err() {
            let _ = existing.close();
        }
        for _ in 0..25 {
            if app.get_webview_window(label).is_none() {
                break;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
    }
}

#[tauri::command]
pub async fn open_platform_login(app: AppHandle, platform: String) -> Result<String, String> {
    #[cfg(desktop)]
    {
        let (title, url_str) = portal_url(&platform)?;
        let label = format!("session-{}", platform);
        let parsed_url = tauri::Url::parse(url_str).map_err(|e| e.to_string())?;

        tauri::async_runtime::spawn_blocking(move || {
            destroy_existing_session_window(&app, &label);

            let window = WebviewWindowBuilder::new(&app, &label, WebviewUrl::External(parsed_url))
                .title(format!("Auto Messenger · {} Login", title))
                .inner_size(1060.0, 760.0)
                .min_inner_size(720.0, 520.0)
                .center()
                .focused(true)
                .background_color(Color(12, 16, 23, 255))
                .user_agent(CHROME_USER_AGENT)
                .devtools(true)
                .build()
                .map_err(|e| e.to_string())?;

            if platform == "gmail" {
                let _ = window.eval(GMAIL_CLOSE_GUARD_JS);
            }
            let _ = window.show();
            let _ = window.set_focus();
            Ok::<String, String>(label)
        })
        .await
        .map_err(|e| e.to_string())?
    }
    #[cfg(not(desktop))]
    {
        let _ = app;
        Ok(format!("mobile-session-{}", platform))
    }
}

#[tauri::command]
pub async fn close_platform_session(app: AppHandle, platform: String) -> Result<bool, String> {
    #[cfg(desktop)]
    {
        let label = format!("session-{}", platform);
        tauri::async_runtime::spawn_blocking(move || {
            if app.get_webview_window(&label).is_some() {
                destroy_existing_session_window(&app, &label);
                return Ok(true);
            }
            Ok(false)
        })
        .await
        .map_err(|e| e.to_string())?
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, platform);
        Ok(false)
    }
}

#[tauri::command]
pub async fn check_session_status(app: AppHandle, platform: String) -> Result<bool, String> {
    #[cfg(desktop)]
    {
        let label = format!("session-{}", platform);
        if let Some(win) = app.get_webview_window(&label) {
            if win.eval("1+1").is_err() {
                return Ok(false);
            }
            if let Ok(current_url) = win.url() {
                let s = current_url.as_str().to_lowercase();
                if s.is_empty() || s == "about:blank" {
                    return Ok(false);
                }
                let on_login_wall = s.contains("/login")
                    || s.contains("/accounts/login")
                    || s.contains("/i/flow/login")
                    || s.contains("accounts.google.com")
                    || s.contains("servicelogin")
                    || s.contains("/products/gmail");
                return Ok(!on_login_wall);
            }
            return Ok(true);
        }
        Ok(false)
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, platform);
        Ok(false)
    }
}

#[tauri::command]
pub async fn dispatch_dom_message(
    app: AppHandle,
    platform: String,
    recipient: String,
    message: String,
    target_url: Option<String>,
    script: Option<String>,
) -> Result<String, String> {
    #[cfg(desktop)]
    {
        let (title, fallback_url) = portal_url(&platform)?;
        let label = format!("session-{}", platform);
        let nav_str = target_url.as_deref().unwrap_or(fallback_url);
        let parsed_url = tauri::Url::parse(nav_str).map_err(|e| e.to_string())?;
        let normalized_recipient = recipient.trim().to_lowercase();
        let _ = &message;

        tauri::async_runtime::spawn_blocking(move || {
            let mut same_active_chat = false;
            let mut in_gmail_inbox = false;
            let window = if let Some(existing) = app.get_webview_window(&label) {
                let is_alive = existing.eval("1+1").is_ok();
                let current_url = existing.url().map(|u| u.to_string()).unwrap_or_default();
                let is_blank_or_dead =
                    !is_alive || current_url.is_empty() || current_url == "about:blank";

                if is_blank_or_dead {
                    destroy_existing_session_window(&app, &label);
                    let recreated =
                        WebviewWindowBuilder::new(&app, &label, WebviewUrl::External(parsed_url))
                            .title(format!("Auto Messenger · {} Session", title))
                            .inner_size(1060.0, 760.0)
                            .min_inner_size(720.0, 520.0)
                            .center()
                            .background_color(Color(12, 16, 23, 255))
                            .user_agent(CHROME_USER_AGENT)
                            .devtools(true)
                            .build()
                            .map_err(|e| e.to_string())?;
                    if platform == "gmail" {
                        let _ = recreated.eval(GMAIL_CLOSE_GUARD_JS);
                    }
                    let _ = recreated.show();
                    recreated
                } else {
                    let s = current_url.to_lowercase();
                    let on_login_wall = s.contains("/login")
                        || s.contains("/accounts/login")
                        || s.contains("/i/flow/login")
                        || s.contains("accounts.google.com")
                        || s.contains("servicelogin")
                        || s.contains("/products/gmail");

                    if platform == "gmail" {
                        let _ = existing.eval(GMAIL_CLOSE_GUARD_JS);
                    }

                    if platform == "gmail"
                        && !on_login_wall
                        && s.contains("mail.google.com/mail")
                        && s.contains("#inbox")
                    {
                        in_gmail_inbox = true;
                        same_active_chat = true;
                    } else if !on_login_wall && platform != "gmail" && platform != "youtube" {
                        if let Ok(map) = last_recipient_map().lock() {
                            if map.get(&platform).map(|r| r == &normalized_recipient).unwrap_or(false) {
                                same_active_chat = true;
                            }
                        }
                    }

                    if !same_active_chat {
                        let _ = existing.navigate(parsed_url);
                        if platform == "gmail" {
                            let _ = existing.eval(GMAIL_CLOSE_GUARD_JS);
                        }
                    }
                    let _ = existing.unminimize();
                    let _ = existing.show();
                    existing
                }
            } else {
                let created =
                    WebviewWindowBuilder::new(&app, &label, WebviewUrl::External(parsed_url))
                        .title(format!("Auto Messenger · {} Session", title))
                        .inner_size(1060.0, 760.0)
                        .min_inner_size(720.0, 520.0)
                        .center()
                        .background_color(Color(12, 16, 23, 255))
                        .user_agent(CHROME_USER_AGENT)
                        .devtools(true)
                        .build()
                        .map_err(|e| e.to_string())?;
                if platform == "gmail" {
                    let _ = created.eval(GMAIL_CLOSE_GUARD_JS);
                }
                created
            };

            if let Ok(mut map) = last_recipient_map().lock() {
                map.insert(platform.clone(), normalized_recipient);
            }

            if let Some(js) = script {
                if !js.trim().is_empty() {
                    let _ = window.eval(
                        "if (document.title === '__AUTOMSG_REPLIED__') { document.title = 'Auto Messenger'; }",
                    );
                    let settle_loops = if same_active_chat && !in_gmail_inbox {
                        std::thread::sleep(Duration::from_millis(120));
                        window.eval(&js).map_err(|e| e.to_string())?;
                        2
                    } else if in_gmail_inbox {
                        std::thread::sleep(Duration::from_millis(200));
                        window.eval(&js).map_err(|e| e.to_string())?;
                        12
                    } else {
                        std::thread::sleep(Duration::from_millis(2600));
                        window.eval(&js).map_err(|e| e.to_string())?;
                        12
                    };

                    for _ in 0..settle_loops {
                        std::thread::sleep(Duration::from_millis(200));
                        if let Ok(win_title) = window.title() {
                            if win_title.contains("__AUTOMSG_REPLIED__") {
                                let _ = window.eval("document.title = 'Auto Messenger';");
                                return Ok("__AUTOMSG_REPLIED__".to_string());
                            }
                        }
                    }
                }
            }

            let ts = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_millis())
                .unwrap_or(0);
            Ok::<String, String>(format!("web_{}_{}", platform, ts))
        })
        .await
        .map_err(|e| e.to_string())?
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, recipient, message, target_url, script);
        Err(format!("Desktop WebView required for {}", platform))
    }
}

#[tauri::command]
pub async fn open_external_browser(url: String) -> Result<(), String> {
    let parsed = tauri::Url::parse(&url).map_err(|e| e.to_string())?;
    let scheme = parsed.scheme();
    if scheme != "https" && scheme != "http" {
        return Err("Only http and https URLs are permitted".to_string());
    }

    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", parsed.as_str()])
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(parsed.as_str())
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(all(unix, not(target_os = "macos"), not(target_os = "android"), not(target_os = "ios")))]
    {
        std::process::Command::new("xdg-open")
            .arg(parsed.as_str())
            .spawn()
            .map_err(|e| e.to_string())?;
    }

    Ok(())
}

#[tauri::command]
pub async fn fetch_youtube_feed(url: String) -> Result<String, String> {
    let parsed = tauri::Url::parse(&url).map_err(|e| e.to_string())?;
    let host = parsed.host_str().unwrap_or("").to_lowercase();
    if parsed.scheme() != "https"
        || !(host == "www.youtube.com" || host == "youtube.com" || host == "m.youtube.com")
    {
        return Err("Only https://www.youtube.com URLs are permitted".to_string());
    }

    tauri::async_runtime::spawn_blocking(move || {
        let mut cmd = std::process::Command::new("curl");
        cmd.args([
            "-sL",
            "--max-time",
            "12",
            "-A",
            CHROME_USER_AGENT,
            parsed.as_str(),
        ]);
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
        }
        let out = cmd.output().map_err(|e| e.to_string())?;
        if !out.status.success() {
            return Err(format!("YouTube feed request failed: {}", out.status));
        }
        Ok::<String, String>(String::from_utf8_lossy(&out.stdout).into_owned())
    })
    .await
    .map_err(|e| e.to_string())?
}
