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
    // path -> (已扫描的文件列表, 是否完成)
    caches: HashMap<String, (Vec<FileNode>, bool)>,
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
    caches.caches.insert(path.to_string(), (Vec::new(), false));
}

// 辅助函数：从 walkdir entry 创建 FileNode
fn create_file_node_from_entry(entry: &walkdir::DirEntry) -> Option<FileNode> {
    let depth = entry.depth();

    // 跳过根目录本身
    if depth == 0 {
        return None;
    }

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

    // 更新缓存
    {
        let mut caches = cache.lock().unwrap();
        caches.caches.insert(path.to_string(), (nodes, true));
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
        Some((files, is_complete)) => {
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
        Some((files, is_complete)) => Ok((files.len(), *is_complete)),
        None => Ok((0, false)),
    }
}

// 统计信息结构
#[derive(Serialize, Deserialize)]
pub struct FileExtensionStats {
    pub extension: String,
    pub count: usize,
    pub size: u64,
}

#[derive(Serialize, Deserialize)]
pub struct FileDepthStats {
    pub depth: usize,
    pub file_count: usize,
    pub dir_count: usize,
}

#[derive(Serialize, Deserialize)]
pub struct FileRankingItem {
    pub path: String,
    pub size: u64,
}

#[derive(Serialize, Deserialize)]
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
    let (files, _) = caches.caches.get(&path)
        .ok_or("请先调用 start_scan 开始扫描")?;

    // 使用辅助函数分步计算
    let (total_files, total_dirs, total_file_size) = calculate_basic_stats(files);
    let (max_file_size, max_file_path) = find_max_file(files);
    let extension_stats = collect_extension_stats(files);
    let depth_stats = collect_depth_stats(files);
    let file_ranking = calculate_file_ranking(files); // 计算文件排行

    let avg_file_size = if total_files > 0 {
        total_file_size / total_files as u64
    } else {
        0
    };

    Ok(ScanStatistics {
        total_files,
        total_dirs,
        total_items: total_files + total_dirs,
        total_file_size,
        avg_file_size,
        max_file_size,
        max_file_path,
        extension_stats,
        depth_stats,
        file_ranking, // 添加文件排行
    })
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
    let (files, _) = caches.caches.get(&path)
        .ok_or("请先完成扫描")?;

    // 计算统计信息
    let (total_files, total_dirs, total_file_size) = calculate_basic_stats(files);
    let (max_file_size, max_file_path) = find_max_file(files);
    let extension_stats = collect_extension_stats(files);
    let depth_stats = collect_depth_stats(files);
    let file_ranking = calculate_file_ranking(files); // 计算文件排行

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
        file_ranking, // 添加文件排行
    };

    // 创建保存的数据
    let id = generate_id();
    let scan_time = chrono::Utc::now().to_rfc3339();

    let saved_scan = SavedScan {
        id: id.clone(),
        path: path.clone(),
        scan_time: scan_time.clone(),
        scan_duration,
        files: files.clone(),
        statistics,
    };

    let save_dir = get_save_dir()?;

    // 1. 先保存元数据文件（快速加载）
    let metadata = SavedScanMetadata {
        id: id.clone(),
        path: path.clone(),
        scan_time: scan_time.clone(),
        scan_duration,
        total_files,
        total_dirs,
        total_file_size,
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

    // 将数据加载到缓存
    let mut caches = cache.lock().unwrap();
    caches.caches.insert(
        saved_scan.path.clone(),
        (saved_scan.files.clone(), true)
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
