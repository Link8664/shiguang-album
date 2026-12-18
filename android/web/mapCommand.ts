let nextMapSequence = 0;

export function newMapInstance() {
  return ++nextMapSequence;
}

export function command(path: string, instance: number, message: object) {
  const sequence = ++nextMapSequence;
  const bytes = new TextEncoder().encode(JSON.stringify({ ...message, instance, sequence }));
  const encoded = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const done = fetch(path + 'map-command/' + encoded, { cache: 'no-store' })
    .then(response => response.ok, () => false);
  return { sequence, done };
}
