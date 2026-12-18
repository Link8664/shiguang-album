import L from 'leaflet';
import { animatedBabyUrl } from '../lib/trailIcon';

export type TrailAppearance = {
  hidden?: boolean;
  emoji?: string;
  avatar?: string;
  animatedBaby?: boolean;
};

export function trailWalkerIcon(appearance: TrailAppearance) {
  let content: HTMLElement;
  if (appearance.hidden) {
    content = document.createElement('span');
    content.className = 'trail-icon-hidden';
  } else if (appearance.emoji) {
    content = document.createElement('span');
    content.className = 'trail-icon-emoji';
    content.textContent = appearance.emoji;
  } else if (appearance.avatar || appearance.animatedBaby) {
    const image = document.createElement('img');
    if (appearance.animatedBaby) {
      image.className = 'trail-icon-animated-baby';
      image.src = animatedBabyUrl;
    } else {
      image.className = 'trail-icon-photo';
      image.src = appearance.avatar!;
    }
    image.alt = '';
    content = image;
  } else {
    content = document.createElement('span');
    content.className = 'trail-icon-dot';
  }
  content.setAttribute('aria-hidden', 'true');
  const className = appearance.hidden ? 'trail-walker trail-walker--hidden' : 'trail-walker';
  return L.divIcon({ className, iconSize: [32, 36], iconAnchor: [16, 32], html: content });
}

export function trailWalker(position: [number, number], appearance: TrailAppearance) {
  return L.marker(position, { icon: trailWalkerIcon(appearance), keyboard: false, interactive: false, zIndexOffset: 120 });
}
