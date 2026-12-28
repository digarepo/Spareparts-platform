import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Semantic color governance: every semantic background token must have a
 * matching foreground token (otherwise text inherits an unrelated color —
 * the notification badge defect), and each pair must clear WCAG AA 4.5:1
 * in both themes.
 */

const css = readFileSync(fileURLToPath(new URL('../app.css', import.meta.url)), 'utf8');

function vars(section: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of section.matchAll(/(--[\w-]+):\s*([^;]+);/g)) out.set(m[1], m[2].trim());
  return out;
}

const rootBlock = css.match(/:root\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';
const darkBlock = css.match(/\.dark\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';
const light = vars(rootBlock);
const dark = vars(darkBlock);

function resolve(map: Map<string, string>, name: string): string {
  let v = map.get(name);
  if (!v) throw new Error(`missing token ${name}`);
  const ref = v.match(/^var\((--[\w-]+)\)$/);
  if (ref) return resolve(map, ref[1]);
  return v;
}

function oklchLuminance(value: string): number {
  const m = value.match(/oklch\(([\d.]+)\s+([\d.]+)\s+([\d.]+)/);
  if (!m) throw new Error(`not an oklch color: ${value}`);
  const [, L, C, H] = m.map(Number);
  const hr = (H * Math.PI) / 180;
  const a = C * Math.cos(hr);
  const b = C * Math.sin(hr);
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;
  const l = l_ ** 3;
  const mm = m_ ** 3;
  const s = s_ ** 3;
  const y = -0.0405801784 * l + 1.1122568696 * mm - 0.0716766787 * s;
  return Math.max(0, y);
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [a, b].sort((x, y) => oklchLuminance(y) - oklchLuminance(x));
  return (oklchLuminance(hi) + 0.05) / (oklchLuminance(lo) + 0.05);
}

const SEMANTIC_PAIRS = [
  ['--destructive', '--destructive-foreground'],
  ['--success', '--success-foreground'],
  ['--warning', '--warning-foreground'],
  ['--info', '--info-foreground'],
  ['--notification', '--notification-foreground'],
] as const;

describe('semantic color tokens', () => {
  it.each(SEMANTIC_PAIRS)('%s defines an explicit foreground pair', (bg, fg) => {
    // Guards the incorrect-inheritance defect: a semantic background without
    // a foreground token silently inherits whatever color the parent uses.
    expect(() => resolve(light, fg)).not.toThrow();
    expect(() => resolve(dark, fg)).not.toThrow();
  });

  it.each(SEMANTIC_PAIRS)('%s pair keeps >= 4.5:1 in light mode', (bg, fg) => {
    expect(contrast(resolve(light, fg), resolve(light, bg))).toBeGreaterThanOrEqual(4.5);
  });

  it.each(SEMANTIC_PAIRS)('%s pair keeps >= 4.5:1 in dark mode', (bg, fg) => {
    expect(contrast(resolve(dark, fg), resolve(dark, bg))).toBeGreaterThanOrEqual(4.5);
  });

  it('keeps semantic hues independent of the brand navy and amber', () => {
    const hue = (v: string) => Number(v.match(/oklch\([\d.]+\s+[\d.]+\s+([\d.]+)/)?.[1]);
    const brandHues = new Set([
      hue(resolve(light, '--primary')),
      hue(resolve(light, '--brand-gold')),
    ]);
    for (const name of ['--destructive', '--success', '--info', '--notification']) {
      expect(brandHues.has(hue(resolve(light, name)))).toBe(false);
    }
  });
});
