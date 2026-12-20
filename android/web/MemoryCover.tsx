import { useEffect, useRef } from 'react';
import type { Photo } from '../../src/data';
import PhotoMemoryArtwork from './PhotoMemoryArtwork';
import { captureDay } from './photoDay';
import { memoryVariation, type MemoryGroup } from './randomMemories';
import type { WeatherDisplay } from './weatherDisplay';

export type MemoryCoverDetails = { city?: string; season?: string; weather?: WeatherDisplay };

const cityNames: Record<string, string> = {
  上海: '沪上', 北京: '燕京', 广州: '羊城', 杭州: '钱塘', 南京: '金陵', 苏州: '姑苏',
  西安: '长安', 成都: '锦官', 武汉: '江城', 重庆: '山城', 厦门: '鹭岛', 济南: '泉城',
};

// Small original illustrations of the Oriental Pearl, the Hall of Prayer,
// Leifeng Pagoda, and Canton Tower. These sit within the type and still leave
// room to see the actual photograph.
const landmarks: Record<string, string> = {
  上海: 'M12 112H108 M44 112 51 83 M72 112 64 83 M54 59V37 M61 59V37 M57.5 28V8 M48 75a10 10 0 1 0 20 0a10 10 0 1 0 -20 0 M52 33a5 5 0 1 0 10 0a5 5 0 1 0 -10 0 M25 112V94H32V88H37V112 M78 112V71L90 64V112 M94 112V89H102V112',
  北京: 'M10 108H110 M18 108V98H102V108 M26 98V87H94V98 M34 87V77H86V87 M40 77V62 M80 77V62 M28 63Q50 55 60 42Q70 55 92 63Z M44 57V46 M76 57V46 M36 46Q51 40 60 29Q69 40 84 46Z M44 32Q54 26 60 16Q66 26 76 32Z M60 16V10 M53 87V71H67V87',
  杭州: 'M10 112H110 M29 112V101H91V112 M23 101Q46 96 60 89Q74 96 97 101Z M37 94V81 M83 94V81 M26 81Q48 76 60 70Q72 76 94 81Z M40 75V62 M80 75V62 M32 62Q50 57 60 51Q70 57 88 62Z M43 57V44 M77 57V44 M36 44Q53 39 60 32Q67 39 84 44Z M46 39V28 M74 39V28 M41 28Q55 22 60 16Q65 22 79 28Z M60 16V9',
  广州: 'M12 112H108 M39 112C61 76 53 44 51 30H69C67 44 61 76 81 112Z M46 99 72 94 M50 90 68 85 M53 80 65 76 M54 70 64 65 M54 60 65 56 M54 50 66 46 M53 40 67 36 M60 30V8 M18 112V103H31V112 M88 112V99H100V112',
};

function Landmark({ city }: { city: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const context = canvas.current?.getContext('2d');
    if (!context) return;
    context.clearRect(0, 0, 240, 240);
    context.setTransform(2, 0, 0, 2, 0, 0);
    context.strokeStyle = '#fff0d5';
    context.lineWidth = 1.1;
    context.lineCap = 'round';
    context.lineJoin = 'round';
    context.stroke(new Path2D(landmarks[city]));
    context.resetTransform();
  }, [city]);
  return <canvas ref={canvas} width={240} height={240} className="memory-cover__landmark"/>;
}

export function memoryGroupTitle(group: MemoryGroup) {
  return group.kind === 'day' ? group.title.replaceAll('-', '.') : group.title;
}

function cityKey(city: string) {
  return city.replace(/市$/, '');
}

const seasonTone: Record<string, string> = { 春: 'spring', 夏: 'summer', 秋: 'autumn', 冬: 'winter' };
const weatherTone: Record<string, string> = { sun: 'warm', cloud: 'mist', rain: 'rain', snow: 'snow', storm: 'rain', fog: 'mist' };
const dayLayouts = ['calendar', 'frame', 'cinema', 'editorial'] as const;
const cityLayouts = ['ink', 'frame', 'cinema', 'editorial'] as const;
const provinceLayouts = ['diptych', 'editorial', 'frame'] as const;

export default function MemoryCover({ photo, group, companion, details, showPlace, previewEdge, eager, featured }: {
  photo: Photo;
  group?: MemoryGroup;
  companion?: Photo;
  details: MemoryCoverDetails;
  showPlace: boolean;
  previewEdge?: number;
  eager?: boolean;
  featured?: boolean;
}) {
  const date = captureDay(photo);
  const city = details.city ? cityKey(details.city) : '';
  const location = group?.kind === 'city' && showPlace ? cityKey(group.title) : city;
  const alias = cityNames[location] ?? location;
  const hash = memoryVariation(group?.id ?? photo.id);
  const styles = group?.kind === 'region' ? provinceLayouts : group?.kind === 'city' || (!group && location) ? cityLayouts : dayLayouts;
  const variant = (styles[hash % styles.length] === 'diptych' && !companion) ? 'editorial' : styles[hash % styles.length];
  const makeDiptych = companion && (variant === 'diptych' || (variant === 'editorial' && hash % 3 === 1));
  const title = group && group.kind !== 'day' ? (group.kind === 'city' && showPlace ? alias : group.title)
    : (variant === 'ink' || variant === 'editorial') && alias && !group ? alias
    : date && variant === 'cinema' && !group ? photo.takenAt.slice(11, 16)
    : date ? date.slice(5).replace('-', ' / ') : city;
  const vertical = variant === 'ink' && /^[\p{Script=Han}]{2,5}$/u.test(title);
  const weather = details.weather;
  const tone = weatherTone[weather?.kind ?? ''] ?? seasonTone[details.season ?? ''] ?? ['neutral', 'mist', 'warm'][hash % 3];
  const weatherLine = [details.season && `${details.season}日`, weather?.label].filter(Boolean).join(' · ');
  const placeLine = [date && (group?.kind === 'day' || !group ? date.slice(0, 4) : date.replaceAll('-', '.')),
    city && city !== title ? city : undefined].filter(Boolean).join(' · ');
  return <span className="memory-cover" data-layout={variant} data-tone={tone}
    data-vertical-title={vertical || undefined} data-diptych={Boolean(makeDiptych) || undefined} aria-hidden="true">
    <PhotoMemoryArtwork photo={photo} previewEdge={previewEdge} eager={eager} foreground={featured}/>
    {makeDiptych && <span className="memory-cover__companion"><PhotoMemoryArtwork photo={companion}/></span>}
    <span className="memory-cover__light"/>
    {showPlace && location && landmarks[location] && variant !== 'editorial' && <Landmark city={location}/>}
    {(title || weatherLine || group) && <span className="memory-cover__type">
      {placeLine && <span className="memory-cover__place">{placeLine}</span>}
      {title && (variant === 'calendar' && date ? <span className="memory-cover__title memory-cover__numbers">
        <span>{date.slice(5, 7)}</span><span>{date.slice(8, 10)}</span>
      </span> : <span className="memory-cover__title">{title}</span>)}
      {(weatherLine || weather?.temperature || group) && <span className="memory-cover__notes">
        {weatherLine && <span>{weatherLine}</span>}
        {weather?.temperature && <span className="memory-cover__temperature">{weather.temperature}</span>}
        {group && <span className="memory-cover__count">{group.photos.length.toLocaleString()} 张</span>}
      </span>}
    </span>}
  </span>;
}
