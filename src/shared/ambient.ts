import type { AmbientPalette } from './api';

const hex = (value: number) => Math.round(value).toString(16).padStart(2, '0');

export function paletteFromBgra(bitmap: Uint8Array): AmbientPalette | null {
  const bins = Array.from({ length: 12 }, () => ({ red: 0, green: 0, blue: 0, weight: 0 }));
  for (let i = 0; i + 3 < bitmap.length; i += 4) {
    const [blue, green, red, alpha] = bitmap.subarray(i, i + 4);
    const max = Math.max(red, green, blue);
    const delta = max - Math.min(red, green, blue);
    if (alpha < 180 || max < 36 || delta < 20) continue;
    const hue = max === red ? (green - blue) / delta : max === green ? 2 + (blue - red) / delta : 4 + (red - green) / delta;
    const bin = bins[Math.floor(((hue + 6) % 6) * 2)];
    const weight = delta / 255;
    bin.red += red * weight;
    bin.green += green * weight;
    bin.blue += blue * weight;
    bin.weight += weight;
  }
  const ranked = bins.map((bin, i) => ({ ...bin, i })).sort((a, b) => b.weight - a.weight);
  const dominant = ranked[0];
  if (!dominant.weight) return null;
  const accent = ranked.find(bin => bin.weight >= dominant.weight * .18 && Math.min(Math.abs(bin.i - dominant.i), 12 - Math.abs(bin.i - dominant.i)) >= 2);
  const color = (bin: typeof dominant) => `#${hex(bin.red / bin.weight)}${hex(bin.green / bin.weight)}${hex(bin.blue / bin.weight)}`;
  const left = color(dominant);
  return { left, right: accent ? color(accent) : `color-mix(in srgb, ${left} 70%, #9a63ff)` };
}
