import { readPhotoMetadata, type ImportedMetadata } from './photoMetadata.ts';

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<{ id: number; file: File }>) => void) | null;
  postMessage: (data: { id: number; metadata: ImportedMetadata }) => void;
};

scope.onmessage = async ({ data: { id, file } }) => {
  const metadata = await readPhotoMetadata(file, file.name, file.type);
  scope.postMessage({ id, metadata });
};
