// A phone screen's parts that stay in place and the sections that stack
// between them, read from the design the same way for every platform.
import { visibleChildren } from './nodes.js';
import { stretchesOnScreen } from './page.js';

const r2 = (v) => Math.round(v * 100) / 100;

export const hasId = (n, id) => Boolean(n) && (n.id === id || (n.children || []).some((c) => hasId(c, id)));
const opaque = (n) => (Array.isArray(n.fills) ? n.fills : [])
  .some((f) => f && f.visible !== false && f.type !== 'IMAGE' && (f.opacity ?? 1) > 0.95 && (!f.color || (f.color.a ?? 1) > 0.95));
const BOTTOM_BAR = /tab ?bar|bottom|nav|input|composer|toolbar|footer|action ?bar|cta/i;

/**
 * The screen's app bar and bottom bar, children of [root] that stay in
 * place: { top, bottom }. The app bar spans the width at the top with an
 * opaque background (content scrolls under it) and nothing drawn over it; the bottom bar spans the
 * width at the bottom and is a tab bar, holds a text field or button, or
 * is named as a bar. Both are at most 160 high.
 */
export function barsOf(root, roles) {
  const kids = visibleChildren(root);
  if (kids.length < 2) return {};
  const boxOf = (n) => (n.barRoom ? n.barRoom.original : n);
  const spans = (n) => { const b = boxOf(n); return b.x - root.x <= 3 && b.x - root.x + b.width >= root.width - 3 && b.height <= 160; };
  const role = (n, kinds) => [...roles.values()].some((r) => kinds.includes(r.role) && hasId(n, r.id));
  // A layer drawn over the bar (a card tucked under a hero) makes it part of the page.
  const covered = (n) => {
    const a = boxOf(n);
    return kids.slice(kids.indexOf(n) + 1).some((k) => {
      const b = boxOf(k);
      return b.y < a.y + a.height - 0.5 && a.y < b.y + b.height - 0.5 && b.x < a.x + a.width - 0.5 && a.x < b.x + b.width - 0.5;
    });
  };
  const top = kids.find((n) => spans(n) && boxOf(n).y - root.y <= 1 && opaque(n) && hasTextIn(n) && !covered(n));
  const bottom = kids.find((n) => {
    const b = boxOf(n);
    if (n === top || !spans(n) || b.y - root.y + b.height < root.height - 40) return false;
    return role(n, ['tabBar', 'textInput']) || (BOTTOM_BAR.test(n.name) && (hasTextIn(n) || role(n, ['button', 'iconButton'])));
  });
  return { top, bottom };
}

/** [n] kept at the bottom of the screen. */
export function toBottom(n) {
  const down = (c) => ({ ...c, constraints: { ...(c.constraints || {}), vertical: 'MAX' } });
  const out = down(n);
  if (n.barRoom) out.barRoom = { ...n.barRoom, original: down(n.barRoom.original) };
  return out;
}

export const hasTextIn = (n) => n && n.visible !== false && (n.type === 'TEXT' || (n.children || []).some(hasTextIn));

// Sections may overlap the one above by this much (a card tucked under a header).
const MAX_OVERLAP = 12;

/**
 * The sections of a screen drawn with absolute positions that stack from
 * top to bottom, as a column: { column, behind }. Layers without text that
 * later layers cover are backgrounds and stay behind it, where they are.
 * Each section keeps its gap above and its side margins, and stretches
 * when it spans the screen or sits centred; one that overlaps the section
 * above by a little is pulled up over it. Null when sections overlap more
 * or leave the screen's sides.
 * With [single], one section is enough; with [anchorBottom], the sections
 * kept at the bottom stay there on a taller screen: a spacer above them
 * takes the room left (the column is then { anchored: true } and needs a
 * minimum height to share).
 */
export function flowOf(root, children, { single = false, anchorBottom = false } = {}) {
  // A section that held the status bar is placed by its box with it (it keeps that room as an inset).
  const box = (n) => {
    const c = n.barRoom ? n.barRoom.original : n;
    return { left: c.x - root.x, top: c.y - root.y, right: c.x - root.x + c.width, bottom: c.y - root.y + c.height };
  };
  const overlap = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  const behind = children.filter((c, i) => !hasTextIn(c) && children.slice(i + 1).some((d) => overlap(box(c), box(d))));
  const sections = children.filter((c) => !behind.includes(c)).sort((a, b) => a.y - b.y);
  if (sections.length < (single ? 1 : 2)) return null;
  let bottom = 0;
  const wrappers = [];
  for (const c of sections) {
    const b = box(c);
    if (b.top < bottom - MAX_OVERLAP || b.left < -0.5 || b.right > root.width + 0.5) return null;
    const gap = r2(Math.max(0, b.top - bottom));
    const pullUp = r2(Math.max(0, bottom - b.top));
    const stretch = stretchesOnScreen(c.barRoom ? c.barRoom.original : c, root, c.layoutSizingHorizontal === 'HUG');
    const right = (c.constraints && c.constraints.horizontal === 'MAX');
    // A section that keeps its width sits centred, or at the right, on any screen width.
    const centred = !stretch && !right && Math.abs(b.left - (root.width - b.right)) < 1;
    const align = stretch ? 'MIN' : centred ? 'CENTER' : right ? 'MAX' : 'MIN';
    wrappers.push({
      id: `${c.id}:flow`, name: c.name, type: 'FRAME', visible: true, layoutMode: 'HORIZONTAL',
      x: root.x, y: root.y + b.top - gap, width: root.width, height: b.bottom - b.top + gap,
      paddingTop: gap,
      paddingLeft: align === 'MIN' ? r2(Math.max(0, b.left)) : 0,
      paddingRight: align === 'MIN' || align === 'MAX' ? r2(Math.max(0, root.width - b.right)) : 0,
      primaryAxisAlignItems: align, counterAxisAlignItems: 'MIN',
      layoutSizingHorizontal: 'FILL', layoutSizingVertical: 'HUG', fills: [],
      ...(pullUp > 0.5 ? { pullUp } : {}),
      children: [{
        ...c, layoutPositioning: 'AUTO', layoutGrow: stretch ? 1 : 0,
        layoutSizingHorizontal: stretch ? 'FILL' : c.layoutSizingHorizontal === 'HUG' ? 'HUG' : 'FIXED',
        layoutSizingVertical: c.layoutSizingVertical === 'HUG' ? 'HUG' : 'FIXED',
      }],
    });
    bottom = Math.max(bottom, b.bottom);
  }
  const atBottom = (c) => c.constraints && c.constraints.vertical === 'MAX';
  const first = sections.findIndex((c, i) => sections.slice(i).every(atBottom));
  const anchored = anchorBottom && first >= 0 && wrappers.slice(first).every((w) => !w.pullUp);
  if (anchored) {
    wrappers.splice(first, 0, {
      id: `${sections[first].id}:push`, name: 'push', type: 'FRAME', visible: true,
      x: root.x, y: wrappers[first].y, width: root.width, height: 0, layoutGrow: 1,
      layoutSizingHorizontal: 'FILL', layoutSizingVertical: 'FILL', fills: [], children: [],
    });
  }
  const column = {
    id: `${root.id}:flow`, name: root.name, type: 'FRAME', visible: true, layoutMode: 'VERTICAL',
    x: root.x, y: root.y, width: root.width, height: bottom, itemSpacing: 0,
    primaryAxisAlignItems: 'MIN', counterAxisAlignItems: 'MIN', layoutSizingHorizontal: 'FILL',
    layoutSizingVertical: anchored ? 'FIXED' : 'HUG', fills: [], children: wrappers,
  };
  return { column, behind, anchored };
}
