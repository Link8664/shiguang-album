import { useEffect, useRef, useState } from 'react';
import { FileImage, FolderOpen, Images, LoaderCircle, X } from 'lucide-react';

export type ImportSource = 'directory' | 'files' | 'gallery';

interface ImportDialogProps {
  open: boolean;
  importing: boolean;
  progress: string;
  result?: string;
  onClose: () => void;
  onFiles: (files: FileList, source: ImportSource) => Promise<void>;
}

export default function ImportDialog({ open, importing, progress, result, onClose, onFiles }: ImportDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const directoryInput = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const galleryInput = useRef<HTMLInputElement>(null);
  const [waitingForSystem, setWaitingForSystem] = useState(false);
  const directorySupported = typeof document !== 'undefined' && 'webkitdirectory' in document.createElement('input');

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  useEffect(() => {
    if (directorySupported) directoryInput.current?.setAttribute('webkitdirectory', '');
  }, [directorySupported]);

  useEffect(() => {
    const inputs = [directoryInput.current, fileInput.current, galleryInput.current];
    const cancel = () => setWaitingForSystem(false);
    inputs.forEach((input) => input?.addEventListener('cancel', cancel));
    return () => inputs.forEach((input) => input?.removeEventListener('cancel', cancel));
  }, []);

  const selectFiles = async (event: React.ChangeEvent<HTMLInputElement>, source: ImportSource) => {
    const input = event.currentTarget;
    const files = input.files;
    setWaitingForSystem(false);
    if (!files?.length) return;
    // Keep the native list alive until its entries have been read in batches.
    try { await onFiles(files, source); }
    finally { input.value = ''; }
  };

  const choose = (input: HTMLInputElement | null) => {
    setWaitingForSystem(true);
    input?.click();
  };

  return <dialog
    ref={dialogRef}
    className="import-dialog"
    aria-labelledby="import-title"
    aria-describedby="import-help"
    onClose={onClose}
    onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
  >
    <div className="import-dialog__panel" aria-busy={importing}>
      <div className="import-dialog__heading">
        <div><h2 id="import-title">导入本地照片</h2><p id="import-help">文件较多时分批处理，视频与缩略图缓存会自动跳过。</p></div>
        <button className="icon-button" type="button" aria-label="关闭导入面板" onClick={onClose}><X size={18} /></button>
      </div>

      <div className="import-choices">
        <button type="button" autoFocus disabled={importing} onClick={() => choose(galleryInput.current)}>
          <Images size={21} /><span><strong>从照片图库选择</strong><small>选择这次想浏览的照片，可多选</small></span>
        </button>
        <button type="button" disabled={importing} onClick={() => choose(fileInput.current)}>
          <FileImage size={21} /><span><strong>从文件选择原图</strong><small>照片已存到「文件」时使用</small></span>
        </button>
        <button type="button" disabled={importing || !directorySupported} onClick={() => choose(directoryInput.current)}>
          <FolderOpen size={21} /><span><strong>选择整个文件夹</strong><small>包含子目录；若缺少定位，请用上方原图入口全选</small></span>
        </button>
        {!directorySupported && <p className="import-dialog__support">当前浏览器不支持直接选文件夹，可从上方文件入口全选当前目录。</p>}
      </div>

      {importing && <p className="import-dialog__progress" role="status"><LoaderCircle className="spinner" size={16} />正在读取 {progress}</p>}
      {result && <details className="import-dialog__privacy"><summary>最近导入结果</summary><p>{result}</p></details>}
      {waitingForSystem && !importing && <p className="import-dialog__progress" role="status"><LoaderCircle className="spinner" size={16} />等待系统交付文件；文件很多时，系统准备也需要时间。</p>}
      <p className="import-dialog__privacy">照片只在设备上处理。保留拍摄位置的原图才会出现在地图上。部分旧浏览器需要先把 HEIC 转为 JPEG。</p>

      <input ref={directoryInput} className="visually-hidden" type="file" multiple aria-label="选择照片文件夹" onChange={(event) => void selectFiles(event, 'directory')} />
      <input ref={fileInput} className="visually-hidden" type="file" multiple aria-label="从文件选择原图" onChange={(event) => void selectFiles(event, 'files')} />
      <input ref={galleryInput} className="visually-hidden" type="file" multiple accept="image/*,.heic,.heif" aria-label="从相册多选照片" onChange={(event) => void selectFiles(event, 'gallery')} />
    </div>
  </dialog>;
}
