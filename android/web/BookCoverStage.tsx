import { useContext, useState } from 'react';
import {
  ChevronLeft, ChevronRight, GalleryVerticalEnd, Images, Map, Play, Route, Settings, Shuffle,
} from 'lucide-react';
import type { Photo } from '../../src/data';
import { formatPhotoDate } from '../../src/lib/photos';
import type { MemoryCoverDetails } from './MemoryCover';
import { formalMemoryCity } from './memoryCityNames';
import type { MemoryPoem } from './memoryPoetry';
import { captureDay } from './photoDay';
import { formatVideoDuration, sizedPreviewUrl } from './library';
import PrivacyCoverArtwork, { PrivacyCoverContext } from './PrivacyCoverArtwork';
import { useStageSwipe, type CustomThemeStageProps } from './TimeMachineThemes';
import { translate, useLocale } from './i18n';
import { tx } from './i18nExtra';

/** Pure lightweight SVG woodcut illustration inspired by 1928 Tao Yuanqing book covers. */
export function BookYearbookPlate({ className = '' }: { className?: string }) {
  return (
    <svg
      className={`book-yearbook-plate ${className}`.trim()}
      viewBox="0 0 360 220"
      role="img"
      aria-hidden="true"
      preserveAspectRatio="xMidYMid slice"
    >
      <rect width="360" height="220" fill="var(--book-paper, #f7f4eb)" />
      {/* Amber rising sun */}
      <circle cx="192" cy="108" r="64" fill="var(--book-amber, #e5a238)" />
      {/* Distant flying swallows */}
      <g fill="none" stroke="var(--book-ink, #25231f)" strokeWidth="2.1" strokeLinecap="round">
        <path d="M274 44c5-4 10-4 15 0 4-4 9-4 14 0" />
        <path d="M294 64c4-3 8-3 12 0 4-3 7-3 11 0" />
        <path d="M262 74c3.5-2.5 7-2.5 10.5 0 3.5-2.5 6.5-2.5 10 0" />
      </g>
      {/* Sparse ink branches on upper left */}
      <g fill="none" stroke="var(--book-ink, #25231f)" strokeWidth="2.2" strokeLinecap="round">
        <path d="M-4 32 C34 46, 68 58, 114 48" />
        <path d="M36 45 C52 28, 72 18, 96 16" />
        <path d="M62 52 C74 66, 82 74, 96 78" />
      </g>
      <g fill="var(--book-ink, #25231f)">
        <ellipse cx="48" cy="30" rx="5.5" ry="2.4" transform="rotate(-24 48 30)" />
        <ellipse cx="76" cy="22" rx="5" ry="2.2" transform="rotate(-14 76 22)" />
        <ellipse cx="102" cy="49" rx="5.2" ry="2.3" transform="rotate(10 102 49)" />
        <ellipse cx="80" cy="68" rx="4.8" ry="2.2" transform="rotate(26 80 68)" />
      </g>
      {/* Indigo mountain range */}
      <path
        d="M0 156 L58 108 L108 134 L154 96 L204 134 L256 102 L318 130 L360 112 L360 176 L0 176 Z"
        fill="var(--book-indigo, #425e69)"
      />
      {/* Woodcut white snow ridges */}
      <path
        d="M58 108 L74 122 L62 121 L52 128 Z M154 96 L172 114 L159 112 L147 121 Z M256 102 L276 120 L262 117 L249 125 Z"
        fill="var(--book-paper, #f7f4eb)"
        opacity="0.72"
      />
      {/* Sage moss foothills */}
      <path
        d="M0 156 Q86 138 164 156 Q254 172 360 150 L360 220 L0 220 Z"
        fill="var(--book-moss, #697b60)"
      />
      <path
        d="M0 172 Q96 158 182 174 Q270 188 360 168 L360 220 L0 220 Z"
        fill="var(--book-paper, #f7f4eb)"
        opacity="0.22"
      />
      {/* Winding cinnabar red journey trail */}
      <path
        d="M174 148 C196 152, 206 160, 178 168 C144 177, 134 190, 170 200 C206 209, 214 215, 224 222 L152 222 C136 206, 114 194, 142 178 C164 166, 182 158, 166 150 Z"
        fill="var(--book-cinnabar, #ac392d)"
      />
      {/* Foreground ink reeds */}
      <g fill="none" stroke="var(--book-ink, #25231f)" strokeWidth="2.1" strokeLinecap="round">
        <path d="M22 220 C26 192, 34 174, 48 158" />
        <path d="M36 220 C42 198, 52 184, 68 176" />
        <path d="M330 220 C326 196, 318 180, 304 166" />
        <path d="M342 220 C340 202, 334 188, 326 178" />
      </g>
    </svg>
  );
}

function bookSealGlyph(photo?: Photo, details?: MemoryCoverDetails): string {
  if (details?.city) {
    const clean = formalMemoryCity(details.city).replace(/[市省区县盟州]$/, '');
    if (clean.length >= 2) return clean.slice(0, 2);
    if (clean.length === 1) return `${clean}游`;
  }
  if (details?.season) return `${details.season}卷`;
  const day = photo ? captureDay(photo) : undefined;
  if (day) {
    const m = Number(day.slice(5, 7));
    const names = ['腊', '岁', '春', '暮', '初', '夏', '暑', '秋', '白', '霜', '寒', '冬'];
    return `${names[m - 1] ?? '拾'}光`;
  }
  return '拾光';
}

export function BookCoverStage({
  photo,
  photos,
  index,
  details,
  poem,
  emptyLabel,
  onMove,
  onShuffle,
  onOpenPhoto,
  onOpenWall,
  onOpenMap,
  onOpenTrail,
  onSwitchToFeed,
  onSettings,
  onHaptic,
}: CustomThemeStageProps & {
  poem?: MemoryPoem;
  onSwitchToFeed?: () => void;
}) {
  const { locale } = useLocale();
  const privacyCover = useContext(PrivacyCoverContext);
  const [videoFailed, setVideoFailed] = useState('');
  const [activeNav, setActiveNav] = useState('');

  const { dragX, handlers } = useStageSwipe({
    enabled: photos.length > 1,
    onPrev: () => { onHaptic?.('card-swipe'); onMove(-1); },
    onNext: () => { onHaptic?.('card-swipe'); onMove(1); },
  });

  const isVideo = Boolean(!privacyCover && photo?.mediaType === 'video' && photo.videoSrc && videoFailed !== photo.videoSrc);
  const previewSrc = photo
    ? (photo.source === 'local' ? sizedPreviewUrl(photo.src, 1152) : photo.src) || photo.thumbnail
    : '';
  const cityLabel = details?.city ? formalMemoryCity(details.city) : '';
  const dayRaw = photo ? captureDay(photo) : undefined;
  const dateCompact = dayRaw ? dayRaw.replaceAll('-', '.') : tx(locale, 'home.datePending');
  const headline = cityLabel || (photo && dayRaw ? formatPhotoDate(photo) : tx(locale, 'app.name'));
  const sealText = bookSealGlyph(photo, details);
  const metaPieces = [
    cityLabel ? dateCompact : '',
    details?.season ? `${details.season}` : '',
    details?.weather?.label ?? '',
    details?.weather?.temperature ?? '',
  ].filter(Boolean);
  const poemLine = poem?.lines?.filter(Boolean).slice(0, 2).join('，') ?? '';

  return (
    <div className="book-stage" aria-label={translate(locale, 'skin.book')}>
      {/* Top Lu Xun Plaque Header */}
      <header className="book-stage__header">
        <div className="book-stage__brand">
          <span className="book-plaque">{tx(locale, 'app.name')}</span>
          <span className="book-stage__issue">
            {dayRaw ? dayRaw.slice(0, 4) : 'FOLIO'}
            {photos.length > 0 && <em>{index + 1}/{photos.length}</em>}
          </span>
        </div>
        <div className="book-stage__header-tools">
          {onSwitchToFeed && (
            <button
              type="button"
              className="book-stage__icon-btn"
              aria-label={tx(locale, 'feed.modeStream')}
              title={tx(locale, 'feed.modeStream')}
              onClick={() => { onHaptic?.('card-swipe'); onSwitchToFeed(); }}
            >
              <GalleryVerticalEnd size={19} strokeWidth={1.75} />
            </button>
          )}
          <button
            type="button"
            className="book-stage__icon-btn"
            aria-label={tx(locale, 'chooser.openSettings')}
            onClick={onSettings}
          >
            <Settings size={19} strokeWidth={1.75} />
          </button>
        </div>
      </header>

      {/* Main Editorial Folio Plate */}
      <main className="book-stage__main" {...handlers}>
        {photo ? (
          <article
            className="book-stage__sheet"
            style={dragX ? { transform: `translate3d(${dragX * 0.42}px, 0, 0)` } : undefined}
          >
            <div className="book-stage__frame-wrap">
              <button
                type="button"
                className="book-stage__frame"
                onClick={() => onOpenPhoto(photo)}
                aria-label={headline}
              >
                {privacyCover ? (
                  <PrivacyCoverArtwork cover={privacyCover} />
                ) : isVideo ? (
                  <video
                    key={photo.videoSrc}
                    src={photo.videoSrc}
                    poster={previewSrc}
                    muted
                    loop
                    autoPlay
                    playsInline
                    preload="metadata"
                    onError={() => setVideoFailed(photo.videoSrc ?? '')}
                  />
                ) : (
                  <img
                    key={photo.id}
                    src={previewSrc}
                    alt={photo.title}
                    decoding="async"
                    draggable={false}
                  />
                )}
                {!privacyCover && photo.mediaType === 'video' && (
                  <span className="book-stage__video-tag" aria-hidden="true">
                    <Play size={10} fill="currentColor" strokeWidth={0} />
                    {photo.durationMs ? <span>{formatVideoDuration(photo.durationMs)}</span> : null}
                  </span>
                )}
              </button>

              {/* Cinnabar Red Stamp Seal */}
              <span className="book-seal book-stage__seal" aria-hidden="true">
                {sealText}
              </span>
            </div>

            {/* Editorial Title + Hairline Caption */}
            <div className="book-stage__caption">
              <div className="book-stage__title-row">
                <h2 className="book-stage__title">{headline}</h2>
                {photos.length > 1 && (
                  <div className="book-stage__pager">
                    <button
                      type="button"
                      aria-label="上一张"
                      onClick={() => { onHaptic?.('card-swipe'); onMove(-1); }}
                    >
                      <ChevronLeft size={17} strokeWidth={1.8} />
                    </button>
                    <button
                      type="button"
                      aria-label="下一张"
                      onClick={() => { onHaptic?.('card-swipe'); onMove(1); }}
                    >
                      <ChevronRight size={17} strokeWidth={1.8} />
                    </button>
                  </div>
                )}
              </div>

              <p className="book-stage__meta">
                {metaPieces.length > 0 ? metaPieces.join(' · ') : dateCompact}
              </p>

              {poemLine && (
                <p className="book-stage__verse">“{poemLine}”</p>
              )}
            </div>
          </article>
        ) : (
          <div className="book-stage__empty" role="status">
            <BookYearbookPlate className="book-stage__empty-art" />
            <p>{emptyLabel}</p>
          </div>
        )}
      </main>

      {/* Hairline Book Footer Bar */}
      <footer className="book-stage__footer" aria-label={tx(locale, 'app.name')}>
        <button
          type="button"
          data-active={activeNav === 'map' || undefined}
          onClick={() => { setActiveNav('map'); onOpenMap(photo); }}
        >
          <Map size={19} strokeWidth={1.7} />
          <span>{tx(locale, 'home.map')}</span>
        </button>
        {onOpenTrail && photo && (
          <button
            type="button"
            data-active={activeNav === 'trail' || undefined}
            onClick={() => { setActiveNav('trail'); onOpenTrail(photo); }}
          >
            <Route size={19} strokeWidth={1.7} />
            <span>{tx(locale, 'home.trail')}</span>
          </button>
        )}
        <button
          type="button"
          data-active={activeNav === 'wall' || undefined}
          onClick={() => { setActiveNav('wall'); onHaptic?.('pinch-open'); onOpenWall(); }}
        >
          <Images size={19} strokeWidth={1.7} />
          <span>{tx(locale, 'home.wall')}</span>
        </button>
        {photos.length > 1 && (
          <button
            type="button"
            data-active={activeNav === 'shuffle' || undefined}
            onClick={() => { setActiveNav('shuffle'); onHaptic?.('card-refresh'); onShuffle(); }}
          >
            <Shuffle size={19} strokeWidth={1.7} />
            <span>{tx(locale, 'home.shuffle')}</span>
          </button>
        )}
      </footer>
    </div>
  );
}
