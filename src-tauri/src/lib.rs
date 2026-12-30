mod ai;
mod chatgpt;
mod codex;
mod commands;
mod error;
mod forget;
mod secrets;
mod signing;
mod site_api;
mod site_url;
mod site_view;
mod store;
mod update;

use std::path::PathBuf;

use tauri::Manager;

pub fn run() {
    let context = tauri::generate_context!();
    if std::env::args().nth(1).as_deref() == Some("--forget") {
        if let Some(data) = std::env::var_os("LOCALAPPDATA") {
            forget::run(&PathBuf::from(data).join(&context.config().identifier));
        }
        return;
    }
    tauri::Builder::default()
        // 두 번 켜면 같은 자료를 함께 고치게 되므로 이미 떠 있는 창을 앞으로 가져온다.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(window) = app.get_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .setup(|app| {
            let dir = app.path().app_local_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            app.manage(commands::AppState::new(&dir, app.path().resource_dir()?.join("codex.exe"))?);
            app.manage(update::Updates::new()?);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::list_sites,
            commands::reorder_sites,
            commands::connect_site,
            commands::check_site,
            commands::remove_site,
            commands::read_snapshot,
            commands::list_change_sets,
            commands::read_change_set,
            commands::upload_asset,
            commands::validate_plan,
            commands::preview_change_set,
            commands::apply_change_set,
            commands::restore_change_set,
            commands::open_site_view,
            commands::place_site_view,
            commands::mark_site_view,
            commands::reload_site_view,
            commands::capture_site_view,
            commands::ai_account,
            commands::ai_login,
            commands::ai_logout,
            commands::ai_ask,
            commands::ai_cancel,
            commands::ai_usage,
            update::check_update,
            update::download_update,
            update::cancel_update,
            update::show_update,
        ])
        .run(context)
        .expect("앱을 시작하지 못했습니다");
}
