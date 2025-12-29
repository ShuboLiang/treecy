import React, { useMemo, useCallback, useState, useEffect } from "react";
import { Spin, Space, Typography, Button, Breadcrumb, message, Tooltip } from "antd";
import { invoke } from "@tauri-apps/api/core";
import { FileNode } from "../types";
import { formatFileSize } from "../utils/formatUtils";
import FileNodeItem from "../components/FileNodeItem";
import SimpleVirtualList from "../components/VirtualList";

const { Text } = Typography;

interface PreviewTabProps {
  path: string;
  files: FileNode[];
  filteredFiles: FileNode[];
  scanning: boolean;
  totalCount: number;
  scanDuration: number;
  isComplete: boolean;
  showIcon: boolean;
  showPath: boolean;
  showSize: boolean;
  containerHeight: number;
  folderSizeMap: Map<string, number>;
  focusedPath: string | null;
  onFocusPath: (path: string) => void;
  onClearFocus: () => void;
  onNodeClick: (node: FileNode) => void;
  onOpenParentFolder: (filePath: string) => void;
  setFiles: React.Dispatch<React.SetStateAction<FileNode[]>>;
  setTotalCount: React.Dispatch<React.SetStateAction<number>>;
  isFullscreen: boolean;
  setIsFullscreen: (fullscreen: boolean) => void;
}

const PreviewTab: React.FC<PreviewTabProps> = ({
  path,
  files,
  filteredFiles,
  scanning,
  totalCount,
  scanDuration,
  isComplete,
  showIcon,
  showPath,
  showSize,
  containerHeight,
  folderSizeMap,
  focusedPath,
  onFocusPath,
  onClearFocus,
  onNodeClick,
  onOpenParentFolder,
  setFiles,
  setTotalCount,
  isFullscreen,
  setIsFullscreen,
}) => {
  const totalSize = useMemo(() => {
    return folderSizeMap.get(path) || 0;
  }, [folderSizeMap, path]);

  // 当前滚动位置的第一个节点（用于面包屑导航）
  const [topVisibleNode, setTopVisibleNode] = useState<FileNode | null>(null);

  // ESC 键退出全屏
  useEffect(() => {
    const handleKeyPress = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isFullscreen) {
        setIsFullscreen(false);
      }
    };

    if (isFullscreen) {
      window.addEventListener('keydown', handleKeyPress);
    }

    return () => {
      window.removeEventListener('keydown', handleKeyPress);
    };
  }, [isFullscreen, setIsFullscreen]);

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
    } catch (error) {
      console.error('保存失败:', error);
      message.error(`保存失败: ${error}`);
    }
  };

  const renderFileNode = useCallback((node: FileNode, index: number) => {
    return (
      <FileNodeItem
        key={node.path}
        node={node}
        index={index}
        showIcon={showIcon}
        showPath={showPath}
        showSize={showSize}
        folderSizeMap={folderSizeMap}
        onNodeClick={onNodeClick}
        onOpenParentFolder={onOpenParentFolder}
        onFocusPath={onFocusPath}
        files={files}
        setFiles={setFiles}
        setTotalCount={setTotalCount}
      />
    );
  }, [showIcon, showPath, showSize, folderSizeMap, onNodeClick, onOpenParentFolder, onFocusPath, files, setFiles, setTotalCount]);

  // 构建面包屑路径
  const breadcrumbItems = useMemo(() => {
    if (!topVisibleNode) return [];

    const pathParts = topVisibleNode.path.split(/[/\\]/);
    const items = [];

    // 构建面包屑
    for (let i = 0; i < pathParts.length; i++) {
      const currentPath = pathParts.slice(0, i + 1).join(topVisibleNode.path.includes('/') ? '/' : '\\');

      // 只显示父路径，不包含当前节点本身（如果当前节点是文件）
      // 或者如果当前节点是文件夹，也显示它自己
      items.push({
        title: i === 0 ? currentPath : pathParts[i],
        path: currentPath
      });

      // 只显示最近的3级路径，避免太长
      if (items.length >= 5) {
        items.shift(); // 移除最早的路径
      }
    }

    return items;
  }, [topVisibleNode]);

  // 处理滚动事件，更新顶部可见节点
  const handleScroll = useCallback((scrollTop: number) => {
    const itemHeight = 24; // 每个节点的高度
    const index = Math.floor(scrollTop / itemHeight);

    if (index >= 0 && index < filteredFiles.length) {
      setTopVisibleNode(filteredFiles[index]);
    }
  }, [filteredFiles]);

  return (
    <div style={{ height: "100%", display: "flex", flexDirection: "column" }}>
      {/* 扫描统计信息 */}
      {focusedPath && (
        <div style={{
          padding: "12px 16px",
          background: "#fff7e6",
          borderBottom: "2px solid #ffd591",
          marginBottom: "12px"
        }}>
          <Space size="middle" style={{ width: "100%", justifyContent: "space-between" }}>
            <Text type="warning" style={{ fontSize: "14px", fontWeight: "bold" }}>
              📍 当前聚焦: {focusedPath}
            </Text>
            <Button
              size="small"
              danger
              onClick={onClearFocus}
            >
              清除聚焦
            </Button>
          </Space>
        </div>
      )}

      {(totalCount > 0 || scanning) && (
        <div style={{
          padding: "12px 16px",
          background: "#f5f5f5",
          borderBottom: "1px solid #e8e8e8",
          marginBottom: "16px"
        }}>
          <Space size="large" wrap style={{ width: "100%", justifyContent: "space-between" }}>
            <Space size="large" wrap>
              <Text>
                文件数量: <Text strong>{totalCount}</Text>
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
            </Space>
            <Text
              style={{
                fontSize: "13px",
                fontWeight: "500",
                color: "#1890ff",
                maxWidth: isFullscreen ? "60%" : "30%",
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap"
              }}
            >
              {path}
            </Text>
            <Space size="small">
              {isComplete && files.length > 0 && (
                <Button
                  type="primary"
                  onClick={handleSaveScan}
                >
                  保存扫描
                </Button>
              )}
              <Tooltip title={isFullscreen ? "退出全屏" : "全屏显示"}>
                <Button
                  type={isFullscreen ? "default" : "primary"}
                  onClick={() => setIsFullscreen(!isFullscreen)}
                  icon={<span style={{ fontSize: "14px" }}>{isFullscreen ? "⛶" : "⛶"}</span>}
                >
                  {isFullscreen ? "退出" : "全屏"}
                </Button>
              </Tooltip>
            </Space>
          </Space>
        </div>
      )}

      {/* 面包屑导航 - 显示当前滚动位置的父路径 */}
      {topVisibleNode && breadcrumbItems.length > 0 && (
        <div style={{
          padding: "8px 16px",
          background: "#fafafa",
          borderBottom: "1px solid #e8e8e8",
          borderTop: "1px solid #e8e8e8"
        }}>
          <Breadcrumb
            separator=">"
            items={breadcrumbItems.map((item) => ({
              title: item.title,
              onClick: () => {
                // 点击面包屑聚焦到该路径
                onFocusPath(item.path);
              }
            }))}
          />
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
            height: containerHeight,
            overflowY: "auto",
            border: "1px solid #f0f0f0",
            borderRadius: "4px",
            backgroundColor: "#ffffff",
            position: "relative"
          }}>
            {filteredFiles.length > 1000 ? (
              <SimpleVirtualList
                items={filteredFiles}
                itemHeight={24}
                containerHeight={containerHeight - (topVisibleNode ? 40 : 0)}
                renderItem={renderFileNode}
                onScroll={handleScroll}
              />
            ) : (
              <div
                style={{ minHeight: containerHeight - (topVisibleNode ? 40 : 0) }}
                onScroll={(e) => handleScroll(e.currentTarget.scrollTop)}
              >
                {filteredFiles.map((file, index) => renderFileNode(file, index))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export default PreviewTab;
