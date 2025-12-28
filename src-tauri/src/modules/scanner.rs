use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct FileNode {
    pub path: String,
    pub is_dir: bool,
    pub depth: usize,
    pub size: Option<u64>, // 文件大小（字节），文件夹为 None
}

impl FileNode {
    /// 从路径中提取文件名（前端可以直接使用 path 或调用此方法）
    pub fn name(&self) -> &str {
        // 从路径中提取文件名
        self.path
            .rsplit(['\\', '/'])
            .next()
            .unwrap_or("?")
    }
}

pub struct ScannerConfig {
    pub follow_links: bool,
    pub max_depth: Option<usize>,
}

impl Default for ScannerConfig {
    fn default() -> Self {
        Self {
            follow_links: true,
            max_depth: None,
        }
    }
}

/// 扫描目录并返回文件节点列表
/// 这个函数在后台线程运行，不会阻塞 UI
pub fn scan_directory(
    path: &str,
    config: ScannerConfig,
) -> Result<Vec<FileNode>, String> {
    let path_buf = PathBuf::from(path);

    if !path_buf.exists() {
        return Err("路径不存在".to_string());
    }

    if !path_buf.is_dir() {
        return Err("路径不是目录".to_string());
    }

    let mut all_nodes = Vec::new();

    let mut walker = walkdir::WalkDir::new(path);

    if config.follow_links {
        walker = walker.follow_links(true);
    }

    if let Some(max_depth) = config.max_depth {
        walker = walker.max_depth(max_depth);
    }

    for entry in walker.into_iter().filter_map(|e| e.ok()) {
        let depth = entry.depth();
        let file_path = entry.path();
        let is_dir = entry.file_type().is_dir();

        // 获取文件大小（仅对文件，文件夹为 None）
        let size = if !is_dir {
            std::fs::metadata(file_path).ok().map(|m| m.len())
        } else {
            None
        };

        let node = FileNode {
            path: file_path.to_string_lossy().to_string(),
            is_dir,
            depth,
            size,
        };

        all_nodes.push(node);
    }

    Ok(all_nodes)
}

#[cfg(test)]
mod test{
    #[test]
    fn test_walkdir(){

    }
}
