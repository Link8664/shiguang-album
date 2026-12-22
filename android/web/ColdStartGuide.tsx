import { useEffect, useRef } from 'react';
import { CheckCircle2, CloudSun, Compass, Database, Download, Map as MapIcon, Sparkles, X } from 'lucide-react';
import type { PhotoProgress } from './CoordinateProgress';
import './coldStartGuide.css';

export type ColdStartGuideProps = {
  path: string;
  hasLocationPermission: boolean;
  weatherEnabled: boolean;
  mapProviderLabel: string;
  isIOS: boolean;
  progress: PhotoProgress | null;
  missingRoadCount: number;
  installedRoadCount: number;
  backfillActive: boolean;
  onOpenRoads: () => void;
  onOpenCache: () => void;
  onOpenSettings: () => void;
  onClose: () => void;
};

export default function ColdStartGuide({
  path,
  hasLocationPermission,
  weatherEnabled,
  mapProviderLabel,
  isIOS,
  progress,
  missingRoadCount,
  installedRoadCount,
  backfillActive,
  onOpenRoads,
  onOpenCache,
  onOpenSettings,
  onClose,
}: ColdStartGuideProps) {
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);

  const scanning = Boolean(progress && progress.total > 0 && progress.resolved < progress.total);
  const scanPercent = progress && progress.total > 0
    ? Math.min(100, Math.round((progress.resolved / progress.total) * 100))
    : 0;
  const indexReady = Boolean(hasLocationPermission && (!progress || progress.total === 0 || progress.resolved >= progress.total));

  return <dialog ref={dialog} className="cold-guide-dialog" aria-labelledby="cold-guide-title"
    onCancel={event => { event.preventDefault(); onClose(); }}
    onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <header className="cold-guide-header">
      <div className="cold-guide-badge"><Sparkles size={14} aria-hidden="true"/>首次使用指南</div>
      <div className="cold-guide-title-row">
        <div>
          <h2 id="cold-guide-title">把相册装进地图前的小准备</h2>
          <p>所有照片与索引都在本机完成。你可以边逛相册边等待后台整理。</p>
        </div>
        <button type="button" className="icon-button" onClick={onClose} aria-label="关闭使用指南"><X size={20}/></button>
      </div>
    </header>

    <div className="cold-guide-body">
      <article className="cold-guide-card">
        <div className="cold-guide-card-head">
          <span className="cold-guide-icon"><Database size={18}/></span>
          <div>
            <h3>1. 相册位置索引与后台补全</h3>
            <small className={indexReady ? 'is-ready' : ''}>
              {!hasLocationPermission
                ? '尚未开启照片位置权限'
                : scanning && progress
                  ? `正在建立位置索引 · ${progress.resolved.toLocaleString()} / ${progress.total.toLocaleString()} 张（${scanPercent}%）`
                  : backfillActive
                    ? '后台补全正在运行中'
                    : '位置索引已就绪'}
            </small>
          </div>
          {indexReady && !backfillActive ? <CheckCircle2 size={18} className="cold-guide-check" aria-hidden="true"/> : null}
        </div>
        {scanning && progress && <progress className="cold-guide-progress" value={progress.resolved} max={Math.max(progress.total, 1)}/>}
        <p>首次打开需按时间扫描照片拍摄地点，照片越多耗时越长；无需干等，已读出的照片会实时出现在地图与相册中，也支持后台断点续传。</p>
        <div className="cold-guide-actions">
          {!hasLocationPermission
            ? <a className="cold-guide-btn is-primary" href={path + 'request'}>开启照片位置权限</a>
            : !backfillActive
              ? <a className="cold-guide-btn is-primary" href={path + 'queue-photo-backfill'}>一键启动后台补全</a>
              : null}
          <button type="button" className="cold-guide-btn" onClick={onOpenCache}>查看索引与缓存进度</button>
        </div>
      </article>

      <article className="cold-guide-card">
        <div className="cold-guide-card-head">
          <span className="cold-guide-icon"><CloudSun size={18}/></span>
          <div>
            <h3>2. 历史天气与后台自动刷新</h3>
            <small className={weatherEnabled ? 'is-ready' : ''}>
              {weatherEnabled ? '已开启 · 自动在后台补全历史天气' : '默认关闭 · 开启后解锁雨雪镜头特效与天气筛选'}
            </small>
          </div>
          {weatherEnabled ? <CheckCircle2 size={18} className="cold-guide-check" aria-hidden="true"/> : null}
        </div>
        <p>开启后会根据照片日期与约 0.1° 区域向 Open-Meteo 获取历史天气并离线保存，同时自动排队后台补全，优先刷新近期照片。</p>
        <div className="cold-guide-actions">
          {!weatherEnabled
            ? <a className="cold-guide-btn is-primary" href={path + 'weather-toggle'}>同意并开启历史天气</a>
            : <button type="button" className="cold-guide-btn" onClick={onOpenCache}>查看天气补全进度</button>}
        </div>
      </article>

      <article className="cold-guide-card">
        <div className="cold-guide-card-head">
          <span className="cold-guide-icon"><MapIcon size={18}/></span>
          <div>
            <h3>3. 轨迹回放与离线路网批量下载</h3>
            <small className={installedRoadCount > 0 && missingRoadCount === 0 ? 'is-ready' : ''}>
              {missingRoadCount > 0
                ? `已安装 ${installedRoadCount} 个 · 建议下载 ${missingRoadCount} 个常去区域`
                : installedRoadCount > 0
                  ? `已安装 ${installedRoadCount} 个区域，可直接沿道路回放`
                  : '未安装路网（默认用照片连线，安装后沿真实道路行走）'}
            </small>
          </div>
          {installedRoadCount > 0 && missingRoadCount === 0 ? <CheckCircle2 size={18} className="cold-guide-check" aria-hidden="true"/> : null}
        </div>
        <p>拾光会根据你拍过照的城市自动推荐所需 5°×5° 离线路网，支持勾选多选与<strong>一键批量下载</strong>，建议连接 Wi-Fi 下载。</p>
        <div className="cold-guide-actions">
          <button type="button" className="cold-guide-btn is-primary" onClick={onOpenRoads}>
            <Download size={14}/>{missingRoadCount > 0 ? `批量下载所需路网（${missingRoadCount}）` : '管理离线路网'}
          </button>
        </div>
      </article>

      <article className="cold-guide-card">
        <div className="cold-guide-card-head">
          <span className="cold-guide-icon"><Compass size={18}/></span>
          <div>
            <h3>4. 地图底图与高清街道</h3>
            <small>当前底图：{mapProviderLabel}</small>
          </div>
        </div>
        <p>
          {isIOS
            ? '离线底图与 Apple 地图均免 Key 开箱即用；如需切换高德或 Google 地图，可在设置中填入个人免费 API Key。'
            : '开源版本默认使用免 Key 离线底图；如需查看高清街道与地名搜索，可在「设置 → 地图底图」切换高德或 Google 地图并填入个人免费 Key。'}
        </p>
        <div className="cold-guide-actions">
          <button type="button" className="cold-guide-btn" onClick={onOpenSettings}>前往设置地图底图</button>
        </div>
      </article>
    </div>

    <footer className="cold-guide-footer">
      <button type="button" className="cold-guide-done" onClick={onClose}>开始探索拾光</button>
      <small>可随时在「设置 → 新手引导与准备清单」重新打开</small>
    </footer>
  </dialog>;
}
