import exifr from 'exifr';

const UNSUPPORTED_FORMATS = /\.(gif|webp)$/i;
const UNSUPPORTED_MIME_TYPES = new Set(['image/gif', 'image/webp']);
const METADATA_FIELDS = ['DateTimeOriginal', 'CreateDate', 'GPSLatitude', 'GPSLongitude', 'GPSLatitudeRef', 'GPSLongitudeRef'];

export interface ImportedMetadata {
  status: 'gps' | 'no-gps' | 'invalid-gps' | 'metadata-error' | 'metadata-unsupported';
  date?: Date;
  lat?: number;
  lng?: number;
}

/** Shared by the metadata worker and browsers without worker support. */
export async function readPhotoMetadata(input: Blob | ArrayBuffer | Uint8Array, fileName: string, mimeType = ''): Promise<ImportedMetadata> {
  if (UNSUPPORTED_FORMATS.test(fileName) || UNSUPPORTED_MIME_TYPES.has(mimeType.toLowerCase())) return { status: 'metadata-unsupported' };
  try {
    const metadata = await exifr.parse(input, { pick: METADATA_FIELDS, silentErrors: false } as Parameters<typeof exifr.parse>[1]) as Record<string, unknown> | undefined;
    const exifDate = metadata?.DateTimeOriginal ?? metadata?.CreateDate;
    const date = exifDate instanceof Date && Number.isFinite(exifDate.getTime()) ? exifDate : undefined;
    const lat = metadata?.latitude;
    const lng = metadata?.longitude;
    const validGps = typeof lat === 'number' && typeof lng === 'number'
      && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
    const dateResult = date ? { date } : {};
    if (validGps) return { status: 'gps', ...dateResult, lat, lng };
    if (['GPSLatitude', 'GPSLongitude', 'GPSLatitudeRef', 'GPSLongitudeRef'].some((key) => metadata?.[key] !== undefined)) return { status: 'invalid-gps', ...dateResult };
    return { status: 'no-gps', ...dateResult };
  } catch {
    return { status: 'metadata-error' };
  }
}
