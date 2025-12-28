import { useRef, useMemo, useCallback, useState } from "react";

interface VirtualListProps<T> {
  items: T[];
  itemHeight: number; // 每项的高度
  containerHeight: number; // 容器高度
  renderItem: (item: T, index: number) => React.ReactNode;
  onScroll?: (scrollTop: number) => void;
  overscan?: number; // 预渲染的项目数量（缓冲区）
}

function VirtualList<T>({
  items,
  itemHeight,
  containerHeight,
  renderItem,
  onScroll,
  overscan = 3,
}: VirtualListProps<T>) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);

  const totalHeight = items.length * itemHeight;
  const visibleCount = Math.ceil(containerHeight / itemHeight);
  const startIndex = Math.max(0, Math.floor(scrollTop / itemHeight) - overscan);
  const endIndex = Math.min(
    items.length,
    Math.ceil((scrollTop + containerHeight) / itemHeight) + overscan
  );

  const visibleItems = useMemo(() => {
    return items.slice(startIndex, endIndex);
  }, [items, startIndex, endIndex]);

  const offsetY = startIndex * itemHeight;

  const handleScroll = useCallback(
    (e: React.UIEvent<HTMLDivElement>) => {
      const newScrollTop = e.currentTarget.scrollTop;
      setScrollTop(newScrollTop);
      if (onScroll) {
        onScroll(newScrollTop);
      }
    },
    [onScroll]
  );

  return (
    <div
      ref={containerRef}
      className="virtual-list-container"
      style={{ height: `${containerHeight}px`, overflow: "auto" }}
      onScroll={handleScroll}
    >
      <div
        className="virtual-list-spacer"
        style={{ height: `${totalHeight}px`, position: "relative" }}
      >
        <div
          className="virtual-list-content"
          style={{ transform: `translateY(${offsetY}px)` }}
        >
          {visibleItems.map((item, index) => (
            <div
              key={startIndex + index}
              style={{
                height: `${itemHeight}px`,
                overflow: "visible",
                boxSizing: "border-box"
              }}
            >
              {renderItem(item, startIndex + index)}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export default VirtualList;
