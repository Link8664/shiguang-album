import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Aperture, ChevronDown, Images, LoaderCircle, MapPin, X } from 'lucide-react';
import { demoAlbums, type Photo } from './data';
import { localDemoPhotos } from './localExamples';
import { filterPhotos, formatPhotoDate } from './lib/photos';
import { importPhotos, preparePhotoFiles, pendingLocalPhotos, type ImportFileDiagnostic, type ImportDiagnosticStatus, type ImportStats } from './lib/importPhotos';
import OfflinePhotoMap, { type MapSelection } from './components/OfflinePhotoMap';
import Timeline from './components/Timeline';
import PhotoGrid from './components/PhotoGrid';
import Lightbox from './components/Lightbox';
import ImportDialog, { type ImportSource } from './components/ImportDialog';

const diagnosticLabels: Record<ImportDiagnosticStatus, string> = {
  gps: '已读取 GPS',
  'no-gps': '网页收到的文件未读到 GPS',
  'invalid-gps': 'GPS 坐标无效',
  'metadata-error': '元数据读取失败',
  'metadata-unsupported': '此格式暂不读取元数据',
  'unsupported-file': '文件格式不支持',
  'preview-error': '图片无法预览',
  'video-file': '视频已跳过',
  'cached-file': '缩略图缓存已跳过',
};

const demoNewestFirst = [...localDemoPhotos].reverse();
const PAGE_SIZE = 100;
type LocalCatalog = { files: File[]; next: number; sessionId: string; source: ImportSource; stats: ImportStats; diagnostics: ImportFileDiagnostic[] };

function importNotice(catalog: LocalCatalog, shown: number, stopped = false) {
  const { stats } = catalog;
  return (stopped ? '已停止，保留 ' : '已显示 ') + shown + ' / ' + catalog.files.length + ' 张 · GPS ' + stats.gps + ' 张。'
    + (stats.metadataError ? stats.metadataError + ' 张信息读取失败。' : '')
    + (stats.videos ? '已跳过视频 ' + stats.videos + ' 个。' : '')
    + (stats.cachedFiles ? '已跳过缩略图缓存 ' + stats.cachedFiles + ' 张。' : '');
}

export default function App() {
  const [albumId, setAlbumId] = useState('all');
  const [localPhotos, setLocalPhotos] = useState<Photo[]>([]);
  const [range, setRange] = useState<[number, number] | null>(null);
  const [selection, setSelection] = useState<MapSelection | null>(null);
  const [openedPhoto, setOpenedPhoto] = useState<Photo | null>(null);
  const [visiblePhotos, setVisiblePhotos] = useState<Photo[] | null>(null);
  const [notice, setNotice] = useState('');
  const [importDiagnostics, setImportDiagnostics] = useState<ImportFileDiagnostic[]>([]);
  const [importDialogOpen, setImportDialogOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  const [progress, setProgress] = useState('');
  const [hasMoreLocal, setHasMoreLocal] = useState(false);
  const [catalogTotal, setCatalogTotal] = useState(0);
  const catalogRef = useRef<LocalCatalog | null>(null);
  const gallery = useRef<HTMLElement>(null);
  const importInProgress = useRef(false);
  const importController = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  const albums = useMemo(() => [...demoAlbums, ...(localPhotos.length ? [{ id: 'local', name: '我的本地相册', description: '仅此浏览器会话可见' }] : [])], [localPhotos.length]);
  // Keep newest-file-first catalogue order stable while EXIF arrives asynchronously.
  const allPhotos = useMemo(() => [...localPhotos, ...demoNewestFirst], [localPhotos]);
  const albumPhotos = useMemo(() => filterPhotos(allPhotos, { albumId: albumId === 'all' ? undefined : albumId }), [allPhotos, albumId]);
  const timePhotos = useMemo(() => filterPhotos(albumPhotos, { start: range?.[0], end: range?.[1] }), [albumPhotos, range]);
  const displayedPhotos = useMemo(() => filterPhotos(timePhotos, { near: selection ?? undefined }), [timePhotos, selection]);
  const mapPhotos = useMemo(() => {
    if (!visiblePhotos) return displayedPhotos.slice(0, 8);
    const shown = new Map(displayedPhotos.map(photo => [photo.id, photo]));
    return visiblePhotos.flatMap(photo => shown.get(photo.id) ?? []);
  }, [displayedPhotos, visiblePhotos]);
  const headingPhoto = mapPhotos[0] ?? displayedPhotos[0];
  const mapViewKey = `${albumId}:${range?.join(':') ?? 'all'}:${albumId === 'local' || albumId === 'all' ? localPhotos[0]?.id ?? 'demo' : 'demo'}`;
  const { unmapped, pendingMetadata, located } = useMemo(() => timePhotos.reduce((counts, photo) => {
    if (photo.metadataPending) counts.pendingMetadata++;
    else if (photo.lat === undefined || photo.lng === undefined) counts.unmapped++;
    else counts.located++;
    return counts;
  }, { unmapped: 0, pendingMetadata: 0, located: 0 }), [timePhotos]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      importController.current?.abort();
    };
  }, []);
  useEffect(() => { gallery.current?.scrollTo({ top: 0 }); }, [albumId, range, selection]);

  const chooseAlbum = (id: string) => { setAlbumId(id); setRange(null); setSelection(null); setVisiblePhotos(null); };
  const selectPlace = useCallback((place: MapSelection) => {
    setSelection(place);
    setVisiblePhotos(null);
  }, []);
  const changeTime = (value: [number, number] | null) => { setRange(value); setSelection(null); setVisiblePhotos(null); };
  const updateVisiblePhotos = useCallback((photos: Photo[]) => setVisiblePhotos(photos), []);

  const finishImport = (controller: AbortController) => {
    if (importController.current !== controller) return;
    importController.current = null;
    importInProgress.current = false;
    if (mounted.current) setImporting(false);
  };

  const readNextPage = async (catalog: LocalCatalog, controller: AbortController) => {
    const offset = catalog.next;
    const files = catalog.files.slice(offset, offset + PAGE_SIZE);
    catalog.next += files.length;
    const pending = pendingLocalPhotos(files, catalog.sessionId, offset);
    if (offset === 0) {
      setLocalPhotos(pending); setOpenedPhoto(null); chooseAlbum('local');
    } else setLocalPhotos((current) => [...current, ...pending]);
    const applyMetadata = (photos: Photo[]) => {
      const updates = new Map(photos.map((photo) => [photo.id, photo]));
      setLocalPhotos((current) => current.map((photo) => updates.get(photo.id) ?? photo));
    };
    try {
      const result = await importPhotos(files, {
        signal: controller.signal, sessionId: catalog.sessionId, idOffset: offset,
        onBatch: (batch) => {
          if (mounted.current && !controller.signal.aborted && importController.current === controller) applyMetadata(batch);
        },
        onProgress: ({ phase, processed, gps }) => {
          if (phase === 'metadata' && mounted.current && !controller.signal.aborted && importController.current === controller) {
            setProgress('后台解析位置 ' + (offset + processed) + ' / ' + catalog.next + ' · GPS ' + (catalog.stats.gps + gps) + ' 张');
          }
        },
      });
      if (!mounted.current || importController.current !== controller) return;
      applyMetadata(result.photos);
      for (const key of Object.keys(result.stats) as (keyof ImportStats)[]) catalog.stats[key] += result.stats[key];
      catalog.diagnostics.push(...result.diagnostics.filter((item) => item.status !== 'gps'));
      if (result.cancelled) {
        setLocalPhotos((current) => current.filter((photo) => !photo.metadataPending));
        catalogRef.current = null;
      }
      setHasMoreLocal(!result.cancelled && catalog.next < catalog.files.length);
      setImportDiagnostics([...catalog.diagnostics]);
      setNotice(importNotice(catalog, result.cancelled ? offset + result.photos.length : catalog.next, result.cancelled));
    } catch {
      if (!mounted.current || importController.current !== controller) return;
      setLocalPhotos((current) => current.filter((photo) => !photo.metadataPending));
      catalogRef.current = null; setHasMoreLocal(false);
      setNotice('当前批次读取未完成，已保留成功读取的照片，请从文件入口重新选择原图。');
    } finally { finishImport(controller); }
  };

  const handleFiles = async (files: FileList, source: ImportSource) => {
    if (!files.length || importInProgress.current) return;
    const controller = new AbortController();
    importController.current = controller; importInProgress.current = true;
    setImportDialogOpen(false); setImporting(true); setNotice(''); setImportDiagnostics([]);
    setProgress('已接收 ' + files.length + ' 个文件，准备筛选…');
    try {
      const prepared = await preparePhotoFiles(files, {
        signal: controller.signal,
        onProgress: ({ processed, total, videos }) => {
          if (mounted.current && !controller.signal.aborted) setProgress('筛选文件 ' + processed + ' / ' + total + (videos ? ' · 跳过 ' + videos + ' 个视频' : ''));
        },
      });
      if (!mounted.current || importController.current !== controller) return;
      if (prepared.cancelled) { setNotice('已停止整理文件，保留原有相册。'); return; }
      if (!prepared.files.length) {
        setNotice('没有找到支持的照片。跳过 ' + prepared.stats.videos + ' 个视频、' + prepared.stats.cachedFiles + ' 张缓存和 ' + prepared.stats.unsupportedFiles + ' 个其他文件。');
        return;
      }
      const catalog: LocalCatalog = {
        files: prepared.files, next: 0,
        sessionId: typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : Date.now() + '-' + Math.random().toString(36).slice(2),
        source, stats: prepared.stats, diagnostics: prepared.diagnostics,
      };
      catalogRef.current = catalog; setCatalogTotal(catalog.files.length);
      setHasMoreLocal(catalog.files.length > PAGE_SIZE);
      await readNextPage(catalog, controller);
    } catch {
      if (mounted.current) setNotice('系统文件清单读取未完成，保留原有相册，请从文件入口选择原图重试。');
    } finally { finishImport(controller); }
  };

  const loadMoreLocal = () => {
    const catalog = catalogRef.current;
    if (!catalog || importInProgress.current || catalog.next >= catalog.files.length) return;
    const controller = new AbortController();
    importController.current = controller; importInProgress.current = true;
    setImporting(true); setProgress('加载下一批 · ' + catalog.next + ' / ' + catalog.files.length);
    void readNextPage(catalog, controller);
  };

  const stopImport = () => importController.current?.abort();

  return <>
    <header className="site-header"><div className="site-header__inner"><a className="brand" href="/" aria-label="拾光首页"><Aperture size={30} strokeWidth={1.3} /><span>拾光</span></a><span className="brand-caption">iPhone 网页体验</span><div className="header-actions">
        <label className="album-select"><select aria-label="选择相册" value={albumId} onChange={(event) => chooseAlbum(event.target.value)}><option value="all">所有相册</option>{albums.map((album) => <option key={album.id} value={album.id}>{album.name}</option>)}</select><ChevronDown size={14} /></label><button className="import-button" aria-label={importing ? '停止导入照片' : '导入照片'} onClick={importing ? stopImport : () => setImportDialogOpen(true)}>{importing ? <LoaderCircle className="spinner" size={17} /> : <Images size={17} />}<span>{importing ? `停止导入 · ${progress}` : '导入照片'}</span></button></div></div></header>
    <main>
      <section className="intro"><div><h1>{albumId === 'local' ? '本地照片' : '地图相册'}</h1><p>从示例开始，或选择自己的照片。</p></div><span className="intro__count">{albumId === 'local' ? '本地相册' : '示例相册'} <span>·</span> {albumPhotos.length} 张照片</span></section>
      {importing && <div className="import-status" role="status"><span>{progress}</span><button type="button" onClick={stopImport}>停止</button></div>}
      {notice && !notice.startsWith('已显示') && <div className="notice" role="status"><div className="notice__content"><span className="notice__message">{notice}</span><details className="notice__mobile-details"><summary>{notice.split('。')[0]}</summary><p>{notice}</p>{importDiagnostics.length > 0 && <ul>{importDiagnostics.slice(0, 12).map((item, index) => <li key={`${item.fileName}-${index}`}><span>{item.fileName}</span><small>{diagnosticLabels[item.status]}</small></li>)}</ul>}{importDiagnostics.length > 12 && <p>另有 {importDiagnostics.length - 12} 个文件未展开显示。</p>}</details>{importDiagnostics.length > 0 && <details className="notice__diagnostics"><summary>查看有问题的文件（{importDiagnostics.length}）</summary><ul>{importDiagnostics.slice(0, 12).map((item, index) => <li key={`${item.fileName}-${index}`}><span>{item.fileName}</span><small>{diagnosticLabels[item.status]}</small></li>)}</ul>{importDiagnostics.length > 12 && <p>另有 {importDiagnostics.length - 12} 个文件未展开显示。</p>}</details>}</div><button className="icon-button" aria-label="关闭提示" onClick={() => { setNotice(''); setImportDiagnostics([]); }}><X size={17} /></button></div>}
      <OfflinePhotoMap photos={mapPhotos} contextPhotos={timePhotos} followVisible holdCenter={Boolean(selection)} viewKey={mapViewKey}
        selection={selection} onSelect={selectPlace} onOpenPhoto={setOpenedPhoto} pendingCount={pendingMetadata} totalLocated={located} />
      <nav className="album-tabs" aria-label="相册快捷切换"><button aria-pressed={albumId === 'all'} onClick={() => chooseAlbum('all')}>全部回忆</button>{albums.map((album) => <button key={album.id} aria-pressed={albumId === album.id} onClick={() => chooseAlbum(album.id)}>{album.name}</button>)}</nav>
      <section ref={gallery} className="gallery-section" aria-label="照片列表" tabIndex={0}><div className="gallery-heading"><div><h2>{headingPhoto ? formatPhotoDate(headingPhoto) : '照片'}</h2><span>{displayedPhotos.length}{albumId === 'local' && catalogTotal > localPhotos.length ? ' / ' + catalogTotal : ''} 张{visiblePhotos ? ' · 地图跟随' : ''}</span></div>{selection && <button className="place-filter" onClick={() => { setSelection(null); setVisiblePhotos(null); }} aria-label="清除地点筛选"><MapPin size={13} /><span>{selection.label} · {selection.radiusKm} km</span><X size={13} /></button>}</div>
        {unmapped > 0 && <p className="metadata-note">{unmapped} 张照片没有位置信息，仍可在相册和时间轴中浏览。</p>}
        <PhotoGrid key={`${albumId}:${range?.join('-')}:${selection?.lat}:${selection?.lng}`} photos={displayedPhotos} onOpen={setOpenedPhoto} scrollRoot={gallery} onVisiblePhotosChange={updateVisiblePhotos} hasMore={(albumId === 'local' || albumId === 'all') && hasMoreLocal} loadingMore={importing} onLoadMore={loadMoreLocal} />
      <footer className="page-footer"><p>示例摄影来自 Unsplash。演示位置与日期为示例数据。<br />本地照片在设备上读取。底图来自 Natural Earth。</p></footer>
      </section>
    </main>
    <Timeline photos={albumPhotos} range={range} onChange={changeTime} />
    <ImportDialog open={importDialogOpen} importing={importing} progress={progress} onClose={() => setImportDialogOpen(false)} onFiles={handleFiles} result={notice} />
    {openedPhoto && <Lightbox photo={openedPhoto} photos={displayedPhotos} onClose={() => setOpenedPhoto(null)} onChange={setOpenedPhoto} />}
  </>;
}
