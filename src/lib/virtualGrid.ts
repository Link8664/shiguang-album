export type GridMetrics = {
  columns: number;
  columnGap: number;
  rowGap: number;
  cardWidth: number;
  cardHeight: number;
  captionHeight: number;
  rowStride: number;
};

export type VirtualWindow = {
  startRow: number;
  endRow: number;
  visibleStartRow: number;
  visibleEndRow: number;
  startIndex: number;
  endIndex: number;
  totalRows: number;
  totalHeight: number;
};

export function clampVirtualRange(startIndex: number, endIndex: number, itemCount: number): [number, number] {
  const count = Math.max(0, itemCount);
  const start = Math.min(count, Math.max(0, startIndex));
  return [start, Math.min(count, Math.max(start, endIndex))];
}

export function getGridMetrics(containerWidth: number, viewportWidth = containerWidth): GridMetrics {
  const width = Math.max(0, containerWidth);
  const mobile = viewportWidth <= 640;
  const columns = mobile ? 4 : viewportWidth <= 1000 ? 3 : 4;
  const columnGap = mobile ? 2 : 12;
  const rowGap = mobile ? 2 : 18;
  const imageRatio = mobile ? 1 : 1.55;
  const captionHeight = mobile ? 0 : 26;
  const cardWidth = Math.max(0, (width - columnGap * (columns - 1)) / columns);
  const cardHeight = cardWidth / imageRatio + captionHeight;
  return { columns, columnGap, rowGap, cardWidth, cardHeight, captionHeight, rowStride: cardHeight + rowGap };
}

export function getVirtualWindow({
  itemCount,
  columns,
  cardHeight,
  rowGap,
  scrollOffset,
  viewportHeight,
  overscanRows = 2,
}: {
  itemCount: number;
  columns: number;
  cardHeight: number;
  rowGap: number;
  scrollOffset: number;
  viewportHeight: number;
  overscanRows?: number;
}): VirtualWindow {
  const safeColumns = Math.max(1, Math.floor(columns));
  const totalRows = Math.ceil(Math.max(0, itemCount) / safeColumns);
  const rowStride = Math.max(1, cardHeight + rowGap);
  const clampedOffset = Math.max(0, scrollOffset);
  const visibleStartRow = Math.min(totalRows, Math.floor(clampedOffset / rowStride));
  const visibleEndRow = Math.min(totalRows, Math.max(
    visibleStartRow,
    Math.ceil((clampedOffset + Math.max(0, viewportHeight)) / rowStride),
  ));
  const overscan = Math.max(0, Math.floor(overscanRows));
  const startRow = Math.max(0, visibleStartRow - overscan);
  const endRow = Math.min(totalRows, visibleEndRow + overscan);

  return {
    startRow,
    endRow,
    visibleStartRow,
    visibleEndRow,
    startIndex: startRow * safeColumns,
    endIndex: Math.min(itemCount, endRow * safeColumns),
    totalRows,
    totalHeight: totalRows === 0 ? 0 : totalRows * cardHeight + (totalRows - 1) * rowGap,
  };
}
