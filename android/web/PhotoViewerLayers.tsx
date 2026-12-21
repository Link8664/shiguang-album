import type { Photo } from '../../src/data';

export default function PhotoViewerLayers({ photo, companion, layout }: {
  photo: Photo;
  companion: Photo;
  layout: 'fold' | 'glass' | 'folio';
}) {
  return <div className="photo-viewer-layers" data-layout={layout} aria-hidden="true">
    <span className="photo-viewer-layers__paper"/>
    <span className="photo-viewer-layers__edge"/>
    <img className="photo-viewer-layers__echo" src={companion.thumbnail} alt="" decoding="async" draggable="false"/>
    <img className="photo-viewer-layers__exposure" src={companion.thumbnail} alt="" decoding="async" draggable="false"/>
    {layout === 'folio' && <img className="photo-viewer-layers__sliver" src={photo.thumbnail} alt="" decoding="async" draggable="false"/>}
  </div>;
}
