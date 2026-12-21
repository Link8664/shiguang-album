import type { TrailWeatherKind } from './TrailMapContext';
import { memoryVariation } from './randomMemories.ts';

export type MemoryPoem = {
  id: string;
  title: string;
  author: string;
  era: string;
  form?: 'ci';
  lines: readonly string[];
  preface?: string;
  seasons?: string;
  weather?: readonly TrailWeatherKind[];
  cities?: readonly string[];
};

const originalPoems: readonly Omit<MemoryPoem, 'id'>[] = [
  { title: '春晓', author: '孟浩然', era: '唐', seasons: '春',
    lines: ['春眠不觉晓，处处闻啼鸟。', '夜来风雨声，花落知多少。'] },
  { title: '绝句二首 · 其一', author: '杜甫', era: '唐', seasons: '春', weather: ['sun'],
    lines: ['迟日江山丽，春风花草香。', '泥融飞燕子，沙暖睡鸳鸯。'] },
  { title: '春夜喜雨', author: '杜甫', era: '唐', seasons: '春', weather: ['rain', 'storm'],
    lines: ['好雨知时节，当春乃发生。', '随风潜入夜，润物细无声。', '野径云俱黑，江船火独明。', '晓看红湿处，花重锦官城。'] },
  { title: '江南春', author: '杜牧', era: '唐', seasons: '春', weather: ['fog', 'rain'],
    lines: ['千里莺啼绿映红，水村山郭酒旗风。', '南朝四百八十寺，多少楼台烟雨中。'] },
  { title: '小池', author: '杨万里', era: '宋', seasons: '夏', weather: ['sun'],
    lines: ['泉眼无声惜细流，树阴照水爱晴柔。', '小荷才露尖尖角，早有蜻蜓立上头。'] },
  { title: '夏日南亭怀辛大', author: '孟浩然', era: '唐', seasons: '夏',
    lines: ['山光忽西落，池月渐东上。', '散发乘夕凉，开轩卧闲敞。', '荷风送香气，竹露滴清响。', '欲取鸣琴弹，恨无知音赏。', '感此怀故人，中宵劳梦想。'] },
  { title: '如梦令 · 常记溪亭日暮', author: '李清照', era: '宋', form: 'ci', seasons: '夏',
    lines: ['常记溪亭日暮，沉醉不知归路。', '兴尽晚回舟，误入藕花深处。', '争渡，争渡，惊起一滩鸥鹭。'] },
  { title: '约客', author: '赵师秀', era: '宋', seasons: '夏', weather: ['rain', 'storm'],
    lines: ['黄梅时节家家雨，青草池塘处处蛙。', '有约不来过夜半，闲敲棋子落灯花。'] },
  { title: '山居秋暝', author: '王维', era: '唐', seasons: '秋', weather: ['rain', 'fog'],
    lines: ['空山新雨后，天气晚来秋。', '明月松间照，清泉石上流。', '竹喧归浣女，莲动下渔舟。', '随意春芳歇，王孙自可留。'] },
  { title: '秋词 · 其一', author: '刘禹锡', era: '唐', seasons: '秋', weather: ['sun'],
    lines: ['自古逢秋悲寂寥，我言秋日胜春朝。', '晴空一鹤排云上，便引诗情到碧霄。'] },
  { title: '山行', author: '杜牧', era: '唐', seasons: '秋',
    lines: ['远上寒山石径斜，白云生处有人家。', '停车坐爱枫林晚，霜叶红于二月花。'] },
  { title: '夜雨寄北', author: '李商隐', era: '唐', seasons: '秋', weather: ['rain', 'storm'],
    lines: ['君问归期未有期，巴山夜雨涨秋池。', '何当共剪西窗烛，却话巴山夜雨时。'] },
  { title: '定风波 · 莫听穿林打叶声', author: '苏轼', era: '宋', form: 'ci', seasons: '春', weather: ['rain', 'storm'],
    preface: '三月七日，沙湖道中遇雨。雨具先去，同行皆狼狈，余独不觉。已而遂晴，故作此。',
    lines: ['莫听穿林打叶声，何妨吟啸且徐行。', '竹杖芒鞋轻胜马，谁怕？一蓑烟雨任平生。', '料峭春风吹酒醒，微冷，山头斜照却相迎。', '回首向来萧瑟处，归去，也无风雨也无晴。'] },
  { title: '江雪', author: '柳宗元', era: '唐', seasons: '冬', weather: ['snow'],
    lines: ['千山鸟飞绝，万径人踪灭。', '孤舟蓑笠翁，独钓寒江雪。'] },
  { title: '梅花', author: '王安石', era: '宋', seasons: '冬',
    lines: ['墙角数枝梅，凌寒独自开。', '遥知不是雪，为有暗香来。'] },
  { title: '问刘十九', author: '白居易', era: '唐', seasons: '冬', weather: ['snow'],
    lines: ['绿蚁新醅酒，红泥小火炉。', '晚来天欲雪，能饮一杯无？'] },
  { title: '鹿柴', author: '王维', era: '唐',
    lines: ['空山不见人，但闻人语响。', '返景入深林，复照青苔上。'] },
  { title: '寻隐者不遇', author: '贾岛', era: '唐', weather: ['cloud', 'fog'],
    lines: ['松下问童子，言师采药去。', '只在此山中，云深不知处。'] },
  { title: '饮湖上初晴后雨二首 · 其二', author: '苏轼', era: '宋', cities: ['杭州'], weather: ['sun', 'rain', 'fog'],
    lines: ['水光潋滟晴方好，山色空蒙雨亦奇。', '欲把西湖比西子，淡妆浓抹总相宜。'] },
  { title: '钱塘湖春行', author: '白居易', era: '唐', cities: ['杭州'], seasons: '春',
    lines: ['孤山寺北贾亭西，水面初平云脚低。', '几处早莺争暖树，谁家新燕啄春泥。', '乱花渐欲迷人眼，浅草才能没马蹄。', '最爱湖东行不足，绿杨阴里白沙堤。'] },
  { title: '晓出净慈寺送林子方二首 · 其二', author: '杨万里', era: '宋', cities: ['杭州'], seasons: '夏',
    lines: ['毕竟西湖六月中，风光不与四时同。', '接天莲叶无穷碧，映日荷花别样红。'] },
  { title: '枫桥夜泊', author: '张继', era: '唐', cities: ['苏州'],
    lines: ['月落乌啼霜满天，江枫渔火对愁眠。', '姑苏城外寒山寺，夜半钟声到客船。'] },
  { title: '乌衣巷', author: '刘禹锡', era: '唐', cities: ['南京'],
    lines: ['朱雀桥边野草花，乌衣巷口夕阳斜。', '旧时王谢堂前燕，飞入寻常百姓家。'] },
  { title: '登金陵凤凰台', author: '李白', era: '唐', cities: ['南京'],
    lines: ['凤凰台上凤凰游，凤去台空江自流。', '吴宫花草埋幽径，晋代衣冠成古丘。', '三山半落青天外，二水中分白鹭洲。', '总为浮云能蔽日，长安不见使人愁。'] },
  { title: '黄鹤楼', author: '崔颢', era: '唐', cities: ['武汉'],
    lines: ['昔人已乘黄鹤去，此地空余黄鹤楼。', '黄鹤一去不复返，白云千载空悠悠。', '晴川历历汉阳树，芳草萋萋鹦鹉洲。', '日暮乡关何处是？烟波江上使人愁。'] },
];

export const originalMemoryPoems: readonly MemoryPoem[] = originalPoems.map(poem => ({
  ...poem, id: 'verified-' + memoryVariation(poem.author + poem.lines.join('')).toString(36),
}));
const unthemedPoem = originalMemoryPoems.find(poem => !poem.cities && !poem.weather && !poem.seasons) ?? originalMemoryPoems[0];

export type RecentMemoryPoem = Pick<MemoryPoem, 'id' | 'author'>;
const recentsKey = 'shiguang-recent-memory-poems-v1';
const recentLimit = 384;
let recentPoems: RecentMemoryPoem[] | undefined;

export function recentMemoryPoems(): readonly RecentMemoryPoem[] {
  if (recentPoems) return recentPoems;
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(recentsKey) ?? '[]');
    recentPoems = Array.isArray(saved) ? saved.filter((item): item is RecentMemoryPoem =>
      typeof item?.id === 'string' && typeof item?.author === 'string').slice(-recentLimit) : [];
  } catch {
    recentPoems = [];
  }
  return recentPoems;
}

export function recordMemoryPoem({ id, author }: MemoryPoem) {
  const previous = recentMemoryPoems();
  if (previous.at(-1)?.id === id) return;
  recentPoems = [...previous.filter(poem => poem.id !== id).slice(1 - recentLimit), { id, author }];
  try { localStorage.setItem(recentsKey, JSON.stringify(recentPoems)); }
  catch { /* Keep the reading history in memory if storage is unavailable. */ }
}

export function memoryPoem({ date, city, season, weather, seed }: {
  date: string; city?: string; season?: string; weather?: TrailWeatherKind; seed: number;
}, catalog: readonly MemoryPoem[] = originalMemoryPoems, recent: readonly RecentMemoryPoem[] = []) {
  const place = city?.replace(/市$/, '');
  const daySeed = memoryVariation(date, seed);
  const preferCi = daySeed % 4 !== 0;
  const seen = new Map(recent.map(({ id }, index) => [id, index]));
  const lastAuthors = new Set(recent.slice(-4).map(poem => poem.author));
  let best: MemoryPoem | undefined;
  let bestRecency = Infinity;
  let bestScore = -Infinity;
  for (const poem of catalog) {
    const local = Boolean(place && poem.cities?.includes(place));
    if (poem.cities && !local) continue;
    if (season && poem.seasons && !poem.seasons.includes(season)) continue;
    if (poem.weather && (!weather || !poem.weather.includes(weather))) continue;
    // Prefer any fresh, relevant work before falling back to the oldest read.
    const recency = seen.get(poem.id) ?? -1;
    if (recency > bestRecency) continue;
    const seasonal = Boolean(season && poem.seasons?.includes(season));
    const theme = (local ? 8 : 0) + (seasonal ? 2 : 0) + (poem.weather ? 3 : 0);
    const genre = (poem.form === 'ci') === preferCi ? 2.5 : 0;
    const variety = lastAuthors.has(poem.author) ? 0 : 2;
    const shuffle = memoryVariation(poem.id, daySeed) / 0x1_0000_0000 * 6;
    const score = theme + genre + variety + shuffle;
    if (recency < bestRecency || score > bestScore) {
      best = poem;
      bestRecency = recency;
      bestScore = score;
    }
  }
  return best ?? unthemedPoem;
}
