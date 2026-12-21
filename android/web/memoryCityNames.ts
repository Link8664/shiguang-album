import { memoryVariation } from './randomMemories.ts';

// Literary names are used only for presentation. The album keeps its
// geographic city ID and current name. References are in docs/memory-sources.md.
const cities: Record<string, { official: string; nicknames: readonly (readonly [string, number])[] }> = {
  上海: { official: '上海市', nicknames: [['申城', 16], ['沪上', 4]] },
  北京: { official: '北京市', nicknames: [['燕京', 24]] },
  广州: { official: '广州市', nicknames: [['羊城', 16], ['花城', 10]] },
  杭州: { official: '杭州市', nicknames: [['钱塘', 18], ['武林', 8]] },
  南京: { official: '南京市', nicknames: [['金陵', 26]] },
  苏州: { official: '苏州市', nicknames: [['姑苏', 26]] },
  无锡: { official: '无锡市', nicknames: [['梁溪', 22]] },
  合肥: { official: '合肥市', nicknames: [['庐州', 22]] },
  安庆: { official: '安庆市', nicknames: [['宜城', 22]] },
  西安: { official: '西安市', nicknames: [['长安', 26]] },
  成都: { official: '成都市', nicknames: [['蓉城', 16], ['锦官城', 10]] },
  武汉: { official: '武汉市', nicknames: [['江城', 24]] },
  重庆: { official: '重庆市', nicknames: [['山城', 25]] },
  厦门: { official: '厦门市', nicknames: [['鹭岛', 25]] },
  济南: { official: '济南市', nicknames: [['泉城', 24]] },
};

export function formalMemoryCity(city: string) {
  return cities[city.replace(/市$/, '')]?.official ?? city;
}

export function memoryCityTitle(city: string, coverId: string) {
  const place = cities[city.replace(/市$/, '')];
  if (!place) return city;
  let pick = memoryVariation(`${place.official}:${coverId}`) % 100;
  for (const [name, weight] of place.nicknames) {
    if (pick < weight) return name;
    pick -= weight;
  }
  return place.official;
}
