// 模块声明
mod modules;

use modules::commands::{ScanCache, start_scan_command, get_files_command, get_scan_status_command, get_scan_statistics_command, open_path, delete_file_command, save_scan_command, get_saved_scans_command, load_scan_command, delete_saved_scan_command};
use std::sync::{Arc, Mutex};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // 初始化扫描缓存
    let scan_cache = Arc::new(Mutex::new(ScanCache::new()));

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(scan_cache)  // 注册全局状态
        .invoke_handler(tauri::generate_handler![
            start_scan_command,
            get_files_command,
            get_scan_status_command,
            get_scan_statistics_command,
            open_path,
            delete_file_command,
            save_scan_command,
            get_saved_scans_command,
            load_scan_command,
            delete_saved_scan_command
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

