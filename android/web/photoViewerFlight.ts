type PhotoFlight = { bounds: DOMRect; art: HTMLElement };

export function capturePhotoFlight(node: HTMLElement | null | undefined): PhotoFlight | undefined {
  if (!node || matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined;
  const bounds = node.getBoundingClientRect();
  if (!bounds.width || !bounds.height) return undefined;
  return { bounds, art: node.cloneNode(true) as HTMLElement };
}

export function animatePhotoFlight(root: HTMLElement, from: PhotoFlight, target: HTMLElement, toDay: boolean) {
  const destination = target.getBoundingClientRect();
  if (!destination.width || !destination.height) return undefined;
  const ghost = document.createElement('div');
  ghost.className = 'photo-viewer__flight';
  ghost.setAttribute('aria-hidden', 'true');
  ghost.append(from.art);
  root.append(ghost);
  const visibility = target.style.visibility;
  target.style.visibility = 'hidden';
  const frame = (rect: DOMRect, radius: number): Keyframe => ({
    width: `${rect.width}px`, height: `${rect.height}px`,
    transform: `translate3d(${rect.left}px, ${rect.top}px, 0)`, borderRadius: `${radius}px`,
  });
  const animation = ghost.animate([
    frame(from.bounds, toDay ? 13 : 16),
    frame(destination, toDay ? 16 : 13),
  ], { duration: toDay ? 355 : 310, easing: 'cubic-bezier(.2,.72,.18,1)', fill: 'both' });
  const restore = () => {
    if (!ghost.isConnected) return;
    target.style.visibility = visibility;
    ghost.remove();
  };
  animation.onfinish = restore;
  return () => {
    animation.cancel();
    restore();
  };
}
