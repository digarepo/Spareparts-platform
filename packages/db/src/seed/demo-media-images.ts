/**
 * Deterministic product-image generator for development fixtures.
 *
 * @remarks
 * Real product photography cannot be fabricated or scraped honestly, so demo
 * media is rendered locally: clean studio-style product illustrations on
 * neutral backgrounds, varied per part shape and brand hue. PNG encoding is
 * dependency-free (zlib scanline deflate) so the seed never pulls imaging
 * native modules into the workspace.
 */
import { deflateSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import type { ImageShape } from './demo-parts-data';

const SIZE = 640;

type Rgb = [number, number, number];

let crcTable: Int32Array | undefined;
function crc32(buf: Buffer): number {
  if (!crcTable) {
    crcTable = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c;
    }
  }
  let crc = -1;
  for (let i = 0; i < buf.length; i++) crc = (crc >>> 8) ^ crcTable[(crc ^ buf[i]!) & 0xff]!;
  return (crc ^ -1) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

export function encodePng(pixels: Uint8Array, width: number, height: number): Buffer {
  // pixels: RGB rows without filter bytes; we prepend filter type 0 per scanline.
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 3 + 1)] = 0;
    Buffer.from(pixels.buffer, y * width * 3, width * 3).copy(raw, y * (width * 3 + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // truecolor RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 6 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function hashHue(seed: string): number {
  const digest = createHash('sha256').update(seed).digest();
  return digest[0]! / 255;
}

function mix(a: Rgb, b: Rgb, t: number): Rgb {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}

function hueToRgb(h: number): Rgb {
  // pleasant mid-saturation brand color
  const i = Math.floor(h * 6);
  const f = h * 6 - i;
  const q = Math.round(180 * (1 - f));
  const t = Math.round(180 * f);
  const base: Rgb[] = [
    [170, 40, 40],
    [170, 110, 30],
    [150, 150, 40],
    [40, 140, 80],
    [30, 90, 160],
    [110, 60, 160],
  ];
  const c = base[i % 6]!;
  const next = base[(i + 1) % 6]!;
  return mix(c, next, f * 0.5 + (q + t === 0 ? 0 : 0));
}

class Canvas {
  px: Uint8Array;
  constructor(
    public w: number,
    public h: number,
    bg: Rgb,
  ) {
    this.px = new Uint8Array(w * h * 3);
    for (let i = 0; i < w * h; i++) {
      this.px[i * 3] = bg[0];
      this.px[i * 3 + 1] = bg[1];
      this.px[i * 3 + 2] = bg[2];
    }
  }
  set(x: number, y: number, c: Rgb) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const i = (y * this.w + x) * 3;
    this.px[i] = c[0];
    this.px[i + 1] = c[1];
    this.px[i + 2] = c[2];
  }
  rect(x0: number, y0: number, x1: number, y1: number, c: Rgb) {
    for (let y = Math.max(0, y0); y < Math.min(this.h, y1); y++)
      for (let x = Math.max(0, x0); x < Math.min(this.w, x1); x++) this.set(x, y, c);
  }
  circle(cx: number, cy: number, r: number, c: Rgb) {
    for (let y = Math.floor(cy - r); y <= cy + r; y++)
      for (let x = Math.floor(cx - r); x <= cx + r; x++) {
        const d = (x - cx) * (x - cx) + (y - cy) * (y - cy);
        if (d <= r * r) this.set(x, y, c);
      }
  }
  ring(cx: number, cy: number, rOuter: number, rInner: number, c: Rgb) {
    for (let y = Math.floor(cy - rOuter); y <= cy + rOuter; y++)
      for (let x = Math.floor(cx - rOuter); x <= cx + rOuter; x++) {
        const d = Math.sqrt((x - cx) * (x - cx) + (y - cy) * (y - cy));
        if (d <= rOuter && d >= rInner) this.set(x, y, c);
      }
  }
  roundedBar(cx: number, cy: number, len: number, thick: number, c: Rgb, angle = 0) {
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    for (let u = -len / 2; u < len / 2; u++)
      for (let v = -thick / 2; v < thick / 2; v++) {
        this.set(Math.round(cx + u * cos - v * sin), Math.round(cy + u * sin + v * cos), c);
      }
  }
  gradientFloor(yStart: number, base: Rgb) {
    for (let y = yStart; y < this.h; y++) {
      const t = (y - yStart) / (this.h - yStart);
      const c = mix(base, [30, 32, 36], 0.25 + t * 0.3);
      this.rect(0, y, this.w, y + 1, c);
    }
  }
}

const METAL: Rgb = [178, 184, 192];
const METAL_DARK: Rgb = [110, 116, 126];
const RUBBER: Rgb = [42, 44, 48];
const STEEL: Rgb = [142, 148, 158];

function drawShape(cv: Canvas, shape: ImageShape, brand: Rgb) {
  const cx = SIZE / 2;
  const cy = SIZE / 2 - 20;
  switch (shape) {
    case 'pads':
      cv.roundedBar(cx - 80, cy, 260, 90, brand, -0.12);
      cv.roundedBar(cx + 90, cy + 30, 260, 90, mix(brand, [0, 0, 0], 0.25), -0.12);
      cv.rect(cx - 190, cy - 8, cx + 30, cy + 6, RUBBER);
      break;
    case 'disc':
      cv.circle(cx, cy, 190, STEEL);
      cv.circle(cx, cy, 150, METAL);
      cv.ring(cx, cy, 120, 96, METAL_DARK);
      cv.circle(cx, cy, 62, STEEL);
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2;
        cv.circle(
          cx + Math.round(Math.cos(a) * 36),
          cy + Math.round(Math.sin(a) * 36),
          10,
          [60, 64, 70],
        );
      }
      cv.circle(cx, cy, 14, METAL_DARK);
      break;
    case 'filter':
      cv.rect(cx - 160, cy - 110, cx + 160, cy + 110, mix(brand, [255, 255, 255], 0.12));
      for (let x = cx - 150; x < cx + 160; x += 18)
        cv.rect(x, cy - 100, x + 8, cy + 100, mix(brand, [255, 255, 255], 0.35));
      cv.rect(cx - 160, cy - 110, cx + 160, cy - 92, METAL_DARK);
      cv.rect(cx - 160, cy + 92, cx + 160, cy + 110, METAL_DARK);
      break;
    case 'canister':
      cv.rect(cx - 90, cy - 130, cx + 90, cy + 120, brand);
      cv.circle(cx, cy - 130, 90, mix(brand, [255, 255, 255], 0.15));
      cv.circle(cx, cy - 130, 90, mix(brand, [255, 255, 255], 0.15));
      cv.rect(cx - 92, cy + 100, cx + 92, cy + 126, METAL_DARK);
      cv.rect(cx - 70, cy - 40, cx + 70, cy + 30, mix(brand, [255, 255, 255], 0.55));
      break;
    case 'plug':
      cv.rect(cx - 16, cy - 130, cx + 16, cy + 40, [235, 238, 242]);
      cv.rect(cx - 22, cy - 30, cx + 22, cy + 30, METAL);
      for (let i = 0; i < 4; i++)
        cv.rect(cx - 24, cy - 24 + i * 14, cx + 24, cy - 16 + i * 14, METAL_DARK);
      cv.rect(cx - 6, cy + 30, cx + 6, cy + 90, METAL_DARK);
      cv.roundedBar(cx + 12, cy + 96, 40, 8, METAL_DARK, 0.5);
      cv.rect(cx - 8, cy - 160, cx + 8, cy - 130, RUBBER);
      break;
    case 'coil':
      cv.rect(cx - 40, cy - 120, cx + 40, cy - 20, RUBBER);
      cv.rect(cx - 30, cy - 20, cx + 30, cy + 90, mix(RUBBER, [255, 255, 255], 0.08));
      cv.circle(cx, cy + 100, 24, METAL_DARK);
      cv.rect(cx - 70, cy - 110, cx - 40, cy - 60, METAL);
      break;
    case 'shock':
      cv.rect(cx - 26, cy - 150, cx + 26, cy + 60, brand);
      cv.rect(cx - 10, cy - 190, cx + 10, cy - 150, STEEL);
      cv.circle(cx, cy - 190, 16, METAL_DARK);
      cv.rect(cx - 14, cy + 60, cx + 14, cy + 120, STEEL);
      cv.circle(cx, cy + 130, 18, RUBBER);
      break;
    case 'arm':
      cv.roundedBar(cx - 90, cy + 20, 300, 46, STEEL, -0.35);
      cv.circle(cx - 190, cy + 72, 34, METAL_DARK);
      cv.circle(cx - 190, cy + 72, 16, RUBBER);
      cv.circle(cx + 80, cy - 40, 30, RUBBER);
      cv.circle(cx + 16, cy + 62, 26, RUBBER);
      break;
    case 'belt':
      cv.ring(cx, cy, 170, 128, RUBBER);
      cv.ring(cx, cy, 150, 142, mix(RUBBER, [255, 255, 255], 0.15));
      for (let i = 0; i < 40; i++) {
        const a = (i / 40) * Math.PI * 2;
        cv.circle(
          cx + Math.round(Math.cos(a) * 136),
          cy + Math.round(Math.sin(a) * 136),
          3,
          mix(RUBBER, [255, 255, 255], 0.22),
        );
      }
      break;
    case 'pump':
      cv.circle(cx, cy, 96, METAL);
      cv.circle(cx, cy, 40, METAL_DARK);
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        cv.roundedBar(
          cx + Math.round(Math.cos(a) * 66),
          cy + Math.round(Math.sin(a) * 66),
          64,
          26,
          STEEL,
          a + 0.8,
        );
      }
      cv.circle(cx, cy, 16, [70, 74, 80]);
      break;
    case 'radiator':
      cv.rect(cx - 210, cy - 110, cx + 210, cy + 110, [60, 62, 66]);
      for (let y = cy - 100; y < cy + 100; y += 12) cv.rect(cx - 200, y, cx + 200, y + 5, METAL);
      cv.rect(cx - 226, cy - 90, cx - 210, cy + 90, RUBBER);
      cv.rect(cx + 210, cy - 90, cx + 226, cy + 90, RUBBER);
      break;
    case 'alternator':
      cv.circle(cx, cy, 110, METAL);
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        cv.roundedBar(
          cx + Math.round(Math.cos(a) * 86),
          cy + Math.round(Math.sin(a) * 86),
          40,
          16,
          METAL_DARK,
          a,
        );
      }
      cv.circle(cx, cy, 54, STEEL);
      cv.circle(cx, cy, 24, RUBBER);
      break;
    case 'bulb':
      cv.circle(cx, cy - 60, 66, [235, 240, 245]);
      cv.circle(cx, cy - 60, 46, mix(brand, [255, 255, 255], 0.6));
      cv.rect(cx - 30, cy + 6, cx + 30, cy + 80, METAL);
      for (let i = 0; i < 3; i++)
        cv.rect(cx - 34, cy + 16 + i * 20, cx + 34, cy + 26 + i * 20, METAL_DARK);
      break;
    case 'lamp':
      cv.roundedBar(cx, cy, 340, 150, mix([200, 210, 220], brand, 0.12), -0.06);
      cv.circle(cx - 80, cy - 10, 52, [230, 236, 242]);
      cv.circle(cx + 70, cy - 10, 38, mix(brand, [255, 255, 255], 0.4));
      cv.rect(cx - 170, cy + 40, cx + 170, cy + 66, METAL_DARK);
      break;
    case 'bearing':
      cv.ring(cx, cy, 130, 96, STEEL);
      cv.ring(cx, cy, 92, 58, METAL_DARK);
      cv.ring(cx, cy, 54, 20, STEEL);
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2;
        cv.circle(
          cx + Math.round(Math.cos(a) * 75),
          cy + Math.round(Math.sin(a) * 75),
          10,
          [210, 214, 220],
        );
      }
      break;
    case 'joint':
      cv.circle(cx, cy - 40, 60, STEEL);
      cv.rect(cx - 14, cy + 10, cx + 14, cy + 130, METAL_DARK);
      cv.ring(cx, cy - 40, 60, 40, RUBBER);
      cv.circle(cx, cy - 40, 24, METAL);
      break;
    case 'blade':
      cv.roundedBar(cx, cy - 30, 380, 22, RUBBER, -0.1);
      cv.roundedBar(cx, cy + 10, 340, 18, mix(RUBBER, [255, 255, 255], 0.1), -0.1);
      cv.rect(cx - 30, cy - 48, cx + 30, cy - 20, METAL_DARK);
      break;
    case 'sensor':
      cv.rect(cx - 12, cy - 120, cx + 12, cy + 20, STEEL);
      cv.circle(cx, cy + 40, 30, METAL_DARK);
      for (let i = 0; i < 3; i++)
        cv.rect(cx - 20, cy + 24 + i * 12, cx + 20, cy + 30 + i * 12, RUBBER);
      cv.roundedBar(cx + 40, cy - 90, 130, 10, brand, -0.5);
      cv.rect(cx + 82, cy - 130, cx + 110, cy - 100, RUBBER);
      break;
    case 'gasket':
      cv.ring(cx, cy, 150, 110, mix(brand, [0, 0, 0], 0.3));
      cv.circle(cx - 120, cy - 80, 30, mix(brand, [0, 0, 0], 0.3));
      cv.circle(cx + 120, cy - 80, 30, mix(brand, [0, 0, 0], 0.3));
      cv.circle(cx - 120, cy - 80, 14, [240, 242, 245]);
      cv.circle(cx + 120, cy - 80, 14, [240, 242, 245]);
      break;
    case 'battery':
      cv.rect(cx - 150, cy - 100, cx + 150, cy + 110, RUBBER);
      cv.rect(cx - 150, cy - 100, cx + 150, cy - 60, brand);
      cv.rect(cx - 110, cy - 130, cx - 70, cy - 100, METAL_DARK);
      cv.rect(cx + 70, cy - 130, cx + 110, cy - 100, brand);
      cv.rect(cx - 130, cy - 20, cx - 40, cy + 60, mix(brand, [255, 255, 255], 0.5));
      break;
    case 'hose':
      cv.ring(cx, cy, 150, 108, RUBBER);
      cv.rect(cx - 180, cy - 40, cx - 100, cy + 20, RUBBER);
      cv.ring(cx, cy, 168, 150, METAL_DARK);
      break;
    case 'mirror':
      cv.roundedBar(cx - 40, cy, 220, 130, RUBBER, 0.1);
      cv.roundedBar(cx - 48, cy - 4, 200, 100, [200, 214, 226], 0.1);
      cv.rect(cx + 90, cy - 20, cx + 160, cy + 20, RUBBER);
      break;
  }
}

/**
 * Renders one deterministic studio-style product illustration.
 *
 * @param seed - Stable per-product seed (sku) so regeneration is identical.
 * @param shape - Part-shape silhouette family.
 * @returns PNG binary of a 640x640 RGB image.
 */
export function renderProductImage(seed: string, shape: ImageShape): Buffer {
  const hue = hashHue(seed);
  const brand = hueToRgb(hue);
  const backdrop = mix([238, 240, 243], [226, 229, 234], hue);
  const cv = new Canvas(SIZE, SIZE, backdrop);
  cv.gradientFloor(Math.round(SIZE * 0.68), mix(backdrop, [0, 0, 0], 0.12));
  // soft shadow ellipse under the part
  for (let y = 0; y < 26; y++) {
    const t = 1 - y / 26;
    cv.rect(
      SIZE / 2 - 150 - y * 2,
      Math.round(SIZE * 0.68) + y,
      SIZE / 2 + 150 + y * 2,
      Math.round(SIZE * 0.68) + y + 1,
      mix(backdrop, [40, 42, 46], 0.28 * t),
    );
  }
  drawShape(cv, shape, brand);
  return encodePng(cv.px, SIZE, SIZE);
}
