import React, { useState, useMemo } from "react";
import { Card, Row, Col, Statistic, Tabs, Table, Input, Space, Typography, Progress } from "antd";
import { ScanStatistics, FileRankingItem } from "../types";
import { formatFileSize } from "../utils/formatUtils";
import { getFileName, getParentName } from "../utils/fileUtils";

const { Text } = Typography;

interface StatsTabProps {
  rustStats: ScanStatistics | null;
  scanDuration: number;
  onNodeClick: (node: any) => void;
  onOpenParentFolder: (path: string) => void;
}

const StatsTab: React.FC<StatsTabProps> = ({
  rustStats,
  scanDuration,
  onNodeClick,
  onOpenParentFolder,
}) => {
  const [extensionSearchKeyword, setExtensionSearchKeyword] = useState<string>("");

  const filteredExtensionStats = useMemo(() => {
    if (!rustStats || !rustStats.extension_stats) return [];

    if (!extensionSearchKeyword.trim()) {
      return rustStats.extension_stats;
    }

    const keyword = extensionSearchKeyword.toLowerCase().trim();
    return rustStats.extension_stats.filter((ext) =>
      ext.extension.toLowerCase().includes(keyword)
    );
  }, [rustStats, extensionSearchKeyword]);

  const fileRanking: FileRankingItem[] = rustStats?.file_ranking || [];

  if (!rustStats) {
    return (
      <div style={{ textAlign: "center", padding: "40px" }}>
        <Text type="secondary">请先扫描文件夹</Text>
      </div>
    );
  }

  return (
    <div style={{ padding: "24px", height: "calc(100vh - 180px)", overflowY: "auto" }}>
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
                        placement: ["topEnd"],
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
                          render: (name: string) => (
                            <Text title={name}>{name}</Text>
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
                            const parentName = getParentName(filePath);

                            return (
                              <Text title={filePath}>
                                📁 {parentName}
                              </Text>
                            );
                          }
                        },
                        {
                          title: '操作',
                          key: 'action',
                          width: 180,
                          render: (_: any, record: any) => (
                            <Space size="small">
                              <button
                                style={{ padding: '4px 12px', cursor: 'pointer' }}
                                onClick={() => onNodeClick(record)}
                              >
                                打开
                              </button>
                              <button
                                style={{ padding: '4px 12px', cursor: 'pointer' }}
                                onClick={() => onOpenParentFolder(record.path)}
                              >
                                文件夹
                              </button>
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
                      dataSource={filteredExtensionStats.map((ext) => ({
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
                        placement: ["topEnd"],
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
                          render: (count: number) => {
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
    </div>
  );
};

export default StatsTab;
