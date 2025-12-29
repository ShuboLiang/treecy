// 从路径中提取文件名
export const getFileName = (path: string): string => {
  const parts = path.split(/[/\\]/);
  return parts[parts.length - 1] || "?";
};

// 标准化路径（统一使用正斜杠进行比较）
export const normalizePath = (p: string) => p.replace(/\\/g, '/');

// 获取父文件夹路径
export const getParentPath = (filePath: string): string => {
  const pathParts = filePath.split(/[/\\]/);
  pathParts.pop(); // 移除文件名
  return pathParts.join('/');
};

// 获取父文件夹名称
export const getParentName = (filePath: string): string => {
  const pathParts = filePath.split(/[/\\]/);
  pathParts.pop(); // 移除文件名
  return pathParts[pathParts.length - 1] || '根目录';
};
