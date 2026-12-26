import type { Font } from 'opentype.js';
import type { CrossSection, ManifoldToplevel } from 'manifold-3d';

type Vec = [number, number];
type Ring = Vec[];

export interface Options {
  text: string; width: number; bold: number; spacing: number;
  overlap: number; stagger: number; stick: number; offset: number;
  shape: string; side: string; shapeSize: number; nudge: number; outline: boolean;
  sizes: number[]; // % per line
}

const SIZE = 100;       // working font size before scaling to mm
const OVERLAP = 1;      // mm that joined parts sink into each other
const SNAP = 4;         // gaps up to this (mm): slide the part; larger: add a bridge
const BRIDGE = 2;       // bridge width, mm
const STICK = 5;        // stick width, mm

// One glyph outline -> polygon rings (font y points down, so flip it)
function glyphRings(font: Font, ch: string, x: number, y: number): Ring[] {
  const rings: Ring[] = [];
  let ring: Ring = [];
  let last: Vec = [0, 0];
  const push = (px: number, py: number) => { last = [px, py]; ring.push([px, -py]); };
  const close = () => { if (ring.length > 2) rings.push(ring); ring = []; };
  for (const c of font.charToGlyph(ch).getPath(x, y, SIZE).commands) {
    if (c.type === 'M') { close(); push(c.x, c.y); }
    else if (c.type === 'L') push(c.x, c.y);
    else if (c.type === 'Z') close();
    else {
      const [x0, y0] = last;
      for (let i = 1; i <= 8; i++) {
        const t = i / 8, u = 1 - t;
        if (c.type === 'Q') {
          push(u*u*x0 + 2*u*t*c.x1 + t*t*c.x, u*u*y0 + 2*u*t*c.y1 + t*t*c.y);
        } else {
          push(u*u*u*x0 + 3*u*u*t*c.x1 + 3*u*t*t*c.x2 + t*t*t*c.x,
               u*u*u*y0 + 3*u*u*t*c.y1 + 3*u*t*t*c.y2 + t*t*t*c.y);
        }
      }
    }
  }
  close();
  return rings;
}

// lines -> glyphs -> rings, every line centred on x = 0
function layout(font: Font, o: Options): Ring[][][] {
  const scale = SIZE / font.unitsPerEm;
  return o.text.split('\n').filter(l => l.trim()).map(text => {
    const placed: { ch: string; x: number }[] = [];
    let x = 0;
    let prev: ReturnType<Font['charToGlyph']> | undefined;
    for (const ch of text.trim()) {
      const g = font.charToGlyph(ch);
      if (prev) x += font.getKerningValue(prev, g) * scale + (o.spacing / 100) * SIZE;
      placed.push({ ch, x });
      x += (g.advanceWidth ?? 0) * scale;
      prev = g;
    }
    return placed.map(p => glyphRings(font, p.ch, p.x - x / 2, 0)).filter(r => r.length);
  }).filter(line => line.length);
}

// Closest pair of points between two shapes
function closest(a: Ring[], b: Ring[]) {
  let best = Infinity, p: Vec = [0, 0], q: Vec = [0, 0];
  const scan = (from: Ring[], to: Ring[], flip: boolean) => {
    for (const r of from) for (const v of r) for (const s of to) for (let i = 0; i < s.length; i++) {
      const u = s[i], w = s[(i + 1) % s.length];
      const dx = w[0] - u[0], dy = w[1] - u[1];
      const t = Math.max(0, Math.min(1, ((v[0]-u[0])*dx + (v[1]-u[1])*dy) / (dx*dx + dy*dy || 1)));
      const cx = u[0] + t*dx, cy = u[1] + t*dy;
      const d = (cx-v[0])**2 + (cy-v[1])**2;
      if (d < best) { best = d; p = flip ? [cx, cy] : v; q = flip ? v : [cx, cy]; }
    }
  };
  scan(a, b, false); // p is on a, q is on b
  scan(b, a, true);
  return { d: Math.sqrt(best), p, q };
}

// Keep attaching loose islands to the biggest part until only one piece is left
function connect({ CrossSection }: ManifoldToplevel, shape: CrossSection) {
  let joined = 0;
  for (; joined < 200; joined++) {
    const [main, ...rest] = shape.decompose()
      .filter(s => s.area() > 0.3)
      .sort((a, b) => b.area() - a.area());
    if (!rest.length) return { shape: main, joined };
    const mainRings = main.toPolygons() as Ring[];
    const gaps = rest.map(s => closest(s.toPolygons() as Ring[], mainRings));
    const i = gaps.reduce((m, g, k) => (g.d < gaps[m].d ? k : m), 0);
    const { d, p, q } = gaps[i];
    const parts = [main, ...rest];
    if (d < 0.01) {
      parts.push(CrossSection.circle(BRIDGE / 2, 24).translate(p));
    } else {
      const ux = (q[0] - p[0]) / d, uy = (q[1] - p[1]) / d;
      if (d <= SNAP) {
        parts[i + 1] = rest[i].translate([ux * (d + OVERLAP), uy * (d + OVERLAP)]);
      } else {
        const nx = -uy * BRIDGE / 2, ny = ux * BRIDGE / 2;
        const a: Vec = [p[0] - ux*OVERLAP, p[1] - uy*OVERLAP];
        const b: Vec = [q[0] + ux*OVERLAP, q[1] + uy*OVERLAP];
        parts.push(CrossSection.ofPolygons([[
          [a[0]+nx, a[1]+ny], [b[0]+nx, b[1]+ny], [b[0]-nx, b[1]-ny], [a[0]-nx, a[1]-ny],
        ]], 'NonZero'));
      }
    }
    shape = CrossSection.union(parts);
  }
  throw new Error('Could not join every part. Try tighter spacing.');
}

// Raise a line from below until it bites into the text above it
function tuckUnder(above: CrossSection, line: CrossSection, overlap: number) {
  const a = above.bounds(), b = line.bounds();
  const start = a.min[1] - b.max[1];
  for (let dy = start; dy < a.max[1] - b.min[1]; dy += 0.25) {
    const moved = line.translate([0, dy]);
    const hit = above.intersect(moved);
    const area = hit.area();
    hit.delete();
    if (area >= overlap) return moved;
    moved.delete();
  }
  return line.translate([0, start]); // they never meet: connect() adds a bridge
}

// A decorative shape centred on 0,0, scaled to the wanted width
function makeShape({ CrossSection }: ManifoldToplevel, o: Options) {
  const loop = (f: (t: number) => Vec, n = 120) => CrossSection.ofPolygons(
    [Array.from({ length: n }, (_, i) => f((i / n) * 2 * Math.PI))], 'NonZero');
  const polar = (r: number, t: number): Vec => [r * Math.sin(t), r * Math.cos(t)];
  let s: CrossSection;
  if (o.shape === 'heart') s = loop(t => [16 * Math.sin(t) ** 3,
    13 * Math.cos(t) - 5 * Math.cos(2*t) - 2 * Math.cos(3*t) - Math.cos(4*t)]);
  else if (o.shape === 'star') s = loop(t => polar(Math.round(t / (Math.PI / 5)) % 2 ? 0.45 : 1, t), 10);
  else if (o.shape === 'flower') s = loop(t => polar(0.65 + 0.35 * Math.abs(Math.sin(2.5 * t)), t));
  else s = CrossSection.circle(1, 96).subtract(CrossSection.circle(0.85, 96).translate([0.45, 0.2]));
  const b = s.bounds();
  s = s.translate([-(b.min[0] + b.max[0]) / 2, -(b.min[1] + b.max[1]) / 2])
    .scale(o.shapeSize / (b.max[0] - b.min[0]));
  return o.outline ? s.subtract(s.offset(-2.5, 'Round', 2, 24)) : s;
}

// Push a piece toward the text until the two overlap enough to hold
function slideIn(target: CrossSection, piece: CrossSection, [ux, uy]: Vec) {
  for (let d = 0; d < 60; d += 0.25) {
    const moved = piece.translate([ux * d, uy * d]);
    const hit = target.intersect(moved);
    const area = hit.area();
    hit.delete();
    if (area >= 6) return moved;
    moved.delete();
  }
  return piece; // no contact: connect() adds a bridge
}

function decorate(wasm: ManifoldToplevel, text: CrossSection, first: CrossSection, o: Options) {
  if (o.shape === 'none') return [];
  const piece = makeShape(wasm, o);
  const t = text.bounds(), f = first.bounds(), p = piece.bounds();
  const w = p.max[0], h = p.max[1];
  const y = f.max[1] - h + o.nudge;
  return (o.side === 'both' ? ['left', 'right'] : [o.side]).map(side => {
    if (side === 'top')
      return slideIn(text, piece.translate([(t.min[0] + t.max[0]) / 2 + o.nudge, t.max[1] + h]), [0, -1]);
    return side === 'left'
      ? slideIn(text, piece.translate([f.min[0] - w, y]), [1, 0])
      : slideIn(text, piece.translate([f.max[0] + w, y]), [-1, 0]);
  });
}

export function buildTopper(wasm: ManifoldToplevel, font: Font, o: Options) {
  const { CrossSection } = wasm;
  const lines = layout(font, o);
  if (!lines.length) throw new Error('Type some text first.');
  const xs = lines.flat(3).map(v => v[0]);
  const k = o.width / (Math.max(...xs) - Math.min(...xs));
  let joined = 0;
  let text: CrossSection | undefined;
  let first: CrossSection | undefined;
  for (const [row, glyphs] of lines.entries()) {
    const s = k * (o.sizes[row] || 100) / 100;
    const raw = CrossSection.union(glyphs.map(g => CrossSection.ofPolygons(
      g.map(r => r.map(([x, y]): Vec => [x * s, y * s])), 'NonZero')))
      .offset(o.bold, 'Round', 2, 24)
      .simplify(0.05);
    const own = connect(wasm, raw); // dots and loose letters stay with their own line
    joined += own.joined;
    const line = own.shape.translate([(row % 2 ? 0.5 : -0.5) * o.stagger, 0]);
    first ??= line;
    text = text ? text.add(tuckUnder(text, line, o.overlap)) : line;
  }
  const shape = text!;

  const b = shape.bounds();
  const cx = (b.min[0] + b.max[0]) / 2 + o.offset;
  const l = cx - STICK / 2, r = cx + STICK / 2;
  const end = b.min[1] - o.stick;
  const stickTo = (y: number) => CrossSection.ofPolygons(
    [[[l, y], [l, end + 10], [cx, end], [r, end + 10], [r, y]]], 'NonZero');
  const held = (s: CrossSection) => {
    const hit = shape.intersect(s);
    const area = hit.area();
    hit.delete();
    return area;
  };
  // raise the stick until it shares a solid patch with the lettering, not just a tail tip
  let top = b.min[1];
  let stick = stickTo(top);
  while (top < b.max[1] && held(stick) < 45) {
    stick.delete();
    stick = stickTo(top += 0.5);
  }

  const decor = decorate(wasm, shape, first!, o);
  const done = connect(wasm, CrossSection.union([shape, stick, ...decor]));
  return { shape: done.shape, joined: joined + done.joined };
}

// Manifold objects live in WASM memory and are never garbage-collected, so record and free them
export function trackMemory({ CrossSection: CS }: ManifoldToplevel) {
  const made = new Set<CrossSection>();
  const wrap = (target: any, names: string[]) => names.forEach(name => {
    const original = target[name];
    target[name] = function (this: unknown, ...args: unknown[]) {
      const out = original.apply(this, args);
      for (const o of [out].flat()) made.add(o);
      return out;
    };
  });
  wrap(CS, ['union', 'ofPolygons', 'circle']);
  wrap(CS.prototype, ['add', 'subtract', 'intersect', 'offset', 'simplify', 'translate', 'scale', 'decompose']);
  return (keep?: CrossSection) => {
    for (const o of made) {
      if (o === keep) continue;
      try { o.delete(); } catch { /* already freed */ }
      made.delete(o);
    }
  };
}