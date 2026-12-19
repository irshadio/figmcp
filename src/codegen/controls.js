// What a screen's controls do, read from their roles the same way for
// every platform: selection groups keep their selected item, grid and
// carousel items and buttons ask the owner to act, text inputs take typing
// and two fields with a swap button exchange their values.
import { lookAs } from './looks.js';
import { visibleChildren } from './nodes.js';
import { isGenericName } from './swiftui/repeat.js';

// Roles a tap on asks the owner to act, groups whose items select, and
// item roles of grids and carousels that are tapped as a whole.
export const TAPPABLE = new Set(['button', 'iconButton', 'field', 'link', 'listRow', 'option']);
export const SELECTABLE = new Set(['tabBar', 'tabs', 'segmented', 'chips']);
export const TAPPABLE_ITEMS = new Set(['card', 'field', 'button', 'listRow', 'option']);
// Roles whose texts are labels that stay on one line.
export const LABELLED = new Set(['tabBar', 'tabs', 'segmented', 'chips', 'button', 'iconButton', 'option']);
// Roles of rows that scroll sideways when wider than their column.
export const SCROLLING = new Set(['carousel', 'chips']);

const textsOf = (node) => {
  const out = [];
  const walk = (n) => {
    if (!n || n.visible === false) return;
    if (n.type === 'TEXT') out.push(n);
    (n.children || []).forEach(walk);
  };
  walk(node);
  return out;
};

/** A group's name: its own, or the heading of its section when generic. */
function groupLabel(plan, role) {
  const node = plan.byId.get(role.id);
  if (!node || !isGenericName(node.name)) return role.name;
  const parent = plan.parents.get(role.id);
  const kids = parent ? visibleChildren(parent) : [];
  const before = kids.slice(0, kids.findIndex((c) => c.id === role.id)).reverse();
  for (const s of before) {
    const r = plan.roles.get(s.id);
    if (r && r.role === 'sectionHeader' && r.title && plan.byId.get(r.title)) return plan.byId.get(r.title).characters;
    if (s.type === 'TEXT' && s.characters) return s.characters;
  }
  return parent && !isGenericName(parent.name) ? parent.name : role.name;
}

/** Two fields whose values swap: the pairs of texts that differ between them (not their labels). */
function swapOf(plan, role) {
  const fields = (role.fields || []).map((id) => plan.byId.get(id));
  if (fields.length !== 2 || fields.some((f) => !f) || !role.button) return null;
  const [a, b] = fields.map(textsOf);
  if (a.length !== b.length) return null;
  const pairs = a.map((t, i) => [t, b[i]]).filter(([x, y]) => typeof x.characters === 'string' && typeof y.characters === 'string'
    && x.characters !== y.characters && x.characters !== fields[0].name && y.characters !== fields[1].name);
  return pairs.length ? { role, button: role.button, fields, pairs } : null;
}

/**
 * The controls of the screen [root] from its [roles]: { roles, byId,
 * parents, groups, selection, itemTaps, inputs, swaps }. groups are the
 * selection groups ({ role, label, selected, items }) whose items all have
 * their other look; selection maps each of their items to { group, index,
 * on, alt }. itemTaps maps tapped items to { label, index }, inputs maps a
 * text input's placeholder to its role, swaps maps a swap button to its
 * fields and the text pairs they exchange.
 */
export function planControls(roles, root) {
  const plan = {
    roles, byId: new Map(), parents: new Map(), groups: [], selection: new Map(), itemTaps: new Map(), inputs: new Map(), swaps: new Map(),
  };
  const index = (n) => {
    plan.byId.set(n.id, n);
    for (const c of n.children || []) {
      plan.parents.set(c.id, n);
      index(c);
    }
  };
  index(root);
  for (const r of roles.values()) {
    const items = (r.items || []).map((id) => plan.byId.get(id)).filter(Boolean);
    if (SELECTABLE.has(r.role) && items.length > 1) {
      const label = groupLabel(plan, r);
      const sel = typeof r.selected === 'number' && r.selected >= 0 && r.selected < items.length ? r.selected : -1;
      const alts = sel < 0 ? [] : items.map((n, i) => lookAs(i === sel ? items[sel === 0 ? 1 : 0] : items[sel], n));
      if (sel >= 0 && alts.every(Boolean)) {
        const group = { role: r, label, selected: sel, items };
        plan.groups.push(group);
        items.forEach((n, i) => plan.selection.set(n.id, { group, index: i, on: i === sel, alt: alts[i] }));
      } else {
        items.forEach((n, i) => plan.itemTaps.set(n.id, { label, index: i }));
      }
    } else if ((r.role === 'grid' || r.role === 'carousel') && items.length) {
      const label = groupLabel(plan, r);
      items.forEach((n, i) => {
        const ir = roles.get(n.id);
        if (ir && TAPPABLE_ITEMS.has(ir.role)) plan.itemTaps.set(n.id, { label, index: i });
      });
    } else if (r.role === 'textInput' && r.placeholder) {
      plan.inputs.set(r.placeholder, r);
    } else if (r.role === 'swapFields') {
      const swap = swapOf(plan, r);
      if (swap) plan.swaps.set(swap.button, swap);
    }
  }
  return plan;
}

/** { index } when [id] is an item of a grid or carousel. */
function containerItem(plan, id) {
  const parent = plan.parents.get(id);
  const r = parent && plan.roles.get(parent.id);
  if (!r || (r.role !== 'grid' && r.role !== 'carousel') || !r.items) return null;
  const index = r.items.indexOf(id);
  return index < 0 ? null : { index };
}

/**
 * What a tap on [node] does, inside the layers [stack] (ids, outermost
 * first): { kind: 'swap', swap }, { kind: 'item', label, index } or
 * { kind: 'action', label, index, button }, each with a11y (an icon's
 * label); null when it does nothing. [taken] tells whether a label's case
 * is already used, so a link takes its section's name too.
 */
export function tapIntent(plan, node, stack, taken = () => false) {
  // A leading icon of a text input is part of the field.
  const field = stack.map((id) => plan.roles.get(id)).find((r) => r && r.role === 'textInput');
  const placeholder = field && plan.byId.get(field.placeholder);
  if (placeholder && node.x < placeholder.x) return null;
  const role = plan.roles.get(node.id);
  const a11y = role && role.role === 'iconButton' && role.label ? role.label : null;
  const swap = plan.swaps.get(node.id);
  if (swap) return { kind: 'swap', swap, a11y };
  const item = plan.itemTaps.get(node.id);
  if (item) return { kind: 'item', label: item.label, index: item.index, a11y: null };
  if (!role || !(TAPPABLE.has(role.role) || role.prototype)) return null;
  const tap = role.prototype;
  let label;
  if (tap && (tap.kind === 'back' || tap.kind === 'close')) label = tap.kind;
  else if (tap && tap.destination) label = `${tap.kind === 'overlay' ? 'show' : 'open'} ${tap.destination.name}`;
  else if (role.role === 'link') {
    label = node.characters || role.name;
    if (taken(label)) label = `${label} ${role.section || ''}`;
  } else label = role.label && /[A-Za-z]{2}/.test(role.label) ? role.label : role.name;
  // Inside an item of a grid or carousel the tap says which item.
  const owner = [...stack].reverse().map((id) => plan.itemTaps.get(id) || containerItem(plan, id)).find(Boolean);
  return { kind: 'action', label, index: owner ? owner.index : null, button: role.role === 'button' || role.role === 'iconButton', a11y };
}

/** Whether a text inside the layers [stack] is the label of a tab, chip or button. */
export function isLabel(plan, stack) {
  return stack.some((id) => LABELLED.has((plan.roles.get(id) || {}).role));
}

/** Whether [node] is a row of a scrolling role. */
export function scrollsSideways(plan, node) {
  const r = plan.roles.get(node.id);
  return Boolean(r && SCROLLING.has(r.role));
}

/** The text input key a field's submit label maps to ('search', 'send', ...), or null. */
export function submitAction(role) {
  const label = role && role.content && role.content.submitLabel;
  return ['.search', '.send', '.go', '.next', '.done'].includes(label) ? label.slice(1) : null;
}
