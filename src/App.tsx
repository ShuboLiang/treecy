import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open } from "@tauri-apps/plugin-dialog";
import { Layout, Input, Button, Typography, Space, Spin, Card, Checkbox, Divider, Tabs, message, Modal, Tooltip, AutoComplete, Table, Statistic, Row, Col, Progress, Dropdown } from "antd";
import "./App.css";

const { Header, Sider, Content } = Layout;
const { Title, Text } = Typography;

interface FileNode {
  path: string;
  is_dir: boolean;
  depth: number;
  size?: number | null; // 文件大小（字节），文件夹为 null 或 undefined
}

interface SavedScanItem {
  id: string;
  path: string;
  scan_time: string;
  scan_duration: number;
  total_files: number;
  total_dirs: number;
  total_file_size: number;
}

// 从路径中提取文件名
const getFileName = (path: string): string => {
  const parts = path.split(/[/\\]/);
  return parts[parts.length - 1] || "?";
};

// 格式化文件大小
const formatFileSize = (bytes: number): string => {
  if (bytes === 0) return '0 B';

  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const k = 1024;
  const i = Math.floor(Math.log(bytes) / Math.log(k));

  return `${(bytes / Math.pow(k, i)).toFixed(i === 0 ? 0 : 2)} ${units[i]}`;
};

const PAGE_SIZE = 10000000; // 每次加载1000万个文件
const ITEM_HEIGHT = 24; // 每个文件项的高度

// 简单的虚拟列表组件（用于处理大量数据，避免DOM崩溃）
interface SimpleVirtualListProps<T> {
  items: T[];
  itemHeight: number;
  containerHeight: number;
  renderItem: (item: T, index: number) => React.ReactNode;
}

function SimpleVirtualList<T>({
  items,
  itemHeight,
  containerHeight,
  renderItem
}: SimpleVirtualListProps<T>) {
  const [scrollTop, setScrollTop] = useState(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const rafRef = useRef<number | null>(null);

  // 使用 requestAnimationFrame 节流滚动事件
  const handleScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    const target = e.target as HTMLDivElement;
    const newScrollTop = target.scrollTop;

    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
    }

    rafRef.current = requestAnimationFrame(() => {
      setScrollTop(newScrollTop);
      rafRef.current = null;
    });
  }, []);

  const viewportHeight = containerHeight;
  const totalHeight = items.length * itemHeight;
  const visibleCount = Math.ceil(viewportHeight / itemHeight) + 2; // +2 用于缓冲

  // 优化：减少渲染范围，只渲染2倍可见区域
  const startIndex = Math.max(0, Math.floor(scrollTop / itemHeight));
  const endIndex = Math.min(items.length, startIndex + visibleCount * 2);

  const visibleItems = items.slice(startIndex, endIndex);

  return (
    <div
      ref={scrollRef}
      style={{
        height: viewportHeight,
        overflowY: "auto",
        position: "relative",
        willChange: "scroll-position" // 提示浏览器优化
      }}
      onScroll={handleScroll}
    >
      <div
        style={{
          height: totalHeight,
          position: "relative"
        }}
      >
        <div
          style={{
            transform: `translateY(${startIndex * itemHeight}px)`,
            position: "absolute",
            top: 0,
            left: 0,
            right: 0
          }}
        >
          {visibleItems.map((item, index) => renderItem(item, startIndex + index))}
        </div>
      </div>
    </div>
  );
}

// 防抖函数
function useDebounce<T>(value: T, delay: number): T {
  const [debouncedValue, setDebouncedValue] = useState<T>(value);

  useEffect(() => {
    const handler = setTimeout(() => {
      setDebouncedValue(value);
    }, delay);

    return () => {
      clearTimeout(handler);
    };
  }, [value, delay]);

  return debouncedValue;
}

function App() {
  const [path, setPath] = useState(".");
  const [files, setFiles] = useState<FileNode[]>([]);
  const [scanning, setScanning] = useState(false);
  const [totalCount, setTotalCount] = useState(0);
  const [isComplete, setIsComplete] = useState(false);
  const [scanStartTime, setScanStartTime] = useState<number>(0);
  const [scanDuration, setScanDuration] = useState<number>(0);

  // 设置选项
  const [showPath, setShowPath] = useState(false);
  const [showSize, setShowSize] = useState(false);
  const [showIcon, setShowIcon] = useState(true);
  const [maxDepth, setMaxDepth] = useState<number>(10);
  const [searchKeyword, setSearchKeyword] = useState<string>("");

  // 路径历史记录
  const [pathHistory, setPathHistory] = useState<string[]>([]);
  const [rustStats, setRustStats] = useState<any>(null);
  const [extensionSearchKeyword, setExtensionSearchKeyword] = useState<string>("");

  // 已保存扫描相关状态
  const [savedScans, setSavedScans] = useState<SavedScanItem[]>([]);
  const [loadingSavedScans, setLoadingSavedScans] = useState(false);
  const [loadingScanData, setLoadingScanData] = useState(false);

  // 当前激活的tab
  const [activeTabKey, setActiveTabKey] = useState<string>("preview");

  // 虚拟列表容器高度
  const [containerHeight, setContainerHeight] = useState<number>(600);

  // 动态计算虚拟列表容器高度
  useEffect(() => {
    const calculateHeight = () => {
      const header = document.querySelector('.ant-layout-header');
      const tabs = document.querySelector('.ant-tabs-nav');
      const headerHeight = header?.offsetHeight || 64;
      const tabsHeight = tabs?.offsetHeight || 46;
      const padding = 32; // Content 的 padding
      const extra = 150; // 预留空间给其他元素（统计信息等）
      const availableHeight = window.innerHeight - headerHeight - tabsHeight - padding - extra;
      setContainerHeight(Math.max(200, availableHeight)); // 最小高度 200px
    };

    calculateHeight();
    window.addEventListener('resize', calculateHeight);

    return () => {
      window.removeEventListener('resize', calculateHeight);
    };
  }, []);

  // 使用防抖优化性能，700ms 延迟
  const debouncedSearchKeyword = useDebounce(searchKeyword, 700);
  const debouncedMaxDepth = useDebounce(maxDepth, 700);

  // 过滤扩展名统计
  const filteredExtensionStats = useMemo(() => {
    if (!rustStats || !rustStats.extension_stats) return [];

    if (!extensionSearchKeyword.trim()) {
      return rustStats.extension_stats;
    }

    const keyword = extensionSearchKeyword.toLowerCase().trim();
    return rustStats.extension_stats.filter((ext: any) =>
      ext.extension.toLowerCase().includes(keyword)
    );
  }, [rustStats, extensionSearchKeyword]);

  // 初始化：从 localStorage 加载历史记录和上次使用的路径
  useEffect(() => {
    const savedHistory = localStorage.getItem('pathHistory');
    if (savedHistory) {
      try {
        const history = JSON.parse(savedHistory);
        setPathHistory(history);
        // 如果有历史记录，使用最近的一个路径作为默认值
        if (history.length > 0) {
          setPath(history[0]);
        }
      } catch (e) {
        console.error('加载历史记录失败:', e);
      }
    }
  }, []);

  const loadingRef = useRef(false);
  const totalCountRef = useRef(0);
  const filesRef = useRef<FileNode[]>([]);
  const pathRef = useRef(path);
  const scanningRef = useRef(false);
  const scanStartTimeRef = useRef(0);
  const progressUpdateTimerRef = useRef<NodeJS.Timeout | null>(null);
  const pendingProgressRef = useRef<number | null>(null);

  // 保持 ref 与 state 同步
  useEffect(() => {
    totalCountRef.current = totalCount;
  }, [totalCount]);

  useEffect(() => {
    filesRef.current = files;
  }, [files]);

  useEffect(() => {
    pathRef.current = path;
  }, [path]);

  useEffect(() => {
    scanningRef.current = scanning;
  }, [scanning]);

  useEffect(() => {
    scanStartTimeRef.current = scanStartTime;
  }, [scanStartTime]);

  // 选择文件夹
  const selectFolder = async () => {
    try {
      const selected = await open({
        directory: true,
        multiple: false,
        defaultPath: path,
      });

      if (selected && typeof selected === 'string') {
        setPath(selected);
        message.success(`已选择路径: ${selected}`);
      }
    } catch (error) {
      console.error('选择文件夹失败:', error);
      message.error('无法打开文件夹选择对话框');
    }
  };

  // 添加到历史记录
  const addToHistory = (newPath: string) => {
    setPathHistory(prev => {
      // 过滤掉重复的路径
      const filtered = prev.filter(p => p !== newPath);
      // 添加新路径到开头
      const newHistory = [newPath, ...filtered].slice(0, 10); // 只保留最近10条
      // 保存到 localStorage
      localStorage.setItem('pathHistory', JSON.stringify(newHistory));
      return newHistory;
    });
  };

  // 窗口控制函数
  const appWindow = getCurrentWindow();

  const minimizeWindow = () => {
    appWindow.minimize();
  };

  const maximizeWindow = () => {
    appWindow.toggleMaximize();
  };

  const closeWindow = () => {
    appWindow.close();
  };

  // 预处理：缓存小写文件名，避免重复转换
  const filesWithLowerName = useMemo(() => {
    return files.map(file => {
      const fileName = getFileName(file.path);
      return {
        ...file,
        lowerName: fileName.toLowerCase()
      };
    });
  }, [files]); // 移除 getFileName 依赖，它是常量函数

  // 文件大小排行（直接使用 Rust 端计算的数据）
  const fileRanking = rustStats?.file_ranking || [];

  // 根据 maxDepth 和搜索关键词过滤文件
  // 只在预览Tab时才计算，避免其他Tab的性能开销
  const filteredFiles = useMemo(() => {
    // 如果不在预览Tab，不计算（返回空数组）
    if (activeTabKey !== "preview") return [];

    let result = filesWithLowerName;

    // 始终输出调试日志
    console.log(`[过滤] 原始文件数: ${result.length}, maxDepth: ${debouncedMaxDepth}, 搜索关键词: "${debouncedSearchKeyword}"`);

    // 根据深度过滤
    if (debouncedMaxDepth > 0 && debouncedMaxDepth !== 10) {
      const beforeDepthFilter = result.length;
      result = result.filter(file => file.depth <= debouncedMaxDepth);
      console.log(`[过滤] 深度过滤: ${beforeDepthFilter} -> ${result.length}`);
    }

    // 根据搜索关键词过滤
    if (debouncedSearchKeyword.trim()) {
      const keyword = debouncedSearchKeyword.toLowerCase().trim();
      const beforeSearchFilter = result.length;
      result = result.filter(file =>
        file.lowerName.includes(keyword)
      );
      console.log(`[过滤] 搜索过滤: ${beforeSearchFilter} -> ${result.length}`);
    }

    console.log(`[过滤] 最终显示: ${result.length} 个文件`);
    return result;
  }, [filesWithLowerName, debouncedMaxDepth, debouncedSearchKeyword, activeTabKey]); // 添加 activeTabKey 依赖

  // 计算每个文件夹的总大小（优化版：只计算已加载文件）
  // 只在预览Tab且显示大小时才计算，避免不必要的性能开销
  const folderSizeMap = useMemo(() => {
    // 如果不在预览Tab或不显示大小，不计算
    if (activeTabKey !== "preview" || !showSize) {
      return new Map();
    }

    const map = new Map<string, number>();

    files.forEach(file => {
      // 如果是文件，将其大小添加到所有父文件夹中
      if (!file.is_dir && file.size !== null && file.size !== undefined) {
        const pathParts = file.path.split(/[/\\]/);

        // 从文件路径向上遍历所有父文件夹
        for (let i = pathParts.length - 1; i > 0; i--) {
          // 使用文件自己的路径分隔符
          const parentPath = pathParts.slice(0, i).join(file.path.includes('/') ? '/' : '\\');
          const currentSize = map.get(parentPath) || 0;
          map.set(parentPath, currentSize + file.size);
        }
      }
    });

    return map;
  }, [files, activeTabKey, showSize]); // 添加 activeTabKey 和 showSize 依赖

  // 处理文件/文件夹点击事件
  const handleNodeClick = useCallback(async (node: FileNode) => {
    try {
      // 使用 invoke 调用 Rust 端的打开命令
      await invoke('open_path', { path: node.path });
      const fileName = getFileName(node.path);
      message.success(`已打开: ${fileName}`);
    } catch (error) {
      console.error('打开文件失败:', error);
      const fileName = getFileName(node.path);
      message.error(`无法打开: ${fileName}`);
    }
  }, []);

  // 打开文件所在文件夹
  const handleOpenParentFolder = useCallback(async (filePath: string) => {
    try {
      // 获取父文件夹路径
      const pathParts = filePath.split(/[/\\]/);
      pathParts.pop(); // 移除文件名
      const parentPath = pathParts.join(path.includes('/') ? '/' : '\\');

      await invoke('open_path', { path: parentPath });
      message.success(`已打开文件夹`);
    } catch (error) {
      console.error('打开文件夹失败:', error);
      message.error(`无法打开文件夹`);
    }
  }, []);

  // 保存扫描
  const handleSaveScan = async () => {
    if (!isComplete || files.length === 0) {
      message.warning('请先完成扫描');
      return;
    }

    try {
      const hide = message.loading('正在保存扫描数据...', 0);
      await invoke<string>('save_scan_command', {
        path,
        scanDuration
      });
      hide();
      message.success('扫描数据已保存');

      // 刷新已保存扫描列表
      await loadSavedScans();
    } catch (error) {
      console.error('保存失败:', error);
      message.error(`保存失败: ${error}`);
    }
  };

  // 加载已保存扫描列表
  const loadSavedScans = useCallback(async () => {
    try {
      setLoadingSavedScans(true);
      console.log('[已保存扫描] 开始加载扫描列表（仅元数据）');
      const scans = await invoke<SavedScanItem[]>('get_saved_scans_command');
      setSavedScans(scans);
      console.log('[已保存扫描] 列表加载完成，共', scans.length, '条记录');
    } catch (error) {
      console.error('加载已保存扫描列表失败:', error);
      message.error('加载已保存扫描列表失败');
    } finally {
      setLoadingSavedScans(false);
    }
  }, []);

  // 在组件挂载时加载已保存的扫描列表
  useEffect(() => {
    loadSavedScans();
  }, [loadSavedScans]);

  // 加载已保存的扫描数据
  const handleLoadScan = async (id: string) => {
    try {
      setLoadingScanData(true);
      console.log('[加载扫描] 开始加载完整数据，ID:', id);

      const startTime = Date.now();

      const [loadedFiles, loadedStats, originalPath, loadedDuration] =
        await invoke<[FileNode[], any, string, number]>('load_scan_command', { id });

      const loadTime = Date.now() - startTime;
      console.log('[加载扫描] 数据加载完成，耗时:', loadTime, 'ms, 文件数:', loadedFiles.length);

      // 使用 setTimeout 让 UI 有机会更新 loading 状态
      setTimeout(() => {
        // 更新状态
        setPath(originalPath);
        setFiles(loadedFiles);
        setRustStats(loadedStats);
        setScanDuration(loadedDuration);
        setScanning(false);
        setIsComplete(true);
        setTotalCount(loadedFiles.length);

        // 跳转到预览tab
        setActiveTabKey("preview");

        setLoadingScanData(false);

        message.success(`已加载 ${loadedFiles.length.toLocaleString()} 个文件 (${getFileName(originalPath)})`);
      }, 50);
    } catch (error) {
      console.error('加载失败:', error);
      message.error(`加载失败: ${error}`);
      setLoadingScanData(false);
    }
  };

  // 删除已保存的扫描
  const handleDeleteSavedScan = async (id: string) => {
    Modal.confirm({
      title: '确认删除',
      content: '确定要删除这条扫描记录吗？',
      okType: 'danger',
      onOk: async () => {
        try {
          await invoke('delete_saved_scan_command', { id });
          message.success('已删除扫描记录');
          await loadSavedScans();
        } catch (error) {
          console.error('删除失败:', error);
          message.error(`删除失败: ${error}`);
        }
      }
    });
  };

  // 计算扫描路径的总大小（基于过滤后的文件）
  const totalSize = useMemo(() => {
    return folderSizeMap.get(path) || 0;
  }, [folderSizeMap, path]);

  // 计算详细统计信息（优先使用 Rust 端的数据，避免前端重复计算）
  const fileStats = useMemo(() => {
    // 如果有 Rust 端的统计信息，直接使用
    if (rustStats && files.length > 0) {
      return {
        totalFiles: rustStats.total_files,
        totalDirs: rustStats.total_dirs,
        totalItems: rustStats.total_items,
        totalFileSize: rustStats.total_file_size,
        avgFileSize: rustStats.avg_file_size,
        maxFile: rustStats.max_file_path ? {
          name: getFileName(rustStats.max_file_path),
          path: rustStats.max_file_path,
          size: rustStats.max_file_size
        } : null,
        maxDepth: rustStats.depth_stats?.[rustStats.depth_stats.length - 1]?.depth || 0,
        extensionStats: rustStats.extension_stats?.map((ext: any) => ({
          extension: ext.extension,
          count: ext.count,
          size: ext.size,
          avgSize: ext.size / ext.count,
          percentage: rustStats.total_file_size > 0 ? (ext.size / rustStats.total_file_size) * 100 : 0
        })) || [],
        depthStats: rustStats.depth_stats?.map((depth: any) => ({
          depth: depth.depth,
          fileCount: depth.file_count,
          dirCount: depth.dir_count,
          total: depth.file_count + depth.dir_count
        })) || []
      };
    }

    // 只有在没有 Rust 统计时才前端计算
    if (files.length === 0) return null;

    // 使用所有已加载的文件进行统计（不受深度过滤影响）
    const statsFiles = files;

    // 按扩展名分组
    const extensionMap = new Map<string, { count: number; size: number }>();

    let fileCount = 0;
    let dirCount = 0;
    let totalFileSize = 0;
    let maxFileSize = 0;
    let maxFile: FileNode | null = null;
    let maxDepth = 0;

    statsFiles.forEach(file => {
      // 计算最大深度
      if (file.depth > maxDepth) {
        maxDepth = file.depth;
      }

      if (file.is_dir) {
        dirCount++;
      } else {
        fileCount++;
        const size = file.size || 0;
        totalFileSize += size;

        // 找最大文件
        if (size > maxFileSize) {
          maxFileSize = size;
          maxFile = file;
        }

        // 按扩展名统计
        const fileName = getFileName(file.path);
        const ext = fileName.includes('.')
          ? fileName.substring(fileName.lastIndexOf('.') + 1).toLowerCase()
          : '(无扩展名)';

        const stats = extensionMap.get(ext) || { count: 0, size: 0 };
        stats.count++;
        stats.size += size;
        extensionMap.set(ext, stats);
      }
    });

    // 转换为数组并排序
    const extensionStats = Array.from(extensionMap.entries())
      .map(([ext, stats]) => ({
        extension: ext,
        count: stats.count,
        size: stats.size,
        avgSize: stats.size / stats.count,
        percentage: totalFileSize > 0 ? (stats.size / totalFileSize) * 100 : 0
      }))
      .sort((a, b) => b.size - a.size);

    // 按深度统计
    const depthMap = new Map<number, { fileCount: number; dirCount: number }>();
    statsFiles.forEach(file => {
      const stats = depthMap.get(file.depth) || { fileCount: 0, dirCount: 0 };
      if (file.is_dir) {
        stats.dirCount++;
      } else {
        stats.fileCount++;
      }
      depthMap.set(file.depth, stats);
    });

    const depthStats = Array.from(depthMap.entries())
      .map(([depth, stats]) => ({
        depth,
        ...stats,
        total: stats.fileCount + stats.dirCount
      }))
      .sort((a, b) => a.depth - b.depth);

    return {
      totalFiles: fileCount,
      totalDirs: dirCount,
      totalItems: fileCount + dirCount,
      totalFileSize,
      avgFileSize: fileCount > 0 ? totalFileSize / fileCount : 0,
      maxFile: maxFile ? {
        name: getFileName(maxFile.path),
        path: maxFile.path,
        size: maxFileSize
      } : null,
      maxDepth,
      extensionStats,
      depthStats
    };
  }, [rustStats, files]);

  // 渲染单个文件节点（Windows 风格）- 使用 memo 优化
  const FileNodeComponent = useCallback(({ node, index }: { node: FileNode; index: number }) => {
    const indentSize = 20;

    // 根据深度选择颜色
    const getDepthColor = (depth: number) => {
      const colors = [
        '#1890ff', // 深度0 - 蓝色
        '#52c41a', // 深度1 - 绿色
        '#faad14', // 深度2 - 橙色
        '#f5222d', // 深度3 - 红色
        '#722ed1', // 深度4 - 紫色
        '#13c2c2', // 深度5 - 青色
        '#eb2f96', // 深度6 - 粉色
        '#fa8c16', // 深度7 - 深橙
      ];
      return colors[depth % colors.length];
    };

    // 获取显示的大小
    let displaySize: number | null = null;
    if (showSize) {
      if (node.is_dir) {
        // 文件夹：显示计算后的总大小
        displaySize = folderSizeMap.get(node.path) || 0;
      } else if (node.size !== null && node.size !== undefined) {
        // 文件：显示文件本身的大小
        displaySize = node.size;
      }
    }

    const handleClick = () => handleNodeClick(node);

    return (
      <Dropdown
        trigger={['contextMenu']}
        menu={{
          items: [
            {
              key: 'open',
              label: '打开文件',
              onClick: handleClick,
            },
            {
              key: 'open-folder',
              label: '打开文件所在的文件夹',
              onClick: () => handleOpenParentFolder(node.path),
            },
            {
              type: 'divider' as const,
            },
            {
              key: 'delete',
              label: '删除文件',
              danger: true,
              onClick: () => {
                Modal.confirm({
                  title: '确认删除',
                  content: (
                    <div>
                      <p>确定要删除 <Text strong>{getFileName(node.path)}</Text> 吗？</p>
                      {node.is_dir && (
                        <p type="warning">
                          ⚠️ 这将删除文件夹及其所有内容！
                        </p>
                      )}
                    </div>
                  ),
                  okText: '删除',
                  okType: 'danger',
                  cancelText: '取消',
                  onOk: async () => {
                    try {
                      // 显示 loading
                      const hide = message.loading(`正在删除: ${getFileName(node.path)}...`, 0);

                      await invoke('delete_file_command', { path: node.path });

                      hide();
                      message.success(`已删除: ${getFileName(node.path)}`);

                      // 标准化路径（统一使用正斜杠进行比较）
                      const normalizePath = (p: string) => p.replace(/\\/g, '/');
                      const normalizedNodePath = normalizePath(node.path);

                      // 从前端数组中移除已删除的文件及其所有子节点
                      setFiles((prevFiles) => {
                        if (node.is_dir) {
                          // 如果是文件夹，移除文件夹本身和所有子文件/子文件夹
                          const dirPath = normalizedNodePath.endsWith('/')
                            ? normalizedNodePath
                            : normalizedNodePath + '/';
                          return prevFiles.filter(f => {
                            const normalizedFilePath = normalizePath(f.path);
                            // 移除文件夹本身（路径完全匹配）或子节点（路径以文件夹路径开头）
                            return normalizedFilePath !== normalizedNodePath &&
                                   !normalizedFilePath.startsWith(dirPath);
                          });
                        }
                        // 如果是文件，只移除该文件
                        return prevFiles.filter(f => f.path !== node.path);
                      });

                      // 更新总数
                      setTotalCount((prev) => {
                        const deletedCount = files.filter(f => {
                          if (node.is_dir) {
                            const dirPath = normalizedNodePath.endsWith('/')
                              ? normalizedNodePath
                              : normalizedNodePath + '/';
                            const normalizedFilePath = normalizePath(f.path);
                            return normalizedFilePath === normalizedNodePath ||
                                   normalizedFilePath.startsWith(dirPath);
                          }
                          return f.path === node.path;
                        }).length;
                        return Math.max(0, prev - deletedCount);
                      });
                    } catch (error) {
                      console.error('删除文件失败:', error);
                      message.error(`无法删除: ${getFileName(node.path)}`);
                    }
                  },
                });
              },
            },
          ],
        }}
      >
        <div
          onClick={handleClick}
          onContextMenu={(e) => {
            e.preventDefault();
          }}
          style={{
          display: "flex",
          alignItems: "center",
          height: "24px",
          boxSizing: "border-box",
          fontFamily: "Segoe UI, Tahoma, Geneva, Verdana, sans-serif",
          fontSize: "12px",
          color: "#333333",
          cursor: "pointer",
          transition: "background-color 0.15s",
        }}
        onMouseEnter={(e) => {
          e.currentTarget.style.backgroundColor = "#e6f7ff";
        }}
        onMouseLeave={(e) => {
          e.currentTarget.style.backgroundColor = "transparent";
        }}
      >
        {/* 行号显示 */}
        <span style={{
          fontSize: "10px",
          color: "#999999",
          fontWeight: "normal",
          marginLeft: "4px",
          marginRight: "8px",
          minWidth: "40px",
          textAlign: "right",
          fontFamily: "Consolas, Monaco, monospace",
          flexShrink: 0
        }}>
          {index + 1}
        </span>

        {/* 彩色边框和内容区域 */}
        <div style={{
          display: "flex",
          alignItems: "center",
          flex: 1,
          borderLeft: `3px solid ${getDepthColor(node.depth)}`
        }}>
          {/* 层数显示 */}
          <span style={{
            fontSize: "10px",
            color: getDepthColor(node.depth),
            fontWeight: "bold",
            marginLeft: `${node.depth * indentSize + 8}px`,
            marginRight: "8px",
            minWidth: "16px",
            textAlign: "center",
            flexShrink: 0
          }}>
            {node.depth}
          </span>

          {/* 图标 */}
          {showIcon && (
            <span style={{ fontSize: "14px", marginRight: "6px", flexShrink: 0 }}>
              {node.is_dir ? "📁" : "📄"}
            </span>
          )}

          {/* 文件名 */}
          <Tooltip title={getFileName(node.path)} placement="top">
            <span style={{
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
              flex: 1,
              minWidth: 0,
              fontSize: "12px",
              lineHeight: "24px"
            }}>
              {getFileName(node.path)}
            </span>
          </Tooltip>

          {/* 文件/文件夹大小 */}
          {showSize && displaySize !== null && displaySize > 0 && (
            <span style={{
              fontSize: "11px",
              color: node.is_dir ? "#1890ff" : "#999999",
              marginLeft: "12px",
              flexShrink: 0,
              fontFamily: "Consolas, Monaco, monospace",
              lineHeight: "24px"
            }}>
              {formatFileSize(displaySize)}
            </span>
          )}

          {/* 可选：显示路径 */}
          {showPath && (
            <span style={{
              fontSize: "11px",
              color: "#999999",
              marginLeft: "12px",
              flexShrink: 0,
              lineHeight: "24px"
            }}>
              {node.path}
            </span>
          )}
        </div>
      </div>
      </Dropdown>
    );
  }, [showIcon, showPath, showSize, folderSizeMap, handleNodeClick, handleOpenParentFolder, getFileName, files]);

  // 创建优化的渲染函数
  const renderFileNode = useCallback((node: FileNode, index: number) => {
    return <FileNodeComponent key={node.path} node={node} index={index} />;
  }, [FileNodeComponent]);

  // 启动扫描
  const startScan = async () => {
    // 添加到历史记录
    addToHistory(path);

    setFiles([]);
    setScanning(true);
    setTotalCount(0);
    setIsComplete(false);
    setScanDuration(0);
    setScanStartTime(Date.now()); // 记录开始时间

    try {
      await invoke("start_scan_command", { path });
      // 扫描在后台启动，等待扫描完成
      // 注意：不再一次性加载，改为分页加载
    } catch (error) {
      console.error(error);
      setScanning(false);
      alert(`错误: ${error}`);
    }
  };

  // 加载指定页
  const loadPage = useCallback(async () => {
    if (loadingRef.current) return;

    // 检查是否还有更多数据需要加载
    if (files.length >= totalCount) {
      console.log(`[加载] 已加载所有数据: ${files.length} / ${totalCount}`);
      return;
    }

    loadingRef.current = true;

    try {
      // 计算当前应该请求的页码（基于已加载文件数量）
      const actualPage = Math.floor(files.length / PAGE_SIZE);

      console.log(`[加载] 页码: ${actualPage}, 已加载: ${files.length}, 总数: ${totalCount}`);

      const result = await invoke<[FileNode[], number, boolean]>("get_files_command", {
        path,
        page: actualPage,
        pageSize: PAGE_SIZE,
      });

      const [newFiles, total, isComplete] = result;

      console.log(`[加载] 返回: ${newFiles.length} 个新文件, 总数: ${total}, 完成: ${isComplete}`);

      // 去重（基于 path）
      setFiles((prev) => {
        const existingPaths = new Set(prev.map(f => f.path));
        const uniqueNewFiles = newFiles.filter(f => !existingPaths.has(f.path));

        if (uniqueNewFiles.length === 0) {
          console.log(`[加载] 没有新数据（去重后）`);
          return prev; // 没有新数据，不更新
        }

        console.log(`[加载] 添加 ${uniqueNewFiles.length} 个新文件`);
        return [...prev, ...uniqueNewFiles];
      });

      setTotalCount(total);
      setIsComplete(isComplete);
    } catch (error) {
      console.error('[加载] 错误:', error);
    } finally {
      loadingRef.current = false;
    }
  }, [path, totalCount, files]);

  // 自动分页加载已禁用 - 改为只在 scan-complete 事件中加载，避免竞争条件
  // useEffect(() => {
  //   const hasMore = files.length < totalCount && totalCount > 0;
  //   const shouldLoad = hasMore && !loadingRef.current && !scanning;
  //   if (shouldLoad) {
  //     loadPage();
  //   }
  // }, [totalCount, scanning, isComplete, files.length]);

  useEffect(() => {
    console.log(`[监听器] 设置事件监听器`);

    // 监听进度更新
    const unlistenProgress = listen<number>("scan-progress", (event) => {
      const newCount = event.payload;

      // 节流：如果已有待处理的更新，直接更新值
      pendingProgressRef.current = newCount;

      // 如果没有已设置的定时器，创建一个新的（200ms 后执行）
      if (!progressUpdateTimerRef.current) {
        progressUpdateTimerRef.current = setTimeout(() => {
          // 更新到最终的值
          if (pendingProgressRef.current !== null) {
            console.log(`[进度] 扫描进度: ${pendingProgressRef.current}`);
            setTotalCount(pendingProgressRef.current);
            pendingProgressRef.current = null;
          }
          progressUpdateTimerRef.current = null;
        }, 200);
      }
    });

    // 监听错误事件
    const unlistenError = listen<string>("scan-error", (event) => {
      console.error(`[监听器] 收到 scan-error 事件: ${event.payload}`);
      message.error(`扫描错误: ${event.payload}`);
      setScanning(false);
    });

    // 监听完成事件
    const unlistenComplete = listen<boolean>("scan-complete", async () => {
      const endTime = Date.now();
      const duration = endTime - scanStartTimeRef.current;
      const currentPath = pathRef.current;

      console.log(`[监听器] 收到 scan-complete 事件`);
      console.log(`[事件] 扫描完成，耗时: ${duration}ms`);
      setScanDuration(duration);
      setScanning(false);

      // 立即显示 loading 状态（不管 ref 是多少，无条件加载）
      if (!loadingRef.current) {
        console.log('[Loading] 设置 loading 状态为 true');
        setLoadingScanData(true);
        loadingRef.current = true;

        // 使用双重 setTimeout 确保 React 完成渲染
        setTimeout(() => {
          console.log('[Loading] 第一个 setTimeout，UI 应该已经更新');
          // 再延迟一次，确保 loading 动画已经显示
          setTimeout(async () => {
            console.log(`[事件] 准备加载全部数据`);

            try {
              // 同时加载文件数据和统计信息（并行执行）
              const [filesResult, statsResult] = await Promise.allSettled([
                invoke<[FileNode[], number, boolean]>("get_files_command", {
                  path: currentPath,
                  page: 0,
                  pageSize: 0, // 0表示加载全部
                }),
                invoke('get_scan_statistics_command', { path: currentPath })
              ]);

              // 处理文件数据
              if (filesResult.status === 'fulfilled') {
                const [newFiles, total, isComplete] = filesResult.value;
                console.log(`[事件] 加载完成: ${newFiles.length} 个文件, 总数: ${total}`);
                setFiles(newFiles);
                setTotalCount(total);
                setIsComplete(isComplete);
              } else {
                console.error('[事件] 加载失败:', filesResult.reason);
                message.error('加载数据失败');
              }

              // 处理统计信息
              if (statsResult.status === 'fulfilled') {
                const stats = statsResult.value;
                console.log('[统计] Rust 统计信息已加载');
                console.log('[统计] 文件类型数量:', stats.extension_stats?.length);
                setRustStats(stats);
              } else {
                console.error('[统计] 获取统计信息失败:', statsResult.reason);
              }

              // 更新进度（如果有 pending）
              if (pendingProgressRef.current !== null) {
                setTotalCount(pendingProgressRef.current);
                pendingProgressRef.current = null;
              }
            } catch (error) {
              console.error('[事件] 加载异常:', error);
              message.error('加载数据失败');
            }

            // 全部完成，关闭 loading
            console.log('[Loading] 设置 loading 状态为 false');
            setLoadingScanData(false);
            loadingRef.current = false;
          }, 100); // 第二个延迟100ms
        }, 50); // 第一个延迟50ms
      }
    });

    return () => {
      console.log(`[监听器] 清理事件监听器`);
      // 清理进度更新定时器
      if (progressUpdateTimerRef.current) {
        clearTimeout(progressUpdateTimerRef.current);
        progressUpdateTimerRef.current = null;
      }
      unlistenProgress.then((fn) => fn());
      unlistenComplete.then((fn) => fn());
      unlistenError.then((fn) => fn());
    };
  }, []); // 空依赖数组，只在组件挂载时注册一次

  return (
    <Layout style={{ minHeight: "100vh" }}>
      <Header style={{ background: "#001529", padding: "0 16px", display: "flex", alignItems: "center", justifyContent: "space-between", userSelect: "none" }}>
        <div
          data-tauri-drag-region
          style={{
            flex: 1,
            display: "flex",
            alignItems: "center",
            height: "64px",
            paddingLeft: "8px"
          }}
        >
          <Title level={3} style={{ color: "#fff", margin: 0 }}>
            Treecy
          </Title>
        </div>
        <div style={{ display: "flex", alignItems: "center" }}>
          <button
            className="window-control-btn"
            onClick={minimizeWindow}
            style={{
              width: "46px",
              height: "32px",
              border: "none",
              background: "transparent",
              color: "#fff",
              fontSize: "16px",
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              justifyContent: "center"
            }}
          >
            ─
          </button>
          <button
            className="window-control-btn"
            onClick={maximizeWindow}
            style={{
              width: "46px",
              height: "32px",
              border: "none",
              background: "transparent",
              color: "#fff",
              fontSize: "16px",
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              justifyContent: "center"
            }}
          >
            □
          </button>
          <button
            className="window-control-btn close-btn"
            onClick={closeWindow}
            style={{
              width: "46px",
              height: "32px",
              border: "none",
              background: "transparent",
              color: "#fff",
              fontSize: "18px",
              fontWeight: "bold",
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              justifyContent: "center"
            }}
          >
            ✕
          </button>
        </div>
      </Header>

      <Layout>
        {/* 左侧设置面板 */}
        <Sider width={280} style={{ background: "#f5f5f5", padding: "16px", borderRight: "1px solid #e8e8e8" }}>
          <Title level={5} style={{ marginBottom: "16px" }}>解析设置</Title>

          <Space direction="vertical" size="middle" style={{ width: "100%" }}>
            {/* 路径输入 */}
            <div>
              <Text strong style={{ display: "block", marginBottom: "8px" }}>扫描路径</Text>
              <Space.Compact style={{ width: "100%", display: "flex" }}>
                <AutoComplete
                  value={path}
                  onChange={(value) => setPath(value)}
                  options={pathHistory.map(p => ({ value: p }))}
                  placeholder="选择或输入扫描路径"
                  disabled={scanning}
                  style={{ flex: 1 }}
                  filterOption={(inputValue, option) =>
                    option!.value.toLowerCase().includes(inputValue.toLowerCase())
                  }
                />
                <Tooltip title="选择文件夹">
                  <Button
                    onClick={selectFolder}
                    disabled={scanning}
                    icon={<span style={{ fontSize: "14px" }}>📁</span>}
                    style={{ flexShrink: 0 }}
                  />
                </Tooltip>
              </Space.Compact>

              {/* 历史记录快速选择 - 已隐藏 */}
              {/* {pathHistory.length > 0 && (
                <div style={{ marginTop: "8px" }}>
                  <Text type="secondary" style={{ fontSize: "12px", display: "block", marginBottom: "4px" }}>
                    最近使用:
                  </Text>
                  <Space size={[4, 4]} wrap>
                    {pathHistory.slice(0, 5).map((historyPath, index) => (
                      <Button
                        key={index}
                        size="small"
                        onClick={() => setPath(historyPath)}
                        disabled={scanning}
                        style={{
                          fontSize: "11px",
                          padding: "0 8px",
                          height: "24px",
                          maxWidth: "200px",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap"
                        }}
                      >
                        {historyPath}
                      </Button>
                    ))}
                  </Space>
                </div>
              )} */}
            </div>

            <Button
              type="primary"
              block
              onClick={startScan}
              disabled={scanning}
              loading={scanning}
            >
              开始扫描
            </Button>

            <Divider style={{ margin: "12px 0" }} />

            {/* 搜索功能 */}
            <div>
              <Text strong style={{ display: "block", marginBottom: "8px" }}>搜索文件</Text>
              <Input
                value={searchKeyword}
                onChange={(e) => setSearchKeyword(e.target.value)}
                placeholder="输入文件名关键词"
                allowClear
                prefix={<span style={{ fontSize: "14px" }}>🔍</span>}
              />
              {searchKeyword.trim() && (
                <Text type="secondary" style={{ fontSize: "12px", marginTop: "4px", display: "block" }}>
                  找到 {filteredFiles.length} 个匹配文件
                </Text>
              )}
            </div>

            <Divider style={{ margin: "12px 0" }} />

            {/* 显示选项 */}
            <div>
              <Text strong style={{ display: "block", marginBottom: "8px" }}>显示内容</Text>
              <Space direction="vertical" style={{ width: "100%" }}>
                <Checkbox checked={showIcon} onChange={(e) => setShowIcon(e.target.checked)}>
                  显示图标
                </Checkbox>
                <Checkbox checked={showPath} onChange={(e) => setShowPath(e.target.checked)}>
                  显示完整路径
                </Checkbox>
                <Checkbox checked={showSize} onChange={(e) => setShowSize(e.target.checked)}>
                  显示文件大小
                </Checkbox>
              </Space>
            </div>

            <div>
              <Text strong style={{ display: "block", marginBottom: "8px" }}>最大层级深度</Text>
              <Input
                type="number"
                value={maxDepth}
                onChange={(e) => setMaxDepth(Number(e.target.value))}
                min={1}
                max={20}
              />
            </div>
          </Space>
        </Sider>

        {/* 右侧主内容区 */}
        <Content style={{ background: "#ffffff", padding: "16px", position: "relative" }}>
          <Spin spinning={loadingScanData} tip="正在加载扫描数据..." size="large" delay={100}>
            <div style={{ height: "100vh" }}>
              <Tabs
                activeKey={activeTabKey}
                onChange={setActiveTabKey}
                items={[
              {
                key: "preview",
                label: "预览",
                children: (
                  <div style={{ height: "100%", display: "flex", flexDirection: "column" }}>
                    {/* 扫描统计信息 */}
                    {(totalCount > 0 || scanning) && (
                      <div style={{
                        padding: "12px 16px",
                        background: "#f5f5f5",
                        borderBottom: "1px solid #e8e8e8",
                        marginBottom: "16px"
                      }}>
                        <Space size="large" wrap>
                          <Text>
                            文件数量: <Text strong>{totalCount}</Text>
                          </Text>
                          <Text>
                            已加载: <Text strong>{files.length}</Text>
                            {totalCount > 0 && ` / ${totalCount}`}
                          </Text>
                          {scanDuration > 0 && (
                            <Text>
                              扫描耗时: <Text strong style={{ color: "#52c41a" }}>
                                {(scanDuration / 1000).toFixed(2)}s
                              </Text>
                            </Text>
                          )}
                          {totalSize > 0 && (
                            <Text>
                              总大小: <Text strong style={{ color: "#1890ff" }}>
                                {formatFileSize(totalSize)}
                              </Text>
                            </Text>
                          )}
                          {fileStats && fileStats.maxDepth > 0 && (
                            <Text>
                              最大深度: <Text strong style={{ color: "#52c41a" }}>
                                {fileStats.maxDepth} 层
                              </Text>
                            </Text>
                          )}
                          {isComplete && files.length > 0 && (
                            <Button
                              type="primary"
                              onClick={handleSaveScan}
                            >
                              保存扫描
                            </Button>
                          )}
                        </Space>
                      </div>
                    )}

                    <div style={{ flex: 1, overflow: "hidden" }}>
                      {scanning && (
                        <div style={{ textAlign: "center", padding: "20px" }}>
                          <Spin />
                          <Text style={{ marginLeft: "12px" }}>正在扫描...</Text>
                        </div>
                      )}

                      {!scanning && filteredFiles.length === 0 && files.length > 0 && (
                        <div style={{ textAlign: "center", padding: "40px" }}>
                          <Text type="secondary">当前深度设置下没有文件显示</Text>
                          <div style={{ marginTop: "8px" }}>
                            <Text type="secondary" style={{ fontSize: "12px" }}>
                              (files.length={files.length}, filteredFiles.length={filteredFiles.length})
                            </Text>
                          </div>
                        </div>
                      )}

                      {!scanning && files.length === 0 && (
                        <div style={{ textAlign: "center", padding: "40px" }}>
                          <Text type="secondary">点击左侧"开始扫描"按钮开始</Text>
                        </div>
                      )}

                      {/* 文件列表 - 使用虚拟滚动避免大量DOM崩溃 */}
                      {filteredFiles.length > 0 && (
                        <div style={{
                          height: containerHeight, // 使用计算好的高度
                          overflowY: "auto", // 允许滚动
                          border: "1px solid #f0f0f0",
                          borderRadius: "4px",
                          backgroundColor: "#ffffff",
                          position: "relative"
                        }}>
                          <div style={{ padding: "8px", background: "#f0f0f0", fontSize: "12px", color: "#999" }}>
                            显示 {filteredFiles.length} 个文件（共 {files.length} 个已加载）
                          </div>
                          {
                            // 对于超过1000个文件的情况，使用虚拟滚动避免大量DOM
                            filteredFiles.length > 1000 ? (
                              <SimpleVirtualList
                                items={filteredFiles}
                                itemHeight={24}
                                containerHeight={containerHeight - 30} // 减去提示栏高度
                                renderItem={renderFileNode}
                              />
                            ) : (
                              // 文件数量较少时直接渲染（带滚动容器）
                              <div style={{ minHeight: containerHeight - 30 }}>
                                {filteredFiles.map((file, index) => renderFileNode(file, index))}
                              </div>
                            )
                          }
                        </div>
                      )}
                    </div>
                  </div>
                ),
              },
              {
                key: "stats",
                label: "统计信息",
                children: (
                  <div style={{ padding: "24px", height: "calc(100vh - 180px)", overflowY: "auto" }}>
                    {!rustStats ? (
                      <div style={{ textAlign: "center", padding: "40px" }}>
                        <Text type="secondary">请先扫描文件夹</Text>
                      </div>
                    ) : (
                      <Space direction="vertical" size="large" style={{ width: "100%" }}>
                        {/* 总览统计 */}
                        <Card title="总览" size="small">
                          <Row gutter={16}>
                            <Col span={4}>
                              <Statistic title="文件总数" value={rustStats.total_files} suffix="个" />
                            </Col>
                            <Col span={4}>
                              <Statistic title="文件夹数" value={rustStats.total_dirs} suffix="个" />
                            </Col>
                            <Col span={4}>
                              <Statistic title="总项目数" value={rustStats.total_items} suffix="个" />
                            </Col>
                            <Col span={4}>
                              <Statistic
                                title="文件总大小"
                                value={rustStats.total_file_size}
                                formatter={(value) => formatFileSize(Number(value))}
                                suffix=""
                              />
                            </Col>
                            <Col span={4}>
                              <Statistic
                                title="最大深度"
                                value={rustStats.depth_stats?.length || 0}
                                suffix="层"
                              />
                            </Col>
                            <Col span={4}>
                              <Statistic
                                title="扫描耗时"
                                value={scanDuration / 1000}
                                precision={2}
                                suffix="s"
                              />
                            </Col>
                          </Row>
                        </Card>

                        {/* Tab 统计 */}
                        <Card size="small">
                          <Tabs
                            defaultActiveKey="size-ranking"
                            items={[
                              {
                                key: "size-ranking",
                                label: "文件大小排行",
                                children: (
                                  <div>
                                    <Text strong style={{ marginBottom: 16, display: 'block' }}>
                                      最大的 1000 个文件
                                    </Text>
                                    <Table
                                      dataSource={fileRanking.map((file, index) => ({
                                        ...file,
                                        rank: index + 1,
                                        fileName: getFileName(file.path)
                                      }))}
                                      rowKey="path"
                                      size="small"
                                      pagination={{
                                        pageSize: 50,
                                        showSizeChanger: true,
                                        placement: "top",
                                        showTotal: (total, range) => `显示 ${range[0]}-${range[1]} 条，共 ${total} 个文件`,
                                        pageSizeOptions: ['20', '50', '100', '200']
                                      }}
                                      columns={[
                                        {
                                          title: '排名',
                                          dataIndex: 'rank',
                                          key: 'rank',
                                          width: 80,
                                          align: 'center',
                                          render: (rank: number) => (
                                            <Text strong style={{
                                              color: rank <= 10 ? '#ff4d4f' : rank <= 100 ? '#faad14' : undefined
                                            }}>
                                              #{rank}
                                            </Text>
                                          )
                                        },
                                        {
                                          title: '文件名',
                                          dataIndex: 'fileName',
                                          key: 'fileName',
                                          ellipsis: true,
                                          render: (name: string, record: any) => (
                                            <Tooltip title={name}>
                                              <Text>{name}</Text>
                                            </Tooltip>
                                          )
                                        },
                                        {
                                          title: '文件大小',
                                          dataIndex: 'size',
                                          key: 'size',
                                          width: 120,
                                          align: 'right',
                                          sorter: (a: any, b: any) => (a.size || 0) - (b.size || 0),
                                          render: (size: number) => (
                                            <Text strong style={{ color: "#1890ff" }}>
                                              {formatFileSize(size)}
                                            </Text>
                                          )
                                        },
                                        {
                                          title: '所在文件夹',
                                          dataIndex: 'path',
                                          key: 'folder',
                                          width: 200,
                                          ellipsis: true,
                                          render: (filePath: string) => {
                                            const pathParts = filePath.split(/[/\\]/);
                                            pathParts.pop();
                                            const parentPath = pathParts.join('/');
                                            const parentName = pathParts[pathParts.length - 1] || '根目录';

                                            return (
                                              <Tooltip title={parentPath}>
                                                <Space size="small">
                                                  <Text type="secondary">📁</Text>
                                                  <Text ellipsis style={{ maxWidth: 120 }}>
                                                    {parentName}
                                                  </Text>
                                                </Space>
                                              </Tooltip>
                                            );
                                          }
                                        },
                                        {
                                          title: '操作',
                                          key: 'action',
                                          width: 180,
                                          render: (_: any, record: any) => (
                                            <Space size="small">
                                              <Button
                                                size="small"
                                                type="primary"
                                                onClick={() => handleNodeClick(record)}
                                              >
                                                打开
                                              </Button>
                                              <Button
                                                size="small"
                                                onClick={() => handleOpenParentFolder(record.path)}
                                              >
                                                文件夹
                                              </Button>
                                            </Space>
                                          )
                                        }
                                      ]}
                                    />
                                  </div>
                                )
                              },
                              {
                                key: "extension-stats",
                                label: "按文件类型统计",
                                children: (
                                  <div>
                                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
                                      <Text strong>
                                        共 {rustStats.extension_stats.length.toLocaleString()} 种文件类型
                                      </Text>
                                    </div>
                                    <Input
                                      placeholder="搜索扩展名（如 png, jpg, pdf）"
                                      allowClear
                                      style={{ marginBottom: 12 }}
                                      prefix={<span style={{ fontSize: "14px" }}>🔍</span>}
                                      value={extensionSearchKeyword}
                                      onChange={(e) => setExtensionSearchKeyword(e.target.value)}
                                    />
                                    <Table
                                      dataSource={filteredExtensionStats.map((ext: any) => ({
                                        ...ext,
                                        avgSize: ext.count > 0 ? ext.size / ext.count : 0,
                                        percentage: rustStats.total_file_size > 0 ? (ext.size / rustStats.total_file_size) * 100 : 0
                                      }))}
                                      rowKey="extension"
                                      size="small"
                                      scroll={{ y: 400 }}
                                      pagination={{
                                        pageSize: 50,
                                        showSizeChanger: true,
                                        placement: "top",
                                        showTotal: (total, range) => `显示 ${range[0]}-${range[1]} 条，共 ${total} 种`,
                                        pageSizeOptions: ['20', '50', '100', '200', '500']
                                      }}
                                      columns={[
                                        {
                                          title: '扩展名',
                                          dataIndex: 'extension',
                                          key: 'extension',
                                          width: 120,
                                          render: (ext: string) => (
                                            <Text code>{ext}</Text>
                                          )
                                        },
                                        {
                                          title: '文件数量',
                                          dataIndex: 'count',
                                          key: 'count',
                                          width: 100,
                                          align: 'right',
                                          sorter: (a: any, b: any) => a.count - b.count,
                                          render: (count: number) => (
                                            <Text strong>{count.toLocaleString()}</Text>
                                          )
                                        },
                                        {
                                          title: '数量占比',
                                          dataIndex: 'count',
                                          key: 'countPercent',
                                          width: 150,
                                          align: 'right',
                                          render: (count: number, record: any) => {
                                            const percent = (count / rustStats.total_files * 100).toFixed(1);
                                            return (
                                              <div>
                                                <Text>{percent}%</Text>
                                                <Progress
                                                  percent={parseFloat(percent)}
                                                  size="small"
                                                  showInfo={false}
                                                  style={{ marginTop: "4px" }}
                                                />
                                              </div>
                                            );
                                          }
                                        },
                                        {
                                          title: '总大小',
                                          dataIndex: 'size',
                                          key: 'size',
                                          width: 120,
                                          align: 'right',
                                          sorter: (a: any, b: any) => a.size - b.size,
                                          render: (size: number) => formatFileSize(size)
                                        },
                                        {
                                          title: '大小占比',
                                          dataIndex: 'percentage',
                                          key: 'percentage',
                                          width: 150,
                                          align: 'right',
                                          render: (percentage: number) => {
                                            const percent = percentage.toFixed(1);
                                            return (
                                              <div>
                                                <Text>{percent}%</Text>
                                                <Progress
                                                  percent={parseFloat(percent)}
                                                  size="small"
                                                  showInfo={false}
                                                  strokeColor="#1890ff"
                                                  style={{ marginTop: "4px" }}
                                                />
                                              </div>
                                            );
                                          }
                                        }
                                      ]}
                                    />
                                  </div>
                                )
                              },
                              {
                                key: "depth-stats",
                                label: "深度统计",
                                children: (
                                  <div>
                                    <Text strong style={{ marginBottom: 16, display: 'block' }}>
                                      各层级文件分布情况
                                    </Text>
                                    <Table
                                      dataSource={rustStats.depth_stats}
                                      rowKey="depth"
                                      size="small"
                                      pagination={false}
                                      scroll={{ y: 400 }}
                                      columns={[
                                        {
                                          title: '深度',
                                          dataIndex: 'depth',
                                          key: 'depth',
                                          width: 80,
                                          align: 'center',
                                          render: (depth: number) => (
                                            <Text strong>层级 {depth}</Text>
                                          )
                                        },
                                        {
                                          title: '文件数',
                                          dataIndex: 'file_count',
                                          key: 'fileCount',
                                          width: 100,
                                          align: 'right',
                                          render: (count: number) => count.toLocaleString()
                                        },
                                        {
                                          title: '文件夹数',
                                          dataIndex: 'dir_count',
                                          key: 'dirCount',
                                          width: 100,
                                          align: 'right',
                                          render: (count: number) => count.toLocaleString()
                                        },
                                        {
                                          title: '总计',
                                          key: 'total',
                                          width: 100,
                                          align: 'right',
                                          render: (_: any, record: any) => {
                                            const total = record.file_count + record.dir_count;
                                            return (
                                              <Text strong>{total.toLocaleString()}</Text>
                                            );
                                          }
                                        },
                                        {
                                          title: '占比',
                                          key: 'percentage',
                                          width: 200,
                                          align: 'right',
                                          render: (_: any, record: any) => {
                                            const total = record.file_count + record.dir_count;
                                            const percent = ((total / rustStats.total_items) * 100).toFixed(1);
                                            return (
                                              <div>
                                                <Text>{percent}%</Text>
                                                <Progress
                                                  percent={parseFloat(percent)}
                                                  size="small"
                                                  showInfo={false}
                                                  strokeColor="#52c41a"
                                                  style={{ marginTop: "4px" }}
                                                />
                                              </div>
                                            );
                                          }
                                        }
                                      ]}
                                    />
                                  </div>
                                )
                              }
                            ]}
                          />
                        </Card>
                      </Space>
                    )}
                  </div>
                ),
              },
              {
                key: "saved-scans",
                label: "已保存扫描",
                children: (
                  <div style={{ padding: "24px", height: "calc(100vh - 180px)", overflowY: "auto" }}>
                    {loadingSavedScans ? (
                      <div style={{ textAlign: "center", padding: "40px" }}>
                        <Spin />
                        <Text style={{ marginLeft: "12px" }}>加载中...</Text>
                      </div>
                    ) : savedScans.length === 0 ? (
                      <div style={{ textAlign: "center", padding: "40px" }}>
                        <Text type="secondary">暂无已保存的扫描</Text>
                      </div>
                    ) : (
                      <Table
                        dataSource={savedScans}
                        rowKey="id"
                        size="small"
                        pagination={{
                          pageSize: 20,
                          showSizeChanger: true,
                          placement: "top",
                          showTotal: (total, range) => `显示 ${range[0]}-${range[1]} 条，共 ${total} 条`,
                          pageSizeOptions: ['10', '20', '50', '100']
                        }}
                        columns={[
                          {
                            title: '扫描路径',
                            dataIndex: 'path',
                            key: 'path',
                            ellipsis: true,
                            render: (path: string) => (
                              <Tooltip title={path}>
                                <Text>{path}</Text>
                              </Tooltip>
                            )
                          },
                          {
                            title: '扫描时间',
                            dataIndex: 'scan_time',
                            key: 'scan_time',
                            width: 180,
                            render: (time: string) => {
                              const date = new Date(time);
                              return (
                                <Text>
                                  {date.toLocaleDateString()} {date.toLocaleTimeString()}
                                </Text>
                              );
                            }
                          },
                          {
                            title: '文件数',
                            dataIndex: 'total_files',
                            key: 'total_files',
                            width: 100,
                            align: 'right',
                            render: (count: number) => count.toLocaleString()
                          },
                          {
                            title: '操作',
                            key: 'action',
                            width: 180,
                            render: (_: any, record: SavedScanItem) => (
                              <Space size="small">
                                <Button
                                  size="small"
                                  type="primary"
                                  onClick={() => handleLoadScan(record.id)}
                                >
                                  加载
                                </Button>
                                <Button
                                  size="small"
                                  danger
                                  onClick={() => handleDeleteSavedScan(record.id)}
                                >
                                  删除
                                </Button>
                              </Space>
                            )
                          }
                        ]}
                      />
                    )}
                  </div>
                ),
              },
            ]}
          />
            </div>
          </Spin>
        </Content>
      </Layout>
    </Layout>
  );
}

export default App;
