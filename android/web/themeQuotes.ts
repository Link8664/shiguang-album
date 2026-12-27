import type { Photo } from '../../src/data';
import { captureDay } from './photoDay';
import { memoryVariation } from './randomMemories';
import type { Skin } from './skin';

export type ThemeQuote = {
  id: string;
  skin: Exclude<Skin, 'warm' | 'glass' | 'vintage'>;
  title: string;
  speaker: string;
  source: string;
  lines: readonly string[];
  watermark: readonly string[];
  badge: string;
  weatherTags?: readonly string[];
};

const POLAROID_QUOTES: readonly Omit<ThemeQuote, 'id' | 'skin'>[] = [
  {
    title: '决定性瞬间',
    speaker: '亨利·卡蒂埃-布列松',
    source: 'DARKROOM NOTE · SX-70',
    badge: 'SX-70 · ISO 640 · f/8',
    lines: ['摄影是在同一秒内，把头脑、眼睛和心灵放在同一条准线上。', '快门落下，时间便在相纸上慢慢显影。'],
    watermark: ['DECISIVE MOMENT', 'ISO 640 · 1/125s', 'INSTANT FILM'],
  },
  {
    title: '光影的化石',
    speaker: '苏珊·桑塔格',
    source: 'ON PHOTOGRAPHY',
    badge: 'POLAROID 600 · FLASH',
    lines: ['每一张照片都是一枚时光的切片，证明我们曾如此真切地站在光里。'],
    watermark: ['SLICE OF TIME', 'SILVER HALIDE', 'POLAROID 600'],
  },
  {
    title: '与雨幕合影',
    speaker: '暗房显影手记',
    source: 'RAINY DAY FRAME',
    badge: 'SX-70 · 1/60s · WET',
    weatherTags: ['rain', 'storm', 'drizzle'],
    lines: ['雨天最适合按快门——路面的倒影会把整座城市变成双倍的温柔。'],
    watermark: ['RAIN REFLECTION', 'SHUTTER 1/60', 'DEVELOPING'],
  },
  {
    title: '白日留白',
    speaker: '森山大道',
    source: 'STREET FILM LOG',
    badge: 'SX-70 · ISO 160 · SUN',
    weatherTags: ['clear', 'sunny'],
    lines: ['阳光直落的时候不要犹豫，让高光与阴影自己讲完这一天的故事。'],
    watermark: ['SUNLIGHT FRAME', 'HIGH CONTRAST', 'STREET LOG'],
  },
  {
    title: '等待显影的 60 秒',
    speaker: '拍立得实验室',
    source: 'INSTANT ARCHIVE',
    badge: 'EJECT · DEVELOPING',
    lines: ['好的回忆像拍立得相纸，刚吐出来时一片朦胧，过一阵子越看越清晰。'],
    watermark: ['SHAKE GENTLY', 'INSTANT MEMORY', 'ARCHIVE PRINT'],
  },
  {
    title: '取景框之外',
    speaker: '安塞尔·亚当斯',
    source: 'ZONE SYSTEM NOTE',
    badge: 'f/11 · ZONE V',
    lines: ['我们不只是用相机拍照，我们带进取景框的，是读过的书、走过的路和爱过的人。'],
    watermark: ['ZONE SYSTEM', 'VIEWFINDER', 'LIGHT & SHADOW'],
  },
];

const GAMEBOY_QUOTES: readonly Omit<ThemeQuote, 'id' | 'skin'>[] = [
  {
    title: '记忆存档已读取',
    speaker: 'SHIGUANG DMG-01',
    source: 'SAVE SLOT #01',
    badge: 'LV.99 · SAVE OK',
    lines: ['翻开了旧日卡带存档……', '这一天的像素回忆依然闪闪发光！'],
    watermark: ['SAVE LOADED', 'DOT MATRIX', 'PRESS START'],
  },
  {
    title: '获得重要道具',
    speaker: '冒险日志',
    source: 'MEMORY DEX',
    badge: 'ITEM GET! ★',
    lines: ['获得了【无可替代的一瞬】！', '已收录进拾光图鉴，随时可回放足迹。'],
    watermark: ['ITEM GET ★', 'MEMORY DEX', 'EXP +100'],
  },
  {
    title: '冒险的真正意义',
    speaker: '镇上的老玩家',
    source: 'PALLET LOG · 8-BIT',
    badge: 'HP 100/100',
    lines: ['通关的奖励从来不是终点画面，', '而是你在地图上一步一步走出来的风景。'],
    watermark: ['ADVENTURE LOG', 'MAP QUEST', '8-BIT WORLD'],
  },
  {
    title: '雨天特别事件',
    speaker: '天气 NPC',
    source: 'WEATHER EVENT',
    badge: 'EVENT · RAIN',
    weatherTags: ['rain', 'storm', 'drizzle'],
    lines: ['天空下起了像素小雨！', '撑伞走过的格子，会在回忆里格外清脆。'],
    watermark: ['RAIN EVENT', 'PIXEL DROP', 'BGM: CHILL'],
  },
  {
    title: '晴空探索加成',
    speaker: '旅途向导',
    source: 'SUNNY STAGE',
    badge: 'BUFF · CLEAR',
    weatherTags: ['clear', 'sunny'],
    lines: ['今天是晴朗的好天气！', '视野 +100%，适合在地图上吃掉所有新坐标。'],
    watermark: ['CLEAR SKY', 'STAGE BONUS', 'SNAKE READY'],
  },
  {
    title: '永不掉电的电池',
    speaker: 'DMG-01 说明书',
    source: 'CARTRIDGE ROM',
    badge: 'BATTERY ● FULL',
    lines: ['就算四节五号电池用完，', '写进 ROM 里的这一刻也永远不会丢失。'],
    watermark: ['ROM ARCHIVE', '4x AA FULL', 'SHIGUANG 1989'],
  },
];

const NIXIE_QUOTES: readonly Omit<ThemeQuote, 'id' | 'skin'>[] = [
  {
    title: 'El Psy Kongroo',
    speaker: '凤凰院凶真',
    source: 'FUTURE GADGET LAB · NO.8',
    badge: 'WORLDLINE α → SG',
    lines: ['这一切都是命运石之门的选择。', '你在此刻回望的每一张照片，都是世界线收束的证明。'],
    watermark: ['EL PSY KONGROO', '1.048596%', 'STEINS GATE'],
  },
  {
    title: 'Reading Steiner',
    speaker: '世界线观测记录',
    source: 'DIVERGENCE LOG',
    badge: 'OBSERVER ACTIVE',
    lines: ['哪怕世界线不断偏移，只要记忆还留在你眼里，那一天就没有被改写。'],
    watermark: ['READING STEINER', 'ATTR-FIELD', 'MEMORY ANCHOR'],
  },
  {
    title: '无限的可能性',
    speaker: '冈部伦太郎',
    source: 'LAB MEM #001',
    badge: 'D-MAIL LOCKED',
    lines: ['没有人知道未来会变成什么样——正因如此，未来才像此刻的相遇一样充满无限可能。'],
    watermark: ['INFINITE FUTURE', 'LAB MEM 001', 'NIXIE TUBE'],
  },
  {
    title: '雨幕中的收束点',
    speaker: '牧濑红莉栖',
    source: 'LAB MEM #004',
    badge: 'ATTRACTOR · RAIN',
    weatherTags: ['rain', 'storm', 'drizzle'],
    lines: ['时间是不可逆的物理量，但人类很狡猾——我们发明了照片，把那场雨留在了身边。'],
    watermark: ['TIME PARADOX', 'LAB MEM 004', 'RAIN CONVERGE'],
  },
  {
    title: '辉光管温热如初',
    speaker: '未来道具研究所',
    source: 'NIXIE ARCHIVE',
    badge: 'TUBE TEMP 42°C',
    lines: ['玻璃管里的橙色灯丝一格格跳停，替你标出了这一秒在宇宙里的唯一编号。'],
    watermark: ['NIXIE FILAMENT', 'DIVERGENCE', '0.571024%'],
  },
  {
    title: '欺骗世界的方法',
    speaker: '来自未来的 D-Mail',
    source: 'OPERATION SKULD',
    badge: 'SKULD · VERIFIED',
    lines: ['不要改变既定的过去，只要在多年以后，依然记得当时按下快门的心情。'],
    watermark: ['OP. SKULD', 'PAST VERIFIED', '1.048596%'],
  },
];

const DELOREAN_QUOTES: readonly Omit<ThemeQuote, 'id' | 'skin'>[] = [
  {
    title: 'No Need For Roads',
    speaker: 'Dr. Emmett Brown',
    source: 'BACK TO THE FUTURE · 1985',
    badge: '88 MPH · FLUX ON',
    lines: ['“Roads? Where we’re going, we don’t need roads.”', '道路？我们要去的地方，不需要道路。'],
    watermark: ['88 MPH', 'NO ROADS NEEDED', 'DMC-12'],
  },
  {
    title: '1.21 Gigawatts!',
    speaker: '布朗博士',
    source: 'TIME CIRCUITS LOG',
    badge: '1.21 GW · CHARGED',
    lines: ['“Great Scott! 1.21 Gigawatts!”', '只需要一束光和 1.21 吉瓦的思念，就能立刻回到拍照那一天。'],
    watermark: ['1.21 GIGAWATTS', 'GREAT SCOTT', 'FLUX CAPACITOR'],
  },
  {
    title: 'Future Unwritten',
    speaker: 'Dr. Emmett Brown',
    source: 'BACK TO THE FUTURE III',
    badge: 'DESTINATION LOCKED',
    lines: ['“Your future hasn’t been written yet. Make it a good one!”', '未来尚未落笔，而过去已经闪闪发亮。'],
    watermark: ['FUTURE UNWRITTEN', 'TIME CIRCUIT', 'OUTATIME'],
  },
  {
    title: '钟楼雷雨夜',
    speaker: 'Hill Valley 1955',
    source: 'LIGHTNING HOOK',
    badge: '10:04 PM · STORM',
    weatherTags: ['rain', 'storm', 'drizzle'],
    lines: ['雨夜和闪电从不是坏天气——有时候，一场雷雨正好能送你穿越回最难忘的一晚。'],
    watermark: ['CLOCK TOWER', 'LIGHTNING 10:04', 'HILL VALLEY'],
  },
  {
    title: 'If You Put Your Mind To It',
    speaker: 'Marty McFly',
    source: 'OUTATIME · DMC-12',
    badge: 'PRESENT → PAST',
    lines: ['“If you put your mind to it, you can accomplish anything.”', '只要全心出发，每一段足迹都值得留作纪念。'],
    watermark: ['OUTATIME', 'TIME JUMP', '88.0 MPH'],
  },
  {
    title: '双道火焰胎印',
    speaker: '时间电路手册',
    source: 'FLUX ARCHIVE',
    badge: 'TIRE FIRE · READY',
    lines: ['加速到 88 英里时，留在地上的不只是两道火焰，还有你走过世界的坐标。'],
    watermark: ['BLAZING TRACKS', '88 MPH JUMP', 'TIME MACHINE'],
  },
];

const PORTAL_QUOTES: readonly Omit<ThemeQuote, 'id' | 'skin'>[] = [
  {
    title: 'Wubba Lubba Dub-Dub!',
    speaker: 'Rick Sanchez · C-137',
    source: 'INTERDIMENSIONAL LOG',
    badge: 'FLUID 98% · GREEN',
    lines: ['“Wubba Lubba Dub-Dub!”', '在无限平行宇宙里乱逛一圈，结果最棒的画面就在你自己的相册里。'],
    watermark: ['C-137', 'PORTAL OPEN', 'MULTIVERSE'],
  },
  {
    title: '科学更像艺术',
    speaker: 'Rick Sanchez',
    source: 'GARAGE LAB NOTE',
    badge: 'PORTAL GUN v2',
    lines: ['“Sometimes science is more art than science, Morty.”', '有时候按下快门这件事，比科学更像艺术。'],
    watermark: ['ART > SCIENCE', 'PORTAL FLUID', 'GARAGE LAB'],
  },
  {
    title: '唯一维度的这一秒',
    speaker: 'Morty Smith',
    source: 'CITADEL ARCHIVE',
    badge: 'UNIQUE TIMELINE',
    lines: ['在无穷多个平行宇宙里，只有此刻这个维度的你，刚好抬头拍下了这一帧。'],
    watermark: ['INFINITE EARTHS', 'DIMENSION LOG', 'RIFT LOCKED'],
  },
  {
    title: '跨维度奇遇雨',
    speaker: 'Portal Scanner',
    source: 'ANOMALY WEATHER',
    badge: 'ACID-FREE RAIN',
    weatherTags: ['rain', 'storm', 'drizzle'],
    lines: ['检测完毕：不是酸雨，只是一场很适合发呆和拍照的普通地球好雨。'],
    watermark: ['SCAN OK', 'EARTH RAIN', 'PORTAL SAFE'],
  },
  {
    title: '别光顾着赶路',
    speaker: 'Morty Smith',
    source: 'COUCH WISDOM',
    badge: 'CHILL DIMENSION',
    lines: ['“Nobody exists on purpose, nobody belongs anywhere — 来一起看看老照片吧。”'],
    watermark: ['COME WATCH', 'DIMENSION C-137', 'PORTAL RIFT'],
  },
  {
    title: '绿色虫洞出口',
    speaker: '传送门枪说明书',
    source: 'PORTAL MANUAL',
    badge: 'WARP COMPLETE',
    lines: ['别问传送液是什么配方的——你只需要知道，跳进去就能直达记忆现场。'],
    watermark: ['WARP COMPLETE', 'GREEN VORTEX', 'SHIGUANG RIFT'],
  },
];

const POOLS: Record<Exclude<Skin, 'warm' | 'glass' | 'book' | 'plaque' | 'atlas' | 'vintage'>, readonly Omit<ThemeQuote, 'id' | 'skin'>[]> = {
  polaroid: POLAROID_QUOTES,
  gameboy: GAMEBOY_QUOTES,
  nixie: NIXIE_QUOTES,
  delorean: DELOREAN_QUOTES,
  portal: PORTAL_QUOTES,
};

export function usesThemedQuote(skin?: Skin): skin is Exclude<Skin, 'warm' | 'glass' | 'book' | 'plaque' | 'atlas' | 'vintage'> {
  return skin === 'polaroid' || skin === 'gameboy' || skin === 'nixie' || skin === 'delorean' || skin === 'portal';
}

export function pickThemeQuote(
  skin: Skin | undefined,
  photo?: Photo,
  weatherKind?: string,
): ThemeQuote | undefined {
  if (!usesThemedQuote(skin)) return undefined;
  const pool = POOLS[skin];
  if (!pool.length) return undefined;
  const normalizedWeather = weatherKind?.toLowerCase();
  const matched = normalizedWeather
    ? pool.filter(item => item.weatherTags?.includes(normalizedWeather))
    : [];
  const candidates = matched.length > 0 ? matched : pool.filter(item => !item.weatherTags);
  const finalPool = candidates.length > 0 ? candidates : pool;
  const seed = photo ? `${skin}:${photo.id}:${captureDay(photo) ?? ''}` : skin;
  const idx = memoryVariation(seed) % finalPool.length;
  const chosen = finalPool[idx];
  return {
    ...chosen,
    id: `${skin}-${idx}`,
    skin,
  };
}

export function photoSceneCode(skin: Skin | undefined, photo?: Photo): string | undefined {
  if (!photo || !skin || skin === 'warm' || skin === 'glass') return undefined;
  const day = captureDay(photo);
  if (skin === 'book') {
    if (day) {
      const m = Number(day.slice(5, 7));
      const seasons = ['冬', '冬', '春', '春', '春', '夏', '夏', '夏', '秋', '秋', '秋', '冬'];
      return `${seasons[m - 1] ?? '拾'}卷 · ${day.slice(0, 4)}`;
    }
    return '朝花 · 拾光';
  }
  if (skin === 'plaque') {
    return day ? `木刻 · ${day.replace(/-/g, '.')}` : '呐喊 · 木刻';
  }
  if (skin === 'atlas') {
    if (photo.lat !== undefined && photo.lng !== undefined) {
      const ns = photo.lat >= 0 ? 'N' : 'S';
      const ew = photo.lng >= 0 ? 'E' : 'W';
      return `${ns}${Math.abs(photo.lat).toFixed(2)}° ${ew}${Math.abs(photo.lng).toFixed(2)}°`;
    }
    return day ? `舆图 · ${day.slice(0, 4)}` : '民国舆图 · 1:50K';
  }
  if (skin === 'nixie') {
    let seed = 1048596;
    const src = `${photo.id}:${day ?? ''}:${photo.lat ?? 0}:${photo.lng ?? 0}`;
    for (let i = 0; i < src.length; i++) seed = ((seed * 33) ^ src.charCodeAt(i)) >>> 0;
    return `${seed % 2 === 0 ? '1' : '0'}.${String(seed % 1000000).padStart(6, '0')}%`;
  }
  if (skin === 'portal') {
    if (day) {
      const parts = day.split('-');
      const letter = ['C', 'D', 'E', 'J', 'K', 'M', 'X'][(Number(parts[1] || 1) + Number(parts[2] || 0)) % 7];
      return `DIMENSION ${letter}-${(parts[0] || '2025').slice(-2)}${parts[1] || '01'}`;
    }
    return 'DIMENSION C-137';
  }
  if (skin === 'delorean') {
    const d = photo.takenAt ? new Date(photo.takenAt) : new Date();
    const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
    if (!Number.isNaN(d.getTime())) {
      return `DEST · ${months[d.getMonth()]} ${String(d.getDate()).padStart(2, '0')} ${d.getFullYear()}`;
    }
    return 'DEST · OCT 21 2015';
  }
  if (skin === 'polaroid') {
    return day ? `SX-70 · ${day.replace(/-/g, '.')}` : 'SX-70 · INSTANT';
  }
  if (skin === 'gameboy') {
    return day ? `SAVE ${day.slice(2).replace(/-/g, '')}` : 'DMG-01 · ROM';
  }
  if (skin === 'vintage') {
    return day ? `ARCHIVAL · ${day.replace(/-/g, '.')}` : 'ARCHIVAL FOLIO';
  }
  return undefined;
}
