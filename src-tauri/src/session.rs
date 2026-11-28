use tauri::AppHandle;

#[cfg(desktop)]
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

#[cfg(desktop)]
const CHROME_USER_AGENT: &str =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

#[cfg(desktop)]
fn portal_url(platform: &str) -> Result<(&'static str, &'static str), String> {
    match platform {
        "whatsapp" => Ok(("WhatsApp Web", "https://web.whatsapp.com")),
        "instagram" => Ok(("Instagram", "https://www.instagram.com/accounts/login/")),
        "facebook" => Ok(("Facebook Messenger", "https://www.messenger.com/login/")),
        "tiktok" => Ok(("TikTok", "https://www.tiktok.com/login")),
        "x" => Ok(("X", "https://x.com/i/flow/login")),
        _ => Err(format!("Unsupported platform: {}", platform)),
    }
}

#[tauri::command]
pub async fn open_platform_login(app: AppHandle, platform: String) -> Result<String, String> {
    #[cfg(desktop)]
    {
        let (title, url_str) = portal_url(&platform)?;
        let label = format!("session-{}", platform);

        if let Some(existing) = app.get_webview_window(&label) {
            let _ = existing.close();
        }

        let parsed_url = tauri::Url::parse(url_str).map_err(|e| e.to_string())?;

        let _window = WebviewWindowBuilder::new(&app, &label, WebviewUrl::External(parsed_url))
            .title(format!("Auto Messenger · {} Login", title))
            .inner_size(1060.0, 760.0)
            .user_agent(CHROME_USER_AGENT)
            .devtools(true)
            .build()
            .map_err(|e| e.to_string())?;

        return Ok(label);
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
        if let Some(win) = app.get_webview_window(&label) {
            let _ = win.close();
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
pub async fn check_session_status(app: AppHandle, platform: String) -> Result<bool, String> {
    #[cfg(desktop)]
    {
        let label = format!("session-{}", platform);
        if let Some(win) = app.get_webview_window(&label) {
            if let Ok(current_url) = win.url() {
                let s = current_url.as_str().to_lowercase();
                let on_login_wall = s.contains("/login")
                    || s.contains("/accounts/login")
                    || s.contains("/i/flow/login");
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
        let (_, fallback_url) = portal_url(&platform)?;
        let label = format!("session-{}", platform);
        let nav_str = target_url.as_deref().unwrap_or(fallback_url);
        let parsed_url = tauri::Url::parse(nav_str).map_err(|e| e.to_string())?;

        let window = if let Some(existing) = app.get_webview_window(&label) {
            let _ = existing.navigate(parsed_url);
            let _ = existing.show();
            let _ = existing.unminimize();
            existing
        } else {
            WebviewWindowBuilder::new(&app, &label, WebviewUrl::External(parsed_url))
                .title(format!("Auto Messenger · {} Session", platform))
                .inner_size(1060.0, 760.0)
                .user_agent(CHROME_USER_AGENT)
                .devtools(true)
                .build()
                .map_err(|e| e.to_string())?
        };

        let _ = (&recipient, &message);
        if let Some(js) = script {
            if !js.trim().is_empty() {
                let win = window.clone();
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_millis(2200));
                    let _ = win.eval(&js);
                });
            }
        }

        let ts = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        return Ok(format!("web_{}_{}", platform, ts));
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, recipient, message, target_url, script);
        Err(format!("Desktop WebView required for {}", platform))
    }
}
