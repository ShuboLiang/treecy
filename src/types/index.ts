export interface FileNode {
  path: string;
  is_dir: boolean;
  depth: number;
  size?: number | null; // 文件大小（字节），文件夹为 null 或 undefined
}

export interface SavedScanItem {
  id: string;
  path: string;
  scan_time: string;
  scan_duration: number;
  total_files: number;
  total_dirs: number;
  total_file_size: number;
}

export interface FileExtensionStats {
  extension: string;
  count: number;
  size: number;
}

export interface FileDepthStats {
  depth: number;
  file_count: number;
  dir_count: number;
}

export interface FileRankingItem {
  path: string;
  size: number;
}

export interface ScanStatistics {
  total_files: number;
  total_dirs: number;
  total_items: number;
  total_file_size: number;
  avg_file_size: number;
  max_file_size: number;
  max_file_path: string;
  extension_stats: FileExtensionStats[];
  depth_stats: FileDepthStats[];
  file_ranking: FileRankingItem[];
}

export interface FileStats {
  totalFiles: number;
  totalDirs: number;
  totalItems: number;
  totalFileSize: number;
  avgFileSize: number;
  maxFile: {
    name: string;
    path: string;
    size: number;
  } | null;
  maxDepth: number;
  extensionStats: {
    extension: string;
    count: number;
    size: number;
    avgSize: number;
    percentage: number;
  }[];
  depthStats: {
    depth: number;
    fileCount: number;
    dirCount: number;
    total: number;
  }[];
}
