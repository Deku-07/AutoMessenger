#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // Enable DirectComposition GPU rasterization & hardware acceleration in WebView2.
    // Disables background window occlusion checks so hidden/minimized webviews don't freeze.
    #[cfg(target_os = "windows")]
    {
        if std::env::var_os("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS").is_none() {
            std::env::set_var(
                "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS",
                "--enable-gpu-rasterization --enable-zero-copy --disable-blink-features=AutomationControlled --disable-features=CalculateNativeWinOcclusion,msSmartScreenProtection,msWebOOUI,msPdfOOUI",
            );
        }
    }

    auto_messenger_lib::run();
}
