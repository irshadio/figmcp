// Layers of a phone mock-up that the operating system draws, not the app:
// the status bar and the home indicator.
import { inFlow, isAutoLayout } from './layout.js';
import { visibleChildren } from './nodes.js';

const CLOCK = /^\s*\d{1,2}:\d{2}\s*$/;
const MAX_DEPTH = 3;

function hasClock(node) {
  if (!node || node.visible === false) return false;
  if (node.type === 'TEXT') return CLOCK.test(String(node.characters || ''));
  return (node.children || []).some(hasClock);
}

/**
 * [{ id, name, kind, box: [x, y, width, height] }] for the status bars and
 * home indicators of a phone-sized [root] (positions relative to it).
 */
export function systemUi(root) {
  const out = [];
  if (!root || !(root.width >= 300 && root.width <= 480) || !Array.isArray(root.children)) return out;
  const rx = root.x || 0;
  const ry = root.y || 0;
  const walk = (n, depth) => {
    if (!n || n.visible === false || typeof n.y !== 'number') return;
    const name = String(n.name || '');
    const top = n.y - ry;
    const bottom = ry + root.height - (n.y + n.height);
    const box = [n.x - rx, top, n.width, n.height].map((v) => Math.round(v * 100) / 100);
    const bar = n.type !== 'TEXT' && top <= 4 && n.height <= 70 && n.width >= root.width * 0.8 && hasClock(n);
    if (/status ?bar/i.test(name) || bar) {
      out.push({ id: n.id, name: n.name, kind: 'status bar', box });
      return;
    }
    if (/home ?indicator/i.test(name) && bottom <= 40) {
      out.push({ id: n.id, name: n.name, kind: 'home indicator', box });
      return;
    }
    if (depth < MAX_DEPTH) (n.children || []).forEach((c) => walk(c, depth + 1));
  };
  root.children.forEach((c) => walk(c, 1));
  return out;
}

/** Whether [id] is a descendant of [node]. */
export function holds(node, id) {
  return (node.children || []).some((c) => c.id === id || holds(c, id));
}

/**
 * [c], a layer of [screen], without the room of the phone's own UI drawn
 * inside it: a header holding the status bar starts below it, a layer
 * holding the home indicator ends above it. A column's padding is set so
 * its first and last remaining children keep their places.
 */
export function withoutSystemUi(c, screen, chrome) {
  let out = c;
  const column = isAutoLayout(c) && c.layoutMode === 'VERTICAL';
  const remaining = (skip) => visibleChildren(c).filter((k) => inFlow(k, c) && k.id !== skip.id && !holds(k, skip.id));
  const status = chrome.find((s) => s.kind === 'status bar' && holds(c, s.id));
  if (status && c.y - screen.y <= status.box[1] + 1) {
    const cut = status.box[1] + status.box[3] - (c.y - screen.y);
    if (cut > 0 && cut < c.height) {
      out = { ...out, y: c.y + cut, height: c.height - cut };
      if (column) {
        const next = remaining(status)[0];
        out.paddingTop = next ? Math.max(0, next.y - out.y) : 0;
      }
    }
  }
  const home = chrome.find((s) => s.kind === 'home indicator' && holds(c, s.id));
  if (home) {
    const cut = c.y - screen.y + c.height - home.box[1];
    if (cut > 0 && cut < out.height) {
      out = { ...out, height: out.height - cut };
      const list = column ? remaining(home) : [];
      const prev = list[list.length - 1];
      if (prev && visibleChildren(c).some((k) => k.id === home.id)) out.paddingBottom = Math.max(0, out.y + out.height - (prev.y + prev.height));
    }
  }
  return out;
}
