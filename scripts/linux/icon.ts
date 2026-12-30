// Draws Baton's icon without a Mac: the same picture as shell/icon.swift, worked out point by point. Whoever changes one changes the other.
//   bun scripts/linux/icon.ts --phone <folder>    icon-180.png and icon-512.png, for the phone
//   icon(px)                                       for scripts/linux/build.ts
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";

type RGBA = [r: number, g: number, b: number, a: number];
const hex = (h: number, a = 1): RGBA => [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255, a];
const mix = (a: RGBA, b: RGBA, t: number): RGBA => a.map((x, i) => x + (b[i] - x) * t) as RGBA;
const clamp = (x: number) => Math.min(1, Math.max(0, x));
/** Lays a colour over what is there. */
const over = (under: RGBA, c: RGBA): RGBA => {
  const a = c[3] + under[3] * (1 - c[3]);
  if (!a) return [0, 0, 0, 0];
  return [0, 1, 2].map((i) => (c[i] * c[3] + under[i] * under[3] * (1 - c[3])) / a).concat(a) as RGBA;
};
/** How far a point is from a rounded box around the origin; negative inside. */
const box = (x: number, y: number, w: number, h: number, r: number) => {
  const dx = Math.abs(x) - w / 2 + r,
    dy = Math.abs(y) - h / 2 + r;
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r;
};
/** What a blurred edge covers at this distance. */
const soft = (d: number, blur: number) => clamp(0.5 - d / blur) ** 1.4;

const TOP = hex(0x2b3038),
  BOTTOM = hex(0x0e1013),
  LIME = 0xb8f23a,
  TURN = Math.PI / 4;
/** The colour of one point. The picture is 1024 wide, and y grows upwards as on a Mac. `bleed`: the whole square, because the phone rounds it. */
function point(x: number, y: number, bleed: boolean): RGBA {
  if (bleed) {
    x = (x + 126) / 1.246;
    y = (y + 126) / 1.246;
  }
  const d = box(x - 512, y - 512, 824, 824, bleed ? 0 : 186);
  if (d > 0 && !bleed) return hex(0, 0.34 * soft(box(x - 512, y - 500, 824, 824, 186), 56));
  let c = mix(TOP, BOTTOM, clamp((924 - y) / 824));
  // The trail: the path of the swing, bright where the baton is now.
  const ax = x - 800,
    ay = y - 236,
    at = Math.atan2(ay, ax),
    from = Math.PI * 0.69,
    to = Math.PI * 0.99,
    end = (a: number) => Math.hypot(ax - 520 * Math.cos(a), ay - 520 * Math.sin(a)),
    off = at >= from && at <= to ? Math.abs(Math.hypot(ax, ay) - 520) : Math.min(end(from), end(to));
  if (off < 31) {
    const vx = 190,
      vy = 410;
    c = over(c, hex(LIME, clamp(((x - 280) * vx + (y - 250) * vy) / (vx * vx + vy * vy))));
  }
  // The baton, turned by an eighth, with its shadow.
  const bx = x - 556,
    by = y - 484,
    u = bx * Math.cos(TURN) + by * Math.sin(TURN),
    v = -bx * Math.sin(TURN) + by * Math.cos(TURN),
    sx = bx - 8,
    sy = by + 22,
    b = box(u, v, 572, 124, 62);
  c = over(
    c,
    hex(0, 0.6 * soft(box(sx * Math.cos(TURN) + sy * Math.sin(TURN), -sx * Math.sin(TURN) + sy * Math.cos(TURN), 572, 124, 62), 92)),
  );
  if (b < 0) {
    const t = clamp((62 - v) / 124);
    c = t < 0.55 ? mix(hex(0xffffff), hex(0xf4f6f8), t / 0.55) : mix(hex(0xf4f6f8), hex(0xcfd5dd), (t - 0.55) / 0.45);
  }
  if (!bleed && d > -4) c = over(c, hex(0xffffff, 0.1));
  return c;
}

function png(px: number, data: Uint8Array): Uint8Array {
  const chunk = (name: string, body: Uint8Array) => {
      const b = Buffer.alloc(body.length + 12);
      b.writeUInt32BE(body.length, 0);
      b.write(name, 4, "latin1");
      b.set(body, 8);
      b.writeUInt32BE(Bun.hash.crc32(b.subarray(4, body.length + 8)) >>> 0, body.length + 8);
      return b;
    },
    head = Buffer.alloc(13);
  head.writeUInt32BE(px, 0);
  head.writeUInt32BE(px, 4);
  head.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", head),
    chunk("IDAT", deflateSync(data, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
/** The icon as a PNG. Every point is the middle of several, more of them in a small picture. */
export function icon(px: number, bleed = false): Uint8Array {
  const n = px <= 64 ? 8 : px <= 256 ? 4 : 3,
    s = 1024 / px,
    out = Buffer.alloc(px * (px * 4 + 1));
  for (let j = 0, o = 0; j < px; j++) {
    o++; // no filter
    for (let i = 0; i < px; i++) {
      let r = 0,
        g = 0,
        b = 0,
        a = 0;
      for (let k = 0; k < n * n; k++) {
        const c = point((i + ((k % n) + 0.5) / n) * s, 1024 - (j + (Math.floor(k / n) + 0.5) / n) * s, bleed);
        r += c[0] * c[3];
        g += c[1] * c[3];
        b += c[2] * c[3];
        a += c[3];
      }
      for (const x of [r, g, b]) out[o++] = a ? Math.round((x / a) * 255) : 0;
      out[o++] = Math.round((a / (n * n)) * 255);
    }
  }
  return png(px, out);
}
if (import.meta.main) {
  const to = process.argv[3];
  if (process.argv[2] !== "--phone" || !to) {
    console.error("Usage: bun scripts/linux/icon.ts --phone <folder>");
    process.exit(2);
  }
  for (const n of [180, 512]) writeFileSync(join(to, `icon-${n}.png`), icon(n, true));
}
