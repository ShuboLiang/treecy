import React from "react";
import { Table, Spin, Space, Typography, Button } from "antd";
import { SavedScanItem } from "../types";
import { formatDateTime, formatNumber } from "../utils/formatUtils";

const { Text } = Typography;

interface SavedScansTabProps {
  savedScans: SavedScanItem[];
  loadingSavedScans: boolean;
  loadingScanData: boolean;
  onLoadScan: (id: string) => void;
  onDeleteSavedScan: (id: string) => void;
  loadSavedScans: () => void;
}

const SavedScansTab: React.FC<SavedScansTabProps> = ({
  savedScans,
  loadingSavedScans,
  loadingScanData,
  onLoadScan,
  onDeleteSavedScan,
  loadSavedScans,
}) => {
  // 初始加载时刷新列表
  React.useEffect(() => {
    loadSavedScans();
  }, []);

  return (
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
            placement: ["topEnd"],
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
                <Text title={path}>{path}</Text>
              )
            },
            {
              title: '扫描时间',
              dataIndex: 'scan_time',
              key: 'scan_time',
              width: 180,
              render: (time: string) => formatDateTime(time)
            },
            {
              title: '文件数',
              dataIndex: 'total_files',
              key: 'total_files',
              width: 100,
              align: 'right',
              render: (count: number) => formatNumber(count)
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
                    onClick={() => onLoadScan(record.id)}
                    disabled={loadingScanData}
                  >
                    加载
                  </Button>
                  <Button
                    size="small"
                    danger
                    onClick={() => onDeleteSavedScan(record.id)}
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
  );
};

export default SavedScansTab;
