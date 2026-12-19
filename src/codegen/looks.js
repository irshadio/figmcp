// How a selectable item looks the other way, and the colour typed text
// takes: drawn from the design, the same for every platform.
import { visibleChildren } from './nodes.js';

const PAINT = /\b(fill|stroke)="([^"]+)"/g;

/** The colours an SVG paints [attr] with, in order of first use. */
function paints(svg, attr) {
  const out = [];
  for (const m of String(svg).matchAll(PAINT)) {
    const v = m[2];
    if (m[1] !== attr || /^(none|url\()/i.test(v) || out.includes(v)) continue;
    out.push(v);
  }
  return out;
}

/**
 * [svg] in [like]'s colours: each fill and stroke colour mapped to the one
 * [like] uses in the same order. Null when they paint with different numbers of colours.
 */
function recolored(svg, like) {
  const maps = {};
  for (const attr of ['fill', 'stroke']) {
    const from = paints(svg, attr);
    const to = paints(like, attr);
    if (from.length !== to.length) return null;
    maps[attr] = new Map(from.map((c, i) => [c, to[i]]));
  }
  return svg.replace(PAINT, (m, attr, v) => (maps[attr].has(v) ? `${attr}="${maps[attr].get(v)}"` : m));
}

function shifted(bounds, dx, dy) {
  return bounds ? { ...bounds, x: bounds.x + dx, y: bounds.y + dy } : bounds;
}

const imageHashes = (n) => (Array.isArray(n.fills) ? n.fills : []).filter((f) => f && f.type === 'IMAGE').map((f) => f.imageHash).join(',');

/**
 * [content] drawn the way [template] is drawn: the template's layers with
 * the content's texts, icons (in the template's colour) and images, at the
 * content's place. Ids get [suffix]. Null when the two are built differently.
 */
export function lookAs(template, content, suffix = ':alt') {
  const dx = (content.x || 0) - (template.x || 0);
  const dy = (content.y || 0) - (template.y || 0);
  const pair = (t, c) => {
    if (!t || !c || t.type !== c.type) return null;
    const out = { ...t, id: `${t.id}${suffix}`, x: (t.x || 0) + dx, y: (t.y || 0) + dy };
    if (t.svgBounds) out.svgBounds = shifted(t.svgBounds, dx, dy);
    if (t.renderBounds) out.renderBounds = shifted(t.renderBounds, dx, dy);
    if (t.type === 'TEXT') {
      if (t.characters !== c.characters) {
        const segs = Array.isArray(t.segments) ? t.segments : [];
        if (segs.length > 1) return null;
        out.characters = c.characters;
        if (segs.length) out.segments = [{ ...segs[0], characters: c.characters, start: 0, end: String(c.characters).length }];
      }
      // The content's text keeps its own box.
      Object.assign(out, { x: c.x, y: c.y, width: c.width, height: c.height });
      return out;
    }
    if (t.svg || c.svg) {
      if (!t.svg || !c.svg) return null;
      if (t.svg !== c.svg) {
        out.svg = recolored(c.svg, t.svg) || c.svg;
        out.svgBounds = c.svgBounds;
        Object.assign(out, { x: c.x, y: c.y, width: c.width, height: c.height });
      }
      return out;
    }
    if (t.render || c.render) {
      if (!t.render || !c.render) return null;
      if (t.render.base64 !== c.render.base64) Object.assign(out, { render: c.render, renderBounds: c.renderBounds, x: c.x, y: c.y });
    }
    if (imageHashes(c) && imageHashes(c) !== imageHashes(t)) out.fills = c.fills;
    const tk = visibleChildren(t);
    const ck = visibleChildren(c);
    if (tk.length !== ck.length) return null;
    if (tk.length) {
      const kids = tk.map((k, i) => pair(k, ck[i]));
      if (kids.some((k) => !k)) return null;
      out.children = kids;
    }
    return out;
  };
  const out = pair(template, content);
  if (!out) return null;
  // The item keeps its place and sizing in its parent.
  for (const k of ['x', 'y', 'width', 'height', 'layoutSizingHorizontal', 'layoutSizingVertical', 'layoutGrow', 'layoutAlign',
    'layoutPositioning', 'constraints']) {
    if (k in content) out[k] = content[k];
    else delete out[k];
  }
  return out;
}

/** The solid colour of a text node's first fill: { color, opacity }, or null. */
function textPaint(node) {
  const seg = (Array.isArray(node.segments) && node.segments[0]) || node;
  const fill = (Array.isArray(seg.fills) ? seg.fills : []).find((f) => f && f.visible !== false && f.type === 'SOLID');
  return fill ? { color: fill.color, opacity: fill.opacity ?? 1 } : null;
}

const key = (p) => (p ? ['r', 'g', 'b'].map((c) => Math.round(p.color[c] * 255)).join(',') + `/${Math.round((p.opacity ?? 1) * 100)}` : '');

/**
 * The colour typed text takes in a field whose placeholder is [placeholder]:
 * the colour most of the screen's other text is set in.
 */
export function inkOf(root, placeholder) {
  const avoid = key(textPaint(placeholder));
  const counts = new Map();
  const walk = (n) => {
    if (!n || n.visible === false) return;
    if (n.type === 'TEXT') {
      const p = textPaint(n);
      const k = key(p);
      if (p && k !== avoid && (p.color.r + p.color.g + p.color.b) < 2.4) {
        const e = counts.get(k) || { p, n: 0 };
        e.n += String(n.characters || '').length;
        counts.set(k, e);
      }
    }
    (n.children || []).forEach(walk);
  };
  walk(root);
  const best = [...counts.values()].sort((a, b) => b.n - a.n)[0];
  return best ? best.p : textPaint(placeholder);
}
