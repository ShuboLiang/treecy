import { useState, useEffect, useCallback, useMemo } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Layout, Spin, Tabs, message, Modal, Typography } from "antd";
import { FileNode, SavedScanItem } from "./types";
import useDebounce from "./hooks/useDebounce";
import { useScan } from "./hooks/useScan";
import { getFileName } from "./utils/fileUtils";
import WindowControls from "./components/WindowControls";
import SettingsPanel from "./components/SettingsPanel";
import PreviewTab from "./tabs/PreviewTab";
import StatsTab from "./tabs/StatsTab";
import SavedScansTab from "./tabs/SavedScansTab";
import "./App.css";

const { Header, Sider, Content } = Layout;
const { Title } = Typography;

function App() {
  // 路径历史记录
  const [pathHistory, setPathHistory] = useState<string[]>([]);

  // 设置选项
  const [showPath, setShowPath] = useState(false);
  const [showSize, setShowSize] = useState(false);
  const [showIcon, setShowIcon] = useState(true);
  const [maxDepth, setMaxDepth] = useState<number>(10);
  const [searchKeyword, setSearchKeyword] = useState<string>("");
  const [onlyShowFolders, setOnlyShowFolders] = useState(false);
  const [focusedPath, setFocusedPath] = useState<string | null>(null);
  const [sortBy, setSortBy] = useState<'name' | 'size' | 'type'>('name');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc');
  const [isFullscreen, setIsFullscreen] = useState(false);

  // 当前激活的tab
  const [activeTabKey, setActiveTabKey] = useState<string>("preview");

  // 虚拟列表容器高度
  const [containerHeight, setContainerHeight] = useState<number>(600);

  // 已保存扫描相关状态
  const [savedScans, setSavedScans] = useState<SavedScanItem[]>([]);
  const [loadingSavedScans, setLoadingSavedScans] = useState(false);

  // 使用扫描 hook
  const {
    path,
    setPath,
    files,
    setFiles,
    scanning,
    totalCount,
    setTotalCount,
    isComplete,
    setIsComplete,
    scanDuration,
    setScanDuration,
    rustStats,
    setRustStats,
    loadingScanData,
    setLoadingScanData,
    startScan,
  } = useScan();

  // 使用防抖优化性能
  const debouncedSearchKeyword = useDebounce(searchKeyword, 700);
  const debouncedMaxDepth = useDebounce(maxDepth, 700);

  // 动态计算虚拟列表容器高度
  useEffect(() => {
    const calculateHeight = () => {
      const header = document.querySelector(
        ".ant-layout-header"
      ) as HTMLElement | null;
      const tabs = document.querySelector(
        ".ant-tabs-nav"
      ) as HTMLElement | null;

      if (isFullscreen) {
        // 全屏模式：无 header，tabs 仍然存在
        const tabsHeight = tabs?.offsetHeight || 46;
        const padding = 32; // Content padding
        const statsHeight = 80; // 统计信息行高度估算
        const breadcrumbHeight = focusedPath ? 60 : 0; // 面包屑和聚焦状态栏高度
        const availableHeight =
          window.innerHeight - tabsHeight - padding - statsHeight - breadcrumbHeight;
        setContainerHeight(Math.max(200, availableHeight));
      } else {
        // 非全屏模式：原有逻辑
        const headerHeight = header?.offsetHeight || 64;
        const tabsHeight = tabs?.offsetHeight || 46;
        const padding = 32;
        const extra = 150;
        const availableHeight =
          window.innerHeight - headerHeight - tabsHeight - padding - extra;
        setContainerHeight(Math.max(200, availableHeight));
      }
    };

    calculateHeight();
    window.addEventListener("resize", calculateHeight);

    return () => {
      window.removeEventListener("resize", calculateHeight);
    };
  }, [isFullscreen, focusedPath]);

  // 初始化：从 localStorage 加载历史记录和上次使用的路径
  useEffect(() => {
    const savedHistory = localStorage.getItem("pathHistory");
    if (savedHistory) {
      try {
        const history = JSON.parse(savedHistory);
        setPathHistory(history);
        if (history.length > 0) {
          setPath(history[0]);
        }
      } catch (e) {
        console.error("加载历史记录失败:", e);
      }
    }
  }, []);

  // 添加到历史记录
  const addToHistory = useCallback((newPath: string) => {
    setPathHistory((prev) => {
      const filtered = prev.filter((p) => p !== newPath);
      const newHistory = [newPath, ...filtered].slice(0, 10);
      localStorage.setItem("pathHistory", JSON.stringify(newHistory));
      return newHistory;
    });
  }, []);

  // 在扫描开始时添加到历史记录
  useEffect(() => {
    if (scanning) {
      addToHistory(path);
    }
  }, [scanning, path, addToHistory]);

  // 预处理：缓存小写文件名
  const filesWithLowerName = useMemo(() => {
    return files.map((file) => {
      const fileName = getFileName(file.path);
      return {
        ...file,
        lowerName: fileName.toLowerCase(),
      };
    });
  }, [files]);

  // 计算每个文件夹的总大小（始终计算，用于排序和显示）
  const folderSizeMap = useMemo(() => {
    if (activeTabKey !== "preview") {
      return new Map();
    }

    const map = new Map<string, number>();

    files.forEach((file) => {
      if (!file.is_dir && file.size !== null && file.size !== undefined) {
        const pathParts = file.path.split(/[/\\]/);

        for (let i = pathParts.length - 1; i > 0; i--) {
          const parentPath = pathParts
            .slice(0, i)
            .join(file.path.includes("/") ? "/" : "\\");
          const currentSize = map.get(parentPath) || 0;
          map.set(parentPath, currentSize + file.size);
        }
      }
    });

    return map;
  }, [files, activeTabKey]);

  // 根据条件过滤文件
  const filteredFiles = useMemo(() => {
    if (activeTabKey !== "preview") return [];

    let result = filesWithLowerName;

    console.log(
      `[过滤] 原始文件数: ${result.length}, maxDepth: ${debouncedMaxDepth}, 搜索关键词: "${debouncedSearchKeyword}"`
    );

    // 只显示文件夹
    if (onlyShowFolders) {
      const beforeFolderFilter = result.length;
      result = result.filter((file) => file.is_dir);
      console.log(`[过滤] 文件夹过滤: ${beforeFolderFilter} -> ${result.length}`);
    }

    // 聚焦到指定路径
    if (focusedPath) {
      const beforeFocusFilter = result.length;
      const normalizedFocusedPath = focusedPath.replace(/\\/g, '/').toLowerCase();

      result = result.filter((file) => {
        const normalizedFilePath = file.path.replace(/\\/g, '/').toLowerCase();
        // 显示目标路径及其所有子项
        return normalizedFilePath === normalizedFocusedPath ||
               normalizedFilePath.startsWith(normalizedFocusedPath + '/') ||
               normalizedFilePath.startsWith(normalizedFocusedPath + '\\');
      });

      console.log(`[过滤] 路径聚焦过滤 (${focusedPath}): ${beforeFocusFilter} -> ${result.length}`);
    }

    if (debouncedMaxDepth > 0 && debouncedMaxDepth !== 10) {
      const beforeDepthFilter = result.length;
      result = result.filter((file) => file.depth <= debouncedMaxDepth);
      console.log(`[过滤] 深度过滤: ${beforeDepthFilter} -> ${result.length}`);
    }

    if (debouncedSearchKeyword.trim()) {
      const keyword = debouncedSearchKeyword.toLowerCase().trim();
      const beforeSearchFilter = result.length;
      result = result.filter((file) => file.lowerName.includes(keyword));
      console.log(`[过滤] 搜索过滤: ${beforeSearchFilter} -> ${result.length}`);
    }

    // 排序
    result = [...result].sort((a, b) => {
      let compareValue = 0;

      if (sortBy === 'name') {
        compareValue = a.lowerName.localeCompare(b.lowerName);
      } else if (sortBy === 'size') {
        // 对于文件夹，使用 folderSizeMap 中的大小
        const sizeA = a.is_dir ? (folderSizeMap.get(a.path) || 0) : (a.size || 0);
        const sizeB = b.is_dir ? (folderSizeMap.get(b.path) || 0) : (b.size || 0);
        compareValue = sizeA - sizeB;
      } else if (sortBy === 'type') {
        // 按文件扩展名排序
        const getExtension = (path: string) => {
          const parts = path.split('.');
          return parts.length > 1 ? parts[parts.length - 1].toLowerCase() : '';
        };
        const extA = getExtension(a.path);
        const extB = getExtension(b.path);
        compareValue = extA.localeCompare(extB);
      }

      return sortOrder === 'asc' ? compareValue : -compareValue;
    });

    console.log(`[过滤] 最终显示: ${result.length} 个文件，排序: ${sortBy} ${sortOrder}`);
    return result;
  }, [
    filesWithLowerName,
    debouncedMaxDepth,
    debouncedSearchKeyword,
    activeTabKey,
    onlyShowFolders,
    focusedPath,
    sortBy,
    sortOrder,
    folderSizeMap,
  ]);

  // 处理文件/文件夹点击事件
  const handleNodeClick = useCallback(async (node: FileNode) => {
    try {
      await invoke("open_path", { path: node.path });
      const fileName = getFileName(node.path);
      message.success(`已打开: ${fileName}`);
    } catch (error) {
      console.error("打开文件失败:", error);
      const fileName = getFileName(node.path);
      message.error(`无法打开: ${fileName}`);
    }
  }, []);

  // 打开文件所在文件夹
  const handleOpenParentFolder = useCallback(async (filePath: string) => {
    try {
      const pathParts = filePath.split(/[/\\]/);
      pathParts.pop();
      const parentPath = pathParts.join(filePath.includes("/") ? "/" : "\\");

      await invoke("open_path", { path: parentPath });
      message.success(`已打开文件夹`);
    } catch (error) {
      console.error("打开文件夹失败:", error);
      message.error(`无法打开文件夹`);
    }
  }, []);

  // 加载已保存扫描列表
  const loadSavedScans = useCallback(async () => {
    try {
      setLoadingSavedScans(true);
      console.log("[已保存扫描] 开始加载扫描列表");
      const scans = await invoke<SavedScanItem[]>("get_saved_scans_command");
      setSavedScans(scans);
      console.log("[已保存扫描] 列表加载完成，共", scans.length, "条记录");
    } catch (error) {
      console.error("加载已保存扫描列表失败:", error);
      message.error("加载已保存扫描列表失败");
    } finally {
      setLoadingSavedScans(false);
    }
  }, []);

  // 加载已保存的扫描数据
  const handleLoadScan = useCallback(
    async (id: string) => {
      try {
        setLoadingScanData(true);
        console.log("[加载扫描] 开始加载完整数据，ID:", id);

        const startTime = Date.now();

        const [loadedFiles, loadedStats, originalPath, loadedDuration] =
          await invoke<[FileNode[], any, string, number]>("load_scan_command", {
            id,
          });

        const loadTime = Date.now() - startTime;
        console.log(
          "[加载扫描] 数据加载完成，耗时:",
          loadTime,
          "ms, 文件数:",
          loadedFiles.length
        );

        setTimeout(() => {
          setPath(originalPath);
          setFiles(loadedFiles);
          setTotalCount(loadedFiles.length);
          setIsComplete(true);
          setRustStats(loadedStats);
          setScanDuration(loadedDuration);
          setActiveTabKey("preview");

          setLoadingScanData(false);

          message.success(
            `已加载 ${loadedFiles.length.toLocaleString()} 个文件`
          );
        }, 50);
      } catch (error) {
        console.error("加载失败:", error);
        message.error(`加载失败: ${error}`);
        setLoadingScanData(false);
      }
    },
    [setLoadingScanData, setFiles, setTotalCount, setIsComplete, setScanDuration, setRustStats, setPath]
  );

  // 删除已保存的扫描
  const handleDeleteSavedScan = useCallback(
    async (id: string) => {
      Modal.confirm({
        title: "确认删除",
        content: "确定要删除这条扫描记录吗？",
        okType: "danger",
        onOk: async () => {
          try {
            await invoke("delete_saved_scan_command", { id });
            message.success("已删除扫描记录");
            await loadSavedScans();
          } catch (error) {
            console.error("删除失败:", error);
            message.error(`删除失败: ${error}`);
          }
        },
      });
    },
    [loadSavedScans]
  );

  return (
    <Layout style={{ minHeight: "100vh" }}>
      {!isFullscreen && (
        <Header
          style={{
            background: "#001529",
            padding: "0 16px",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            userSelect: "none",
          }}
        >
          <div
            data-tauri-drag-region
            style={{
              flex: 1,
              display: "flex",
              alignItems: "center",
              height: "64px",
              paddingLeft: "8px",
            }}
          >
            <Title level={3} style={{ color: "#fff", margin: 0 }}>
              Treecy
            </Title>
          </div>
          <WindowControls />
        </Header>
      )}

      <Layout>
        {/* 左侧设置面板 */}
        {!isFullscreen && (
          <Sider width={280}>
            <SettingsPanel
              path={path}
              setPath={setPath}
              pathHistory={pathHistory}
              scanning={scanning}
              loadingScanData={loadingScanData}
              searchKeyword={searchKeyword}
              setSearchKeyword={setSearchKeyword}
              showIcon={showIcon}
              setShowIcon={setShowIcon}
              showPath={showPath}
              setShowPath={setShowPath}
              showSize={showSize}
              setShowSize={setShowSize}
              maxDepth={maxDepth}
              setMaxDepth={setMaxDepth}
              startScan={startScan}
              filteredFilesLength={filteredFiles.length}
              onlyShowFolders={onlyShowFolders}
              setOnlyShowFolders={setOnlyShowFolders}
              sortBy={sortBy}
              setSortBy={setSortBy}
              sortOrder={sortOrder}
              setSortOrder={setSortOrder}
            />
          </Sider>
        )}

        {/* 右侧主内容区 */}
        <Content style={{ background: "#ffffff", padding: "16px" }}>
          <Spin
            spinning={loadingScanData}
            tip="正在加载扫描数据..."
            size="large"
            delay={100}
          >
            <div style={{ height: "100vh" }}>
              <Tabs
                activeKey={activeTabKey}
                onChange={setActiveTabKey}
                items={[
                  {
                    key: "preview",
                    label: "预览",
                    children: (
                      <PreviewTab
                        path={path}
                        files={files}
                        filteredFiles={filteredFiles}
                        scanning={scanning}
                        totalCount={totalCount}
                        scanDuration={scanDuration}
                        isComplete={isComplete}
                        showIcon={showIcon}
                        showPath={showPath}
                        showSize={showSize}
                        containerHeight={containerHeight}
                        folderSizeMap={folderSizeMap}
                        focusedPath={focusedPath}
                        onFocusPath={(path) => {
                          setFocusedPath(path);
                          message.success(`已聚焦到: ${path}`);
                        }}
                        onClearFocus={() => setFocusedPath(null)}
                        onNodeClick={handleNodeClick}
                        onOpenParentFolder={handleOpenParentFolder}
                        setFiles={setFiles}
                        setTotalCount={setTotalCount}
                        isFullscreen={isFullscreen}
                        setIsFullscreen={setIsFullscreen}
                      />
                    ),
                  },
                  {
                    key: "stats",
                    label: "统计信息",
                    children: (
                      <StatsTab
                        rustStats={rustStats}
                        scanDuration={scanDuration}
                        onNodeClick={handleNodeClick}
                        onOpenParentFolder={handleOpenParentFolder}
                      />
                    ),
                  },
                  {
                    key: "saved-scans",
                    label: "已保存扫描",
                    children: (
                      <SavedScansTab
                        savedScans={savedScans}
                        loadingSavedScans={loadingSavedScans}
                        loadingScanData={loadingScanData}
                        onLoadScan={handleLoadScan}
                        onDeleteSavedScan={handleDeleteSavedScan}
                        loadSavedScans={loadSavedScans}
                      />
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
