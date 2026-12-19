// SVG (as Figma exports it) to an Android VectorDrawable. Transforms are
// applied to the path data, so the drawable needs no group transforms;
// arcs become cubic curves. Filters and masks are left out and reported.

const DEFAULTS = {
  fill: '#000000', stroke: 'none', 'stroke-width': '1', opacity: '1', 'fill-opacity': '1',
  'stroke-opacity': '1', 'fill-rule': 'nonzero', 'stroke-linecap': 'butt', 'stroke-linejoin': 'miter',
  'stroke-miterlimit': '4',
};
const INHERITED = ['fill', 'stroke', 'stroke-width', 'fill-opacity', 'stroke-opacity', 'fill-rule',
  'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit'];
const NAMED = {
  black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000', blue: '#0000ff', gray: '#808080',
  grey: '#808080', transparent: '#00000000',
};
const IDENTITY = [1, 0, 0, 1, 0, 0];

// XML.

function decode(s) {
  return s.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-f]+);/gi, (m, e) => {
    const map = { lt: '<', gt: '>', amp: '&', quot: '"', apos: '\'' };
    if (map[e.toLowerCase()]) return map[e.toLowerCase()];
    return String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
  });
}

/** The element tree of an SVG document: { tag, attrs, children }. */
export function parseXml(text) {
  const root = { tag: '#root', attrs: {}, children: [] };
  const stack = [root];
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[[\s\S]*?\]\]>|<!DOCTYPE[^>]*>|<\/([\w:.-]+)\s*>|<([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
  let m;
  while ((m = re.exec(text))) {
    if (m[1]) {
      if (stack.length > 1) stack.pop();
    } else if (m[2]) {
      const attrs = {};
      for (const a of m[3].matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[a[1]] = decode(a[2] ?? a[3]);
      const el = { tag: m[2], attrs, children: [] };
      stack[stack.length - 1].children.push(el);
      if (!m[4]) stack.push(el);
    }
  }
  return root.children.find((c) => c.tag === 'svg') || null;
}

function styleAttrs(el) {
  const out = { ...el.attrs };
  if (el.attrs.style) {
    for (const part of el.attrs.style.split(';')) {
      const i = part.indexOf(':');
      if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
    }
  }
  return out;
}

// Matrices [a, b, c, d, e, f]: x' = a x + c y + e, y' = b x + d y + f.

function multiply(m, n) {
  return [
    m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

function applyM(m, x, y) {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

/** The matrix of an SVG transform attribute. */
export function parseTransform(text) {
  let m = IDENTITY;
  if (!text) return m;
  for (const t of String(text).matchAll(/(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g)) {
    const v = t[2].split(/[\s,]+/).filter(Boolean).map(Number);
    let n = IDENTITY;
    switch (t[1]) {
      case 'matrix': n = v.length === 6 ? v : IDENTITY; break;
      case 'translate': n = [1, 0, 0, 1, v[0] || 0, v[1] || 0]; break;
      case 'scale': n = [v[0] ?? 1, 0, 0, v[1] ?? v[0] ?? 1, 0, 0]; break;
      case 'rotate': {
        const a = ((v[0] || 0) * Math.PI) / 180;
        const r = [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0];
        n = v.length >= 3 ? multiply(multiply([1, 0, 0, 1, v[1], v[2]], r), [1, 0, 0, 1, -v[1], -v[2]]) : r;
        break;
      }
      case 'skewX': n = [1, 0, Math.tan(((v[0] || 0) * Math.PI) / 180), 1, 0, 0]; break;
      case 'skewY': n = [1, Math.tan(((v[0] || 0) * Math.PI) / 180), 0, 1, 0, 0]; break;
      default: break;
    }
    m = multiply(m, n);
  }
  return m;
}

// Path data.

function tokenize(d) {
  const out = [];
  const re = /([MmLlHhVvCcSsQqTtAaZz])|([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/g;
  let m;
  while ((m = re.exec(d))) out.push(m[1] ? { cmd: m[1] } : { num: Number(m[2]), at: m.index, text: m[2] });
  return out;
}

// Arc flags may be written without separators ("a1 1 0 011 1"): a flag
// token longer than one digit is split.
function splitFlags(tokens, i) {
  const t = tokens[i];
  if (!t || t.num === undefined || t.text.length <= 1 || !/^[01]/.test(t.text)) return;
  tokens.splice(i, 1, { num: Number(t.text[0]), text: t.text[0] }, { num: Number(t.text.slice(1)), text: t.text.slice(1) });
}

function arcToCubics(x1, y1, rx, ry, phi, large, sweep, x2, y2) {
  if (rx === 0 || ry === 0) return [[x1, y1, x2, y2, x2, y2]];
  const rad = (phi * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = (x1 - x2) / 2;
  const dy = (y1 - y2) / 2;
  const x1p = cos * dx + sin * dy;
  const y1p = -sin * dx + cos * dy;
  rx = Math.abs(rx);
  ry = Math.abs(ry);
  const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lambda > 1) {
    rx *= Math.sqrt(lambda);
    ry *= Math.sqrt(lambda);
  }
  const num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
  const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
  let coef = Math.sqrt(Math.max(0, num / den));
  if (large === sweep) coef = -coef;
  const cxp = (coef * rx * y1p) / ry;
  const cyp = (-coef * ry * x1p) / rx;
  const cx = cos * cxp - sin * cyp + (x1 + x2) / 2;
  const cy = sin * cxp + cos * cyp + (y1 + y2) / 2;
  const angle = (ux, uy, vx, vy) => {
    const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    return a;
  };
  const t1 = angle(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let dt = angle((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!sweep && dt > 0) dt -= 2 * Math.PI;
  else if (sweep && dt < 0) dt += 2 * Math.PI;
  const segments = Math.max(1, Math.ceil(Math.abs(dt) / (Math.PI / 2) - 1e-9));
  const delta = dt / segments;
  const k = (4 / 3) * Math.tan(delta / 4);
  const point = (t) => [cx + rx * Math.cos(t) * cos - ry * Math.sin(t) * sin, cy + rx * Math.cos(t) * sin + ry * Math.sin(t) * cos];
  const deriv = (t) => [-rx * Math.sin(t) * cos - ry * Math.cos(t) * sin, -rx * Math.sin(t) * sin + ry * Math.cos(t) * cos];
  const out = [];
  let t = t1;
  for (let i = 0; i < segments; i++) {
    const [px, py] = point(t);
    const [qx, qy] = point(t + delta);
    const [dx1, dy1] = deriv(t);
    const [dx2, dy2] = deriv(t + delta);
    out.push([px + k * dx1, py + k * dy1, qx - k * dx2, qy - k * dy2, qx, qy]);
    t += delta;
  }
  return out;
}

/** Path data as absolute segments: ['M', x, y], ['L', x, y], ['C', 6 numbers], ['Q', 4 numbers], ['Z']. */
export function parsePath(d) {
  const tokens = tokenize(String(d || ''));
  const out = [];
  let i = 0;
  let cmd = null;
  let x = 0;
  let y = 0;
  let sx = 0;
  let sy = 0;
  let lastC = null;
  let lastQ = null;
  const nums = (n) => {
    const v = [];
    for (let k = 0; k < n; k++) {
      const t = tokens[i];
      if (!t || t.num === undefined) return null;
      v.push(t.num);
      i++;
    }
    return v;
  };
  while (i < tokens.length) {
    if (tokens[i].cmd) {
      cmd = tokens[i].cmd;
      i++;
      if (cmd === 'Z' || cmd === 'z') {
        out.push(['Z']);
        x = sx;
        y = sy;
        lastC = lastQ = null;
        continue;
      }
    } else if (!cmd) {
      break;
    }
    const rel = cmd === cmd.toLowerCase();
    const C = cmd.toUpperCase();
    let v;
    if (C === 'A') {
      splitFlags(tokens, i + 3);
      splitFlags(tokens, i + 4);
    }
    const count = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7 }[C];
    if (!count || !(v = nums(count))) break;
    const ox = rel ? x : 0;
    const oy = rel ? y : 0;
    switch (C) {
      case 'M':
        x = v[0] + ox; y = v[1] + oy; sx = x; sy = y;
        out.push(['M', x, y]);
        cmd = rel ? 'l' : 'L';
        lastC = lastQ = null;
        break;
      case 'L': x = v[0] + ox; y = v[1] + oy; out.push(['L', x, y]); lastC = lastQ = null; break;
      case 'H': x = v[0] + (rel ? x : 0); out.push(['L', x, y]); lastC = lastQ = null; break;
      case 'V': y = v[0] + (rel ? y : 0); out.push(['L', x, y]); lastC = lastQ = null; break;
      case 'C': {
        const s = [v[0] + ox, v[1] + oy, v[2] + ox, v[3] + oy, v[4] + ox, v[5] + oy];
        out.push(['C', ...s]);
        lastC = [s[2], s[3]]; lastQ = null; x = s[4]; y = s[5];
        break;
      }
      case 'S': {
        const c1 = lastC ? [2 * x - lastC[0], 2 * y - lastC[1]] : [x, y];
        const s = [c1[0], c1[1], v[0] + ox, v[1] + oy, v[2] + ox, v[3] + oy];
        out.push(['C', ...s]);
        lastC = [s[2], s[3]]; lastQ = null; x = s[4]; y = s[5];
        break;
      }
      case 'Q': {
        const s = [v[0] + ox, v[1] + oy, v[2] + ox, v[3] + oy];
        out.push(['Q', ...s]);
        lastQ = [s[0], s[1]]; lastC = null; x = s[2]; y = s[3];
        break;
      }
      case 'T': {
        const c = lastQ ? [2 * x - lastQ[0], 2 * y - lastQ[1]] : [x, y];
        const s = [c[0], c[1], v[0] + ox, v[1] + oy];
        out.push(['Q', ...s]);
        lastQ = c; lastC = null; x = s[2]; y = s[3];
        break;
      }
      case 'A': {
        const ex = v[5] + ox;
        const ey = v[6] + oy;
        for (const c of arcToCubics(x, y, v[0], v[1], v[2], Boolean(v[3]), Boolean(v[4]), ex, ey)) out.push(['C', ...c]);
        x = ex; y = ey; lastC = lastQ = null;
        break;
      }
      default: break;
    }
  }
  return out;
}

function fmt(v) {
  const n = Math.round(v * 1000) / 1000;
  return Object.is(n, -0) ? '0' : String(n);
}

/** Path data for absolute segments, transformed by [m]. */
export function pathData(segments, m = IDENTITY) {
  return segments.map((s) => {
    if (s[0] === 'Z') return 'Z';
    const pts = [];
    for (let k = 1; k < s.length; k += 2) pts.push(...applyM(m, s[k], s[k + 1]));
    return `${s[0]}${pts.map(fmt).join(',')}`;
  }).join(' ');
}

function n(v, fallback = 0) {
  const x = parseFloat(v);
  return Number.isFinite(x) ? x : fallback;
}

/** Absolute segments of a basic shape element, or null. */
function shapeSegments(el) {
  const a = el.attrs;
  switch (el.tag) {
    case 'path': return parsePath(a.d);
    case 'rect': {
      const x = n(a.x);
      const y = n(a.y);
      const w = n(a.width);
      const h = n(a.height);
      if (w <= 0 || h <= 0) return null;
      let rx = a.rx !== undefined ? n(a.rx) : a.ry !== undefined ? n(a.ry) : 0;
      let ry = a.ry !== undefined ? n(a.ry) : rx;
      rx = Math.min(rx, w / 2);
      ry = Math.min(ry, h / 2);
      if (!rx || !ry) return [['M', x, y], ['L', x + w, y], ['L', x + w, y + h], ['L', x, y + h], ['Z']];
      return parsePath(`M${x + rx},${y} H${x + w - rx} A${rx},${ry} 0 0 1 ${x + w},${y + ry} V${y + h - ry} ` +
        `A${rx},${ry} 0 0 1 ${x + w - rx},${y + h} H${x + rx} A${rx},${ry} 0 0 1 ${x},${y + h - ry} V${y + ry} ` +
        `A${rx},${ry} 0 0 1 ${x + rx},${y} Z`);
    }
    case 'circle':
    case 'ellipse': {
      const cx = n(a.cx);
      const cy = n(a.cy);
      const rx = el.tag === 'circle' ? n(a.r) : n(a.rx);
      const ry = el.tag === 'circle' ? n(a.r) : n(a.ry);
      if (rx <= 0 || ry <= 0) return null;
      return parsePath(`M${cx - rx},${cy} A${rx},${ry} 0 1 0 ${cx + rx},${cy} A${rx},${ry} 0 1 0 ${cx - rx},${cy} Z`);
    }
    case 'line': return [['M', n(a.x1), n(a.y1)], ['L', n(a.x2), n(a.y2)]];
    case 'polyline':
    case 'polygon': {
      const v = String(a.points || '').split(/[\s,]+/).filter(Boolean).map(Number);
      if (v.length < 4) return null;
      const out = [['M', v[0], v[1]]];
      for (let k = 2; k + 1 < v.length; k += 2) out.push(['L', v[k], v[k + 1]]);
      if (el.tag === 'polygon') out.push(['Z']);
      return out;
    }
    default: return null;
  }
}

function bounds(segments) {
  let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
  for (const s of segments) {
    for (let k = 1; k < s.length; k += 2) {
      x0 = Math.min(x0, s[k]); x1 = Math.max(x1, s[k]);
      y0 = Math.min(y0, s[k + 1]); y1 = Math.max(y1, s[k + 1]);
    }
  }
  return Number.isFinite(x0) ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : { x: 0, y: 0, w: 1, h: 1 };
}

// Colours.

function hex2(v) {
  return Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0').toUpperCase();
}

/** { r, g, b, a } (0..1) of an SVG colour, or null for none. */
export function parseColor(value) {
  if (value === undefined || value === null) return null;
  let v = String(value).trim().toLowerCase();
  if (!v || v === 'none') return null;
  if (NAMED[v]) v = NAMED[v];
  if (v === 'currentcolor') v = '#000000';
  let m = /^#([0-9a-f]{3,8})$/.exec(v);
  if (m) {
    let h = m[1];
    if (h.length === 3 || h.length === 4) h = h.split('').map((c) => c + c).join('');
    const num = (i) => parseInt(h.slice(i, i + 2), 16) / 255;
    return { r: num(0), g: num(2), b: num(4), a: h.length === 8 ? num(6) : 1 };
  }
  m = /^rgba?\(([^)]*)\)$/.exec(v);
  if (m) {
    const p = m[1].split(/[\s,/]+/).filter(Boolean);
    const ch = (s) => (s.endsWith('%') ? parseFloat(s) / 100 : parseFloat(s) / 255);
    return { r: ch(p[0]), g: ch(p[1]), b: ch(p[2]), a: p[3] !== undefined ? (p[3].endsWith('%') ? parseFloat(p[3]) / 100 : parseFloat(p[3])) : 1 };
  }
  return null;
}

function androidColor(c, alpha = 1) {
  return `#${hex2(c.a * alpha)}${hex2(c.r)}${hex2(c.g)}${hex2(c.b)}`;
}

/**
 * The VectorDrawable XML for [svgText]: { xml, warnings }, or null when the
 * SVG has nothing a vector drawable can draw.
 */
export function svgToVector(svgText) {
  const svg = parseXml(String(svgText || ''));
  if (!svg) return null;
  const warnings = new Set();
  const ids = new Map();
  const index = (el) => {
    if (el.attrs.id) ids.set(el.attrs.id, el);
    el.children.forEach(index);
  };
  index(svg);
  const vb = String(svg.attrs.viewBox || '').split(/[\s,]+/).filter(Boolean).map(Number);
  const vw = vb.length === 4 ? vb[2] : n(svg.attrs.width, 24);
  const vh = vb.length === 4 ? vb[3] : n(svg.attrs.height, 24);
  const width = n(svg.attrs.width, vw);
  const height = n(svg.attrs.height, vh);
  const base = vb.length === 4 && (vb[0] || vb[1]) ? [1, 0, 0, 1, -vb[0], -vb[1]] : IDENTITY;
  const ref = (v) => {
    const m = /url\(\s*#([^)\s]+)\s*\)/.exec(String(v || ''));
    return m ? ids.get(m[1]) || null : null;
  };

  const gradientXml = (g, m, segs, alpha, pad) => {
    const attrs = styleAttrs(g);
    const stops = [];
    const collect = (el) => {
      const href = el.attrs.href || el.attrs['xlink:href'];
      const own = el.children.filter((c) => c.tag === 'stop');
      if (own.length) return own;
      const parent = href && ids.get(href.replace(/^#/, ''));
      return parent ? collect(parent) : [];
    };
    for (const s of collect(g)) {
      const sa = styleAttrs(s);
      const c = parseColor(sa['stop-color'] || '#000000') || { r: 0, g: 0, b: 0, a: 0 };
      const off = String(sa.offset || '0');
      stops.push({ offset: off.endsWith('%') ? parseFloat(off) / 100 : n(off), color: androidColor(c, n(sa['stop-opacity'], 1) * alpha) });
    }
    if (!stops.length) return null;
    const box = attrs.gradientUnits === 'userSpaceOnUse' ? null : bounds(segs);
    const unit = (v, axis) => {
      const s = String(v);
      const f = s.endsWith('%') ? parseFloat(s) / 100 : n(s);
      if (!box) return s.endsWith('%') ? f * (axis === 'x' ? vw : vh) : f;
      return axis === 'x' ? box.x + f * box.w : box.y + f * box.h;
    };
    const gm = multiply(m, parseTransform(attrs.gradientTransform));
    const items = stops.map((s) => `${pad}    <item android:offset="${fmt(Math.max(0, Math.min(1, s.offset)))}" android:color="${s.color}"/>`).join('\n');
    if (g.tag === 'linearGradient') {
      const [x1, y1] = applyM(gm, unit(attrs.x1 ?? '0%', 'x'), unit(attrs.y1 ?? '0%', 'y'));
      const [x2, y2] = applyM(gm, unit(attrs.x2 ?? '100%', 'x'), unit(attrs.y2 ?? '0%', 'y'));
      return `${pad}<gradient android:type="linear" android:startX="${fmt(x1)}" android:startY="${fmt(y1)}" ` +
        `android:endX="${fmt(x2)}" android:endY="${fmt(y2)}">\n${items}\n${pad}</gradient>`;
    }
    const cx = unit(attrs.cx ?? '50%', 'x');
    const cy = unit(attrs.cy ?? '50%', 'y');
    const r = attrs.r !== undefined ? (box ? n(String(attrs.r).replace('%', '')) * (String(attrs.r).endsWith('%') ? 0.01 : 1) * Math.max(box.w, box.h) : unit(attrs.r, 'x')) : (box ? 0.5 * Math.max(box.w, box.h) : 0.5 * vw);
    const [ccx, ccy] = applyM(gm, cx, cy);
    const sx = Math.hypot(gm[0], gm[1]);
    const sy = Math.hypot(gm[2], gm[3]);
    if (Math.abs(sx - sy) > 0.02 * Math.max(sx, sy)) warnings.add('an elliptical radial gradient in a vector is drawn as a circle');
    return `${pad}<gradient android:type="radial" android:centerX="${fmt(ccx)}" android:centerY="${fmt(ccy)}" ` +
      `android:gradientRadius="${fmt(Math.max(0.001, r * (sx + sy) / 2))}">\n${items}\n${pad}</gradient>`;
  };

  const clipData = (clip, m) => {
    const parts = [];
    const cm = multiply(m, parseTransform(clip.attrs.transform));
    const walk = (el, em) => {
      const own = multiply(em, parseTransform(el.attrs.transform));
      if (el.tag === 'g') el.children.forEach((c) => walk(c, own));
      else if (el.tag === 'use') {
        const target = ids.get(String(el.attrs.href || el.attrs['xlink:href'] || '').replace(/^#/, ''));
        if (target) walk(target, own);
      } else {
        const segs = shapeSegments(el);
        if (segs) parts.push(pathData(segs, own));
      }
    };
    clip.children.forEach((c) => walk(c, cm));
    return parts.join(' ');
  };

  // A mask that only shows a box covering the whole drawing changes nothing.
  const trivialMask = (mask) => {
    const shapes = mask.children.filter((c) => c.tag !== 'defs');
    if (shapes.length !== 1 || shapes[0].tag !== 'rect') return false;
    const a = shapes[0].attrs;
    const c = parseColor(styleAttrs(shapes[0]).fill ?? '#000');
    return c && n(a.x) <= 0 && n(a.y) <= 0 && n(a.width) >= vw && n(a.height) >= vh && !shapes[0].attrs.transform;
  };

  const out = [];
  let paths = 0;
  const walk = (el, inherited, m, alpha, depth) => {
    const own = styleAttrs(el);
    if (own.display === 'none' || own.visibility === 'hidden') return;
    const style = { ...inherited };
    for (const k of INHERITED) if (own[k] !== undefined) style[k] = own[k];
    const em = multiply(m, parseTransform(el.attrs.transform));
    const a = alpha * n(own.opacity, 1);
    const pad = '    '.repeat(depth);
    if (own.filter) warnings.add('a filter (shadow or blur) inside a vector is left out');
    if (own.mask) {
      const mask = ref(own.mask);
      if (mask && !trivialMask(mask)) warnings.add('a mask inside a vector is left out');
    }
    const clip = own['clip-path'] ? ref(own['clip-path']) : null;
    const open = clip ? clipData(clip, em) : '';
    let inner = depth;
    if (open) {
      out.push(`${pad}<group>`, `${pad}    <clip-path android:pathData="${open}"/>`);
      inner = depth + 1;
    }
    if (el.tag === 'g' || el.tag === 'svg' || el.tag === 'a') {
      el.children.forEach((c) => walk(c, style, em, a, inner));
    } else if (el.tag === 'use') {
      const target = ids.get(String(el.attrs.href || el.attrs['xlink:href'] || '').replace(/^#/, ''));
      const shift = multiply(em, [1, 0, 0, 1, n(el.attrs.x), n(el.attrs.y)]);
      if (target) walk(target, style, shift, a, inner);
    } else if (['defs', 'clipPath', 'mask', 'filter', 'linearGradient', 'radialGradient', 'title', 'desc', 'metadata', 'style'].includes(el.tag)) {
      // Referenced from elsewhere.
    } else if (el.tag === 'image' || el.tag === 'text' || el.tag === 'pattern' || el.tag === 'foreignObject') {
      warnings.add(`an ${el.tag} inside a vector is left out`);
    } else {
      const segs = shapeSegments(el);
      if (segs && segs.length) {
        const p = `${'    '.repeat(inner)}`;
        const attrs = [`android:pathData="${pathData(segs, em)}"`];
        const kids = [];
        const paint = (key, alphaKey, colorAttr, alphaAttr) => {
          const value = style[key];
          const g = ref(value);
          const extra = n(style[alphaKey], 1) * a;
          if (g && (g.tag === 'linearGradient' || g.tag === 'radialGradient')) {
            const grad = gradientXml(g, em, segs, extra, `${p}        `);
            if (grad) kids.push(`${p}    <aapt:attr name="${colorAttr}">\n${grad}\n${p}    </aapt:attr>`);
            return Boolean(grad);
          }
          if (g) {
            warnings.add('a pattern paint inside a vector is left out');
            return false;
          }
          const c = parseColor(value);
          if (!c) return false;
          attrs.push(`${colorAttr}="${androidColor(c)}"`);
          if (extra < 1) attrs.push(`${alphaAttr}="${fmt(extra)}"`);
          return true;
        };
        const filled = paint('fill', 'fill-opacity', 'android:fillColor', 'android:fillAlpha');
        if (filled && style['fill-rule'] === 'evenodd') attrs.push('android:fillType="evenOdd"');
        const stroked = paint('stroke', 'stroke-opacity', 'android:strokeColor', 'android:strokeAlpha');
        if (stroked) {
          const scale = Math.sqrt(Math.abs(em[0] * em[3] - em[1] * em[2])) || 1;
          attrs.push(`android:strokeWidth="${fmt(n(style['stroke-width'], 1) * scale)}"`);
          if (style['stroke-linecap'] !== 'butt') attrs.push(`android:strokeLineCap="${style['stroke-linecap']}"`);
          if (style['stroke-linejoin'] !== 'miter') attrs.push(`android:strokeLineJoin="${style['stroke-linejoin']}"`);
          if (n(style['stroke-miterlimit'], 4) !== 4) attrs.push(`android:strokeMiterLimit="${fmt(n(style['stroke-miterlimit'], 4))}"`);
          if (own['stroke-dasharray'] && own['stroke-dasharray'] !== 'none') warnings.add('a dashed stroke inside a vector is drawn solid');
        }
        if (filled || stroked) {
          paths++;
          out.push(kids.length
            ? `${p}<path\n${attrs.map((x) => `${p}    ${x}`).join('\n')}>\n${kids.join('\n')}\n${p}</path>`
            : `${p}<path ${attrs.join(' ')}/>`);
        }
      }
    }
    if (open) out.push(`${pad}</group>`);
  };
  walk(svg, { ...DEFAULTS }, base, 1, 1);
  if (!paths) return null;
  const aapt = out.some((l) => l.includes('aapt:attr'));
  const head = `<vector xmlns:android="http://schemas.android.com/apk/res/android"${aapt ? '\n    xmlns:aapt="http://schemas.android.com/aapt"' : ''}\n` +
    `    android:width="${fmt(width)}dp"\n    android:height="${fmt(height)}dp"\n` +
    `    android:viewportWidth="${fmt(vw)}"\n    android:viewportHeight="${fmt(vh)}">`;
  return { xml: `${head}\n${out.join('\n')}\n</vector>\n`, warnings: [...warnings] };
}

