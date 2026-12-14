import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

function oklchToLinearSrgb(lightness, chroma, hueDegrees) {
  const hue = (hueDegrees * Math.PI) / 180;
  const a = chroma * Math.cos(hue);
  const b = chroma * Math.sin(hue);
  const lPrime = lightness + 0.3963377774 * a + 0.2158037573 * b;
  const mPrime = lightness - 0.1055613458 * a - 0.0638541729 * b;
  const sPrime = lightness - 0.0894841775 * a - 1.291485548 * b;
  const l = lPrime ** 3;
  const m = mPrime ** 3;
  const s = sPrime ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

function gammaChannel(value) {
  const transformed = value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055;
  return Math.max(0, Math.min(1, transformed));
}

function oklchToSrgb(color) {
  return oklchToLinearSrgb(...color).map(gammaChannel);
}

function luminance(rgb) {
  const channel = (value) => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2]);
}

function contrastRgb(first, second) {
  const a = luminance(first);
  const b = luminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

function blend(top, bottom, alpha) {
  return top.map((value, index) => value * alpha + bottom[index] * (1 - alpha));
}

function parseOklch(value) {
  const match = value.match(/oklch\(([^\s/]+)\s+([^\s/]+)\s+([^\s/)]+)(?:\s*\/\s*([^)]+))?\)/);
  assert.ok(match, `expected OKLCH color, got ${value}`);
  return {
    color: [Number(match[1]), Number(match[2]), Number(match[3])],
    alpha:
      match[4] === undefined
        ? 1
        : Number(match[4].replace('%', '')) / (match[4].includes('%') ? 100 : 1),
  };
}

function block(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = css.match(new RegExp(`${escaped}\\s*\\{([\\s\\S]*?)\\n\\}`));
  assert.ok(match, `missing ${selector} block`);
  return match[1];
}

function variable(css, selector, name) {
  const match = block(css, selector).match(new RegExp(`--${name}:\\s*([^;]+);`));
  assert.ok(match, `missing --${name} in ${selector}`);
  return match[1].trim();
}

function color(css, selector, name) {
  return parseOklch(variable(css, selector, name));
}

function assertPair(css, selector, foreground, background, minimum, label) {
  const fg = color(css, selector, foreground);
  const bg = color(css, selector, background);
  const ratio = contrastRgb(oklchToSrgb(fg.color), oklchToSrgb(bg.color));
  assert.ok(ratio >= minimum, `${label} contrast ${ratio.toFixed(2)}:1 is below ${minimum}:1`);
}

function assertDestructiveErrorSurface(css, selector, minimum, label) {
  const destructive = color(css, selector, 'destructive');
  const card = color(css, selector, 'card');
  const destructiveRgb = oklchToSrgb(destructive.color);
  const cardRgb = oklchToSrgb(card.color);
  const tintedBackground = blend(destructiveRgb, cardRgb, 0.1);
  const ratio = contrastRgb(destructiveRgb, tintedBackground);
  assert.ok(
    ratio >= minimum,
    `${label} destructive error-surface contrast ${ratio.toFixed(2)}:1 is below ${minimum}:1`,
  );
}

const apps = [
  ['storefront', 'apps/storefront/app/app.css'],
  ['merchant dashboard', 'apps/merchant-dashboard/app/app.css'],
  ['platform admin', 'apps/platform-admin/app/app.css'],
];

test('primary button foreground pairs meet WCAG contrast in light and dark themes', () => {
  for (const [name, file] of apps) {
    const css = readFileSync(file, 'utf8');
    assertPair(css, ':root', 'primary-foreground', 'primary', 4.5, `${name} light primary`);
    assertPair(css, '.dark', 'primary-foreground', 'primary', 4.5, `${name} dark primary`);
  }
});

test('destructive text remains readable on tinted error surfaces in both themes', () => {
  for (const [name, file] of apps) {
    const css = readFileSync(file, 'utf8');
    assertDestructiveErrorSurface(css, ':root', 4.5, `${name} light`);
    assertDestructiveErrorSurface(css, '.dark', 4.5, `${name} dark`);
  }
});

test('class-based dark mode exposes the matching native color scheme', () => {
  for (const [name, file] of apps) {
    const css = readFileSync(file, 'utf8');
    assert.match(block(css, ':root'), /color-scheme:\s*light/, `${name} light color-scheme`);
    assert.match(block(css, '.dark'), /color-scheme:\s*dark/, `${name} dark color-scheme`);
  }
});
