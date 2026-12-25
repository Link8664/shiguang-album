export type Photo = {
  id: string;
  albumId: string;
  src: string;
  thumbnail: string;
  /** Local originals stay as files; only visible previews allocate image URLs. */
  file?: File;
  title: string;
  location: string;
  takenAt: string;
  /** Original MediaStore capture instant, before the Android gallery's wall-time formatting. */
  capturedAtMs?: number;
  /** MediaStore index time, including its fallback for images without a capture timestamp. */
  indexedAtMs?: number;
  lat?: number;
  lng?: number;
  source: 'demo' | 'local';
  timeSource?: 'exif' | 'file' | 'media';
  metadataPending?: boolean;
  gpsStatus?: 'gps' | 'no-gps' | 'denied' | 'error';
  captureGroup?: string;
  positionEstimated?: boolean;
  /** Stable MediaStore identity for locally saved analysis results. */
  assetKey?: string;
  /** Media kind; defaults to 'image' when omitted. */
  mediaType?: 'image' | 'video';
  /** Video duration in milliseconds when mediaType === 'video'. */
  durationMs?: number;
  /** Same-origin Range-streamed video URL when mediaType === 'video'. */
  videoSrc?: string;
};

export type Album = {
  id: string;
  name: string;
  description: string;
};

export const demoAlbums: Album[] = [
  {
    id: 'kyoto',
    name: '京都慢行',
    description: '寺院、町屋与河畔散步的示例相册，地点与日期均为演示数据。',
  },
  {
    id: 'fuji',
    name: '富士山来信',
    description: '湖畔、山麓与远眺富士山的示例相册，地点与日期均为演示数据。',
  },
  {
    id: 'tokyo',
    name: '东京日常',
    description: '街巷、公园与城市夜色的示例相册，地点与日期均为演示数据。',
  },
];

type DemoPlace = {
  name: string;
  lat: number;
  lng: number;
};

type DemoAlbumSeed = {
  id: Album['id'];
  titlePrefix: string;
  places: DemoPlace[];
  imageIds: string[];
};

const albumSeeds: DemoAlbumSeed[] = [
  {
    id: 'kyoto',
    titlePrefix: '京都散步',
    places: [
      { name: '祇园', lat: 35.0037, lng: 135.7788 },
      { name: '岚山', lat: 35.0094, lng: 135.6668 },
      { name: '伏见稻荷', lat: 34.9671, lng: 135.7727 },
      { name: '鸭川', lat: 35.0216, lng: 135.7705 },
    ],
    imageIds: [
      'photo-1493976040374-85c8e12f0c0e',
      'photo-1528360983277-13d401cdc186',
      'photo-1503899036084-c55cdd92da26',
      'photo-1524413840807-0c3cb6fa808d',
    ],
  },
  {
    id: 'fuji',
    titlePrefix: '富士山来信',
    places: [
      { name: '河口湖', lat: 35.5171, lng: 138.7518 },
      { name: '山中湖', lat: 35.4106, lng: 138.8692 },
      { name: '忍野八海', lat: 35.4601, lng: 138.8328 },
      { name: '新仓山浅间公园', lat: 35.5013, lng: 138.8014 },
    ],
    imageIds: [
      'photo-1490806843957-31f4c9a91c65',
      'photo-1570459027562-4a916cc6113f',
      'photo-1542051841857-5f90071e7989',
      'photo-1578271887552-5ac3a72752bc',
    ],
  },
  {
    id: 'tokyo',
    titlePrefix: '东京日常',
    places: [
      { name: '浅草', lat: 35.7148, lng: 139.7967 },
      { name: '涩谷', lat: 35.6595, lng: 139.7005 },
      { name: '新宿御苑', lat: 35.6852, lng: 139.7101 },
      { name: '台场', lat: 35.6267, lng: 139.7766 },
    ],
    imageIds: [
      'photo-1540959733332-eab4deabeeaf',
      'photo-1545569341-9eb8b30979d9',
      'photo-1532236204992-f5e85c024202',
      'photo-1528164344705-47542687000d',
    ],
  },
];

function imageUrl(imageId: string, width: number): string {
  return `https://images.unsplash.com/${imageId}?auto=format&fit=crop&w=${width}&q=82`;
}

function createDemoPhotos(): Photo[] {
  const photos: Photo[] = [];

  // 每月八张、全年九十六张；相册按全局序号轮转，因此每个相册恰好 32 张。
  for (let month = 0; month < 12; month += 1) {
    for (let slot = 0; slot < 8; slot += 1) {
      const globalIndex = month * 8 + slot;
      const seed = albumSeeds[globalIndex % albumSeeds.length];
      // 月份参与地点选择，使时间窗口滑动时地图热点会发生可见变化。
      const place = seed.places[(month + Math.floor(slot / 2)) % seed.places.length];
      const imageId = seed.imageIds[(month * 2 + slot) % seed.imageIds.length];
      const day = 3 + slot * 3;
      const takenAt = new Date(Date.UTC(2024, month, day, 8 + (slot % 8), 15)).toISOString();
      const sequence = String(globalIndex + 1).padStart(2, '0');

      photos.push({
        id: `demo-${sequence}`,
        albumId: seed.id,
        src: imageUrl(imageId, 1600),
        thumbnail: imageUrl(imageId, 480),
        title: `${seed.titlePrefix} · ${place.name}`,
        location: `${place.name}（示例地点）`,
        takenAt,
        lat: place.lat,
        lng: place.lng,
        source: 'demo',
      });
    }
  }

  return photos.sort(
    (left, right) =>
      Date.parse(left.takenAt) - Date.parse(right.takenAt) || left.id.localeCompare(right.id),
  );
}

export const demoPhotos: Photo[] = createDemoPhotos();
