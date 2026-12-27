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

import type { EditorialSkin } from './skin';

/** Pure lightweight SVG woodcut / cartography illustrations for book, plaque, and atlas themes. */
export function BookYearbookPlate({
  className = '',
  variant = 'book',
}: {
  className?: string;
  variant?: EditorialSkin;
}) {
  if (variant === 'plaque') {
    return (
      <svg
        className={`book-yearbook-plate book-yearbook-plate--plaque ${className}`.trim()}
        viewBox="0 0 360 220"
        role="img"
        aria-hidden="true"
        preserveAspectRatio="xMidYMid slice"
      >
        <rect width="360" height="220" fill="var(--book-ink, #111110)" />
        {/* Woodcut carved sun rays */}
        <g stroke="var(--book-paper, #f2efe9)" strokeWidth="2.4" strokeLinecap="square" opacity="0.22">
          <line x1="180" y1="92" x2="20" y2="12" />
          <line x1="180" y1="92" x2="90" y2="0" />
          <line x1="180" y1="92" x2="180" y2="0" />
          <line x1="180" y1="92" x2="270" y2="0" />
          <line x1="180" y1="92" x2="340" y2="12" />
          <line x1="180" y1="92" x2="0" y2="74" />
          <line x1="180" y1="92" x2="360" y2="74" />
        </g>
        {/* Stark carved disc & ridges */}
        <circle cx="180" cy="96" r="46" fill="var(--book-paper, #f2efe9)" />
        <path d="M0 162 L62 108 L112 142 L176 94 L232 140 L294 104 L360 144 L360 220 L0 220 Z" fill="var(--book-ink, #111110)" stroke="var(--book-paper, #f2efe9)" strokeWidth="3" />
        {/* Bold white woodblock hatch marks */}
        <g stroke="var(--book-paper, #f2efe9)" strokeWidth="2.2">
          <line x1="48" y1="138" x2="80" y2="138" />
          <line x1="158" y1="126" x2="198" y2="126" />
          <line x1="274" y1="132" x2="314" y2="132" />
          <line x1="0" y1="176" x2="360" y2="176" strokeWidth="3" />
          <line x1="0" y1="184" x2="360" y2="184" strokeWidth="1.2" />
        </g>
        {/* Cinnabar woodblock trail & chop */}
        <path d="M180 140 C196 152, 162 164, 180 184 C194 198, 206 208, 214 220 L152 220 C142 204, 134 188, 158 170 C172 158, 174 148, 174 140 Z" fill="var(--book-cinnabar, #b82925)" />
        <rect x="294" y="24" width="38" height="38" fill="var(--book-cinnabar, #b82925)" />
        <rect x="298" y="28" width="30" height="30" fill="none" stroke="var(--book-paper, #f2efe9)" strokeWidth="1.5" />
      </svg>
    );
  }

  if (variant === 'atlas') {
    return (
      <svg
        className={`book-yearbook-plate book-yearbook-plate--atlas ${className}`.trim()}
        viewBox="0 0 360 220"
        role="img"
        aria-hidden="true"
        preserveAspectRatio="xMidYMid slice"
      >
        <rect width="360" height="220" fill="var(--book-paper, #efece2)" />
        {/* Latitude / Longitude cartographic grid */}
        <g stroke="var(--book-ink, #1e313b)" strokeWidth="0.8" opacity="0.16">
          <line x1="0" y1="44" x2="360" y2="44" />
          <line x1="0" y1="88" x2="360" y2="88" />
          <line x1="0" y1="132" x2="360" y2="132" />
          <line x1="0" y1="176" x2="360" y2="176" />
          <line x1="60" y1="0" x2="60" y2="220" />
          <line x1="120" y1="0" x2="120" y2="220" />
          <line x1="180" y1="0" x2="180" y2="220" />
          <line x1="240" y1="0" x2="240" y2="220" />
          <line x1="300" y1="0" x2="300" y2="220" />
        </g>
        {/* Topographic moss contour patches */}
        <path d="M-10 30 Q74 14 134 54 Q170 80 120 118 Q58 144 -10 112 Z" fill="var(--book-moss, #5a7459)" opacity="0.22" />
        <path d="M232 96 Q296 72 370 108 L370 220 L226 220 Q204 156 232 96 Z" fill="var(--book-moss, #5a7459)" opacity="0.24" />
        {/* Slate-blue meandering river */}
        <path
          d="M-10 174 C56 150, 96 108, 162 114 C224 120, 246 66, 370 46"
          fill="none"
          stroke="var(--book-indigo, #4b7082)"
          strokeWidth="22"
          strokeLinecap="round"
          opacity="0.48"
        />
        <path
          d="M-10 174 C56 150, 96 108, 162 114 C224 120, 246 66, 370 46"
          fill="none"
          stroke="var(--book-paper, #efece2)"
          strokeWidth="2"
          strokeDasharray="6 6"
          opacity="0.7"
        />
        {/* Surveyed cinnabar journey route + waypoint rings */}
        <path
          d="M44 182 C92 146, 134 156, 178 104 C216 60, 266 90, 316 42"
          fill="none"
          stroke="var(--book-cinnabar, #b23a2e)"
          strokeWidth="3.2"
          strokeLinecap="round"
        />
        <g fill="var(--book-paper, #efece2)" stroke="var(--book-cinnabar, #b23a2e)" strokeWidth="2.4">
          <circle cx="44" cy="182" r="4.5" />
          <circle cx="178" cy="104" r="5" />
          <circle cx="316" cy="42" r="4.5" />
        </g>
        {/* Compass rose on upper-left */}
        <g transform="translate(54 50)" stroke="var(--book-ink, #1e313b)" fill="none" opacity="0.72">
          <circle r="18" strokeWidth="1.2" />
          <circle r="13" strokeWidth="0.7" strokeDasharray="2 2" />
          <path d="M0 -18 L3.5 -3.5 L18 0 L3.5 3.5 L0 18 L-3.5 3.5 L-18 0 L-3.5 -3.5 Z" fill="var(--book-ink, #1e313b)" strokeWidth="0.6" />
          <path d="M0 -18 L3.5 -3.5 L0 0 Z" fill="var(--book-cinnabar, #b23a2e)" stroke="none" />
        </g>
        {/* Outer surveyor neatline */}
        <rect x="8" y="8" width="344" height="204" fill="none" stroke="var(--book-ink, #1e313b)" strokeWidth="1.2" opacity="0.45" />
      </svg>
    );
  }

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

function bookSealGlyph(variant: EditorialSkin, photo?: Photo, details?: MemoryCoverDetails): string {
  if (details?.city) {
    const clean = formalMemoryCity(details.city).replace(/[市省区县盟州]$/, '');
    if (clean.length >= 2) return clean.slice(0, 2);
    if (clean.length === 1) return `${clean}${variant === 'atlas' ? '图' : '游'}`;
  }
  if (variant === 'plaque') return '木刻';
  if (variant === 'atlas') return '舆图';
  if (details?.season) return `${details.season}卷`;
  const day = photo ? captureDay(photo) : undefined;
  if (day) {
    const m = Number(day.slice(5, 7));
    const names = ['腊', '岁', '春', '暮', '初', '夏', '暑', '秋', '白', '霜', '寒', '冬'];
    return `${names[m - 1] ?? '拾'}光`;
  }
  return '拾光';
}

function formatAtlasCoords(photo?: Photo): string {
  if (!photo || photo.lat === undefined || photo.lng === undefined) return '测绘图幅 · 1:50,000';
  const ns = photo.lat >= 0 ? 'N' : 'S';
  const ew = photo.lng >= 0 ? 'E' : 'W';
  return `${ns} ${Math.abs(photo.lat).toFixed(2)}° · ${ew} ${Math.abs(photo.lng).toFixed(2)}°`;
}

export function BookCoverStage({
  variant = 'book',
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
  variant?: EditorialSkin;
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
  const sealText = bookSealGlyph(variant, photo, details);
  const metaPieces = [
    cityLabel ? dateCompact : '',
    details?.season ? `${details.season}` : '',
    details?.weather?.label ?? '',
    details?.weather?.temperature ?? '',
  ].filter(Boolean);
  const poemLine = poem?.lines?.filter(Boolean).slice(0, 2).join('，') ?? '';
  const brandLabel = variant === 'plaque'
    ? `${tx(locale, 'app.name')} · 呐喊`
    : variant === 'atlas'
      ? `${tx(locale, 'app.name')} · 舆图`
      : tx(locale, 'app.name');
  const issuePrefix = variant === 'plaque' ? 'WOODCUT' : variant === 'atlas' ? 'ATLAS' : 'FOLIO';

  return (
    <div
      className={`book-stage book-stage--${variant}`}
      data-variant={variant}
      aria-label={translate(locale, variant === 'plaque' ? 'skin.plaque' : variant === 'atlas' ? 'skin.atlas' : 'skin.book')}
    >
      {/* Top Header Plaque */}
      <header className="book-stage__header">
        <div className="book-stage__brand">
          <span className="book-plaque">{brandLabel}</span>
          <span className="book-stage__issue">
            {dayRaw ? dayRaw.slice(0, 4) : issuePrefix}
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

      {/* Main Editorial Plate */}
      <main className="book-stage__main" {...handlers}>
        {photo ? (
          <article
            className="book-stage__sheet"
            style={dragX ? { transform: `translate3d(${dragX * 0.42}px, 0, 0)` } : undefined}
          >
            <div className="book-stage__frame-wrap">
              {variant === 'atlas' && (
                <>
                  <span className="atlas-reticle atlas-reticle--tl" aria-hidden="true" />
                  <span className="atlas-reticle atlas-reticle--tr" aria-hidden="true" />
                  <span className="atlas-reticle atlas-reticle--bl" aria-hidden="true" />
                  <span className="atlas-reticle atlas-reticle--br" aria-hidden="true" />
                </>
              )}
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

              {/* Cinnabar Stamp Seal / Compass Medallion */}
              <span className="book-seal book-stage__seal" aria-hidden="true">
                {sealText}
              </span>
            </div>

            {/* Atlas Live Surveyor Coordinate & Scale Rule */}
            {variant === 'atlas' && (
              <div className="atlas-survey-bar" aria-hidden="true">
                <span className="atlas-survey-bar__coord">{formatAtlasCoords(photo)}</span>
                <span className="atlas-survey-bar__scale"><i /><i /><i /></span>
              </div>
            )}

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
            <BookYearbookPlate variant={variant} className="book-stage__empty-art" />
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
