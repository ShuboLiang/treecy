import React from "react";
import { Typography, Space, Input, Button, Divider, Checkbox, AutoComplete, Tooltip, Select } from "antd";
import { open } from "@tauri-apps/plugin-dialog";
import { message } from "antd";

const { Title, Text } = Typography;

interface SettingsPanelProps {
  path: string;
  setPath: (path: string) => void;
  pathHistory: string[];
  scanning: boolean;
  loadingScanData: boolean;
  searchKeyword: string;
  setSearchKeyword: (keyword: string) => void;
  showIcon: boolean;
  setShowIcon: (show: boolean) => void;
  showPath: boolean;
  setShowPath: (show: boolean) => void;
  showSize: boolean;
  setShowSize: (show: boolean) => void;
  maxDepth: number;
  setMaxDepth: (depth: number) => void;
  startScan: () => void;
  filteredFilesLength: number;
  onlyShowFolders: boolean;
  setOnlyShowFolders: (show: boolean) => void;
  sortBy: 'name' | 'size' | 'type';
  setSortBy: (sort: 'name' | 'size' | 'type') => void;
  sortOrder: 'asc' | 'desc';
  setSortOrder: (order: 'asc' | 'desc') => void;
}

const SettingsPanel: React.FC<SettingsPanelProps> = ({
  path,
  setPath,
  pathHistory,
  scanning,
  loadingScanData,
  searchKeyword,
  setSearchKeyword,
  showIcon,
  setShowIcon,
  showPath,
  setShowPath,
  showSize,
  setShowSize,
  maxDepth,
  setMaxDepth,
  startScan,
  filteredFilesLength,
  onlyShowFolders,
  setOnlyShowFolders,
  sortBy,
  setSortBy,
  sortOrder,
  setSortOrder,
}) => {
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

  return (
    <div style={{ background: "#f5f5f5", padding: "16px", borderRight: "1px solid #e8e8e8", height: "100%" }}>
      <Title level={5} style={{ marginBottom: "16px" }}>解析设置</Title>

      <Space direction="vertical" size="middle" style={{ width: "100%" }}>
        {/* 路径输入 */}
        <div>
          <Text strong style={{ display: "block", marginBottom: "8px" }}>扫描路径</Text>
          <Space.Compact style={{ width: "100%", display: "flex" }}>
            <Tooltip title={path} placement="top">
              <AutoComplete
                value={path}
                onChange={(value) => setPath(value)}
                options={pathHistory.map(p => ({ value: p }))}
                placeholder="选择或输入扫描路径"
                disabled={scanning}
                style={{
                  flex: 1,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap"
                }}
                filterOption={(inputValue, option) =>
                  option!.value.toLowerCase().includes(inputValue.toLowerCase())
                }
              />
            </Tooltip>
            <Tooltip title="选择文件夹">
              <Button
                onClick={selectFolder}
                disabled={scanning}
                icon={<span style={{ fontSize: "14px" }}>📁</span>}
                style={{ flexShrink: 0 }}
              />
            </Tooltip>
          </Space.Compact>
          {path && (
            <Text
              type="secondary"
              style={{
                fontSize: "11px",
                marginTop: "4px",
                display: "block",
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap"
              }}
            >
              {path}
            </Text>
          )}
        </div>

        <Button
          type="primary"
          block
          onClick={startScan}
          disabled={scanning || loadingScanData}
          loading={scanning || loadingScanData}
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
              找到 {filteredFilesLength} 个匹配文件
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
            <Checkbox checked={onlyShowFolders} onChange={(e) => setOnlyShowFolders(e.target.checked)}>
              只显示文件夹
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

        <Divider style={{ margin: "12px 0" }} />

        {/* 排序选项 */}
        <div>
          <Text strong style={{ display: "block", marginBottom: "8px" }}>排序方式</Text>
          <Space direction="vertical" style={{ width: "100%" }}>
            <div>
              <Text type="secondary" style={{ fontSize: "12px", display: "block", marginBottom: "4px" }}>排序字段</Text>
              <Select
                value={sortBy}
                onChange={(value) => setSortBy(value)}
                style={{ width: "100%" }}
                options={[
                  { label: "文件名", value: "name" },
                  { label: "文件大小", value: "size" },
                  { label: "文件类型", value: "type" },
                ]}
              />
            </div>
            <div>
              <Text type="secondary" style={{ fontSize: "12px", display: "block", marginBottom: "4px" }}>排序顺序</Text>
              <Select
                value={sortOrder}
                onChange={(value) => setSortOrder(value)}
                style={{ width: "100%" }}
                options={[
                  { label: "升序 (从小到大)", value: "asc" },
                  { label: "降序 (从大到小)", value: "desc" },
                ]}
              />
            </div>
          </Space>
        </div>
      </Space>
    </div>
  );
};

export default SettingsPanel;
