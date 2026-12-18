export const DAY_COLUMNS = 4;
export const DAY_HEADING_HEIGHT = 40;
export const DAY_GAP = 2;

export type DayGroup = {
  key: string;
  label: string;
  startIndex: number;
  endIndex: number;
  top: number;
  photosTop: number;
  rowCount: number;
  height: number;
};

export type DayLayout = {
  columns: number;
  gap: number;
  cellSize: number;
  rowStride: number;
  headingHeight: number;
  totalHeight: number;
  groups: DayGroup[];
};

export type DayWindowGroup = {
  groupIndex: number;
  startRow: number;
  endRow: number;
};

export type DayWindow = {
  renderedGroups: DayWindowGroup[];
  visiblePhotoIndices: number[];
};

function localDateKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function photoDayKey(takenAt: string): string {
  return takenAt.slice(0, 10);
}

export function formatDayLabel(key: string, now = new Date()): string {
  if (key === localDateKey(now)) return '今天';
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (key === localDateKey(yesterday)) return '昨天';

  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!match) return '日期未知';
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return '日期未知';
  const weekday = ['日', '一', '二', '三', '四', '五', '六'][date.getDay()];
  const prefix = year === now.getFullYear() ? '' : `${year}年`;
  return `${prefix}${month}月${day}日周${weekday}`;
}

export function getDayLayout<T extends { takenAt: string }>(photos: readonly T[], width: number, now = new Date()): DayLayout {
  const safeWidth = Math.max(0, width);
  const cellSize = Math.max(0, (safeWidth - DAY_GAP * (DAY_COLUMNS - 1)) / DAY_COLUMNS);
  const rowStride = cellSize + DAY_GAP;
  const groups: DayGroup[] = [];
  let top = 0;
  let index = 0;

  while (index < photos.length) {
    const startIndex = index;
    const key = photoDayKey(photos[index].takenAt);
    while (index < photos.length && photoDayKey(photos[index].takenAt) === key) index += 1;
    const rowCount = Math.ceil((index - startIndex) / DAY_COLUMNS);
    const photosHeight = rowCount === 0 ? 0 : rowCount * cellSize + (rowCount - 1) * DAY_GAP;
    const height = DAY_HEADING_HEIGHT + photosHeight;
    groups.push({
      key,
      label: formatDayLabel(key, now),
      startIndex,
      endIndex: index,
      top,
      photosTop: top + DAY_HEADING_HEIGHT,
      rowCount,
      height,
    });
    top += height;
  }

  return {
    columns: DAY_COLUMNS,
    gap: DAY_GAP,
    cellSize,
    rowStride,
    headingHeight: DAY_HEADING_HEIGHT,
    totalHeight: top,
    groups,
  };
}

function intersectingRows(group: DayGroup, layout: DayLayout, top: number, bottom: number): [number, number] {
  if (group.rowCount === 0 || bottom <= group.photosTop || top >= group.top + group.height) return [0, 0];
  const first = Math.max(0, Math.min(group.rowCount,
    Math.floor((top - group.photosTop - layout.cellSize) / layout.rowStride) + 1));
  const end = Math.max(first, Math.min(group.rowCount,
    Math.ceil((bottom - group.photosTop) / layout.rowStride)));
  return [first, end];
}

function firstIntersectingGroup(groups: readonly DayGroup[], top: number): number {
  let low = 0;
  let high = groups.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    const group = groups[middle];
    if (group.top + group.height <= top) low = middle + 1;
    else high = middle;
  }
  return low;
}

export function getPhotoTop(layout: DayLayout, photoIndex: number): number | null {
  let low = 0;
  let high = layout.groups.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    const group = layout.groups[middle];
    if (photoIndex < group.startIndex) high = middle;
    else if (photoIndex >= group.endIndex) low = middle + 1;
    else return group.photosTop + Math.floor((photoIndex - group.startIndex) / layout.columns) * layout.rowStride;
  }
  return null;
}

// Emit the rows crossed by the top of the viewport. This still sees rows that
// a momentum scroll traverses between two animation frames.
export function crossedPhotoIndices(layout: DayLayout, from: number, to: number): number[] {
  if (from === to || layout.cellSize <= 0) return [];
  const start = Math.min(from, to);
  const end = Math.max(from, to);
  const indices: number[] = [];
  for (let index = firstIntersectingGroup(layout.groups, start);
    index < layout.groups.length && layout.groups[index].top < end; index++) {
    const group = layout.groups[index];
    const [first, last] = intersectingRows(group, layout, start, end);
    for (let row = first; row < last; row++) {
      const rowTop = group.photosTop + row * layout.rowStride;
      const rowEnd = rowTop + layout.cellSize;
      if (rowEnd <= start || rowEnd > end) continue;
      const offset = group.startIndex + row * layout.columns;
      for (let photo = offset; photo < Math.min(group.endIndex, offset + layout.columns); photo++) indices.push(photo);
    }
  }
  if (to < from) indices.reverse();
  return indices;
}

export function getDayWindow(layout: DayLayout, scrollOffset: number, viewportHeight: number, overscanRows = 2): DayWindow {
  const visibleTop = Math.max(0, scrollOffset);
  const visibleBottom = visibleTop + Math.max(0, viewportHeight);
  const overscan = Math.max(0, overscanRows) * layout.rowStride;
  const renderTop = Math.max(0, visibleTop - overscan);
  const renderBottom = Math.min(layout.totalHeight, visibleBottom + overscan);
  const renderedGroups: DayWindowGroup[] = [];
  const visiblePhotoIndices: number[] = [];

  for (let groupIndex = firstIntersectingGroup(layout.groups, renderTop);
    groupIndex < layout.groups.length && layout.groups[groupIndex].top < renderBottom;
    groupIndex += 1) {
    const group = layout.groups[groupIndex];
    const [startRow, endRow] = intersectingRows(group, layout, renderTop, renderBottom);
    renderedGroups.push({ groupIndex, startRow, endRow });
  }

  for (let groupIndex = firstIntersectingGroup(layout.groups, visibleTop);
    groupIndex < layout.groups.length && layout.groups[groupIndex].top < visibleBottom;
    groupIndex += 1) {
    const group = layout.groups[groupIndex];
    const [startRow, endRow] = intersectingRows(group, layout, visibleTop, visibleBottom);
    for (let row = startRow; row < endRow; row += 1) {
      const start = group.startIndex + row * layout.columns;
      const end = Math.min(group.endIndex, start + layout.columns);
      for (let index = start; index < end; index += 1) visiblePhotoIndices.push(index);
    }
  }

  return { renderedGroups, visiblePhotoIndices };
}
