export type TrailIcon = { kind: 'dot' } | { kind: 'hidden' } | { kind: 'animatedBaby' }
  | { kind: 'emoji'; emoji: string } | { kind: 'photo' };

export const animatedBabyUrl = '/trail-baby.gif';

const SINGLE_EMOJI = /^(?:[0-9#*]\uFE0F?\u20E3|\p{Regional_Indicator}{2}|\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*)$/u;

export function singleEmoji(input: string) {
  const emoji = input.trim();
  return emoji.length <= 24 && SINGLE_EMOJI.test(emoji) ? emoji : '';
}

export function readTrailIcon(stored: string | null): TrailIcon {
  if (stored === 'hidden') return { kind: 'hidden' };
  if (stored === 'dot') return { kind: 'dot' };
  if (stored === 'photo') return { kind: 'photo' };
  if (stored === 'animatedBaby') return { kind: 'animatedBaby' };
  const emoji = stored?.startsWith('emoji:') ? singleEmoji(stored.slice(6)) : '';
  return emoji ? { kind: 'emoji', emoji } : { kind: 'dot' };
}

export function encodeTrailIcon(icon: TrailIcon) {
  return icon.kind === 'emoji' ? 'emoji:' + icon.emoji : icon.kind;
}
