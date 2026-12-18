import type { Photo } from '../data';
import { readPhotoMetadata, type ImportedMetadata } from './photoMetadata.ts';
import { createMetadataReader } from './metadataReader.ts';
export { readPhotoMetadata } from './photoMetadata.ts';
export type { ImportedMetadata } from './photoMetadata.ts';

const PREVIEW_FORMATS = /\.(jpe?g|png|webp|avif|gif|heic|heif)$/i;
const PREVIEW_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/gif', 'image/heic', 'image/heif']);
const VIDEO_FORMATS = /\.(mp4|mov|m4v|3g[2p]|mkv|webm|avi|mpeg|mpg|m2ts|mts)$/i;
const FILE_SCAN_BATCH_SIZE = 64;
const READ_BATCH_SIZE = 8;
const METADATA_CONCURRENCY = 2;
const PUBLISH_CHUNK_SIZE = 32;
const PUBLISH_INTERVAL_MS = 250;

export type ImportDiagnosticStatus = ImportedMetadata['status'] | 'unsupported-file' | 'preview-error' | 'video-file' | 'cached-file';

export interface ImportFileDiagnostic { fileName: string; status: ImportDiagnosticStatus; }

export interface ImportStats {
  gps: number; noGps: number; invalidGps: number; metadataError: number;
  metadataUnsupported: number; unsupportedFiles: number; previewErrors: number;
  videos: number; cachedFiles: number;
}

export interface ImportProgress {
  phase: 'filtering' | 'metadata'; processed: number; total: number;
  imported: number; skipped: number; videos: number; cachedFiles: number; gps: number;
}

export interface ImportPhotosOptions {
  signal?: AbortSignal;
  sessionId?: string;
  idOffset?: number;
  onBatch?: (photos: Photo[], progress: ImportProgress) => void;
  onProgress?: (progress: ImportProgress) => void;
  /** Injection points keep scheduling and metadata behavior directly testable. */
  yieldToMainThread?: () => Promise<void>;
  metadataReader?: typeof readPhotoMetadata;
}

export interface ImportPhotosResult {
  photos: Photo[];
  skipped: number;
  stats: ImportStats;
  diagnostics: ImportFileDiagnostic[];
  cancelled: boolean;
}

// EXIF dates usually have no timezone. Keep their camera calendar date rather
// than shifting midnight into yesterday when the browser serializes to UTC.
export function serializePhotoCalendarDate(date: Date): string {
  return new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate(), date.getHours(), date.getMinutes(), date.getSeconds())).toISOString();
}

function excludedFileStatus(file: File): 'video-file' | 'cached-file' | 'unsupported-file' | null {
  if (file.type.toLowerCase().startsWith('video/') || VIDEO_FORMATS.test(file.name)) return 'video-file';
  if (/(^|\/)\.thumbnails(\/|$)/i.test(file.webkitRelativePath)) return 'cached-file';
  return PREVIEW_FORMATS.test(file.name) || PREVIEW_MIME_TYPES.has(file.type.toLowerCase()) ? null : 'unsupported-file';
}

export function emptyImportStats(): ImportStats {
  return { gps: 0, noGps: 0, invalidGps: 0, metadataError: 0, metadataUnsupported: 0, unsupportedFiles: 0, previewErrors: 0, videos: 0, cachedFiles: 0 };
}

function countDiagnostic(stats: ImportStats, status: ImportDiagnosticStatus) {
  const statKeys: Record<ImportDiagnosticStatus, keyof ImportStats> = {
    gps: 'gps', 'no-gps': 'noGps', 'invalid-gps': 'invalidGps', 'metadata-error': 'metadataError',
    'metadata-unsupported': 'metadataUnsupported', 'unsupported-file': 'unsupportedFiles', 'preview-error': 'previewErrors',
    'video-file': 'videos', 'cached-file': 'cachedFiles',
  };
  stats[statKeys[status]]++;
}

function defaultYieldToMainThread(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function createSessionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

type ProcessedFile = { photo: Photo | null; diagnostic: ImportFileDiagnostic };

/** Read native FileList entries in short tasks, without decoding or parsing EXIF. */
export async function preparePhotoFiles(files: ArrayLike<File>, options: ImportPhotosOptions = {}) {
  const yieldToMainThread = options.yieldToMainThread ?? defaultYieldToMainThread;
  const diagnostics: ImportFileDiagnostic[] = [];
  const stats = emptyImportStats();
  const candidates: Array<{ file: File; modified: number; index: number }> = [];
  const skippedCount = () => stats.unsupportedFiles + stats.videos + stats.cachedFiles;
  // Do not spread/Array.from a mobile FileList before the first UI paint.
  options.onProgress?.({ phase: 'filtering', processed: 0, total: files.length, imported: 0, skipped: 0, videos: 0, cachedFiles: 0, gps: 0 });
  await yieldToMainThread();
  for (let offset = 0; offset < files.length && !options.signal?.aborted; offset += FILE_SCAN_BATCH_SIZE) {
    const end = Math.min(files.length, offset + FILE_SCAN_BATCH_SIZE);
    for (let index = offset; index < end; index++) {
      const file = files[index];
      const excluded = excludedFileStatus(file);
      if (!excluded) candidates.push({ file, modified: file.lastModified, index });
      else {
        diagnostics.push({ fileName: file.name, status: excluded });
        countDiagnostic(stats, excluded);
      }
    }
    if (end === files.length || end % 256 === 0) options.onProgress?.({
      phase: 'filtering', processed: end, total: files.length, imported: 0,
      skipped: skippedCount(), videos: stats.videos, cachedFiles: stats.cachedFiles, gps: 0,
    });
    await yieldToMainThread();
  }
  candidates.sort((left, right) => right.modified - left.modified || left.index - right.index);
  return { files: candidates.map(({ file }) => file), stats, diagnostics, cancelled: options.signal?.aborted ?? false };
}

export function pendingLocalPhotos(files: File[], sessionId: string, offset: number): Photo[] {
  return files.map((file, index) => ({
    id: `local-${sessionId}-${offset + index}`, albumId: 'local', src: '', thumbnail: '', file,
    title: file.name, location: '定位待解析', takenAt: serializePhotoCalendarDate(new Date(file.lastModified)),
    source: 'local', timeSource: 'file', metadataPending: true,
  }));
}

/** Reads metadata progressively without decoding pixels or allocating preview URLs. */
export async function importPhotos(files: ArrayLike<File>, options: ImportPhotosOptions = {}): Promise<ImportPhotosResult> {
  const yieldToMainThread = options.yieldToMainThread ?? defaultYieldToMainThread;
  const sessionId = options.sessionId ?? createSessionId();
  const prepared = await preparePhotoFiles(files, options);
  const { files: imageFiles, stats, diagnostics } = prepared;
  const photos: Photo[] = [];
  let processed = 0;
  let pendingPhotos: Photo[] = [];
  let hasPublishedPhotos = false;
  let lastPublishTime = Date.now();
  const skippedCount = () => stats.unsupportedFiles + stats.previewErrors + stats.videos + stats.cachedFiles;
  const reader = options.metadataReader || prepared.cancelled || !imageFiles.length ? null : createMetadataReader();
  const disposeReader = () => reader?.dispose();
  options.signal?.addEventListener('abort', disposeReader, { once: true });
  const metadataReader = options.metadataReader ?? ((file: Blob | ArrayBuffer | Uint8Array) => reader!.read(file as File));

  const currentProgress = (): ImportProgress => ({
    phase: 'metadata', processed, total: imageFiles.length, imported: photos.length,
    skipped: skippedCount(), videos: stats.videos, cachedFiles: stats.cachedFiles, gps: stats.gps,
  });
  const publish = () => {
    const progress = currentProgress();
    if (pendingPhotos.length) {
      const batch = pendingPhotos;
      pendingPhotos = [];
      hasPublishedPhotos = true;
      options.onBatch?.(batch, progress);
    }
    if (options.signal?.aborted) return;
    options.onProgress?.(progress);
    lastPublishTime = Date.now();
  };

  try {
  for (let offset = 0; offset < imageFiles.length && !options.signal?.aborted; offset += READ_BATCH_SIZE) {
    const inputBatch = imageFiles.slice(offset, offset + READ_BATCH_SIZE);
    const results: Array<ProcessedFile | undefined> = new Array(inputBatch.length);
    let nextIndex = 0;
    const worker = async () => {
      while (!options.signal?.aborted) {
        const index = nextIndex++;
        if (index >= inputBatch.length) return;
        const file = inputBatch[index];
        let metadata: ImportedMetadata;
        try { metadata = await metadataReader(file, file.name, file.type); }
        catch (error) { if (options.signal?.aborted) return; throw error; }
        if (options.signal?.aborted) return;
        const hasDate = metadata.date !== undefined;
        const date = metadata.date ?? new Date(file.lastModified);
        const hasGps = metadata.status === 'gps';
        results[index] = {
          diagnostic: { fileName: file.name, status: metadata.status },
          photo: {
            id: `local-${sessionId}-${(options.idOffset ?? 0) + offset + index}`, albumId: 'local', src: '', thumbnail: '', file,
            title: file.name,
            location: hasGps ? `${metadata.lat!.toFixed(3)}°, ${metadata.lng!.toFixed(3)}°` : '无位置信息',
            takenAt: serializePhotoCalendarDate(date),
            ...(hasGps ? { lat: metadata.lat, lng: metadata.lng } : {}),
            source: 'local', timeSource: hasDate ? 'exif' : 'file',
          },
        };
      }
    };

    await Promise.all(Array.from({ length: Math.min(METADATA_CONCURRENCY, inputBatch.length) }, () => worker()));
    results.forEach((result) => {
      if (!result) return;
      diagnostics.push(result.diagnostic);
      countDiagnostic(stats, result.diagnostic.status);
      if (result.photo) { photos.push(result.photo); pendingPhotos.push(result.photo); }
      processed++;
    });
    // Preserve only slots that finished before cancellation. Workers never
    // commit metadata that resolves after abort, and no progress is published.
    if (options.signal?.aborted) break;

    const isFirstProgress = processed === inputBatch.length;
    const shouldPublish = isFirstProgress
      || (!hasPublishedPhotos && pendingPhotos.length > 0)
      || pendingPhotos.length >= PUBLISH_CHUNK_SIZE
      || Date.now() - lastPublishTime >= PUBLISH_INTERVAL_MS
      || processed === imageFiles.length;
    if (shouldPublish) publish();
    if (processed < imageFiles.length && !options.signal?.aborted) await yieldToMainThread();
  }

  if (!options.signal?.aborted && pendingPhotos.length > 0) publish();
  } finally {
    options.signal?.removeEventListener('abort', disposeReader);
    disposeReader();
  }
  const sortedPhotos = photos
    .map((photo, index) => ({ photo, index, timestamp: Date.parse(photo.takenAt) }))
    .sort((left, right) => left.timestamp - right.timestamp || left.index - right.index)
    .map(({ photo }) => photo);
  return {
    photos: sortedPhotos,
    skipped: skippedCount(),
    stats,
    diagnostics,
    cancelled: options.signal?.aborted ?? false,
  };
}
