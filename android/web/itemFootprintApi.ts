import type { NormalizedBox, PersonTag, RegionDecision, ScoringMode } from '../../src/lib/itemFootprint';

export type ModelMeta = {
  available: boolean;
  unavailableReason: string | null;
  runtime: string;
  modelVersion: string;
  license: string;
  source: string;
  sha256: string;
  inputWidth: number;
  inputHeight: number;
  outputDim: number;
  normMean: number;
  normStd: number;
  pipelineVersion: string;
};

export type PoseMeta = {
  available: boolean;
  unavailableReason: string | null;
  version: string;
  sha256: string;
  maxPeople: number;
};

export type ScanStatus = {
  totalSelected: number;
  readable: number;
  analyzed: number;
  searchable: number;
  needsInput: number;
  skipped: number;
  failed: number;
  queued: number;
  running: boolean;
  paused: boolean;
  autoPose: boolean;
  pauseReason: string | null;
  currentPhotoId: string | null;
  sessionInferenceCount: number;
  sessionPoseInferenceCount: number;
};

export type LabRegion = {
  regionId: string;
  photoId: string;
  box: NormalizedBox;
  source: 'manual' | 'auto_pose' | string;
  personTag: PersonTag;
  category: string;
  quality: 'ok' | 'low_confidence' | 'needs_review' | string;
  note: string | null;
  revision: number;
};

export type LabPhoto = {
  photoId: string;
  sourceKind: 'album' | 'picker';
  revision: string;
  takenAt: number | null;
  localDate: string | null;
  timeSource: 'exif_tz' | 'gps_tz' | 'wall_unknown_tz' | 'file' | 'unknown';
  lat: number | null;
  lon: number | null;
  crs: string | null;
  coordSource: string | null;
  accessState: 'ok' | 'local_unavailable' | 'revoked' | 'deleted' | 'changed';
  width: number;
  height: number;
  displayName: string | null;
  scanState: 'queued' | 'running' | 'done' | 'needs_input' | 'skipped' | 'failed';
  scanReason: string | null;
  regions: LabRegion[];
};

export type ItemStatsSummary = {
  confirmedPhotoCount: number;
  appearanceDays: number;
  locatedPhotoCount: number;
  unknownDatePhotoCount: number;
  earliestDate: string | null;
  latestDate: string | null;
  canCompare: boolean;
};

export type LabItemSummary = {
  itemId: string;
  name: string;
  coverRegionId: string | null;
  createdAt: number;
  updatedAt: number;
  stats: ItemStatsSummary;
};

export type LabItemRecord = {
  regionId: string;
  photoId: string;
  sourceKind: 'album' | 'picker';
  decision: RegionDecision;
  updatedAt: number;
  box: NormalizedBox;
  personTag: PersonTag;
  quality: string;
  source: string;
  accessState: 'ok' | 'local_unavailable' | 'revoked' | 'deleted' | 'changed';
  takenAt: number | null;
  localDate: string | null;
  timeSource: 'exif_tz' | 'gps_tz' | 'wall_unknown_tz' | 'file' | 'unknown';
  lat: number | null;
  lon: number | null;
  crs: string | null;
  coordSource: string | null;
  displayName: string | null;
};

export type LabItemDetail = LabItemSummary & {
  records: LabItemRecord[];
  coverUpdated?: boolean;
};

export type SearchCandidateDto = {
  regionId: string;
  photoId: string;
  localDate: string | null;
  takenAt: number | null;
  timeSource: 'exif_tz' | 'gps_tz' | 'wall_unknown_tz' | 'file' | 'unknown';
  lat: number | null;
  lon: number | null;
  box: NormalizedBox;
  visualScore: number;
  colorScore: number;
  score: number;
  decision: RegionDecision | null;
  personTag: PersonTag;
  quality: string;
  source: string;
  note: string | null;
};

export type SearchResponse = {
  queryRegion: LabRegion;
  queryPhoto: LabPhoto;
  scoringMode: ScoringMode;
  queryMs: number;
  coldLoadMs: number;
  vectorCount: number;
  referenceCount: number;
  coverage: {
    searchablePhotos: number;
    totalPhotos: number;
    scanRunning: boolean;
  };
  candidates: SearchCandidateDto[];
};

export type BenchmarkResult = {
  vectorCount: number;
  dim: number;
  runs: number;
  minMs: number;
  medianMs: number;
  p95Ms: number;
  maxMs: number;
  coldLoadMs: number;
  vectorMemoryMiB: number;
  passP95Under1000ms: boolean;
  syntheticOnlyNote: string;
};

export type DiagnosticsSnapshot = {
  offlineOnlyBuild: boolean;
  deviceModel: string;
  androidVersion: string;
  embedder: ModelMeta;
  pose: PoseMeta;
  scan: ScanStatus;
  timing: {
    avgDecodeMs: number;
    avgPoseMs: number;
    avgEmbedMs: number;
    queryP95Ms: number;
    indexColdLoadMs: number;
    decodeSamples: number;
    embedSamples: number;
    querySamples: number;
  };
  counters: {
    sessionInferenceCount: number;
    sessionPoseInferenceCount: number;
    indexedVectors: number;
  };
  memory: {
    peakPssMiB: number;
    cacheBytes: number;
    dbBytes: number;
  };
  deviceHealth: {
    batteryPercent: number;
    charging: boolean;
    thermalStatus: string;
  };
  failureReasons: Record<string, number>;
  privacyStatement: string;
};

export type WorkspaceState = {
  offlineOnlyBuild: boolean;
  embedder: ModelMeta;
  pose: PoseMeta;
  scan: ScanStatus;
  photos: LabPhoto[];
  items: LabItemSummary[];
  diagnostics: DiagnosticsSnapshot;
};

type NativeBridge = {
  invoke(path: string, requestId: string, action: string, payloadJson: string): void;
};

declare global {
  interface Window {
    AlbumItemFootprint?: NativeBridge;
  }
}

let rpcSeq = 0;
const pendingRpcs = new Map<string, { resolve: (data: any) => void; reject: (err: Error) => void }>();
let rpcListenerAttached = false;

function ensureRpcListener() {
  if (rpcListenerAttached || typeof window === 'undefined') return;
  rpcListenerAttached = true;
  window.addEventListener('item-footprint-rpc', (event: Event) => {
    const detail = (event as CustomEvent)?.detail as { requestId?: string; ok?: boolean; data?: any; error?: string } | undefined;
    if (!detail?.requestId) return;
    const entry = pendingRpcs.get(detail.requestId);
    if (!entry) return;
    pendingRpcs.delete(detail.requestId);
    if (detail.ok) entry.resolve(detail.data);
    else entry.reject(new Error(detail.error || '离线计算请求失败'));
  });
}

export function isItemFootprintSupported(): boolean {
  return typeof window !== 'undefined' && typeof window.AlbumItemFootprint?.invoke === 'function';
}

export function invokeItemFootprint<T = any>(
  path: string,
  action: string,
  payload: Record<string, unknown> = {},
): Promise<T> {
  ensureRpcListener();
  const bridge = window.AlbumItemFootprint;
  if (!bridge) {
    return Promise.reject(new Error('当前环境不支持 Android 端侧物品足迹离线引擎'));
  }
  const requestId = `if_${Date.now()}_${++rpcSeq}`;
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      if (pendingRpcs.delete(requestId)) {
        reject(new Error('本地离线推理等待超时，请重试'));
      }
    }, 90_000);
    pendingRpcs.set(requestId, {
      resolve: (data: T) => {
        window.clearTimeout(timer);
        resolve(data);
      },
      reject: (err: Error) => {
        window.clearTimeout(timer);
        reject(err);
      },
    });
    try {
      bridge.invoke(path, requestId, action, JSON.stringify(payload));
    } catch (err) {
      window.clearTimeout(timer);
      pendingRpcs.delete(requestId);
      reject(err instanceof Error ? err : new Error('调用原生桥接失败'));
    }
  });
}

export function labThumbUrl(path: string, photoId: string, bust?: string | number): string {
  const base = `${path}item-footprint/thumb/${encodeURIComponent(photoId)}`;
  return bust !== undefined ? `${base}?v=${bust}` : base;
}

export function labPhotoUrl(path: string, photoId: string, bust?: string | number): string {
  const base = `${path}item-footprint/photo/${encodeURIComponent(photoId)}`;
  return bust !== undefined ? `${base}?v=${bust}` : base;
}

export function labCropUrl(path: string, regionId: string, revision?: number): string {
  const base = `${path}item-footprint/crop/${encodeURIComponent(regionId)}`;
  return revision !== undefined ? `${base}?v=${revision}` : base;
}

export function labFaceUrl(path: string, faceId: string): string {
  return `${path}item-footprint/face/${encodeURIComponent(faceId)}`;
}

export function labCutoutUrl(path: string, regionId: string, revision?: number): string {
  const base = `${path}item-footprint/cutout/${encodeURIComponent(regionId)}`;
  return revision !== undefined ? `${base}?v=${revision}` : base;
}

export function labOutfitUrl(path: string, outfitId: string): string {
  return `${path}item-footprint/outfit/${encodeURIComponent(outfitId)}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export type PersonCluster = {
  clusterId: string;
  name: string;
  isMe: boolean;
  isIgnored: boolean;
  isPinned: boolean;
  coverFaceId: string | null;
  faceCount: number;
  photoCount: number;
  wardrobeCount: number;
};

export type FaceScanStatus = {
  totalPhotos: number;
  scannedPhotos: number;
  photosWithFaces: number;
  totalFaces: number;
  activePeople: number;
  ignoredPeople: number;
  running: boolean;
  paused: boolean;
  pauseReason: string | null;
};

export type WardrobeScanStatus = {
  running: boolean;
  paused: boolean;
  clusterId: string | null;
  totalPhotos: number;
  extractedPhotos: number;
  cutoutCount: number;
  pauseReason: string | null;
};

export type PersonPhotoFace = {
  faceId: string;
  photoId: string;
  sourceKind: 'album' | 'picker';
  localDate: string | null;
  takenAt: number | null;
  width: number;
  height: number;
  confidence: number;
  assignedBy: string;
  faceBox: NormalizedBox;
};

export type PersonDetailResponse = {
  person: PersonCluster;
  photos: PersonPhotoFace[];
  offset: number;
  hasMore: boolean;
  wardrobeProgress: {
    totalPhotos: number;
    extractedPhotos: number;
    cutoutCount: number;
  };
  wardrobeScan: WardrobeScanStatus;
};

export type WardrobeCutout = {
  regionId: string;
  photoId: string;
  sourceKind: 'album' | 'picker';
  category: 'upper' | 'lower' | 'accessory' | string;
  localDate: string | null;
  takenAt: number | null;
  personClusterId: string | null;
  personName: string;
  faceId: string | null;
  itemId: string | null;
  itemName: string | null;
  revision?: number;
  hasBackup?: boolean;
  box: NormalizedBox;
};

export type SavedOutfit = {
  outfitId: string;
  name: string;
  basePhotoId: string | null;
  mode: 'tryon' | 'board' | string;
  layersJson: string;
  createdAt: number;
};

export type InpainterMeta = {
  available: boolean;
  gpuActive: boolean;
  backend: string;
  version: string;
  inputSize: number;
  unavailableReason: string | null;
};

export type PeopleOverview = {
  offlineOnlyBuild: boolean;
  models: {
    face: { available: boolean; unavailableReason: string | null; detectorVersion: string; embedderVersion: string; embeddingDim: number };
    segmenter: { available: boolean; unavailableReason: string | null; version: string; inputSize: number };
    inpainter?: InpainterMeta;
    embedder: ModelMeta;
    pose: PoseMeta;
  };
  faceScan: FaceScanStatus;
  wardrobeScan: WardrobeScanStatus;
  people: PersonCluster[];
  ignoredPeopleCount: number;
  outfits: SavedOutfit[];
  items: (LabItemSummary & { coverHasCutout?: boolean; category?: string })[];
};

export type TryOnAnchorsResponse = {
  photoId: string;
  width: number;
  height: number;
  anchors: {
    faceBox?: NormalizedBox;
    leftShoulder?: { x: number; y: number };
    rightShoulder?: { x: number; y: number };
    leftHip?: { x: number; y: number };
    rightHip?: { x: number; y: number };
  };
};

