#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // Apply WebView2 GPU compositing fallback & disable background window occlusion
    // globally before any WebView2 environment is created so main and session-* windows
    // share %LOCALAPPDATA% without environment flag mismatch (0x8007139F) or white screens.
    #[cfg(target_os = "windows")]
    {
        if std::env::var_os("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS").is_none() {
            std::env::set_var(
                "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS",
                "--disable-gpu-compositing --disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,CalculateNativeWinOcclusion",
            );
        }
    }

    auto_messenger_lib::run();
}
