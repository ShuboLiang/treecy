use crate::modules::FileNode;
use std::sync::{Arc, Mutex};
use std::collections::HashMap;
use std::process::Command;
use tauri::Emitter;
use tauri::State;
use serde::{Serialize, Deserialize};

// 打开文件或文件夹
#[tauri::command]
pub fn open_path(path: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        Command::new("cmd")
            .args(["/c", "start", "", &path])
            .spawn()
            .map_err(|e| format!("无法打开: {}", e))?;
    }

    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(&path)
            .spawn()
            .map_err(|e| format!("无法打开: {}", e))?;
    }

    #[cfg(target_os = "linux")]
    {
        Command::new("xdg-open")
            .arg(&path)
            .spawn()
            .map_err(|e| format!("无法打开: {}", e))?;
    }

    Ok(())
}

// 删除文件或文件夹
#[tauri::command]
pub async fn delete_file_command(path: String) -> Result<(), String> {
    use std::path::Path;

    // 在后台线程中执行删除操作，避免阻塞 UI
    tokio::task::spawn_blocking(move || {
        let path_obj = Path::new(&path);

        // 检查路径是否存在
        if !path_obj.exists() {
            return Err("文件或文件夹不存在".to_string());
        }

        // 删除文件或文件夹
        if path_obj.is_dir() {
            std::fs::remove_dir_all(path_obj)
                .map_err(|e| format!("删除文件夹失败: {}", e))?;
        } else {
            std::fs::remove_file(path_obj)
                .map_err(|e| format!("删除文件失败: {}", e))?;
        }

        Ok::<(), String>(())
    })
    .await
    .map_err(|e| format!("删除任务失败: {}", e))?
}

// 全局扫描状态管理
pub struct ScanCache {
    // path -> (已扫描的文件列表, 是否完成, 统计信息)
    caches: HashMap<String, (Vec<FileNode>, bool, Option<ScanStatistics>)>,
}

impl ScanCache {
    pub fn new() -> Self {
        Self {
            caches: HashMap::new(),
        }
    }
}

// 辅助函数：验证路径是否存在
fn validate_path(path: &str) -> Result<(), String> {
    use std::path::PathBuf;
    let path_buf = PathBuf::from(path);

    if !path_buf.exists() {
        return Err(format!("路径不存在: {}", path));
    }

    Ok(())
}

// 辅助函数：初始化扫描缓存
fn initialize_scan_cache(
    cache: &Arc<Mutex<ScanCache>>,
    path: &str,
) {
    let mut caches = cache.lock().unwrap();
    caches.caches.remove(path);
    caches.caches.insert(path.to_string(), (Vec::new(), false, None));
}

// 辅助函数：从 walkdir entry 创建 FileNode
fn create_file_node_from_entry(entry: &walkdir::DirEntry) -> Option<FileNode> {
    let raw_depth = entry.depth();

    // 跳过根目录本身
    if raw_depth == 0 {
        return None;
    }

    // depth 从 0 开始计数（相对于扫描根目录）
    // raw_depth=1 是第一层子项，显示为 depth=0
    let depth = raw_depth - 1;

    let file_path = entry.path();
    let is_dir = entry.file_type().is_dir();

    // 获取文件大小（仅对文件）
    let size = if !is_dir {
        match entry.metadata() {
            Ok(metadata) => Some(metadata.len()),
            Err(_) => None,
        }
    } else {
        None
    };

    Some(FileNode {
        path: file_path.to_string_lossy().into_owned(),
        is_dir,
        depth,
        size,
    })
}

// 进度跟踪器
struct ProgressTracker {
    last_progress: usize,
    last_progress_time: std::time::Instant,
    progress_interval: usize,
}

impl ProgressTracker {
    fn new() -> Self {
        Self {
            last_progress: 0,
            last_progress_time: std::time::Instant::now(),
            progress_interval: 500000, // 每50万个文件更新一次（之前是10万）
        }
    }

    // 判断是否应该发送进度更新
    fn should_notify(&mut self, current_count: usize) -> bool {
        let now = std::time::Instant::now();
        let count_diff = current_count.saturating_sub(self.last_progress);
        let time_diff = now.duration_since(self.last_progress_time).as_millis() > 1000; // 增加到1000ms（之前是500ms）

        let should_update = count_diff >= self.progress_interval
            || (current_count > 0 && current_count % 50000 == 0 && time_diff); // 每5万个文件检查一次（之前是1万）

        if should_update {
            self.last_progress = current_count;
            self.last_progress_time = now;
        }

        should_update
    }
}

// 辅助函数：执行实际的目录扫描
fn perform_directory_scan(
    path: &str,
    app: &tauri::AppHandle,
) -> Vec<FileNode> {
    println!("[Rust] 后台扫描线程已启动");

    let mut all_nodes = Vec::with_capacity(300000);
    let mut progress_tracker = ProgressTracker::new();

    let walker = walkdir::WalkDir::new(path)
        .follow_links(false)
        .into_iter();

    for entry in walker.filter_map(|e| e.ok()) {
        if let Some(node) = create_file_node_from_entry(&entry) {
            all_nodes.push(node);

            // 发送进度更新
            if progress_tracker.should_notify(all_nodes.len()) {
                println!("[Rust] 进度更新: {} 个文件", all_nodes.len());
                let _ = app.emit("scan-progress", all_nodes.len());
            }
        }
    }

    all_nodes
}

// 辅助函数：完成扫描并更新缓存
fn finalize_scan(
    cache: &Arc<Mutex<ScanCache>>,
    path: &str,
    nodes: Vec<FileNode>,
    app: &tauri::AppHandle,
) {
    let final_count = nodes.len();
    println!("[Rust] 扫描完成，共 {} 个项目", final_count);

    // 计算统计信息（只计算一次）
    println!("[Rust] 开始计算统计信息...");
    let (total_files, total_dirs, total_file_size) = calculate_basic_stats(&nodes);
    let (max_file_size, max_file_path) = find_max_file(&nodes);
    let extension_stats = collect_extension_stats(&nodes);
    let depth_stats = collect_depth_stats(&nodes);
    let file_ranking = calculate_file_ranking(&nodes);

    let avg_file_size = if total_files > 0 {
        total_file_size / total_files as u64
    } else {
        0
    };

    let statistics = ScanStatistics {
        total_files,
        total_dirs,
        total_items: total_files + total_dirs,
        total_file_size,
        avg_file_size,
        max_file_size,
        max_file_path,
        extension_stats,
        depth_stats,
        file_ranking,
    };
    println!("[Rust] 统计信息计算完成");

    // 更新缓存（包含统计信息）
    {
        let mut caches = cache.lock().unwrap();
        caches.caches.insert(path.to_string(), (nodes, true, Some(statistics)));
    }

    // 发送最终进度
    println!("[Rust] 发送进度事件: {}", final_count);
    let _ = app.emit("scan-progress", final_count);

    // 小延迟确保进度事件先被处理
    std::thread::sleep(std::time::Duration::from_millis(50));

    // 发送完成事件
    println!("[Rust] 发送完成事件");
    let _ = app.emit("scan-complete", true);
}

// 启动扫描（后台异步进行，立即返回）
#[tauri::command]
pub async fn start_scan_command(
    path: String,
    app: tauri::AppHandle,
    cache: State<'_, Arc<Mutex<ScanCache>>>,
) -> Result<usize, String> {
    println!("[Rust] 开始扫描路径: {}", path);

    // 1. 验证路径
    if let Err(e) = validate_path(&path) {
        eprintln!("[Rust] {}", e);
        let _ = app.emit("scan-error", e.clone());
        return Err(e);
    }

    // 2. 初始化缓存
    initialize_scan_cache(&cache, &path);

    // 3. 启动后台扫描
    let app_clone = app.clone();
    let cache_clone = Arc::clone(&cache);
    let path_clone = path.clone();

    tokio::task::spawn_blocking(move || {
        let nodes = perform_directory_scan(&path_clone, &app_clone);
        finalize_scan(&cache_clone, &path_clone, nodes, &app_clone);
    });

    // 立即返回（扫描在后台进行）
    Ok(0)
}

// 分页获取数据（懒加载核心）
#[tauri::command]
pub async fn get_files_command(
    path: String,
    page: usize,
    page_size: usize,
    cache: State<'_, Arc<Mutex<ScanCache>>>,
) -> Result<(Vec<FileNode>, usize, bool), String> {
    let caches = cache.lock().unwrap();

    match caches.caches.get(&path) {
        Some((files, is_complete, _statistics)) => {
            let total = files.len();

            // 如果 page_size 为 0，返回所有数据（用于一次性加载）
            if page_size == 0 {
                return Ok((files.clone(), total, *is_complete));
            }

            let start = page * page_size;
            let end = start + page_size;

            if start >= total {
                // 超出范围
                return Ok((vec![], total, *is_complete));
            }

            let slice = if end > total {
                &files[start..]
            } else {
                &files[start..end]
            };

            Ok((slice.to_vec(), total, *is_complete))
        }
        None => Err("请先调用 start_scan 开始扫描".to_string()),
    }
}

// 获取扫描进度
#[tauri::command]
pub async fn get_scan_status_command(
    path: String,
    cache: State<'_, Arc<Mutex<ScanCache>>>,
) -> Result<(usize, bool), String> {
    let caches = cache.lock().unwrap();

    match caches.caches.get(&path) {
        Some((files, is_complete, _statistics)) => Ok((files.len(), *is_complete)),
        None => Ok((0, false)),
    }
}

// 统计信息结构
#[derive(Serialize, Deserialize, Clone)]
pub struct FileExtensionStats {
    pub extension: String,
    pub count: usize,
    pub size: u64,
}

#[derive(Serialize, Deserialize, Clone)]
pub struct FileDepthStats {
    pub depth: usize,
    pub file_count: usize,
    pub dir_count: usize,
}

#[derive(Serialize, Deserialize, Clone)]
pub struct FileRankingItem {
    pub path: String,
    pub size: u64,
}

#[derive(Serialize, Deserialize, Clone)]
pub struct ScanStatistics {
    pub total_files: usize,
    pub total_dirs: usize,
    pub total_items: usize,
    pub total_file_size: u64,
    pub avg_file_size: u64,
    pub max_file_size: u64,
    pub max_file_path: String,
    pub extension_stats: Vec<FileExtensionStats>,
    pub depth_stats: Vec<FileDepthStats>,
    pub file_ranking: Vec<FileRankingItem>, // 前1000个最大文件
}

// 辅助函数：从文件路径提取扩展名
fn extract_extension(path: &str) -> String {
    if let Some(dot_pos) = path.rfind('.') {
        // 查找最后一个路径分隔符
        let last_sep = path.rfind('\\').or(path.rfind('/'));

        if let Some(sep_pos) = last_sep {
            // 确保点在分隔符之后（是文件扩展名，不是路径中的点）
            if dot_pos > sep_pos {
                path[dot_pos + 1..].to_lowercase()
            } else {
                "(无扩展名)".to_string()
            }
        } else {
            // 没有分隔符，整个路径就是文件名
            path[dot_pos + 1..].to_lowercase()
        }
    } else {
        "(无扩展名)".to_string()
    }
}

// 辅助函数：收集扩展名统计
fn collect_extension_stats(files: &[FileNode]) -> Vec<FileExtensionStats> {
    use std::collections::HashMap;

    let mut extension_map: HashMap<String, (usize, u64)> = HashMap::new();

    for file in files.iter() {
        if !file.is_dir {
            let size = file.size.unwrap_or(0);
            let ext = extract_extension(&file.path);

            let (count, total_size) = extension_map.entry(ext).or_insert((0, 0));
            *count += 1;
            *total_size += size;
        }
    }

    let mut stats: Vec<FileExtensionStats> = extension_map
        .into_iter()
        .map(|(ext, (count, size))| FileExtensionStats {
            extension: ext,
            count,
            size,
        })
        .collect();

    stats.sort_by(|a, b| b.size.cmp(&a.size));
    stats
}

// 辅助函数：收集深度统计
fn collect_depth_stats(files: &[FileNode]) -> Vec<FileDepthStats> {
    use std::collections::HashMap;

    let mut depth_map: HashMap<usize, (usize, usize)> = HashMap::new();

    for file in files.iter() {
        let (file_count, dir_count) = depth_map.entry(file.depth).or_insert((0, 0));
        if file.is_dir {
            *dir_count += 1;
        } else {
            *file_count += 1;
        }
    }

    let mut stats: Vec<FileDepthStats> = depth_map
        .into_iter()
        .map(|(depth, (file_count, dir_count))| FileDepthStats {
            depth,
            file_count,
            dir_count,
        })
        .collect();

    stats.sort_by_key(|s| s.depth);
    stats
}

// 辅助函数：找到最大的文件
fn find_max_file(files: &[FileNode]) -> (u64, String) {
    let mut max_size = 0;
    let mut max_path = String::new();

    for file in files.iter() {
        if !file.is_dir {
            let size = file.size.unwrap_or(0);
            if size > max_size {
                max_size = size;
                max_path = file.path.clone();
            }
        }
    }

    (max_size, max_path)
}

// 辅助函数：计算基本统计（文件数、目录数、总大小）
fn calculate_basic_stats(files: &[FileNode]) -> (usize, usize, u64) {
    let mut file_count = 0;
    let mut dir_count = 0;
    let mut total_size = 0;

    for file in files.iter() {
        if file.is_dir {
            dir_count += 1;
        } else {
            file_count += 1;
            total_size += file.size.unwrap_or(0);
        }
    }

    (file_count, dir_count, total_size)
}

// 辅助函数：计算文件大小排行（前1000个最大文件）
// 使用最小堆优化，只维护前1000个，避免对所有文件排序
fn calculate_file_ranking(files: &[FileNode]) -> Vec<FileRankingItem> {
    use std::collections::BinaryHeap;
    use std::cmp::Reverse;

    // 使用最小堆（Reverse）来维护前1000个最大的文件
    // 堆中存储 (大小, 索引)，堆顶是最小的
    let mut heap: BinaryHeap<Reverse<(u64, usize)>> = BinaryHeap::with_capacity(1000);

    for (index, file) in files.iter().enumerate() {
        if !file.is_dir {
            if let Some(size) = file.size {
                if heap.len() < 1000 {
                    // 堆未满，直接插入
                    heap.push(Reverse((size, index)));
                } else {
                    // 堆已满，检查是否比堆顶大
                    let &Reverse((top_size, _)) = heap.peek().unwrap();
                    if size > top_size {
                        heap.pop();
                        heap.push(Reverse((size, index)));
                    }
                }
            }
        }
    }

    // 从堆中取出所有元素，并按大小降序排序
    let mut ranking: Vec<FileRankingItem> = heap
        .into_iter()
        .map(|Reverse((size, index))| FileRankingItem {
            path: files[index].path.clone(),
            size,
        })
        .collect();

    // 降序排序（只有1000个元素，很快）
    ranking.sort_by(|a, b| b.size.cmp(&a.size));

    ranking
}

// 获取扫描统计信息
#[tauri::command]
pub fn get_scan_statistics_command(
    path: String,
    cache: State<'_, Arc<Mutex<ScanCache>>>,
) -> Result<ScanStatistics, String> {
    let caches = cache.lock().unwrap();
    let (_files, _is_complete, statistics) = caches.caches.get(&path)
        .ok_or("请先调用 start_scan 开始扫描")?;

    // 直接返回缓存的统计信息（不再重新计算）
    statistics.clone().ok_or("扫描尚未完成，统计信息尚未生成".to_string())
}

// ==================== 扫描数据保存和加载功能 ====================

// 保存的扫描数据结构
#[derive(Serialize, Deserialize)]
pub struct SavedScan {
    pub id: String,
    pub path: String,
    pub scan_time: String, // ISO 8601 格式
    pub scan_duration: u64, // 毫秒
    pub files: Vec<FileNode>,
    pub statistics: ScanStatistics,
}

// 扫描元数据（轻量级，快速加载）
#[derive(Serialize, Deserialize)]
pub struct SavedScanMetadata {
    pub id: String,
    pub path: String,
    pub scan_time: String,
    pub scan_duration: u64,
    pub total_files: usize,
    pub total_dirs: usize,
    pub total_file_size: u64,
    pub has_details: bool, // 是否有详细数据文件
}

// 扫描列表项
#[derive(Serialize, Deserialize)]
pub struct SavedScanItem {
    pub id: String,
    pub path: String,
    pub scan_time: String,
    pub scan_duration: u64,
    pub total_files: usize,
    pub total_dirs: usize,
    pub total_file_size: u64,
}

// 获取保存目录
fn get_save_dir() -> Result<std::path::PathBuf, String> {
    let mut save_dir = dirs::config_dir()
        .ok_or("无法获取配置目录")?;
    save_dir.push("treecy");
    save_dir.push("scans");

    // 创建目录（如果不存在）
    std::fs::create_dir_all(&save_dir)
        .map_err(|e| format!("创建保存目录失败: {}", e))?;

    Ok(save_dir)
}

// 生成唯一 ID
fn generate_id() -> String {
    use std::time::{SystemTime, UNIX_EPOCH};
    let timestamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_secs();
    format!("{}", timestamp)
}

// 保存扫描数据
#[tauri::command]
pub fn save_scan_command(
    path: String,
    scan_duration: u64,
    cache: State<'_, Arc<Mutex<ScanCache>>>,
) -> Result<String, String> {
    let caches = cache.lock().unwrap();
    let (files, _is_complete, statistics_opt) = caches.caches.get(&path)
        .ok_or("请先完成扫描")?;

    // 直接使用缓存的统计信息（不再重新计算）
    let statistics = statistics_opt.as_ref()
        .ok_or("扫描尚未完成，统计信息尚未生成".to_string())?;

    // 创建保存的数据
    let id = generate_id();
    let scan_time = chrono::Utc::now().to_rfc3339();

    let saved_scan = SavedScan {
        id: id.clone(),
        path: path.clone(),
        scan_time: scan_time.clone(),
        scan_duration,
        files: files.clone(),
        statistics: (*statistics).clone(),
    };

    let save_dir = get_save_dir()?;

    // 1. 先保存元数据文件（快速加载）
    let metadata = SavedScanMetadata {
        id: id.clone(),
        path: path.clone(),
        scan_time: scan_time.clone(),
        scan_duration,
        total_files: statistics.total_files,
        total_dirs: statistics.total_dirs,
        total_file_size: statistics.total_file_size,
        has_details: true,
    };

    let metadata_json = serde_json::to_string_pretty(&metadata)
        .map_err(|e| format!("序列化元数据失败: {}", e))?;

    let meta_file_path = save_dir.join(format!("{}.meta.json", id));
    std::fs::write(&meta_file_path, metadata_json)
        .map_err(|e| format!("写入元数据文件失败: {}", e))?;

    // 2. 再保存完整数据文件（按需加载）
    let json = serde_json::to_string_pretty(&saved_scan)
        .map_err(|e| format!("序列化失败: {}", e))?;

    let file_path = save_dir.join(format!("{}.json", id));

    std::fs::write(&file_path, json)
        .map_err(|e| format!("写入文件失败: {}", e))?;

    println!("[Rust] 扫描已保存: {} (元数据: {}, 完整: {})", path,
        meta_file_path.display(), file_path.display());

    Ok(id)
}

// 获取已保存的扫描列表（优先从元数据文件加载）
#[tauri::command]
pub fn get_saved_scans_command() -> Result<Vec<SavedScanItem>, String> {
    let save_dir = get_save_dir()?;

    let mut scans = Vec::new();

    // 读取目录中的所有元数据文件
    let entries = std::fs::read_dir(&save_dir)
        .map_err(|e| format!("读取保存目录失败: {}", e))?;

    for entry in entries {
        let entry = entry.map_err(|e| format!("读取目录项失败: {}", e))?;
        let path = entry.path();

        // 只处理 .meta.json 文件（元数据文件）
        if path.extension().and_then(|s| s.to_str()) != Some("json") {
            continue;
        }

        // 检查文件名是否包含 .meta.json
        let file_name = path.file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("");

        if !file_name.ends_with(".meta.json") {
            continue;
        }

        // 读取元数据文件内容
        let content = std::fs::read_to_string(&path)
            .map_err(|e| format!("读取元数据文件失败: {}", e))?;

        // 反序列化元数据
        let metadata: SavedScanMetadata = serde_json::from_str(&content)
            .map_err(|e| format!("解析元数据文件失败: {}", e))?;

        // 创建列表项
        scans.push(SavedScanItem {
            id: metadata.id,
            path: metadata.path,
            scan_time: metadata.scan_time,
            scan_duration: metadata.scan_duration,
            total_files: metadata.total_files,
            total_dirs: metadata.total_dirs,
            total_file_size: metadata.total_file_size,
        });
    }

    // 按扫描时间降序排序（最新的在前）
    scans.sort_by(|a, b| b.scan_time.cmp(&a.scan_time));

    println!("[Rust] 加载了 {} 个已保存扫描（从元数据）", scans.len());

    Ok(scans)
}

// 加载已保存的扫描数据
#[tauri::command]
pub fn load_scan_command(
    id: String,
    cache: State<'_, Arc<Mutex<ScanCache>>>,
) -> Result<(Vec<FileNode>, ScanStatistics, String, u64), String> {
    let save_dir = get_save_dir()?;
    let file_path = save_dir.join(format!("{}.json", id));

    // 检查文件是否存在
    if !file_path.exists() {
        return Err("扫描数据不存在".to_string());
    }

    // 读取文件内容
    let content = std::fs::read_to_string(&file_path)
        .map_err(|e| format!("读取文件失败: {}", e))?;

    // 反序列化
    let saved_scan: SavedScan = serde_json::from_str(&content)
        .map_err(|e| format!("解析文件失败: {}", e))?;

    // 将数据加载到缓存（包含统计信息）
    let mut caches = cache.lock().unwrap();
    caches.caches.insert(
        saved_scan.path.clone(),
        (saved_scan.files.clone(), true, Some(saved_scan.statistics.clone()))
    );

    Ok((
        saved_scan.files,
        saved_scan.statistics,
        saved_scan.path,
        saved_scan.scan_duration,
    ))
}

// 删除已保存的扫描（同时删除元数据和完整数据）
#[tauri::command]
pub fn delete_saved_scan_command(id: String) -> Result<(), String> {
    let save_dir = get_save_dir()?;

    // 删除元数据文件
    let meta_path = save_dir.join(format!("{}.meta.json", id));
    if meta_path.exists() {
        std::fs::remove_file(&meta_path)
            .map_err(|e| format!("删除元数据文件失败: {}", e))?;
    }

    // 删除完整数据文件
    let file_path = save_dir.join(format!("{}.json", id));
    if file_path.exists() {
        std::fs::remove_file(&file_path)
            .map_err(|e| format!("删除数据文件失败: {}", e))?;
    }

    println!("[Rust] 已删除扫描: {}", id);

    Ok(())
}

// ==================== 分层排序功能 ====================

/// 获取文件的父路径
fn get_parent_path(path: &str) -> String {
    // 处理 Windows 路径（如 C:\Users\xxx）
    // 和 Unix 路径（如 /home/user/xxx）

    // 找到最后一个分隔符
    let last_sep_idx = path.rfind(|c| c == '\\' || c == '/');

    if let Some(idx) = last_sep_idx {
        if idx == 0 {
            // Unix 根目录情况
            return "/".to_string();
        }
        // 返回父路径
        path[..idx].to_string()
    } else {
        // 没有分隔符，已经是根路径
        String::new()
    }
}

/// 获取文件的扩展名（用于按类型排序）
fn get_file_extension(path: &str) -> String {
    // 从路径中提取文件名
    let file_name = path
        .rsplit(['\\', '/'])
        .next()
        .unwrap_or("");

    // 从文件名中提取扩展名
    if let Some(dot_idx) = file_name.rfind('.') {
        if dot_idx < file_name.len() - 1 {
            file_name[dot_idx + 1..].to_lowercase()
        } else {
            String::new()
        }
    } else {
        String::new()
    }
}

/// 排序字段枚举
#[derive(Clone, Copy, Debug)]
enum SortBy {
    Name,
    Size,
    Type,
}

/// 排序顺序枚举
#[derive(Clone, Copy, Debug)]
enum SortOrder {
    Asc,
    Desc,
}

/// 分层排序函数（保持层级结构，只对兄弟节点排序）
fn hierarchical_sort_rust(
    mut files: Vec<FileNode>,
    sort_by: SortBy,
    sort_order: SortOrder,
    folder_size_map: &HashMap<String, u64>,
) -> Vec<FileNode> {
    // 如果是按名称升序排序，直接返回原始顺序
    if matches!(sort_by, SortBy::Name) && matches!(sort_order, SortOrder::Asc) {
        return files;
    }

    // 1. 建立父子关系映射：HashMap<父路径, Vec<子节点>>
    let mut parent_to_children: HashMap<String, Vec<FileNode>> = HashMap::new();

    for file in files.drain(..) {
        let parent_path = get_parent_path(&file.path);
        parent_to_children
            .entry(parent_path)
            .or_insert_with(Vec::new)
            .push(file);
    }

    // 2. 对每个父路径下的子节点进行排序
    let total_parents = parent_to_children.len();
    println!("[Rust] 开始对 {} 个父路径的子节点进行排序...", total_parents);
    let mut sorted_count = 0;

    for (_parent_path, children) in parent_to_children.iter_mut() {
        match sort_by {
            SortBy::Name => {
                children.sort_by(|a, b| {
                    let a_name = a.path.rsplit(['\\', '/']).next().unwrap_or("").to_lowercase();
                    let b_name = b.path.rsplit(['\\', '/']).next().unwrap_or("").to_lowercase();
                    let cmp = a_name.cmp(&b_name);
                    match sort_order {
                        SortOrder::Asc => cmp,
                        SortOrder::Desc => cmp.reverse(),
                    }
                });
            }
            SortBy::Size => {
                children.sort_by(|a, b| {
                    let a_size = if a.is_dir {
                        folder_size_map.get(&a.path).copied().unwrap_or(0)
                    } else {
                        a.size.unwrap_or(0)
                    };
                    let b_size = if b.is_dir {
                        folder_size_map.get(&b.path).copied().unwrap_or(0)
                    } else {
                        b.size.unwrap_or(0)
                    };
                    let cmp = a_size.cmp(&b_size);
                    match sort_order {
                        SortOrder::Asc => cmp,
                        SortOrder::Desc => cmp.reverse(),
                    }
                });
            }
            SortBy::Type => {
                children.sort_by(|a, b| {
                    let a_ext = get_file_extension(&a.path);
                    let b_ext = get_file_extension(&b.path);
                    let cmp = a_ext.cmp(&b_ext);
                    match sort_order {
                        SortOrder::Asc => cmp,
                        SortOrder::Desc => cmp.reverse(),
                    }
                });
            }
        }

        sorted_count += 1;
        if sorted_count % 10000 == 0 {
            println!("[Rust] 排序进度: {}/{}", sorted_count, total_parents);
        }
    }

    println!("[Rust] 排序完成，开始构建结果树");

    // 3. 使用栈进行深度优先遍历，构建最终结果
    let mut result: Vec<FileNode> = Vec::new();
    let mut stack: Vec<String> = Vec::new();
    let mut visited: std::collections::HashSet<String> = std::collections::HashSet::new();

    // 优化：直接从 parent_to_children 的键中提取顶级路径
    // 而不是遍历所有文件
    let mut top_level_paths: Vec<String> = Vec::new();
    for parent_path in parent_to_children.keys() {
        // 检查是否是顶级路径（如 "C:"）
        if is_top_level_path(parent_path) {
            top_level_paths.push(parent_path.clone());
        }
    }

    println!("[Rust] 找到 {} 个顶级路径: {:?}", top_level_paths.len(), top_level_paths);

    // 将顶级路径的子节点压入栈（需要反向以保持顺序）
    for top_path in top_level_paths {
        if let Some(children) = parent_to_children.get(&top_path) {
            // 反向压入栈
            for child in children.iter().rev() {
                if !visited.contains(&child.path) {
                    stack.push(child.path.clone());
                }
            }
        }
    }

    // 兜底：添加父路径为空的节点的子节点
    if let Some(children) = parent_to_children.get("") {
        for child in children.iter().rev() {
            if !visited.contains(&child.path) {
                stack.push(child.path.clone());
            }
        }
    }

    // 4. 使用栈进行深度优先遍历
    while let Some(path_str) = stack.pop() {
        if visited.contains(&path_str) {
            continue;
        }
        visited.insert(path_str.clone());

        // 从 parent_to_children 中查找并移除该节点
        for (_parent, children) in parent_to_children.iter_mut() {
            if let Some(idx) = children.iter().position(|f| f.path == path_str) {
                let file = children.remove(idx);
                result.push(file);

                // 将该节点的子节点压入栈（反向以保持顺序）
                if let Some(child_children) = parent_to_children.get(&path_str) {
                    for child in child_children.iter().rev() {
                        if !visited.contains(&child.path) {
                            stack.push(child.path.clone());
                        }
                    }
                }

                break;
            }
        }
    }

    println!("[Rust] 分层排序完成: {} 个文件, 排序字段: {:?}, 顺序: {:?}",
        result.len(), sort_by, sort_order);

    result
}

/// 判断是否是顶级路径（如 "C:", "D:" 等）
fn is_top_level_path(path: &str) -> bool {
    // Windows 驱动器根目录（如 "C:", "D:"）
    if path.len() == 2 && path.chars().last().map_or(false, |c| c == ':') {
        return true;
    }

    // Unix 根目录
    if path == "/" {
        return true;
    }

    // 其他情况：路径中没有分隔符，说明是顶级
    !path.contains('\\') && !path.contains('/')
}

/// 计算文件夹大小映射
fn calculate_folder_sizes(files: &[FileNode]) -> HashMap<String, u64> {
    let mut folder_size_map: HashMap<String, u64> = HashMap::new();

    for file in files {
        if !file.is_dir {
            if let Some(size) = file.size {
                // 从文件的直接父路径开始，向上遍历所有父路径
                let mut current_path = get_parent_path(&file.path);

                // 持续累加直到到达顶级（父路径为空或不变）
                while !current_path.is_empty() {
                    // 累加到当前父路径
                    *folder_size_map.entry(current_path.clone()).or_insert(0) += size;

                    // 获取上一级路径
                    let next_path = get_parent_path(&current_path);

                    // 如果父路径和当前路径相同（已经到顶），或者父路径为空，停止
                    if next_path.is_empty() || next_path == current_path {
                        break;
                    }

                    current_path = next_path;
                }
            }
        }
    }

    println!("[Rust] 计算文件夹大小完成: {} 个文件夹有大小数据", folder_size_map.len());

    folder_size_map
}

/// 获取排序后的文件列表命令
#[tauri::command]
pub fn get_sorted_files_command(
    path: String,
    sort_by: String,      // "name" | "size" | "type"
    sort_order: String,   // "asc" | "desc"
    max_depth: i32,
    search_keyword: String,
    only_folders: bool,
    focused_path: Option<String>,
    cache: State<'_, Arc<Mutex<ScanCache>>>,
) -> Result<Vec<FileNode>, String> {
    println!("[Rust] get_sorted_files_command 被调用");
    println!("[Rust]   path: {}", path);
    println!("[Rust]   sort_by: {}, sort_order: {}", sort_by, sort_order);
    println!("[Rust]   max_depth: {}, only_folders: {}", max_depth, only_folders);
    println!("[Rust]   search_keyword: '{}'", search_keyword);
    println!("[Rust]   focused_path: {:?}", focused_path);

    // 1. 从缓存获取已扫描的文件
    let caches = cache.lock().unwrap();
    let (files, _is_complete, _statistics) = caches.caches.get(&path)
        .ok_or("该路径尚未扫描，请先完成扫描")?;

    let mut files = files.clone();

    println!("[Rust] 从缓存获取了 {} 个文件", files.len());

    // 2. 应用过滤条件

    // 2.1 只显示文件夹
    if only_folders {
        let before = files.len();
        files.retain(|f| f.is_dir);
        println!("[Rust] 文件夹过滤: {} -> {}", before, files.len());
    }

    // 2.2 深度过滤
    if max_depth >= 0 && max_depth != 10 {
        let before = files.len();
        files.retain(|f| f.depth <= max_depth as usize);
        println!("[Rust] 深度过滤 (max_depth={}): {} -> {}", max_depth, before, files.len());
    }

    // 2.3 搜索关键词过滤
    let search_keyword = search_keyword.trim().to_lowercase();
    if !search_keyword.is_empty() {
        let before = files.len();
        files.retain(|f| {
            let file_name = f.path.rsplit(['\\', '/'])
                .next()
                .unwrap_or("")
                .to_lowercase();
            file_name.contains(&search_keyword)
        });
        println!("[Rust] 搜索过滤 ('{}'): {} -> {}", search_keyword, before, files.len());
    }

    // 2.4 聚焦到指定路径
    if let Some(focused) = focused_path {
        if !focused.is_empty() {
            let before = files.len();
            let normalized_focused = focused.replace('\\', "/").to_lowercase();
            files.retain(|f| {
                let normalized_file = f.path.replace('\\', "/").to_lowercase();
                normalized_file == normalized_focused ||
                normalized_file.starts_with(&format!("{}/", normalized_focused)) ||
                normalized_file.starts_with(&format!("{}\\", &normalized_focused.replace('/', "\\")))
            });
            println!("[Rust] 路径聚焦过滤 ({}): {} -> {}", focused, before, files.len());
        }
    }

    println!("[Rust] 过滤后剩余 {} 个文件", files.len());

    // 3. 计算文件夹大小映射
    let folder_size_map = calculate_folder_sizes(&files);
    println!("[Rust] 计算了 {} 个文件夹的大小", folder_size_map.len());

    // 4. 解析排序参数
    let sort_by_enum = match sort_by.as_str() {
        "name" => SortBy::Name,
        "size" => SortBy::Size,
        "type" => SortBy::Type,
        _ => return Err(format!("无效的排序字段: {}", sort_by)),
    };

    let sort_order_enum = match sort_order.as_str() {
        "asc" => SortOrder::Asc,
        "desc" => SortOrder::Desc,
        _ => return Err(format!("无效的排序顺序: {}", sort_order)),
    };

    // 5. 执行分层排序
    let sorted_files = hierarchical_sort_rust(files, sort_by_enum, sort_order_enum, &folder_size_map);

    println!("[Rust] 排序完成，返回 {} 个文件", sorted_files.len());

    Ok(sorted_files)
}
