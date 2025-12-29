import React, { useCallback } from "react";
import { Dropdown, Tooltip, Modal, message, Typography } from "antd";
import { invoke } from "@tauri-apps/api/core";
import { FileNode } from "../types";
import { getFileName } from "../utils/fileUtils";
import { formatFileSize } from "../utils/formatUtils";

const { Text } = Typography;

interface FileNodeItemProps {
  node: FileNode;
  index: number;
  showIcon: boolean;
  showPath: boolean;
  showSize: boolean;
  folderSizeMap: Map<string, number>;
  onNodeClick: (node: FileNode) => void;
  onOpenParentFolder: (filePath: string) => void;
  onFocusPath: (path: string) => void;
  files: FileNode[];
  setFiles: React.Dispatch<React.SetStateAction<FileNode[]>>;
  setTotalCount: React.Dispatch<React.SetStateAction<number>>;
}

const FileNodeItem: React.FC<FileNodeItemProps> = ({
  node,
  index,
  showIcon,
  showPath,
  showSize,
  folderSizeMap,
  onNodeClick,
  onOpenParentFolder,
  onFocusPath,
  files,
  setFiles,
  setTotalCount,
}) => {
  const indentSize = 20;

  const getDepthColor = (depth: number) => {
    const colors = [
      '#1890ff',
      '#52c41a',
      '#faad14',
      '#f5222d',
      '#722ed1',
      '#13c2c2',
      '#eb2f96',
      '#fa8c16',
    ];
    return colors[depth % colors.length];
  };

  let displaySize: number | null = null;
  if (showSize) {
    if (node.is_dir) {
      displaySize = folderSizeMap.get(node.path) || 0;
    } else if (node.size !== null && node.size !== undefined) {
      displaySize = node.size;
    }
  }

  const handleDelete = useCallback(async () => {
    try {
      const hide = message.loading(`正在删除: ${getFileName(node.path)}...`, 0);

      await invoke('delete_file_command', { path: node.path });

      hide();
      message.success(`已删除: ${getFileName(node.path)}`);

      const normalizePath = (p: string) => p.replace(/\\/g, '/');
      const normalizedNodePath = normalizePath(node.path);

      setFiles((prev) => {
        if (node.is_dir) {
          const dirPath = normalizedNodePath.endsWith('/')
            ? normalizedNodePath
            : normalizedNodePath + '/';
          return prev.filter(f => {
            const normalizedFilePath = normalizePath(f.path);
            return normalizedFilePath !== normalizedNodePath &&
                   !normalizedFilePath.startsWith(dirPath);
          });
        }
        return prev.filter(f => f.path !== node.path);
      });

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
  }, [node, files, setFiles, setTotalCount]);

  return (
    <Dropdown
      trigger={['contextMenu']}
      menu={{
        items: [
          {
            key: 'open',
            label: '打开文件',
            onClick: () => onNodeClick(node),
          },
          {
            key: 'open-folder',
            label: '打开文件所在的文件夹',
            onClick: () => onOpenParentFolder(node.path),
          },
          ...(node.is_dir ? [
            {
              key: 'focus',
              label: '📍 聚焦到此文件夹',
              onClick: () => onFocusPath(node.path),
            } as const,
          ] : []),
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
                      <Text type="warning">
                        ⚠️ 这将删除文件夹及其所有内容！
                      </Text>
                    )}
                  </div>
                ),
                okText: '删除',
                okType: 'danger',
                cancelText: '取消',
                onOk: handleDelete,
              });
            },
          },
        ],
      }}
    >
      <div
        onClick={() => onNodeClick(node)}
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
};

export default React.memo(FileNodeItem);
