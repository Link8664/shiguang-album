import type { PosterCamera } from './posterCamera.ts';
import { readMapStyle, type MapStyle } from './mapStyle.ts';

export type PosterMapFrameRequest = {
  camera: PosterCamera;
  width: number;
  height: number;
  pixelWidth: number;
  pixelHeight: number;
  cityNames: boolean;
  mapStyle?: MapStyle;
  simplifyLabels?: boolean;
  timeoutMs?: number;
  points: readonly { lat: number; lng: number }[];
};

export function posterMapFrameKey(request: PosterMapFrameRequest) {
  return JSON.stringify([request.camera.lat, request.camera.lng, request.camera.scale, request.camera.longitudeScale,
    request.width, request.height, request.pixelWidth, request.pixelHeight, request.cityNames, request.simplifyLabels, readMapStyle(request.mapStyle),
    request.points.map(point => [point.lat, point.lng])]);
}

export type PosterMapFrame = {
  image: ImageBitmap | HTMLImageElement;
  width: number;
  height: number;
  points: readonly { x: number; y: number }[];
  approval: string;
  logo: { width: number; height: number };
  mapStyle?: MapStyle;
  /** Actual SDK coordinate system and effective physical map pixel scale. */
  center?: { lat: number; lng: number };
  scale?: number;
  /** Extra map area around the output viewport, used for recorded camera motion. */
  overscan?: number;
  close: () => void;
};

type NativeRequest = {
  id: number;
  generation: number;
  width: number;
  height: number;
  lat: number;
  lng: number;
  pixelsPerDegree: number;
  cityNames: boolean;
  mapStyle: MapStyle;
  simplifyLabels: boolean;
  timeoutMs?: number;
  points: [number, number][];
};

type NativeResponse = {
  pending?: unknown;
  id?: unknown;
  image?: unknown;
  width?: unknown;
  height?: unknown;
  points?: unknown;
  approval?: unknown;
  logo?: unknown;
  center?: unknown;
  scale?: unknown;
  mapStyle?: unknown;
};

const MAX_WIDTH = 1440;
export const MAX_POSTER_MAP_CAPTURE_HEIGHT = 1440;
const MAX_PIXELS = 1_800_000;
const MAX_POINTS = 1200;
const MAX_METADATA_BYTES = 128 * 1024;
const MAX_IMAGE_BYTES = 16 * 1024 * 1024;
const MAX_TEXT_LENGTH = 4096;
const MAX_COORDINATE = 1e9;
const CAPTURE_TIMEOUT_MS = 52_000;
const POLL_INTERVAL_MS = 200;
const PHONE_PATH = /^\/phone\/[A-Za-z0-9_-]+\/$/;

let lastGeneration = Date.now() * 100;
let lastRequestId = Date.now() * 100;

const nextPositiveSequence = (current: number, label: string) => {
  if (current >= Number.MAX_SAFE_INTEGER) throw new RangeError(`${label}序列已耗尽`);
  return current + 1;
};

const abortError = (reason?: unknown) => {
  if (reason instanceof Error) return reason;
  return new DOMException('操作已取消', 'AbortError');
};

const finite = (value: unknown, label: string) => {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new TypeError(`${label}必须是有限数字`);
  return value;
};

const positive = (value: unknown, label: string) => {
  const number = finite(value, label);
  if (number <= 0) throw new RangeError(`${label}必须大于 0`);
  return number;
};

const positiveInteger = (value: unknown, label: string) => {
  const number = positive(value, label);
  if (!Number.isSafeInteger(number)) throw new RangeError(`${label}必须是安全整数`);
  return number;
};

const normalizeLongitude = (longitude: number) => {
  const normalized = ((longitude + 180) % 360 + 360) % 360 - 180;
  return Object.is(normalized, -0) ? 0 : normalized;
};

function encodeRequest(request: NativeRequest) {
  const bytes = new TextEncoder().encode(JSON.stringify(request));
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 16384) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 16384));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function nativeRequest(request: PosterMapFrameRequest, generation: number, id: number): NativeRequest {
  const width = positive(request.width, '设计宽度');
  const height = positive(request.height, '设计高度');
  const pixelWidth = positiveInteger(request.pixelWidth, '截图宽度');
  const pixelHeight = positiveInteger(request.pixelHeight, '截图高度');
  if (pixelWidth > MAX_WIDTH || pixelHeight > MAX_POSTER_MAP_CAPTURE_HEIGHT || pixelWidth * pixelHeight > MAX_PIXELS) {
    throw new RangeError('地图截图尺寸超出限制');
  }
  const lat = finite(request.camera.lat, '地图中心纬度');
  const lng = finite(request.camera.lng, '地图中心经度');
  if (Math.abs(lat) > 90) throw new RangeError('地图中心纬度无效');
  const scale = positive(request.camera.scale, '地图比例');
  const longitudeScale = positive(request.camera.longitudeScale, '经度比例');
  const pixelsPerDegree = scale * longitudeScale * pixelWidth / width;
  if (!Number.isFinite(pixelsPerDegree) || pixelsPerDegree <= 0 || pixelsPerDegree > Number.MAX_SAFE_INTEGER) {
    throw new RangeError('地图截图比例无效');
  }
  if (request.points.length > MAX_POINTS) throw new RangeError(`地图截图最多支持 ${MAX_POINTS} 个投影点`);
  const points: [number, number][] = request.points.map((point, index) => {
    const pointLat = finite(point.lat, `第 ${index + 1} 个点的纬度`);
    const pointLng = finite(point.lng, `第 ${index + 1} 个点的经度`);
    if (Math.abs(pointLat) > 90) throw new RangeError(`第 ${index + 1} 个点的纬度无效`);
    const roundedLng = Math.round(normalizeLongitude(pointLng) * 1e6) / 1e6;
    return [Math.round(pointLat * 1e6) / 1e6, roundedLng === 180 ? -180 : roundedLng];
  });
  return {
    id, generation, width: pixelWidth, height: pixelHeight, lat,
    lng: normalizeLongitude(lng), pixelsPerDegree, cityNames: Boolean(request.cityNames), mapStyle: readMapStyle(request.mapStyle),
    simplifyLabels: Boolean(request.simplifyLabels), points,
    timeoutMs: request.timeoutMs === undefined ? undefined : Math.round(Math.min(46_000, Math.max(1000, request.timeoutMs))),
  };
}

async function limitedBytes(response: Response, limit: number, signal: AbortSignal) {
  const contentLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(contentLength) && contentLength > limit) throw new RangeError('原生地图响应过大');
  if (!response.body) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > limit) throw new RangeError('原生地图响应过大');
    return bytes;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > limit) throw new RangeError('原生地图响应过大');
      chunks.push(value);
    }
  } catch (error) {
    void reader.cancel().catch(() => {});
    throw error;
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}

async function metadata(response: Response, signal: AbortSignal): Promise<NativeResponse> {
  const bytes = await limitedBytes(response, MAX_METADATA_BYTES, signal);
  try {
    const value = JSON.parse(new TextDecoder().decode(bytes));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
    return value as NativeResponse;
  } catch {
    throw new Error('原生地图返回了无效数据');
  }
}

function pollDelay(signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onAbort = () => {
      if (timer !== undefined) clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      reject(abortError(signal.reason));
    };
    timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, POLL_INTERVAL_MS);
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) onAbort();
  });
}

async function awaitMetadata(initial: Response, statusPath: string, signal: AbortSignal) {
  let value = await metadata(initial, signal);
  while (value.pending === true) {
    await pollDelay(signal);
    const response = await fetch(statusPath, {
      signal, cache: 'no-store', credentials: 'same-origin',
    });
    if (!response.ok) throw new Error(`原生地图截图状态读取失败（${response.status}）`);
    value = await metadata(response, signal);
  }
  return value;
}

function validateResponse(value: NativeResponse, path: string, generation: number, id: number, pointCount: number, mapStyle: MapStyle) {
  if (value.id !== undefined && value.id !== id) throw new Error('原生地图响应序号不匹配');
  if ((value.mapStyle ?? 'standard') !== mapStyle) throw new Error('原生地图样式不匹配');
  const expectedImage = `${path}poster-map-image/${generation}/${id}`;
  if (value.image !== expectedImage) throw new Error('原生地图图片路径无效');
  const width = positiveInteger(value.width, '原生地图宽度');
  const height = positiveInteger(value.height, '原生地图高度');
  if (width > MAX_WIDTH || height > MAX_POSTER_MAP_CAPTURE_HEIGHT || width * height > MAX_PIXELS) throw new RangeError('原生地图图片尺寸无效');
  if (!Array.isArray(value.points) || value.points.length !== pointCount) throw new Error('原生地图投影点数量不匹配');
  const points = value.points.map((point, index) => {
    if (!Array.isArray(point) || point.length !== 2) throw new Error(`原生地图第 ${index + 1} 个投影点无效`);
    const x = finite(point[0], `原生地图第 ${index + 1} 个投影点 X`);
    const y = finite(point[1], `原生地图第 ${index + 1} 个投影点 Y`);
    if (Math.abs(x) > MAX_COORDINATE || Math.abs(y) > MAX_COORDINATE) throw new RangeError('原生地图投影点超出范围');
    return { x, y };
  });
  if (typeof value.approval !== 'string' || value.approval.length > MAX_TEXT_LENGTH) throw new Error('原生地图审图信息无效');
  if (!Array.isArray(value.logo) || value.logo.length !== 2) throw new Error('原生地图标识尺寸无效');
  const logoWidth = finite(value.logo[0], '原生地图标识宽度');
  const logoHeight = finite(value.logo[1], '原生地图标识高度');
  if (logoWidth < 0 || logoHeight < 0 || logoWidth > width || logoHeight > height) throw new RangeError('原生地图标识尺寸无效');
  if (!Array.isArray(value.center) || value.center.length !== 2
      || Math.abs(finite(value.center[0], '原生地图实际中心纬度')) > 90
      || Math.abs(finite(value.center[1], '原生地图实际中心经度')) > 180) {
    throw new Error('原生地图实际中心无效');
  }
  const scale = positive(value.scale, '原生地图实际比例');
  const center = { lat: Number(value.center[0]), lng: Number(value.center[1]) };
  return { image: expectedImage, width, height, points, approval: value.approval, logo: { width: logoWidth, height: logoHeight }, center, scale, mapStyle };
}

type DecodedImage = { image: ImageBitmap | HTMLImageElement; close: () => void };

function decodeHtmlImage(blob: Blob, signal: AbortSignal): Promise<DecodedImage> {
  if (typeof Image === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return Promise.reject(new Error('当前环境无法解码地图图片'));
  }
  return new Promise((resolve, reject) => {
    const image = new Image();
    const url = URL.createObjectURL(blob);
    let settled = false;
    const release = () => { image.onload = null; image.onerror = null; signal.removeEventListener('abort', onAbort); };
    const close = () => { image.src = ''; URL.revokeObjectURL(url); };
    const fail = (error: unknown) => { if (settled) return; settled = true; release(); close(); reject(error); };
    const onAbort = () => fail(abortError(signal.reason));
    image.decoding = 'async';
    image.onload = () => {
      if (settled) return;
      settled = true; release();
      let closed = false;
      resolve({ image, close: () => { if (!closed) { closed = true; close(); } } });
    };
    image.onerror = () => fail(new Error('无法解码原生地图图片'));
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) onAbort(); else image.src = url;
  });
}

async function decodeImage(blob: Blob, signal: AbortSignal): Promise<DecodedImage> {
  signal.throwIfAborted();
  if (typeof createImageBitmap === 'function') {
    const pending = createImageBitmap(blob);
    let abortListener: (() => void) | undefined;
    try {
      const bitmap = await Promise.race([
        pending,
        new Promise<never>((_, reject) => {
          abortListener = () => reject(abortError(signal.reason));
          signal.addEventListener('abort', abortListener, { once: true });
        }),
      ]);
      signal.throwIfAborted();
      let closed = false;
      return { image: bitmap, close: () => { if (!closed) { closed = true; bitmap.close(); } } };
    } catch (error) {
      if (signal.aborted) {
        void pending.then(bitmap => bitmap.close(), () => {});
        throw abortError(signal.reason);
      }
      // Some WebViews expose createImageBitmap but cannot decode every Android bitmap format.
      return decodeHtmlImage(blob, signal);
    } finally {
      if (abortListener) signal.removeEventListener('abort', abortListener);
    }
  }
  return decodeHtmlImage(blob, signal);
}

/** A bounded native map session. A newer capture supersedes the current one. */
export class PosterMapCapture {
  readonly generation: number;
  private readonly path: string;
  private active?: AbortController;
  private closed = false;

  constructor(path: string) {
    if (!PHONE_PATH.test(path)) throw new TypeError('原生地图路径必须是 /phone/<session>/');
    this.path = path;
    lastGeneration = nextPositiveSequence(lastGeneration, '原生地图会话');
    this.generation = lastGeneration;
  }

  async capture(request: PosterMapFrameRequest, signal: AbortSignal = new AbortController().signal): Promise<PosterMapFrame> {
    if (this.closed) throw new Error('原生地图捕图会话已关闭');
    signal.throwIfAborted();
    this.active?.abort(new DOMException('已被新的地图捕图替代', 'AbortError'));
    const controller = new AbortController();
    this.active = controller;
    const forwardAbort = () => controller.abort(signal.reason);
    signal.addEventListener('abort', forwardAbort, { once: true });
    const timeout = setTimeout(() => controller.abort(new DOMException('原生地图截图超时', 'TimeoutError')), CAPTURE_TIMEOUT_MS);
    lastRequestId = nextPositiveSequence(lastRequestId, '原生地图请求');
    const id = lastRequestId;
    const cancelPath = `${this.path}poster-map-cancel/${this.generation}/${id}`;
    const statusPath = `${this.path}poster-map-status/${this.generation}/${id}`;
    let decoded: DecodedImage | undefined;
    try {
      const payload = nativeRequest(request, this.generation, id);
      const response = await fetch(`${this.path}poster-map/${encodeRequest(payload)}`, {
        signal: controller.signal, cache: 'no-store', credentials: 'same-origin',
      });
      if (!response.ok) throw new Error(`原生地图截图失败（${response.status}）`);
      const details = validateResponse(await awaitMetadata(response, statusPath, controller.signal),
        this.path, this.generation, id, payload.points.length, payload.mapStyle);
      controller.signal.throwIfAborted();
      const imageResponse = await fetch(details.image, {
        signal: controller.signal, cache: 'no-store', credentials: 'same-origin',
      });
      if (!imageResponse.ok) throw new Error(`原生地图图片读取失败（${imageResponse.status}）`);
      const contentType = imageResponse.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
      if (!contentType?.startsWith('image/')) throw new Error('原生地图图片类型无效');
      const bytes = await limitedBytes(imageResponse, MAX_IMAGE_BYTES, controller.signal);
      controller.signal.throwIfAborted();
      decoded = await decodeImage(new Blob([bytes], { type: contentType }), controller.signal);
      controller.signal.throwIfAborted();
      const decodedWidth = 'naturalWidth' in decoded.image ? decoded.image.naturalWidth : decoded.image.width;
      const decodedHeight = 'naturalHeight' in decoded.image ? decoded.image.naturalHeight : decoded.image.height;
      if (decodedWidth !== details.width || decodedHeight !== details.height) {
        throw new Error('原生地图图片尺寸与元数据不匹配');
      }
      const closeImage = decoded.close;
      let frameClosed = false;
      return { ...details, image: decoded.image, close: () => { if (!frameClosed) { frameClosed = true; closeImage(); } } };
    } catch (error) {
      decoded?.close();
      if (controller.signal.aborted) {
        void fetch(cancelPath, { cache: 'no-store', credentials: 'same-origin' }).catch(() => {});
        throw abortError(controller.signal.reason);
      }
      throw error;
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener('abort', forwardAbort);
      if (this.active === controller) this.active = undefined;
    }
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.active?.abort(new DOMException('原生地图捕图会话已关闭', 'AbortError'));
    this.active = undefined;
    void fetch(`${this.path}poster-map-cancel/${this.generation}`, {
      cache: 'no-store', credentials: 'same-origin',
    }).catch(() => {});
  }
}
