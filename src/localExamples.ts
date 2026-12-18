import { demoPhotos } from './data';

const images: Record<string, [string, string]> = {
  kyoto: ['kyoto-temple', 'kyoto-street'],
  fuji: ['fuji-lake', 'fuji-town'],
  tokyo: ['tokyo-night', 'tokyo-street'],
};

// Keep the existing example dates and coordinates. Both clients use bundled
// photos so the example albums work on the same terms as local photos.
export const localDemoPhotos = demoPhotos.map((photo, index) => {
  const choices = images[photo.albumId];
  const url = '/demo-photos/' + choices[Math.floor(index / 3) % choices.length] + '.webp';
  return { ...photo, src: url, thumbnail: url };
});
