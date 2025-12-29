// 格式化文件大小
export const formatFileSize = (bytes: number): string => {
  if (bytes === 0) return '0 B';

  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const k = 1024;
  const i = Math.floor(Math.log(bytes) / Math.log(k));

  return `${(bytes / Math.pow(k, i)).toFixed(i === 0 ? 0 : 2)} ${units[i]}`;
};

// 格式化时间
export const formatDuration = (ms: number): string => {
  return (ms / 1000).toFixed(2) + 's';
};

// 格式化日期时间
export const formatDateTime = (isoString: string): string => {
  const date = new Date(isoString);
  return `${date.toLocaleDateString()} ${date.toLocaleTimeString()}`;
};

// 格式化数字（添加千位分隔符）
export const formatNumber = (num: number): string => {
  return num.toLocaleString();
};
