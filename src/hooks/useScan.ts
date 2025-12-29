import { useState, useRef, useEffect, useCallback } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { message } from "antd";
import { FileNode, ScanStatistics } from "../types";

const PAGE_SIZE = 10000000; // 每次加载1000万个文件

export const useScan = () => {
  const [path, setPath] = useState("C:");
  const [files, setFiles] = useState<FileNode[]>([]);
  const [scanning, setScanning] = useState(false);
  const [totalCount, setTotalCount] = useState(0);
  const [isComplete, setIsComplete] = useState(false);
  const [scanStartTime, setScanStartTime] = useState<number>(0);
  const [scanDuration, setScanDuration] = useState<number>(0);
  const [rustStats, setRustStats] = useState<ScanStatistics | null>(null);
  const [loadingScanData, setLoadingScanData] = useState(false);

  const loadingRef = useRef(false);
  const totalCountRef = useRef(0);
  const pathRef = useRef(path);
  const scanningRef = useRef(false);
  const scanStartTimeRef = useRef(0);
  const progressUpdateTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingProgressRef = useRef<number | null>(null);

  // 保持 ref 与 state 同步
  useEffect(() => {
    totalCountRef.current = totalCount;
  }, [totalCount]);

  useEffect(() => {
    pathRef.current = path;
  }, [path]);

  useEffect(() => {
    scanningRef.current = scanning;
  }, [scanning]);

  useEffect(() => {
    scanStartTimeRef.current = scanStartTime;
  }, [scanStartTime]);

  // 启动扫描
  const startScan = useCallback(async () => {
    setFiles([]);
    setScanning(true);
    setTotalCount(0);
    setIsComplete(false);
    setScanDuration(0);
    setScanStartTime(Date.now());

    try {
      await invoke("start_scan_command", { path });
    } catch (error) {
      console.error(error);
      setScanning(false);
      alert(`错误: ${error}`);
    }
  }, [path]);

  // 加载指定页
  const loadPage = useCallback(async () => {
    if (loadingRef.current) return;

    if (files.length >= totalCount) {
      console.log(`[加载] 已加载所有数据: ${files.length} / ${totalCount}`);
      return;
    }

    loadingRef.current = true;

    try {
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
          return prev;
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

  // 监听事件
  useEffect(() => {
    console.log(`[监听器] 设置事件监听器`);

    // 监听进度更新
    const unlistenProgress = listen<number>("scan-progress", (event) => {
      const newCount = event.payload;

      pendingProgressRef.current = newCount;

      if (!progressUpdateTimerRef.current) {
        progressUpdateTimerRef.current = setTimeout(() => {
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

      if (!loadingRef.current) {
        console.log('[Loading] 设置 loading 状态为 true');
        setLoadingScanData(true);
        loadingRef.current = true;

        setTimeout(() => {
          console.log('[Loading] 第一个 setTimeout，UI 应该已经更新');
          setTimeout(async () => {
            console.log(`[事件] 准备加载全部数据`);

            try {
              const [filesResult, statsResult] = await Promise.allSettled([
                invoke<[FileNode[], number, boolean]>("get_files_command", {
                  path: currentPath,
                  page: 0,
                  pageSize: 0,
                }),
                invoke<ScanStatistics>('get_scan_statistics_command', { path: currentPath })
              ]);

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

              if (statsResult.status === 'fulfilled') {
                const stats = statsResult.value;
                console.log('[统计] Rust 统计信息已加载');
                console.log('[统计] 文件类型数量:', stats.extension_stats?.length);
                setRustStats(stats);
              } else {
                console.error('[统计] 获取统计信息失败:', statsResult.reason);
              }

              if (pendingProgressRef.current !== null) {
                setTotalCount(pendingProgressRef.current);
                pendingProgressRef.current = null;
              }
            } catch (error) {
              console.error('[事件] 加载异常:', error);
              message.error('加载数据失败');
            }

            console.log('[Loading] 设置 loading 状态为 false');
            setLoadingScanData(false);
            loadingRef.current = false;
          }, 100);
        }, 50);
      }
    });

    return () => {
      console.log(`[监听器] 清理事件监听器`);
      if (progressUpdateTimerRef.current) {
        clearTimeout(progressUpdateTimerRef.current);
        progressUpdateTimerRef.current = null;
      }
      unlistenProgress.then((fn) => fn());
      unlistenComplete.then((fn) => fn());
      unlistenError.then((fn) => fn());
    };
  }, []);

  return {
    path,
    setPath,
    files,
    setFiles,
    scanning,
    setScanning,
    totalCount,
    setTotalCount,
    isComplete,
    setIsComplete,
    scanStartTime,
    setScanStartTime,
    scanDuration,
    setScanDuration,
    rustStats,
    setRustStats,
    loadingScanData,
    setLoadingScanData,
    startScan,
    loadPage,
  };
};
