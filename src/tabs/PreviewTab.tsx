import React, { useMemo, useCallback } from "react";
import { Spin, Space, Typography, Button, message } from "antd";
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
}) => {
  const totalSize = useMemo(() => {
    return folderSizeMap.get(path) || 0;
  }, [folderSizeMap, path]);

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
            <div style={{ padding: "8px", background: "#f0f0f0", fontSize: "12px", color: "#999" }}>
              显示 {filteredFiles.length} 个文件（共 {files.length} 个已加载）
            </div>
            {filteredFiles.length > 1000 ? (
              <SimpleVirtualList
                items={filteredFiles}
                itemHeight={24}
                containerHeight={containerHeight - 30}
                renderItem={renderFileNode}
              />
            ) : (
              <div style={{ minHeight: containerHeight - 30 }}>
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
