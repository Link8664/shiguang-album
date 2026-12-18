import { readPhotoMetadata, type ImportedMetadata } from './photoMetadata.ts';

type Job = { file: File; resolve: (metadata: ImportedMetadata) => void; reject: (error: unknown) => void };
// File identity prevents a redacted directory copy poisoning an original picked elsewhere.
const metadataCache = new WeakMap<File, ImportedMetadata>();

/** One worker per import; disposing it also cancels outstanding file reads. */
export function createMetadataReader() {
  let worker: Worker | null = null;
  let disposed = false;
  let nextId = 0;
  const jobs = new Map<number, Job>();

  const settle = (id: number, metadata: ImportedMetadata) => {
    const job = jobs.get(id);
    if (!job) return;
    jobs.delete(id);
    metadataCache.set(job.file, metadata);
    job.resolve(metadata);
  };
  const readLocally = (id: number, file: File) => {
    void readPhotoMetadata(file, file.name, file.type).then((metadata) => settle(id, metadata));
  };
  const useLocalReader = () => {
    worker?.terminate();
    worker = null;
    for (const [id, job] of jobs) readLocally(id, job.file);
  };
  if (typeof Worker !== 'undefined') {
    try {
      worker = new Worker(new URL('./photoMetadata.worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }: MessageEvent<{ id: number; metadata: ImportedMetadata }>) => settle(data.id, data.metadata);
      worker.onerror = (event) => { event.preventDefault(); useLocalReader(); };
      worker.onmessageerror = () => useLocalReader();
    } catch {
      // Embedded browsers can disable workers; keep the yielding local path.
      worker = null;
    }
  }
  return {
    read: (file: File): Promise<ImportedMetadata> => new Promise((resolve, reject) => {
      if (disposed) { reject(new DOMException('Import cancelled', 'AbortError')); return; }
      const cached = metadataCache.get(file);
      if (cached) { resolve(cached); return; }
      const id = nextId++;
      jobs.set(id, { file, resolve, reject });
      if (!worker) { readLocally(id, file); return; }
      try { worker.postMessage({ id, file }); }
      catch { useLocalReader(); }
    }),
    dispose: () => {
      if (disposed) return;
      disposed = true;
      worker?.terminate();
      worker = null;
      for (const job of jobs.values()) job.reject(new DOMException('Import cancelled', 'AbortError'));
      jobs.clear();
    },
  };
}
