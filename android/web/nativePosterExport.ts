export type ExportAction = 'share' | 'save';

export type ExportAuthorization = { token: string; action: ExportAction; expiresAt: number };
export type NativeExportResult = {
  id: string;
  action: ExportAction;
  status: 'success' | 'error' | 'cancelled';
  message: string;
  uri?: string;
};

type Result = { ok: boolean; id?: string; error?: string };
type NativeExportBridge = {
  begin(token: string, mime: string, name: string, totalBytes: number): string | Promise<string>;
  write(id: string, encoded: string): string | Promise<string>;
  finish(id: string): string | Promise<string>;
  cancel(id: string): string | Promise<string>;
};

declare global {
  interface Window { AlbumExport?: NativeExportBridge }
}

const CHUNK_BYTES = 128 * 1024;
const MAX_EXPORT_BYTES = 128 * 1024 * 1024;

function parse(response: string): Result {
  const result = JSON.parse(response) as Result;
  if (!result.ok) throw new Error(result.error || '无法处理这次导出');
  return result;
}

function base64(buffer: Uint8Array) {
  const pieces: string[] = [];
  for (let offset = 0; offset < buffer.length; offset += 16384) {
    pieces.push(String.fromCharCode(...buffer.subarray(offset, offset + 16384)));
  }
  return btoa(pieces.join(''));
}

/** Sends only the generated media to the private native export bridge. */
export async function transmitNativePoster(
  bridge: NativeExportBridge,
  authorization: ExportAuthorization,
  blob: Blob,
  name: string,
  signal: AbortSignal,
  onBegin: (id: string) => void,
) {
  signal.throwIfAborted();
  if (blob.size === 0 || blob.size > MAX_EXPORT_BYTES) throw new Error('导出文件超过 128 MB，请调整画质。');
  if (authorization.expiresAt < Date.now()) throw new Error('授权已过期，请重新点击保存或分享。');
  const id = parse(await bridge.begin(authorization.token, blob.type.split(';')[0], name, blob.size)).id;
  if (!id) throw new Error('无法建立导出任务');
  onBegin(id);
  try {
    for (let offset = 0; offset < blob.size; offset += CHUNK_BYTES) {
      signal.throwIfAborted();
      const bytes = new Uint8Array(await blob.slice(offset, offset + CHUNK_BYTES).arrayBuffer());
      signal.throwIfAborted();
      parse(await bridge.write(id, base64(bytes)));
    }
    signal.throwIfAborted();
    parse(await bridge.finish(id));
  } catch (error) {
    try { await bridge.cancel(id); } catch { /* The native task may have already ended. */ }
    throw error;
  }
}
