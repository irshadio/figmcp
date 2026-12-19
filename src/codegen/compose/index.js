// Reference Jetpack Compose code for a node tree. Auto-layout frames become
// Rows, Columns and FlowRows, other frames Boxes whose children are aligned
// and offset by their constraints; paints become modifiers. Values are the
// design's pixels as dp.
import { linearTransform, rotationOf } from '../geometry.js';
import { fillsHeight, inFlow, isAutoLayout, isGrid, overflows, sizingOf } from '../layout.js';
import { holds, systemUi, withoutSystemUi } from '../system-ui.js';
import { drawnAsSvg, isTurned, straightLine, visibleChildren } from '../nodes.js';
import {
  isPhoneScreen, minPageHeight, pinnedChildren, scrollsOnScreen, stretchesOnScreen, WRAPPING_PARENTS,
} from '../page.js';
import { autoLineRatios, fontWeight, segmentsOf } from '../text.js';
import { visiblePaints } from '../util.js';
import { composeImports } from './imports.js';
import {
  block, call, chain, dp, ifElse, kColor, kFloat, kIdent, kNum, kString, kType, link, loop, print, raw, resName, sp, stmt, str,
} from './kotlin.js';
import { actionInterface, caseName, inkOf, lookAs } from './state.js';
import { detectRoles } from '../roles.js';
import {
  alignment, blendMode, blurs, composeBlur, composite, gradient, HELPERS, shadowsOf, shapeOf, strokeOf,
} from './paint.js';
import { barsOf, flowOf, hasId, toBottom } from '../sections.js';
import { isLabel, planControls, scrollsSideways, submitAction, tapIntent } from '../controls.js';
import { baseName, fieldsOf, isGenericName, plural, runsOf } from '../swiftui/repeat.js';
import { textParts } from './text.js';
import { svgToVector } from './vector.js';

const MAIN_ALIGN_ROW = { CENTER: 'Arrangement.Center', MAX: 'Arrangement.End', SPACE_BETWEEN: 'Arrangement.SpaceBetween' };
const MAIN_ALIGN_COL = { CENTER: 'Arrangement.Center', MAX: 'Arrangement.Bottom', SPACE_BETWEEN: 'Arrangement.SpaceBetween' };
const SPACED_ROW = { CENTER: 'Alignment.CenterHorizontally', MAX: 'Alignment.End' };
const SPACED_COL = { CENTER: 'Alignment.CenterVertically', MAX: 'Alignment.Bottom' };
const CROSS_ROW = { CENTER: 'Alignment.CenterVertically', MAX: 'Alignment.Bottom' };
const CROSS_COL = { CENTER: 'Alignment.CenterHorizontally', MAX: 'Alignment.End' };
const TEXT_ALIGN_X = { CENTER: 0, RIGHT: 1 };
const IME = { search: 'Search', send: 'Send', go: 'Go', next: 'Next', done: 'Done' };
const TEXT_ALIGN_Y = { CENTER: 0, BOTTOM: 1 };
// Names a body declares or reads besides the screen's state.
const RESERVED = new Set(['modifier', 'onAction', 'pageHeight', 'item', 'index', 'constraints']);
// Fewer equal siblings than this are drawn one by one.
const MIN_RUN = 3;
// Fonts every Android phone has: no font files needed.
const DEVICE_FAMILIES = /^(roboto|sans-serif)$/i;
// Apple's system fonts: Android draws its own system font instead.
const APPLE_FAMILIES = /^(sf pro|sf pro text|sf pro display|sf pro rounded|sf compact|sf compact text|sf compact display|new york|\.sf.*|system-ui|-apple-system|helvetica neue)$/i;

export { isPhoneScreen };

function isText(node) {
  return node.type === 'TEXT';
}

function hasText(node) {
  if (!node || node.visible === false) return false;
  return isText(node) || (node.children || []).some(hasText);
}

function hugsWidth(node) {
  return isText(node) && node.textAutoResize === 'WIDTH_AND_HEIGHT';
}

function hugsHeight(node) {
  return isText(node) && (node.textAutoResize === 'WIDTH_AND_HEIGHT' || node.textAutoResize === 'HEIGHT');
}

/** The node's own sizing on an axis (not relative to a parent). */
function ownSizing(node, axis) {
  const key = axis === 'x' ? 'layoutSizingHorizontal' : 'layoutSizingVertical';
  if (node[key]) return node[key];
  const primary = node.layoutMode === 'HORIZONTAL' ? 'x' : 'y';
  const mode = axis === primary ? node.primaryAxisSizingMode : node.counterAxisSizingMode;
  return mode === 'AUTO' ? 'HUG' : 'FIXED';
}

function r2(v) {
  return Math.round(v * 100) / 100;
}

/** padding(...) for [top, right, bottom, left], or null. */
function paddingLink([top, right, bottom, left]) {
  if (![top, right, bottom, left].some((v) => v)) return null;
  if (top === right && right === bottom && bottom === left) return link('padding', raw(dp(top)));
  if (top === bottom && left === right) {
    return link('padding', [['horizontal', left ? raw(dp(left)) : null], ['vertical', top ? raw(dp(top)) : null]]);
  }
  return link('padding', [
    ['start', left ? raw(dp(left)) : null], ['top', top ? raw(dp(top)) : null],
    ['end', right ? raw(dp(right)) : null], ['bottom', bottom ? raw(dp(bottom)) : null],
  ]);
}

/**
 * Size links for { w, h }: each a number (dp), 'inf' (fill the parent), a
 * fraction ({ fraction }), an expression ({ expr }) or null (the content
 * sizes it).
 */
function sizeLinks({ w, h }) {
  const fixed = (v) => typeof v === 'number';
  if (h && h.min !== undefined) {
    const min = link('heightIn', [['min', raw(typeof h.min === 'string' ? h.min : dp(h.min))]]);
    // Children filling the height take the tallest one's height, at least the minimum.
    return [...sizeLinks({ w, h: null }), min, ...(h.intrinsic ? [link('height', raw('IntrinsicSize.Min'))] : [])];
  }
  if (fixed(w) && fixed(h)) {
    return [Math.abs(w - h) < 0.005 ? link('size', raw(dp(w))) : link('size', raw(dp(w)), raw(dp(h)))];
  }
  const axis = (v, name) => {
    if (fixed(v)) return link(name === 'Width' ? 'width' : 'height', raw(dp(v)));
    if (v === 'inf') return link(`fillMax${name}`);
    if (v && v.fraction !== undefined) return link(`fillMax${name}`, raw(kFloat(Math.round(v.fraction * 10000) / 10000)));
    if (v && v.expr) return link(name === 'Width' ? 'width' : 'height', raw(v.expr));
    return null;
  };
  if (w === 'inf' && h === 'inf') return [link('fillMaxSize')];
  return [axis(w, 'Width'), axis(h, 'Height')].filter(Boolean);
}

// Fonts draw lines about 1.2 em tall; a line height under this is smaller
// than the font's own.
const TIGHT_LINES = 1.25;

/** Whether the text's lines are set smaller than its font draws them. */
function tightLines(node) {
  const segs = segmentsOf(node);
  return segs.some((s) => {
    const lh = s.lineHeight;
    const size = s.fontSize;
    if (!lh || typeof size !== 'number' || !size) return false;
    const v = lh.unit === 'PIXELS' ? lh.value : lh.unit === 'PERCENT' ? (size * lh.value) / 100 : null;
    return v !== null && v < size * TIGHT_LINES;
  }) && !(node.paragraphSpacing && segmentsOf(node).some((s) => /\n/.test(s.characters || '')));
}

class ComposeWriter {
  constructor(assets, { connect = null, tags = false, taken = null } = {}) {
    this.assets = assets;
    this.connect = connect;
    this.tags = tags;
    this.taken = taken;
    this.drawables = new Map();
    this.resources = new Map();
    this.fonts = new Map();
    this.tokens = new Map();
    this.tokenIdents = new Set();
    this.textStyles = new Map();
    this.textStyleIdents = new Set();
    this.warnings = [];
    this.rasterized = [];
    this.connected = new Map();
    this.helpers = new Set();
    this.optIns = new Set();
    this.ratios = null;
    this.screen = null;
    this.scrolls = false;
    this.systemFonts = new Set();
    // Roles and the controls planned from them, the action type's cases
    // (name -> payload type), selectable items with their state, text inputs
    // by their placeholder, texts bound to state, swap buttons and the state
    // each group declares in its content.
    this.roles = new Map();
    this.plan = null;
    this.cases = new Map();
    this.selection = new Map();
    this.inputs = new Map();
    this.bindings = new Map();
    this.swaps = new Map();
    this.groupStates = new Map();
    this.stateNames = new Set();
    this.stack = [];
    this.parents = new Map();
    this.inItem = 0;
    this.actionType = 'Action';
    // Runs of equal items drawn by a loop: the item being drawn, the data
    // classes and lists they read, and the names those take.
    this.loop = null;
    this.models = [];
    this.typeNames = new Set();
    this.listNames = new Set();
  }

  /** A state name not used yet on the screen. */
  stateName(label, fallback) {
    const base = kIdent(label, fallback);
    let out = base;
    for (let i = 2; this.stateNames.has(out) || this.listNames.has(out) || RESERVED.has(out); i++) out = `${base}${i}`;
    this.stateNames.add(out);
    return out;
  }

  /** A case of the screen's action type, unique by name, with its payload type. */
  actionCase(name, payload = null) {
    let out = name;
    for (let i = 2; (this.cases.has(out) && this.cases.get(out) !== payload) || out === this.actionType; i++) out = `${name}${i}`;
    this.cases.set(out, payload);
    return out;
  }

  fire(name, value = null) {
    return `onAction(${this.actionType}.${name}${value === null ? '' : `(${value})`})`;
  }

  /**
   * The screen's controls from their roles: selection groups keep their
   * selected item in state and draw each item both ways, grid and carousel
   * items and tappable controls ask the owner, text inputs take typing and
   * two fields with a swap button swap their values.
   */
  useRoles(roles, root) {
    this.roles = roles;
    this.plan = planControls(roles, root);
    for (const g of this.plan.groups) {
      const state = this.stateName(`selected ${g.label}`, 'selected');
      this.groupStates.set(g.role.id, [stmt(`var ${state} by remember { mutableIntStateOf(${g.selected}) }`)]);
      g.items.forEach((n) => this.selection.set(n.id, { ...this.plan.selection.get(n.id), role: g.role, label: g.label, state }));
    }
    this.inputs = this.plan.inputs;
    for (const swap of this.plan.swaps.values()) {
      const states = [];
      const swaps = [];
      swap.pairs.forEach((pair) => {
        const names = swap.fields.map((f) => this.stateName(`${f.name} value`, 'value'));
        pair.forEach((t, i) => {
          this.bindings.set(t.id, names[i]);
          states.push(stmt(`var ${names[i]} by remember { mutableStateOf(${kString(t.characters)}) }`));
        });
        swaps.push(`${names[0]} = ${names[1]}.also { ${names[1]} = ${names[0]} }`);
      });
      this.groupStates.set(swap.role.id, states);
      this.swaps.set(swap.button, swaps);
    }
  }

  /** The modifier link a tap on [node] runs, or null. */
  tapFor(node) {
    if (this.inItem || !this.plan) return null;
    const tap = tapIntent(this.plan, node, this.stack, (label) => this.cases.has(caseName(label)));
    if (!tap) return null;
    // An icon has no text for TalkBack to read: its label is its description.
    const described = (click) => (tap.a11y && !hasText(node)
      ? [click, block('semantics', [`contentDescription = ${kString(tap.a11y)}`])] : click);
    const a11y = tap.a11y && hasText(node) ? [['onClickLabel', str(tap.a11y)]] : [];
    if (tap.kind === 'swap') return described(block('clickable', this.swaps.get(node.id), [...a11y, ['role', raw('Role.Button')]]));
    const index = this.loopIndex(tap.index);
    if (tap.kind === 'item') return block('clickable', [this.fire(this.actionCase(caseName(tap.label, 'Item'), 'Int'), index)]);
    const name = this.actionCase(caseName(tap.label), tap.index !== null ? 'Int' : null);
    return described(block('clickable', [this.fire(name, index)], [...a11y, ...(tap.button ? [['role', raw('Role.Button')]] : [])]));
  }

  /** An item's index in its group, as the loop variable when the loop draws that item. */
  loopIndex(index) {
    if (index === null || !this.loop || index !== this.loop.groupIndex || index < 0) return index;
    const offset = index - this.loop.i;
    return offset > 0 ? `index + ${offset}` : offset < 0 ? `index - ${-offset}` : 'index';
  }

  /** An item of a selection group: its design look and the other one, by the group's state. */
  selectable(node, ctx, sel) {
    const name = this.actionCase(caseName(sel.label, 'Selection'), 'Int');
    const role = sel.role.role === 'chips' ? 'Role.RadioButton' : 'Role.Tab';
    const tap = block('selectable', [`${sel.state} = ${sel.index}`, this.fire(name, sel.index)],
      [['selected', raw(`${sel.state} == ${sel.index}`)], ['role', raw(role)]]);
    this.inItem++;
    try {
      const own = this.placed(node, ctx, tap);
      const alt = this.placed(sel.alt, ctx, tap);
      const cond = `${sel.state} == ${sel.index}`;
      return sel.on ? ifElse(cond, own, alt) : ifElse(cond, alt, own);
    } finally {
      this.inItem--;
    }
  }

  /**
   * A text input's placeholder: a text field over it, the placeholder shown
   * while the field is empty. It takes the room left in its row.
   */
  input(node, ctx, role) {
    const parent = ctx.parent;
    let n = node;
    if (parent && isAutoLayout(parent)) {
      n = parent.layoutMode === 'HORIZONTAL' ? { ...node, layoutGrow: 1, layoutSizingHorizontal: 'FILL' }
        : { ...node, layoutAlign: 'STRETCH', layoutSizingHorizontal: 'FILL' };
    }
    const c = this.placed(n, ctx, null);
    if (c.name !== 'BasicText') return c;
    const mod = c.args.find(([k]) => k === 'modifier');
    const style = (c.args.find(([k]) => k === 'style') || [])[1];
    const v = this.stateName(role.name, 'field');
    const paint = inkOf(this.screen || node, node);
    const ink = paint ? this.color(paint.color, paint.opacity) : raw('Color.Black');
    const typed = !style ? call('TextStyle', [['color', ink]])
      : style.kind === 'call' && (style.name === 'TextStyle' || /\.copy$/.test(style.name))
        ? call(style.name, [...style.args.filter(([k]) => k !== 'color'), ['color', ink]])
        : call(`${print(style)}.copy`, [['color', ink]]);
    const ime = IME[submitAction(role)];
    const name = this.actionCase(caseName(role.name, 'Field'), 'String');
    const field = call('BasicTextField', [
      ['state', raw(v)],
      ['modifier', raw('Modifier.fillMaxWidth()')],
      ['textStyle', typed],
      ['lineLimits', raw('TextFieldLineLimits.SingleLine')],
      ['cursorBrush', call('SolidColor', [[null, ink]])],
      ['keyboardOptions', ime ? call('KeyboardOptions', [['imeAction', raw(`ImeAction.${ime}`)]]) : null],
      ['onKeyboardAction', raw(`{ ${this.fire(name, `${v}.text.toString()`)} }`)],
    ]);
    const placeholder = call('BasicText', c.args.filter(([k]) => k !== 'modifier'));
    const box = call('Box', mod ? [mod] : [], {
      content: [stmt(`val ${v} = rememberTextFieldState()`), ifElse(`${v}.text.isEmpty()`, placeholder, null), field],
    });
    Object.defineProperty(box, 'node', { value: node });
    return box;
  }

  warn(node, message) {
    if (!this.warnings.some((w) => w.id === node.id && w.message === message)) {
      this.warnings.push({ id: node.id, name: node.name, message });
    }
  }

  // Values, tokens and resources.

  token(name, type, code) {
    if (this.tokens.has(name)) {
      const t = this.tokens.get(name);
      return t.code === code ? raw(`DesignTokens.${t.ident}`) : null;
    }
    let ident = kIdent(name, type === 'Color' ? 'color' : 'size');
    for (let i = 2; this.tokenIdents.has(ident); i++) ident = `${kIdent(name)}${i}`;
    this.tokenIdents.add(ident);
    this.tokens.set(name, { ident, type, code, name });
    return raw(`DesignTokens.${ident}`);
  }

  /** A length (unit 'dp' or 'sp') or a Float, or its design token when a variable is bound. */
  value(v, varName, unit = 'dp') {
    const n = r2(v);
    const code = unit === 'float' ? kFloat(n) : `${kNum(n)}.${unit}`;
    const type = { dp: 'Dp', sp: 'TextUnit', float: 'Float' }[unit];
    return (varName && this.token(varName, type, code)) || raw(code);
  }

  /** A Color, or its design token (with the paint's opacity) when a variable is bound. */
  color(color, opacity = 1, varName = null) {
    const literal = raw(kColor(color, opacity));
    if (!varName) return literal;
    const t = this.token(varName, 'Color', kColor(color, 1));
    if (!t) return literal;
    return opacity < 1 ? raw(`${t.code}.copy(alpha = ${kFloat(Math.round((color.a ?? 1) * opacity * 1000) / 1000)})`) : t;
  }

  brush(paint, node) {
    return gradient(paint, node.width || 1, node.height || 1, (c, o) => this.color(c, o), this.helpers, (m) => this.warn(node, m));
  }

  /** A free resource name for [name]: unique among the drawables and the project's own. */
  resourceName(name, fallback) {
    const base = resName(name, fallback);
    let out = base;
    for (let i = 2; this.resources.has(out) || (this.taken && this.taken(out)); i++) out = `${base}_${i}`;
    return out;
  }

  /** R.drawable.<name> for a source, adding it: { dir, ext, source } or { dir, ext, content }. */
  drawable(key, name, fallback, file) {
    if (this.drawables.has(key)) return raw(`R.drawable.${this.drawables.get(key)}`);
    const res = this.resourceName(name, fallback);
    this.drawables.set(key, res);
    this.resources.set(res, file);
    return raw(`R.drawable.${res}`);
  }

  font(seg) {
    const family = seg.fontName && seg.fontName.family;
    if (!family) return null;
    if (DEVICE_FAMILIES.test(family)) return raw('FontFamily.Default');
    if (APPLE_FAMILIES.test(family)) {
      this.systemFonts.add(family);
      return raw('FontFamily.Default');
    }
    if (!this.fonts.has(family)) this.fonts.set(family, new Set());
    const italic = /italic|oblique/i.test(seg.fontName.style || '');
    this.fonts.get(family).add(`${fontWeight(seg)}${italic ? ' italic' : ''}`);
    return raw(`DesignFonts.${kIdent(family, 'font')}`);
  }

  // Tree.

  /** The composable for [node] in its parent's [ctx], or null when not drawn. */
  node(node, ctx) {
    if (!node || node.visible === false || node.isMask) return null;
    const mark = this.warnings.length;
    try {
      return this.place(node, ctx);
    } catch (e) {
      // One unreadable layer must not cost the whole frame: a box of its
      // size stands in for it.
      this.warnings.length = mark;
      this.warnings.push({ id: node.id, name: node.name, message: `drawn as an empty box: ${String(e && e.message ? e.message : e)}` });
      let size;
      let outer = [];
      try {
        size = this.sizeFor(node, ctx, true);
        outer = this.outer(node, ctx, size);
      } catch {
        size = { w: typeof node.width === 'number' ? node.width : null, h: typeof node.height === 'number' ? node.height : null };
      }
      return this.emit('Box', node, [...(outer.links || []).map((l) => ({ ...l, place: true })), ...sizeLinks(outer.size || size)]);
    }
  }

  place(node, ctx) {
    if (node.error) throw new Error(`the plugin could not read this layer (${node.error})`);
    const sel = !this.inItem && this.selection.get(node.id);
    if (sel) return this.selectable(node, ctx, sel);
    const input = !this.inItem && this.inputs.get(node.id);
    if (input && isText(node)) return this.input(node, ctx, input);
    this.stack.push(node.id);
    try {
      return this.placed(node, ctx, this.tapFor(node));
    } finally {
      this.stack.pop();
    }
  }

  /** The node placed in [ctx], with [tap] after its placement. */
  placed(node, ctx, tap) {
    const fixed = Boolean(node.svg || node.render);
    if (ctx && ctx.kind === 'flex') this.parents.set(node.id, ctx.parent);
    const size = this.sizeFor(node, ctx, fixed);
    const { links, size: placed } = this.outer(node.barRoom ? node.barRoom.original : node, ctx, size);
    const outer = [...links.map((l) => ({ ...l, place: true })), ...[].concat(tap || [])];
    if (node.barRoom) return this.withBars(node, ctx, placed, outer);
    return this.core(node, ctx, placed, outer.filter(Boolean));
  }

  /**
   * A layer that held the design's status bar or home indicator: drawn
   * without that room, inside a box with its background that keeps room
   * for the phone's own bar (the larger of the phone's and the design's).
   */
  withBars(node, ctx, size, links) {
    const inner = this.core({ ...node, id: `${node.id}:inner`, barRoom: null }, ctx, size, []);
    const backgrounds = this.fillItems(node).filter((i) => !i.image).map((b) => ({ ...link('background', b.color || b.brush), own: true }));
    return this.emit('Box', node, [
      ...links, ...backgrounds,
      { ...link('windowInsetsPadding', raw(barInsets(node.barRoom))), own: true },
    ], [], [inner]);
  }

  /**
   * A composable call with a modifier: [links] in order (placement, size,
   * then the node's own), [args] after it and [content] as the trailing
   * lambda. The root uses the function's `modifier` parameter.
   */
  emit(name, node, links, args = [], content = null, { root = false } = {}) {
    const all = links.filter(Boolean);
    if (this.tags && node && node.id) {
      // The id goes after placement and size, so it measures the layer's box.
      const at = all.findIndex((l) => l.own);
      const alias = this.loop && this.loop.alias.get(node.id);
      all.splice(at < 0 ? all.length : at, 0, link('designBox', alias ? raw(`__TAG_${alias}__`) : str(node.id)));
    }
    const mod = all.length ? chain(raw(root ? 'modifier' : 'Modifier'), all) : (root ? raw('modifier') : null);
    const c = call(name, [...(mod ? [['modifier', mod]] : []), ...args], { content });
    if (node) Object.defineProperty(c, 'node', { value: node });
    return c;
  }

  /**
   * The node's size in [ctx]: { w, h, expand } with w and h a number, 'inf'
   * (fill the parent on that axis) or null (its content sizes it).
   */
  sizeFor(node, ctx, fixed = false) {
    const W = node.width;
    const H = node.height;
    const hugW = hugsWidth(node);
    const hugH = hugsHeight(node);
    const content = (axis) => (isAutoLayout(node) && ownSizing(node, axis) === 'HUG') || (axis === 'x' ? hugW : hugH);
    if (ctx.kind === 'root') return { w: W, h: H };
    if (ctx.kind === 'flex') {
      const out = { w: null, h: null, expand: false };
      for (const axis of ['x', 'y']) {
        const key = axis === 'x' ? 'w' : 'h';
        let mode = sizingOf(node, ctx.parent, axis);
        if (mode === 'FILL' && axis === ctx.axis && ctx.hugMain) mode = 'FIXED';
        if (mode === 'FILL') {
          if (axis === ctx.axis) out.expand = true;
          else out[key] = 'inf';
        } else if (fixed || !(mode === 'HUG' && content(axis))) {
          if (!(axis === 'x' ? hugW : hugH) || fixed) out[key] = axis === 'x' ? W : H;
        }
      }
      return this.screen && !fixed ? this.responsive(node, ctx, out) : out;
    }
    if (ctx.kind === 'stack') {
      return { w: (fixed || !(hugW || content('x'))) ? W : null, h: (fixed || !(hugH || content('y'))) ? H : null };
    }
    return {
      w: !fixed && (hugW || content('x')) ? null : W,
      h: !fixed && (hugH || content('y')) ? null : H,
    };
  }

  /**
   * [size] made to adapt on a phone screen: a fixed width spanning a
   * column's room fills it, and text (or a frame of text) keeps its height
   * as a minimum, so it grows with the font size instead of clipping.
   */
  responsive(node, ctx, size) {
    const out = { ...size };
    const parent = ctx.parent;
    const [, right, , left] = this.paddingValues(parent);
    if (parent.layoutMode === 'VERTICAL' && typeof out.w === 'number' && ownSizing(parent, 'x') !== 'HUG'
      && Math.abs(node.width - (parent.width - left - right)) < 0.5) out.w = 'inf';
    if (typeof out.h === 'number' && (isText(node) || (isAutoLayout(node) && hasText(node) && !fillsHeight(node) && !overflows(node, this.paddingValues(node))))) {
      out.h = { min: out.h };
    } else if (typeof out.h === 'number' && isAutoLayout(node) && node.layoutWrap !== 'WRAP' && hasText(node)
      && !overflows(node, this.paddingValues(node)) && visibleChildren(node).every((c) => inFlow(c, node))) {
      // Children fill its height: it grows to the tallest of them.
      out.h = { min: out.h, intrinsic: true };
    }
    return out;
  }

  /** Placement links from the parent and the size they leave: { links, size }. */
  outer(node, ctx, size) {
    if (ctx.kind === 'flex') {
      const links = [];
      if (size.expand) links.push(link('weight', raw('1f')));
      if (ctx.shrink && ctx.shrink.has(node.id)) links.push(link('weight', [[null, raw(kFloat(ctx.shrink.get(node.id)))], ['fill', false]]));
      if (ctx.baseline && isText(node)) links.push(link('alignByBaseline'));
      if (node.pullUp) {
        this.helpers.add('overlapAbove');
        links.push(link('overlapAbove', raw(dp(node.pullUp))));
      }
      // A child larger than the frame across overflows it, as in Figma,
      // where the frame does not overflow as a whole (a sibling fills it).
      const parent = ctx.parent;
      const row = parent.layoutMode === 'HORIZONTAL';
      const cross = row ? 'y' : 'x';
      const [top, right, bottom, left] = this.paddingValues(parent);
      const room = row ? parent.height - top - bottom : parent.width - left - right;
      const siblings = visibleChildren(parent).filter((c) => inFlow(c, parent));
      const frameOverflows = ownSizing(parent, cross) !== 'HUG' && !siblings.some((c) => sizingOf(c, parent, cross) === 'FILL');
      if (!frameOverflows && !row && this.scrolls_(node) && (node.width || 0) > room + 0.5) {
        // A carousel wider than its column scrolls sideways across it.
        links.push(link('fillMaxWidth'), link('horizontalScroll', call('rememberScrollState')));
      } else if (!frameOverflows && sizingOf(node, parent, cross) !== 'FILL' && ((row ? node.height : node.width) || 0) > room + 0.5) {
        const at = { CENTER: row ? 'Alignment.CenterVertically' : 'Alignment.CenterHorizontally', MAX: row ? 'Alignment.Bottom' : 'Alignment.End' }[parent.counterAxisAlignItems]
          || (row ? 'Alignment.Top' : 'Alignment.Start');
        links.push(link(row ? 'wrapContentHeight' : 'wrapContentWidth', [[null, raw(at)], ['unbounded', true]]));
      }
      return { links, size };
    }
    if (ctx.kind === 'stack') return this.stackPlacement(node, ctx.parent, size);
    if (ctx.kind === 'wrap' && ctx.grid) return { links: [link('weight', raw('1f'))], size: { ...size, w: null } };
    return { links: [], size };
  }

  /** The gap from [node] to its neighbours in the row holding it, or null outside a row. */
  itemReach(node) {
    const row = this.parents.get(node.id);
    if (!row || row.layoutMode !== 'HORIZONTAL' || row.layoutWrap === 'WRAP') return null;
    const items = visibleChildren(row).filter((c) => inFlow(c, row));
    if (items.length < 2) return null;
    if (row.primaryAxisAlignItems !== 'SPACE_BETWEEN') return Math.max(0, row.itemSpacing || 0);
    const [, right, , left] = this.paddingValues(row);
    const used = items.reduce((t, c) => t + (c.width || 0), 0);
    return Math.max(0, (row.width - left - right - used) / (items.length - 1));
  }

  /** Whether [node] is a row of a scrolling role on a screen. */
  scrolls_(node) {
    return Boolean(this.screen && this.plan && scrollsSideways(this.plan, node) && node.layoutMode === 'HORIZONTAL' && !this.inItem);
  }

  /**
   * How a Box child is placed from its constraints: an alignment in the
   * parent, an offset from there, stretch margins as padding, and the size
   * on each axis.
   */
  stackPlacement(node, parent, size) {
    const x = node.x - parent.x;
    const y = node.y - parent.y;
    let cons = !WRAPPING_PARENTS.has(parent.type) && node.constraints
      ? node.constraints : { horizontal: 'MIN', vertical: 'MIN' };
    // On a phone screen, a section that spans the width or sits centred
    // with equal margins stretches with the screen.
    if (parent === this.screen && stretchesOnScreen(node, parent, hugsWidth(node))) {
      cons = { ...cons, horizontal: 'STRETCH' };
    }
    const axis = (mode, pos, len, total, own) => {
      // A layer larger than its parent keeps its place from the start edge.
      if (len > total + 0.01) mode = 'MIN';
      switch (mode) {
        case 'MAX': return { bias: 1, offset: -(total - pos - len), size: own };
        case 'CENTER': return { bias: 0, offset: pos + len / 2 - total / 2, size: own };
        case 'STRETCH': {
          const end = total - pos - len;
          if (pos < -0.005 || end < -0.005) return { bias: -1, offset: pos, size: own };
          return { bias: -1, offset: 0, pad: [pos, end], size: 'inf' };
        }
        case 'SCALE': return {
          bias: total - len ? (2 * pos) / (total - len) - 1 : 0, offset: 0, size: { fraction: len / (total || 1) },
        };
        default: return { bias: -1, offset: pos, size: own };
      }
    };
    const h = axis(cons.horizontal, x, node.width, parent.width, size.w);
    const v = axis(cons.vertical, y, node.height, parent.height, size.h);
    // Stretched in a frame that hugs its content: the layer takes the
    // frame's size (matchParentSize) instead of all the room it is offered.
    const hugs = (a) => isAutoLayout(parent) && ownSizing(parent, a) === 'HUG';
    if ((h.size === 'inf' && hugs('x')) || (v.size === 'inf' && hugs('y'))) {
      const links = [link('matchParentSize')];
      if (h.pad || v.pad) {
        links.push(paddingLink([v.pad ? r2(v.pad[0]) : 0, h.pad ? r2(h.pad[1]) : 0, v.pad ? r2(v.pad[1]) : 0, h.pad ? r2(h.pad[0]) : 0]));
      }
      const place = (d, name, horizontal) => {
        if (d.size === 'inf') return;
        const named = horizontal ? { '-1': 'Alignment.Start', 0: 'Alignment.CenterHorizontally', 1: 'Alignment.End' }
          : { '-1': 'Alignment.Top', 0: 'Alignment.CenterVertically', 1: 'Alignment.Bottom' };
        const at = named[d.bias] || `BiasAlignment.${horizontal ? 'Horizontal' : 'Vertical'}(${kFloat(r2(d.bias))})`;
        links.push(link(name, [[null, raw(at)], ['unbounded', true]]));
        const o = r2(d.offset);
        if (o) links.push(link('offset', [[horizontal ? 'x' : 'y', raw(dp(o))]]));
      };
      place(h, 'wrapContentWidth', true);
      place(v, 'wrapContentHeight', false);
      return { links: links.filter(Boolean), size: { w: h.size === 'inf' ? null : h.size, h: v.size === 'inf' ? null : v.size } };
    }
    const links = [];
    if (h.bias !== -1 || v.bias !== -1) links.push(link('align', alignment(h.bias, v.bias)));
    const ox = r2(h.offset);
    const oy = r2(v.offset);
    if (ox || oy) links.push(ox && oy ? link('offset', raw(dp(ox)), raw(dp(oy))) : link('offset', [[ox ? 'x' : 'y', raw(dp(ox || oy))]]));
    if (h.pad || v.pad) {
      links.push(paddingLink([v.pad ? r2(v.pad[0]) : 0, h.pad ? r2(h.pad[1]) : 0, v.pad ? r2(v.pad[1]) : 0, h.pad ? r2(h.pad[0]) : 0]));
    }
    // A layer larger than its parent draws past it at its own size, and
    // as in Figma does not size the parent (when its row asks intrinsics).
    if (node.width > parent.width + 0.01 || node.height > parent.height + 0.01) {
      this.helpers.add('drawnPast');
      links.unshift(link('drawnPast'));
      links.push(link('wrapContentSize', [[null, raw('Alignment.TopStart')], ['unbounded', true]]));
    }
    return { links: links.filter(Boolean), size: { w: h.size, h: v.size } };
  }

  /** The node's own composable at [size], after the [outer] links. */
  core(node, ctx, size, outer) {
    const mapping = node.type === 'INSTANCE' && this.connect ? this.connect(node) : null;
    if (mapping) return this.component(node, size, outer, mapping);
    const line = straightLine(node);
    if (isTurned(node) && !node.svg && !node.render && !line) return this.turned(node, size, outer);
    if (isText(node)) return this.text(node, size, outer, { ctx });
    if (line) return this.line(node, size, outer, line);
    if (drawnAsSvg(node)) return this.svg(node, size, outer);
    if (node.render && this.assets.render) return this.render(node, size, outer);
    return this.box(node, size, outer);
  }

  component(node, size, outer, mapping) {
    this.connected.set(mapping.componentName, mapping);
    const args = [];
    for (const [key, prop] of Object.entries(node.componentProperties || {})) {
      if (!prop || prop.type === 'INSTANCE_SWAP') continue;
      const name = kIdent(String(key).replace(/#.*$/, ''), 'prop');
      args.push([name, prop.type === 'BOOLEAN' ? Boolean(prop.value) : str(String(prop.value ?? ''))]);
    }
    return this.emit(mapping.componentName, node, [...outer, ...sizeLinks(size)], args);
  }

  turned(node, size, outer) {
    const m = linearTransform(node);
    const deg = rotationOf(m);
    const flat = { ...node, rotation: 0, transform: null };
    let turn;
    if (deg !== null) {
      turn = link('graphicsLayer', [['rotationZ', raw(kFloat(Math.round(deg * 100) / 100))]]);
    } else if (Math.abs(m.b) < 1e-4 && Math.abs(m.c) < 1e-4 && Math.abs(Math.abs(m.a) - 1) < 1e-4 && Math.abs(Math.abs(m.d) - 1) < 1e-4) {
      turn = link('graphicsLayer', [['scaleX', m.a < 0 ? raw('-1f') : null], ['scaleY', m.d < 0 ? raw('-1f') : null]]);
    } else {
      this.warn(node, 'a skewed layer is drawn unskewed');
      turn = null;
    }
    // The unturned box sits in the middle of the bounding box, turned about its centre.
    const inner = [link('align', raw('Alignment.Center')), link('requiredSize', raw(dp(node.rawWidth)), raw(dp(node.rawHeight))), turn]
      .filter(Boolean).map((l) => ({ ...l, place: true }));
    const own = { w: null, h: null };
    const child = isText(node) ? this.text(flat, own, inner, { tagged: false }) : this.box(flat, own, inner, { tagged: false });
    return this.emit('Box', node, [...outer, ...sizeLinks({ w: size.w ?? node.width, h: size.h ?? node.height })], [], [child]);
  }

  textCtx(node) {
    return {
      ratios: this.ratios,
      value: (v, name, unit) => this.value(v, name, unit),
      color: (c, o, name) => this.color(c, o, name),
      brush: (paint, n) => this.brush(paint, n),
      family: (seg) => this.font(seg),
      warn: (message) => this.warn(node, message),
      textStyle: (name, style) => this.textStyle(name, style),
    };
  }

  /** AppTextStyles.<name> for a Figma text style, or null when the name already holds another style. */
  textStyle(name, style) {
    const code = print(style);
    if (this.textStyles.has(name)) {
      const t = this.textStyles.get(name);
      return t.code === code ? raw(`AppTextStyles.${t.ident}`) : null;
    }
    let ident = kIdent(name, 'style');
    for (let i = 2; this.textStyleIdents.has(ident); i++) ident = `${kIdent(name, 'style')}${i}`;
    this.textStyleIdents.add(ident);
    this.textStyles.set(name, { ident, code, style, name });
    return raw(`AppTextStyles.${ident}`);
  }

  text(node, size, outer, { tagged = true, ctx = null } = {}) {
    if (visiblePaints(node.strokes).length && typeof node.strokeWeight === 'number' && node.strokeWeight > 0) {
      this.warn(node, 'a text stroke is not drawn');
    }
    const parts = textParts(node, this.textCtx(node));
    const ax = TEXT_ALIGN_X[node.textAlignHorizontal] ?? -1;
    const ay = TEXT_ALIGN_Y[node.textAlignVertical];
    const fixedBox = (node.textAutoResize === 'NONE' || node.textAutoResize === 'TRUNCATE') && ay !== undefined;
    const links = [...outer, ...sizeLinks(size)];
    if (node.leadingTrim === 'CAP_HEIGHT') {
      // The box runs from the cap height of the first line to the baseline
      // of the last: the first baseline is placed from the top of the box.
      const segs = segmentsOf(node);
      const seg = segs[0] || {};
      const lh = seg.lineHeight && seg.lineHeight.unit === 'PIXELS' ? seg.lineHeight.value
        : seg.lineHeight && seg.lineHeight.unit === 'PERCENT' ? (seg.fontSize * seg.lineHeight.value) / 100
          : (seg.fontSize || 0) * 1.2;
      const breaks = (typeof node.characters === 'string' ? node.characters : '').split(/\n|\u2028/).length;
      const lines = Math.max(1, breaks, lh ? Math.round((node.height - 0.7 * (seg.fontSize || 0)) / lh) + 1 : 1);
      this.helpers.add('baselineAt');
      links.push({ ...link('baselineAt', raw(dp(node.height - (lines - 1) * lh)), raw(dp(node.height))), own: true });
    }
    // Text set lower in a fixed box: the text keeps its height inside it.
    // A line box smaller than the font: Compose pads the text so no glyph
    // is cut, while Figma keeps the box; the box keeps Figma's height.
    if (node.leadingTrim !== 'CAP_HEIGHT' && !fixedBox && tightLines(node)) {
      this.helpers.add('textBox');
      links.push({ ...link('textBox', raw(sp(node.height))), own: true });
    }
    if (fixedBox && (typeof size.h === 'number' || (size.h && size.h.min !== undefined))) links.push({ ...link('wrapContentHeight', raw(ay === 0 ? 'Alignment.CenterVertically' : 'Alignment.Bottom')), own: true });
    const styled = (args) => args.filter(([k, v]) => k !== 'textAlign' && v !== null && v !== undefined);
    // BasicText takes the alignment in its style.
    const withAlign = (common) => {
      const align = common.find(([k]) => k === 'textAlign');
      const style = common.find(([k]) => k === 'style');
      if (!align || !align[1]) return styled(common);
      const merged = !style || !style[1] ? call('TextStyle', [['textAlign', align[1]]])
        : style[1].kind === 'call' && style[1].name === 'TextStyle' ? call('TextStyle', [...style[1].args, ['textAlign', align[1]]])
          : call(`${print(style[1])}.copy`, [['textAlign', align[1]]]);
      return [['style', merged], ...styled(common).filter(([k]) => k !== 'style')];
    };
    const fx = this.effectLinks(node, blurs(node));
    links.push(...fx.map((l) => ({ ...l, own: true })));
    if (parts.column) {
      const { texts, spacing, align, hug } = parts.column;
      const cross = align === 'CENTER' ? 'Alignment.CenterHorizontally' : align === 'RIGHT' ? 'Alignment.End' : null;
      const items = texts.map((t) => call('BasicText', [[null, t], ...(hug ? [] : [['modifier', raw('Modifier.fillMaxWidth()')]]), ...withAlign(parts.common)]));
      return this.emit('Column', tagged ? node : null, links, [
        ['verticalArrangement', spacing ? call('Arrangement.spacedBy', [[null, raw(dp(spacing))]]) : null],
        ['horizontalAlignment', cross ? raw(cross) : null],
      ], items);
    }
    const text = this.bindings.has(node.id) ? raw(this.bindings.get(node.id)) : parts.text;
    return this.textCall(node, tagged, text, links, withAlign(this.screen ? this.lineFit(node, ctx, parts.common) : parts.common));
  }

  /**
   * How a one-line label meets a larger font on a phone: in a column with
   * room to spare it wraps; elsewhere it stays on one line and ends in an
   * ellipsis at the room it has instead of drawing over its neighbours.
   */
  lineFit(node, ctx, common) {
    const hug = node.textAutoResize === 'WIDTH_AND_HEIGHT';
    if (!hug || !ctx || /\n|\u2028/.test(String(node.characters || ''))) return common;
    const parent = ctx.parent;
    // Labels of tabs, chips and buttons stay on one line.
    const label = Boolean(this.plan) && isLabel(this.plan, this.stack);
    let wraps = false;
    if (!label && ctx.kind === 'flex' && parent && parent.layoutMode === 'VERTICAL') {
      const [, right, , left] = this.paddingValues(parent);
      wraps = parent.width - left - right >= Math.max(node.width * 1.04 + 2, 120);
    }
    const rest = common.filter(([k]) => !['softWrap', 'maxLines', 'overflow'].includes(k));
    if (wraps) return rest;
    return [...rest, ['softWrap', false], ['overflow', raw('TextOverflow.Ellipsis')]];
  }

  textCall(node, tagged, text, links, args) {
    const c = this.emit('BasicText', tagged ? node : null, links, args);
    // The text goes first.
    c.args.unshift([null, text]);
    return c;
  }

  line(node, size, outer, line) {
    const w = line.weight;
    const ext = line.cap === 'NONE' ? 0 : w / 2;
    const paint = line.paint.type === 'SOLID'
      ? this.color(line.paint.color, line.paint.opacity ?? 1, line.varName)
      : this.brush(line.paint, { ...node, width: line.horizontal ? node.width : w, height: line.horizontal ? w : node.height });
    const shape = line.cap === 'ROUND' ? raw('CircleShape') : null;
    const along = line.horizontal ? size.w : size.h;
    const L = (line.horizontal ? node.width : node.height) || 0;
    const links = [
      ...outer,
      ...sizeLinks(line.horizontal ? { w: along, h: 0 } : { w: 0, h: along }),
      // A line takes no room: the bar draws across its zero-thickness box.
      { ...link(line.horizontal ? 'wrapContentHeight' : 'wrapContentWidth', [['unbounded', true]]), own: true },
      { ...link(line.horizontal ? 'requiredHeight' : 'requiredWidth', raw(dp(w))), own: true },
      ext ? { ...link(line.horizontal ? 'wrapContentWidth' : 'wrapContentHeight', [['unbounded', true]]), own: true } : null,
      ext ? { ...link(line.horizontal ? 'requiredWidth' : 'requiredHeight', raw(dp(L + 2 * ext))), own: true } : null,
      { ...link('background', paint, shape), own: true },
      ...this.effectLinks(node, blurs(node)).map((l) => ({ ...l, own: true })),
    ];
    return this.emit('Box', node, links);
  }

  /** An image drawn at its render bounds, which can exceed the layer's box ([bitmap] for raster images). */
  picture(node, size, outer, bounds, image, bitmap = false) {
    const b = bounds;
    const exact = !b || (Math.abs(b.x - node.x) < 0.01 && Math.abs(b.y - node.y) < 0.01 &&
      Math.abs(b.width - node.width) < 0.01 && Math.abs(b.height - node.height) < 0.01);
    const fx = this.effectLinks(node, blurs(node)).map((l) => ({ ...l, own: true }));
    const source = bitmap ? bitmapOf(image) : call('painterResource', [[null, image]]);
    const quality = bitmap ? [['filterQuality', raw('FilterQuality.High')]] : [];
    const imageArgs = [['contentDescription', raw('null')], ['contentScale', raw('ContentScale.FillBounds')], ...quality];
    if (exact) {
      const c = this.emit('Image', node, [...outer, ...sizeLinks(size), ...fx], imageArgs);
      c.args.unshift([null, source]);
      return c;
    }
    const inner = call('Image', [
      [null, source],
      ['contentDescription', raw('null')],
      ['modifier', chain(raw('Modifier'), [
        link('wrapContentSize', [[null, raw('Alignment.TopStart')], ['unbounded', true]]),
        link('offset', raw(dp(r2(b.x - node.x))), raw(dp(r2(b.y - node.y)))),
        link('requiredSize', raw(dp(r2(b.width))), raw(dp(r2(b.height)))),
      ])],
      ['contentScale', raw('ContentScale.FillBounds')],
      ...quality,
    ]);
    return this.emit('Box', node, [...outer, ...sizeLinks(size), ...fx], [], [inner]);
  }

  svg(node, size, outer) {
    const vector = svgToVector(node.svg);
    if (!vector) {
      this.warn(node, 'the vector has nothing Android can draw');
      return this.emit('Box', node, [...outer, ...sizeLinks(size)]);
    }
    vector.warnings.forEach((w) => this.warn(node, w));
    const ref = this.drawable(`svg:${node.svg}`, node.name, 'ic', { dir: 'drawable', ext: 'xml', content: vector.xml });
    return this.picture(node, size, outer, node.svgBounds, this.bound(node, ref));
  }

  render(node, size, outer) {
    this.rasterized.push({ id: node.id, name: node.name, reason: node.rasterized });
    const source = this.assets.render(node.render);
    const ref = this.drawable(`render:${source}`, node.name, 'img', { dir: 'drawable-xhdpi', ext: 'png', source });
    return this.picture(node, size, outer, node.renderBounds, ref, true);
  }

  imageRef(node, paint) {
    const source = this.assets.image(paint.imageHash);
    if (!source) {
      this.warn(node, 'an image fill has no image data');
      return null;
    }
    const ext = this.assets.imageExt ? this.assets.imageExt(paint.imageHash) : 'png';
    return this.bound(node, this.drawable(`image:${source}`, node.name, 'img', { dir: 'drawable-nodpi', ext: ext === 'jpeg' ? 'jpg' : ext, source }));
  }

  /** A drawable of a looped item read from the item's data, keeping its value for the data list. */
  bound(node, ref) {
    if (!this.loop || !this.bindings.has(node.id)) return ref;
    this.loop.values.set(node.id, ref.code);
    return raw(this.bindings.get(node.id));
  }

  /** Fill paints bottom to top: { color } / { brush } / { image }, solid runs merged. */
  fillItems(node) {
    const vars = node.vars || {};
    const paints = (Array.isArray(node.fills) ? node.fills : [])
      .map((p, i) => ({ p, i })).filter(({ p }) => p && p.visible !== false);
    const merged = [];
    for (const item of paints) {
      const last = merged[merged.length - 1];
      const plain = (p) => blendMode(p.blendMode) === 'normal';
      if (item.p.type === 'SOLID' && last && last.p.type === 'SOLID' && plain(item.p) && plain(last.p)) {
        const c = composite({ color: last.p.color, opacity: last.p.opacity ?? 1 }, { color: item.p.color, opacity: item.p.opacity ?? 1 });
        merged[merged.length - 1] = { p: { type: 'SOLID', color: c.color, opacity: 1 }, i: -1 };
      } else merged.push(item);
    }
    return merged.map(({ p, i }) => {
      if (blendMode(p.blendMode) !== 'normal') this.warn(node, `the ${String(p.blendMode).toLowerCase()} blend of a fill is drawn normal`);
      if (p.type === 'SOLID') return { color: this.color(p.color, p.opacity ?? 1, i >= 0 ? vars[`fill.${i}`] : null) };
      if (String(p.type).startsWith('GRADIENT')) return { brush: this.brush(p, node) };
      if (p.type === 'IMAGE') return { image: p };
      return null;
    }).filter(Boolean);
  }

  /** An image fill drawn as a layer filling the box. */
  imageLayer(node, paint, shape) {
    const ref = this.imageRef(node, paint);
    if (!ref) return null;
    const alpha = paint.opacity !== undefined && paint.opacity < 1 ? raw(kFloat(r2(paint.opacity))) : null;
    if (paint.rotation) this.warn(node, 'a rotated image fill is drawn unrotated');
    const clip = link('clip', shape || raw('RectangleShape'));
    if (paint.scaleMode === 'TILE') {
      const s = paint.scalingFactor || 1;
      if (s !== 1) this.warn(node, 'a scaled image tile is drawn at the image\'s size');
      return call('Box', [['modifier', chain(raw('Modifier'), [link('matchParentSize'), clip, link('background',
        call('ShaderBrush', [[null, call('ImageShader', [[null, raw(`ImageBitmap.imageResource(${ref.code})`)],
          [null, raw('TileMode.Repeated')], [null, raw('TileMode.Repeated')]])]]))])]]);
    }
    if (paint.scaleMode === 'CROP' && Array.isArray(paint.imageTransform)) {
      const [[a, b, tx], [c, d, ty]] = paint.imageTransform;
      if (Math.abs(b) > 1e-6 || Math.abs(c) > 1e-6) this.warn(node, 'a turned image crop is drawn unturned');
      const W = node.width;
      const H = node.height;
      return call('Box', [['modifier', chain(raw('Modifier'), [link('matchParentSize'), clip])]], {
        content: [call('Image', [
          [null, bitmapOf(ref)],
          ['contentDescription', raw('null')],
          ['modifier', chain(raw('Modifier'), [
            link('wrapContentSize', [[null, raw('Alignment.TopStart')], ['unbounded', true]]),
            link('offset', raw(dp(r2((-tx / a) * W))), raw(dp(r2((-ty / d) * H)))),
            link('requiredSize', raw(dp(r2(W / a))), raw(dp(r2(H / d)))),
          ])],
          ['contentScale', raw('ContentScale.FillBounds')],
          ['alpha', alpha],
          ['filterQuality', raw('FilterQuality.High')],
        ])],
      });
    }
    return call('Image', [
      [null, bitmapOf(ref)],
      ['contentDescription', raw('null')],
      ['modifier', chain(raw('Modifier'), [link('matchParentSize'), clip])],
      ['contentScale', raw(paint.scaleMode === 'FIT' ? 'ContentScale.Fit' : 'ContentScale.Crop')],
      ['alpha', alpha],
      ['filterQuality', raw('FilterQuality.High')],
    ]);
  }

  /** Effects drawn around the node: opacity, blend, layer blur (outermost first). */
  effectLinks(node, fx) {
    const out = [];
    if (typeof node.opacity === 'number' && node.opacity < 1) {
      out.push(link('alpha', this.value(node.opacity, node.vars && node.vars.opacity, 'float')));
    }
    const mode = blendMode(node.blendMode);
    if (mode === null) this.warn(node, `the ${String(node.blendMode).toLowerCase()} blend of the layer is drawn normal`);
    else if (mode !== 'normal') {
      out.push(block('graphicsLayer', [`blendMode = BlendMode.${mode}`, 'compositingStrategy = CompositingStrategy.Offscreen']));
    }
    if (fx.layer) {
      out.push(link('blur', [[null, raw(dp(composeBlur(fx.layer)))], ['edgeTreatment', raw('BlurredEdgeTreatment.Unbounded')]]));
    }
    if (fx.background) this.warn(node, 'a background blur is not drawn (Compose has no backdrop blur)');
    return out;
  }

  box(node, size, outer, { tagged = true, content: given = null } = {}) {
    const shape = shapeOf(node, (v, name) => this.value(v, name, 'dp'), this.helpers);
    const items = this.fillItems(node);
    const shadows = shadowsOf(node, (c) => this.color(c));
    const inner = shadowsOf(node, (c) => this.color(c), 'INNER_SHADOW');
    if (shadows.length && !items.length && visibleChildren(node).length) {
      this.warn(node, 'the drop shadow follows the box, not its content');
    }
    // Fills from the bottom up that are not images are backgrounds; the rest
    // are layers over them.
    const firstImage = items.findIndex((i) => i.image);
    const backgrounds = firstImage < 0 ? items : items.slice(0, firstImage);
    const layers = firstImage < 0 ? [] : items.slice(firstImage);
    const own = [];
    own.push(...this.effectLinks(node, blurs(node)));
    for (const s of shadows) own.push(link('dropShadow', shape || raw('RectangleShape'), s));
    if (node.clipsContent) own.push(link('clip', shape || raw('RectangleShape')));
    for (const b of backgrounds) own.push(link('background', b.color || b.brush, shape));
    for (const s of inner) own.push(link('innerShadow', shape || raw('RectangleShape'), s));
    if (inner.length && layers.length) this.warn(node, 'an inner shadow is drawn under the image fills, not over them');
    const stroke = strokeOf(node, (c, o, name) => this.color(c, o, name), (p) => this.brush(p, node), (m) => this.warn(node, m));
    if (stroke) {
      if (stroke.even || shape) {
        if (!stroke.even) this.warn(node, 'strokes of different widths on a rounded box are drawn at the widest');
        this.helpers.add('designBorder');
        own.push(link('designBorder', [
          ['width', raw(dp(Math.max(...stroke.sides)))], ['brush', stroke.paint], ['shape', shape],
          ['outset', stroke.outset ? raw(kFloat(stroke.outset)) : null],
          ['dash', stroke.dash ? raw(`listOf(${stroke.dash.map((d) => dp(d)).join(', ')})`) : null],
        ]));
      } else {
        this.helpers.add('sideBorder');
        if (stroke.outset) this.warn(node, 'strokes of different widths are drawn inside the box');
        const [t, rt, bt, l] = stroke.sides;
        own.push(link('sideBorder', raw(dp(t)), raw(dp(rt)), raw(dp(bt)), raw(dp(l)), stroke.paint));
      }
    }
    if (node.pageRoom) own.push(link('windowInsetsPadding', raw(barInsets(node.pageRoom))));
    const content = given || this.content(node);
    const states = this.groupStates.get(String(node.id).replace(/:inner$/, ''));
    if (states && content.children && content.children.length) content.children = [...states, ...content.children];
    const layerItems = layers.map((item) => {
      if (item.image) return this.imageLayer(node, item.image, shape);
      return call('Box', [['modifier', chain(raw('Modifier'), [link('matchParentSize'), link('background', item.color || item.brush, shape)])]]);
    }).filter(Boolean);
    const links = [...outer, ...sizeLinks(size), ...own.map((l) => ({ ...l, own: true }))];
    const tag = tagged ? node : null;
    if (!layerItems.length) {
      if (content.padding) links.push({ ...content.padding, own: true });
      return this.emit(content.name || 'Box', tag, links, content.args || [], content.children && content.children.length ? content.children : null);
    }
    // Fill layers cover the whole box, under the content.
    let inside = [];
    if (content.name) {
      // Over fill layers the content takes the box's size (its minimum, where the box grows with it).
      const fillH = size.h && size.h.min !== undefined && !size.h.intrinsic ? link('heightIn', [['min', raw(dp(size.h.min))]])
        : size.h !== null && size.h !== undefined ? link('fillMaxHeight') : null;
      const fill = [size.w !== null && size.w !== undefined ? link('fillMaxWidth') : null, fillH, content.padding];
      inside = [this.emit(content.name, null, fill, content.args || [], content.children || [])];
    } else if (content.children && content.children.length) {
      inside = content.children;
    }
    return this.emit('Box', tag, links, [], [...layerItems, ...inside]);
  }

  /**
   * A phone screen: the root fills the screen instead of keeping the
   * design's size. The page is as tall as the screen, and on a screen too
   * short for the layers it keeps the shortest height they fit and scrolls;
   * the layers Figma keeps fixed when scrolling stay on top.
   */
  screenRoot(node) {
    this.scrolls = scrollsOnScreen(node);
    const bars = barsOf(node, this.roles);
    if (isAutoLayout(node) && (bars.top || bars.bottom)) {
      const pinned = this.pinnedColumn(node, bars);
      if (pinned) return pinned;
    }
    const fixed = pinnedChildren(node);
    // The app bar and the bottom bar stay in place while the page scrolls.
    if (!isAutoLayout(node)) for (const b of [bars.top, bars.bottom]) if (b) fixed.add(b.id);
    const children = visibleChildren(node).map((c) => (c === bars.bottom ? toBottom(c) : c));
    // The page scrolls its end clear of the bottom bar.
    const barH = bars.bottom && !isAutoLayout(node) ? r2((bars.bottom.barRoom ? bars.bottom.barRoom.original : bars.bottom).height) : 0;
    const contentEnd = Math.max(0, ...children.filter((c) => !fixed.has(c.id)).map((c) => c.y - node.y + c.height));
    const H = isAutoLayout(node) ? r2(node.height)
      : Math.max(minPageHeight(node, children.filter((c) => !fixed.has(c.id))), barH ? r2(contentEnd + barH) : 0);
    const pageHeight = stmt(`val pageHeight = if (constraints.hasBoundedHeight) maxOf(maxHeight, ${dp(H)}) else ${dp(H)}`);
    const scroller = (child) => call('Box', [['modifier', raw('Modifier.fillMaxSize().verticalScroll(rememberScrollState())')]], { content: [child] });
    if (isAutoLayout(node)) {
      const page = this.box(node, { w: 'inf', h: { expr: 'pageHeight' } }, []);
      return call('BoxWithConstraints', [['modifier', raw('modifier.fillMaxSize()')]], { content: [pageHeight, scroller(page)] });
    }
    const ctx = { kind: 'stack', parent: node };
    const flow = flowOf(node, children.filter((c) => !fixed.has(c.id)), { single: fixed.size > 0, anchorBottom: true });
    if (flow && barH) Object.assign(flow.column, { paddingBottom: barH, height: flow.column.height + barH });
    // Layers behind the sections keep their place from the top, so the page
    // growing with its text does not move them under the sections.
    const fromTop = (c) => (c.height < node.height * 0.9 && c.constraints && ['CENTER', 'MAX', 'SCALE'].includes(c.constraints.vertical)
      ? { ...c, constraints: { ...c.constraints, vertical: 'MIN' } } : c);
    const moving = flow
      ? [...flow.behind.map((c) => this.node(fromTop(c), ctx)),
        this.box(flow.column, { w: 'inf', h: flow.anchored ? { min: 'pageHeight' } : null }, [], { tagged: false })].filter(Boolean)
      : children.filter((c) => !fixed.has(c.id)).map((c) => this.node(c, ctx)).filter(Boolean);
    const pinned = children.filter((c) => fixed.has(c.id)).map((c) => this.node(c, ctx)).filter(Boolean);
    // Sections in a column grow the page when their content grows.
    const page = call('Box', [['modifier', raw(`Modifier.fillMaxWidth().${flow ? 'heightIn(min = pageHeight)' : 'height(pageHeight)'}`)]], { content: moving });
    const decorated = this.box({ ...node, clipsContent: false }, { w: null, h: null }, [link('fillMaxSize')], {
      content: { name: 'BoxWithConstraints', children: [pageHeight, scroller(page), ...pinned], padding: null },
    });
    decorated.args = decorated.args.map(([k, v]) => (k === 'modifier' ? [k, { ...v, base: raw('modifier') }] : [k, v]));
    return decorated;
  }

  /**
   * A column screen with an app bar or a bottom bar: the bars keep their
   * place and the sections between them scroll. A bottom bar with a text
   * field rises with the keyboard.
   */
  pinnedColumn(node, { top, bottom }) {
    const kids = visibleChildren(node);
    if (kids.some((c) => !inFlow(c, node))) return null;
    const middle = kids.filter((c) => c !== top && c !== bottom);
    if (!middle.length) return null;
    this.scrolls = true;
    const gap = node.itemSpacing || 0;
    const [pt, pr, pb, pl] = this.paddingValues(node);
    const bodyTop = top ? gap : pt;
    const bodyBottom = bottom ? gap : pb;
    const body = {
      ...node, id: `${node.id}:body`, children: middle, fills: [], strokes: [], effects: [], pageRoom: null, clipsContent: false,
      paddingTop: bodyTop, paddingBottom: bodyBottom, paddingLeft: 0, paddingRight: 0, strokesIncludedInLayout: false,
    };
    const H = r2(middle.reduce((t, c) => t + (c.height || 0), 0) + gap * (middle.length - 1) + bodyTop + bodyBottom);
    const page = this.box(body, { w: 'inf', h: { min: 'pageHeight' } }, [], { tagged: false });
    const scroll = call('BoxWithConstraints', [['modifier', raw('Modifier.weight(1f).fillMaxWidth()')]], {
      content: [
        stmt(`val pageHeight = maxOf(maxHeight, ${dp(H)})`),
        call('Box', [['modifier', raw('Modifier.fillMaxSize().verticalScroll(rememberScrollState())')]], { content: [page] }),
      ],
    });
    const ctx = { kind: 'flex', parent: node, axis: 'y', hugMain: false, shrink: new Map() };
    const typing = bottom && [...this.inputs.values()].some((r) => hasId(bottom, r.id));
    const outer = this.box({ ...node, clipsContent: false }, { w: null, h: null }, [link('fillMaxSize')], {
      content: {
        name: 'Column',
        args: [],
        children: [top && this.node(top, ctx), scroll, bottom && this.node(bottom, ctx)].filter(Boolean),
        padding: paddingLink([top ? pt : 0, pr, bottom ? pb : 0, pl]),
      },
    });
    const mod = outer.args.find(([k]) => k === 'modifier');
    if (mod) {
      mod[1] = { ...mod[1], base: raw('modifier') };
      if (typing) {
        // Above the keyboard: after the bars' insets, so their room is not counted twice.
        const at = mod[1].links.findIndex((l) => l.name === 'padding');
        const links = [...mod[1].links];
        links.splice(at < 0 ? links.length : at, 0, link('imePadding'));
        mod[1] = { ...mod[1], links };
      }
    }
    return outer;
  }

  /** The children's layout: { name, args, children, padding } (padding for the box to apply). */
  content(node) {
    const children = visibleChildren(node);
    if (isAutoLayout(node)) return this.flex(node, children);
    if (!children.length) return { name: null, children: [], padding: null };
    if (isGrid(node)) this.warn(node, 'a grid is rebuilt with absolute positions');
    const items = children.map((c) => this.node(c, { kind: 'stack', parent: node })).filter(Boolean);
    return { name: 'Box', children: items, padding: null };
  }

  /** The composables for [flow] in [ctx]: runs of items built the same way are one loop over data. */
  children(flow, ctx) {
    const out = [];
    let i = 0;
    const runs = this.loop || !this.plan ? [] : runsOf(flow).filter((r) => r.items.length >= MIN_RUN);
    for (const run of runs) {
      for (; i < run.start; i++) out.push(this.node(flow[i], ctx));
      const looped = this.repeated(run.items, ctx);
      if (looped) out.push(looped);
      else out.push(...run.items.map((n) => this.node(n, ctx)));
      i = run.start + run.items.length;
    }
    for (; i < flow.length; i++) out.push(this.node(flow[i], ctx));
    return out.filter(Boolean);
  }

  /**
   * A run of items built the same way, drawn by one loop: a data class with
   * what differs between them (texts, images, icons) and a list of the
   * design's items. Null when the items differ in more than that, or hold
   * state of their own; they are then drawn one by one.
   */
  repeated(items, ctx) {
    const ids = new Set();
    const collect = (n) => {
      ids.add(n.id);
      (n.children || []).forEach(collect);
    };
    items.forEach(collect);
    for (const id of ids) {
      if (this.selection.has(id) || this.inputs.has(id) || this.bindings.has(id) || this.swaps.has(id)) return null;
    }
    const fields = fieldsOf(items);
    const idents = new Set();
    for (const f of fields) {
      const base = kIdent(f.name || f.role, f.kind);
      let id = base;
      for (let i = 2; idents.has(id); i++) id = `${base}${i}`;
      idents.add(id);
      f.ident = id;
    }
    // Each layer of an item measures as the same layer of the first item.
    const alias = new Map();
    const tagIds = new Map();
    items.forEach((item, i) => {
      const pair = (a, b) => {
        if (!a || !b) return;
        alias.set(a.id, b.id);
        if (!tagIds.has(b.id)) tagIds.set(b.id, []);
        tagIds.get(b.id)[i] = a.id;
        const kb = visibleChildren(b);
        visibleChildren(a).forEach((c, j) => pair(c, kb[j]));
      };
      pair(item, items[0]);
    });
    const group = this.plan.roles.get(ctx.parent.id);
    const rasterized = this.rasterized.length;
    const trees = [];
    const values = [];
    items.forEach((item, i) => {
      for (const f of fields) this.bindings.set(f.nodes[i].id, `item.${f.ident}`);
      this.loop = { alias, i, groupIndex: group && group.items ? group.items.indexOf(item.id) : -1, values: new Map() };
      try {
        trees.push(this.node(item, ctx));
        values.push(this.loop.values);
      } finally {
        this.loop = null;
        for (const f of fields) this.bindings.delete(f.nodes[i].id);
      }
    });
    const codes = trees.map((t) => (t ? print(t, 0) : ''));
    const valueOf = (f, i) => (f.kind === 'text' ? kString(f.values[i]) : values[i].get(f.nodes[i].id));
    const same = trees[0] && codes.every((c) => c === codes[0]);
    if (!same || fields.some((f) => items.some((_, i) => valueOf(f, i) === undefined))) {
      this.rasterized.length = rasterized;
      return null;
    }
    const tree = trees[0];
    const tag = (v) => {
      if (!v || typeof v !== 'object') return;
      if (Array.isArray(v)) {
        v.forEach(tag);
        return;
      }
      if (v.kind === 'raw' && /^__TAG_.*__$/.test(v.code)) {
        v.code = `listOf(${tagIds.get(v.code.slice(6, -2)).map(kString).join(', ')})[index]`;
        return;
      }
      Object.values(v).forEach(tag);
    };
    tag(tree);
    const indexed = /\bindex\b/.test(print(tree, 0));
    if (!fields.length) return loop(`repeat(${items.length}) {${indexed ? ' index ->' : ''}`, [tree]);
    const ancestors = this.stack.map((id) => this.plan.byId.get(id)).filter((a) => a && a.id !== this.rootId);
    // Items named with a number ("Offer 1", "Offer 2") are named by the rest.
    const stem = (n) => String(n.name || '').replace(/[\s_-]*\d+$/, '');
    const named = stem(items[0]) && items.every((n) => stem(n) === stem(items[0])) ? items.map((n) => ({ name: stem(n) })) : items;
    const label = baseName(named, ancestors, 'Item');
    let type = kType(label, 'Item');
    for (let i = 2; this.typeNames.has(type); i++) type = `${kType(label, 'Item')}${i}`;
    this.typeNames.add(type);
    let list = plural(kIdent(label, 'item'));
    for (let i = 2; this.listNames.has(list) || this.stateNames.has(list) || RESERVED.has(list); i++) list = `${plural(kIdent(label, 'item'))}${i}`;
    this.listNames.add(list);
    const types = { text: 'String', image: 'Int', icon: 'Int' };
    this.models.push([
      `/** What differs between the design's ${list}; images and icons are drawable resources. */`,
      `private data class ${type}(${fields.map((f) => `val ${f.ident}: ${types[f.kind]}`).join(', ')})`,
      '',
      `private val ${list} = listOf(`,
      ...items.map((_, i) => `    ${type}(${fields.map((f) => `${f.ident} = ${valueOf(f, i)}`).join(', ')}),`),
      ')',
    ].join('\n'));
    return loop(indexed ? `for ((index, item) in ${list}.withIndex()) {` : `for (item in ${list}) {`, [tree]);
  }

  /** Padding (top, right, bottom, left), with the strokes when they are part of the layout. */
  paddingValues(node) {
    const extra = node.strokesIncludedInLayout && visiblePaints(node.strokes).length
      ? ['strokeTopWeight', 'strokeRightWeight', 'strokeBottomWeight', 'strokeLeftWeight']
        .map((k) => (typeof node[k] === 'number' ? node[k] : typeof node.strokeWeight === 'number' ? node.strokeWeight : 0))
      : [0, 0, 0, 0];
    return ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft']
      .map((k, i) => r2((node[k] || 0) + extra[i]));
  }

  flex(node, children) {
    const row = node.layoutMode === 'HORIZONTAL';
    const axis = row ? 'x' : 'y';
    const cross = row ? 'y' : 'x';
    const vars = node.vars || {};
    const flow = children.filter((c) => inFlow(c, node));
    const absolute = children.filter((c) => !inFlow(c, node));
    const hugMain = ownSizing(node, axis) === 'HUG';
    const hugCross = ownSizing(node, cross) === 'HUG';
    const crossFill = flow.map((c) => sizingOf(c, node, cross) === 'FILL');
    const between = node.primaryAxisAlignItems === 'SPACE_BETWEEN';
    const spacing = node.itemSpacing || 0;
    const padding = paddingLink(this.paddingValues(node));
    const [top, right, bottom, left] = this.paddingValues(node);
    const spaced = (gap, align) => call('Arrangement.spacedBy', [[null, this.value(gap, vars.itemSpacing, 'dp')], [null, align ? raw(align) : null]]);
    let result;
    // Axes on which the layout overflows the frame (sized by wrapContent instead).
    const over = { x: false, y: false };
    if (node.layoutWrap === 'WRAP') {
      this.optIns.add('ExperimentalLayoutApi');
      // Rows of equal fixed-width items that fill the frame's width are a
      // grid: the items share each row's width, so the column count holds on
      // other screen widths (at the design width they keep their size).
      const perRow = row ? flow.filter((c) => Math.abs(c.y - flow[0].y) < 0.5).length : 0;
      const grid = perRow > 1 && flow.length > perRow && ownSizing(node, 'x') !== 'HUG' && !between
        && flow.every((c) => sizingOf(c, node, 'x') === 'FIXED' && Math.abs(c.width - flow[0].width) < 0.5)
        && Math.abs(perRow * flow[0].width + (perRow - 1) * spacing - (node.width - left - right)) < 1;
      const wctx = { kind: 'wrap', parent: node, grid };
      const items = grid ? flow.map((c) => this.node(c, wctx)).filter(Boolean) : this.children(flow, wctx);
      const mainAlign = row ? SPACED_ROW : SPACED_COL;
      if (grid) {
        // A column of rows: each cell takes an equal share of its row.
        const rows = [];
        for (let i = 0; i < items.length; i += perRow) {
          const cells = items.slice(i, i + perRow);
          while (cells.length < perRow) cells.push(call('Spacer', [['modifier', raw('Modifier.weight(1f)')]]));
          rows.push(call('Row', [['modifier', raw('Modifier.fillMaxWidth()')], ['horizontalArrangement', spacing ? spaced(spacing) : null]], { content: cells }));
        }
        const gap = node.counterAxisSpacing ? this.value(node.counterAxisSpacing, vars.counterAxisSpacing, 'dp') : null;
        result = { name: 'Column', args: [['verticalArrangement', gap ? call('Arrangement.spacedBy', [[null, gap]]) : null]], children: rows };
      }
      const runGap = node.counterAxisSpacing ? this.value(node.counterAxisSpacing, vars.counterAxisSpacing, 'dp') : null;
      if (!grid) result = {
        name: row ? 'FlowRow' : 'FlowColumn',
        args: [
          [row ? 'horizontalArrangement' : 'verticalArrangement', between ? raw('Arrangement.SpaceBetween')
            : spacing > 0 ? spaced(spacing, mainAlign[node.primaryAxisAlignItems])
              : (row ? MAIN_ALIGN_ROW : MAIN_ALIGN_COL)[node.primaryAxisAlignItems] ? raw((row ? MAIN_ALIGN_ROW : MAIN_ALIGN_COL)[node.primaryAxisAlignItems]) : null],
          [row ? 'verticalArrangement' : 'horizontalArrangement', runGap ? call('Arrangement.spacedBy', [[null, runGap]]) : null],
        ],
        children: items,
      };
    } else {
      // On a screen, fixed-width children with text may shrink when the
      // screen is narrower than the design; with room they keep their width.
      const avail = row ? node.width - left - right : node.height - top - bottom;
      const total = flow.reduce((t, c) => t + ((row ? c.width : c.height) || 0), 0) + (between ? 0 : spacing * (flow.length - 1));
      const fills = flow.some((c) => sizingOf(c, node, 'x') === 'FILL');
      const shrinkable = this.screen && row && !hugMain && !fills && spacing >= 0 && total <= avail + 0.5
        ? flow.filter((c) => sizingOf(c, node, 'x') === 'FIXED' && !hugsWidth(c) && hasText(c)) : [];
      const shrink = new Map(shrinkable.map((c) => [c.id, shrinkable.length > 1 ? Math.max(1, Math.round(c.width)) : 1]));
      const baseline = row && node.counterAxisAlignItems === 'BASELINE';
      const ctx = { kind: 'flex', parent: node, axis, hugMain, shrink, baseline };
      const items = this.children(flow, ctx);
      if (spacing < 0 && node.itemReverseZIndex) this.warn(node, 'the first child is drawn under the next ones, not above');
      const mainAlign = node.primaryAxisAlignItems;
      const arrangement = between ? raw('Arrangement.SpaceBetween')
        : spacing ? spaced(spacing, (row ? SPACED_ROW : SPACED_COL)[mainAlign])
          : (row ? MAIN_ALIGN_ROW : MAIN_ALIGN_COL)[mainAlign] ? raw((row ? MAIN_ALIGN_ROW : MAIN_ALIGN_COL)[mainAlign]) : null;
      const crossAlign = (row ? CROSS_ROW : CROSS_COL)[node.counterAxisAlignItems];
      result = {
        name: row ? 'Row' : 'Column',
        args: [
          [row ? 'horizontalArrangement' : 'verticalArrangement', arrangement],
          [row ? 'verticalAlignment' : 'horizontalAlignment', crossAlign ? raw(crossAlign) : null],
        ],
        children: items,
      };
      // Children filling a hugging cross axis take the size of the largest.
      const extra = [];
      if (hugCross && crossFill.some(Boolean)) extra.push(link(row ? 'height' : 'width', raw(row ? 'IntrinsicSize.Min' : 'IntrinsicSize.Max')));
      // Content larger than a fixed frame overflows it, as in Figma.
      const mainTotal = flow.reduce((t, c) => t + ((row ? c.width : c.height) || 0), 0) + (between ? 0 : spacing * (flow.length - 1));
      const mainFill = flow.some((c) => sizingOf(c, node, axis) === 'FILL');
      if (flow.length && !hugMain && !mainFill && mainTotal > avail + 0.5 && row && this.scrolls_(node)
        && (!mainAlign || mainAlign === 'MIN')) {
        result.scroll = true;
      } else if (flow.length && !hugMain && !mainFill && mainTotal > avail + 0.5) {
        const at = { CENTER: row ? 'Alignment.CenterHorizontally' : 'Alignment.CenterVertically', MAX: row ? 'Alignment.End' : 'Alignment.Bottom' }[mainAlign]
          || (row ? 'Alignment.Start' : 'Alignment.Top');
        extra.push(link(row ? 'wrapContentWidth' : 'wrapContentHeight', [[null, raw(at)], ['unbounded', true]]));
        over[axis] = true;
      }
      const crossMax = flow.length ? Math.max(...flow.map((c) => (row ? c.height : c.width) || 0)) : 0;
      const availCross = row ? node.height - top - bottom : node.width - left - right;
      if (flow.length && !hugCross && !crossFill.some(Boolean) && crossMax > availCross + 0.5) {
        const at = { CENTER: row ? 'Alignment.CenterVertically' : 'Alignment.CenterHorizontally', MAX: row ? 'Alignment.Bottom' : 'Alignment.End' }[node.counterAxisAlignItems]
          || (row ? 'Alignment.Top' : 'Alignment.Start');
        extra.push(link(row ? 'wrapContentHeight' : 'wrapContentWidth', [[null, raw(at)], ['unbounded', true]]));
        // On a screen, text wider than its item reaches no further than the
        // gap to the next item, so a larger font ends in an ellipsis there.
        const reach = !row && this.screen && hasText(node) ? this.itemReach(node) : null;
        if (reach) extra.push(link('widthIn', [['max', raw(dp(Math.max(crossMax, availCross + reach)))]]));
        over[cross] = true;
      }
      if (extra.length) result.extra = extra;
    }
    if (!absolute.length && !result.extra && !result.scroll) return { ...result, padding };
    // Inside a box (for overflow or absolute children) the layout fills the
    // frame on the axes it does not hug, so its arrangement has the frame's room.
    const hug = { [axis]: hugMain, [cross]: hugCross };
    const fill = [
      !hug.x && !over.x ? link('fillMaxWidth') : null, !hug.y && !over.y ? link('fillMaxHeight') : null,
      // The padding scrolls with the row.
      result.scroll ? link('horizontalScroll', call('rememberScrollState')) : null,
      padding, ...(result.extra || []),
    ];
    if (!absolute.length) return { name: 'Box', children: [this.emit(result.name, null, fill, result.args, result.children)], padding: null };
    const abs = absolute.map((c) => this.node(c, { kind: 'stack', parent: node })).filter(Boolean);
    return { name: 'Box', children: [this.emit(result.name, null, fill, result.args, result.children), ...abs], padding: null };
  }
}

/** WindowInsets for the phone's bars, at least the design's room ({ top, bottom } in dp). */
function barInsets({ top = 0, bottom = 0 }) {
  const parts = [];
  if (top) parts.push(`WindowInsets.statusBars.union(WindowInsets(top = ${dp(r2(top))}))`);
  if (bottom) parts.push(`WindowInsets.navigationBars.union(WindowInsets(bottom = ${dp(r2(bottom))}))`);
  return parts.length > 1 ? `${parts[0]}.union(${parts[1]})` : parts[0];
}

/**
 * A phone screen without the phone's own UI: the design's status bar and
 * home indicator are hidden. A layer that held one starts below it (or ends
 * above it) and keeps its room as the phone's bar (barRoom); in a column
 * root, the page keeps that room itself (pageRoom).
 */
function withoutChrome(root) {
  const chrome = systemUi(root);
  if (!chrome.length) return { ...root, chrome };
  const ids = new Set(chrome.map((c) => c.id));
  const hide = (n) => (ids.has(n.id) ? { ...n, visible: false } : n.children ? { ...n, children: n.children.map(hide) } : n);
  const status = chrome.find((c) => c.kind === 'status bar');
  const home = chrome.find((c) => c.kind === 'home indicator');
  const out = { ...root, chrome };
  out.children = root.children.map((c) => {
    if (ids.has(c.id)) return { ...c, visible: false };
    const k = withoutSystemUi(c, root, chrome);
    if (k === c) return hide(c);
    const top = status && holds(c, status.id) ? r2(k.y - c.y) : 0;
    const bottom = home && holds(c, home.id) ? r2(c.y + c.height - (k.y + k.height)) : 0;
    return hide(top > 0 || bottom > 0 ? { ...k, barRoom: { top, bottom, original: c } } : k);
  });
  // A bar that is a section of a column root: the page keeps its room.
  if (isAutoLayout(root) && root.layoutMode === 'VERTICAL') {
    const flow = root.children.filter((c) => c.visible !== false && inFlow(c, root));
    const rest = flow.filter((c) => !ids.has(c.id));
    const room = {};
    if (status && flow[0] && flow[0].id === status.id && rest.length) {
      room.top = status.box[1] + status.box[3];
      out.paddingTop = Math.max(0, r2(rest[0].y - root.y - room.top));
    }
    const last = flow[flow.length - 1];
    if (home && last && last.id === home.id && rest.length) {
      room.bottom = r2(root.height - home.box[1]);
      const prev = rest[rest.length - 1];
      out.paddingBottom = Math.max(0, r2(home.box[1] - (prev.y - root.y + prev.height)));
    }
    if (room.top || room.bottom) out.pageRoom = room;
  }
  return out;
}

// Photos are scaled with high-quality filtering, as Figma scales them.
const bitmapOf = (ref) => raw(`ImageBitmap.imageResource(${ref.code})`);

// Composables in one function at most: Row, Column and Box are inline, so
// a whole screen in one function outgrows the JVM's 64 KB method limit.
const FUNCTION_CALLS = 45;

function firstText(node, out = []) {
  if (!node || node.visible === false || out.length) return out;
  if (node.type === 'TEXT' && typeof node.characters === 'string' && /[A-Za-z]/.test(node.characters)) out.push(node.characters);
  (node.children || []).forEach((c) => firstText(c, out));
  return out;
}

/**
 * Moves the largest sections of [tree] into functions of their own until
 * no function holds more than FUNCTION_CALLS composables: [{ name, body }].
 * A section's placement in its parent stays with the call; the rest of its
 * modifier goes into the function, on its `modifier` parameter.
 */
function splitFunctions(tree, taken, states = new Set()) {
  const functions = [];
  const names = new Set(taken);
  const nameFor = (node) => {
    let base = kType(node.name, 'Section');
    if (isGenericName(node.name)) {
      const text = firstText(node)[0];
      base = text ? `${kType(text.split(/\s+/).slice(0, 3).join(' '), 'Section')}Section` : 'Section';
    }
    let out = base;
    for (let i = 2; names.has(out); i++) out = `${base}${i}`;
    names.add(out);
    return out;
  };
  const extract = (c) => {
    const mod = c.args.find(([k]) => k === 'modifier');
    const links = mod && mod[1].kind === 'chain' ? mod[1].links : [];
    const keep = [];
    let i = 0;
    while (i < links.length && links[i].place) keep.push(links[i++]);
    const rest = links.slice(i);
    const name = nameFor(c.node);
    const body = { ...c, args: c.args.map(([k, v]) => (k === 'modifier' ? [k, rest.length ? chain(raw('modifier'), rest) : raw('modifier')] : [k, v])) };
    if (!mod) body.args = [['modifier', raw('modifier')], ...body.args];
    // A section with controls takes the screen's action callback.
    const actions = /\bonAction\b/.test(print(body));
    functions.push({ name, body, actions });
    return call(name, [
      ...(keep.length ? [['modifier', chain(raw('Modifier'), keep)]] : []),
      ...(actions ? [['onAction', raw('onAction')]] : []),
    ]);
  };
  // A section can stand alone when the state it reads is declared in it.
  const standalone = (code) => !/\bpageHeight\b/.test(code)
    && [...states].every((name) => !new RegExp(`\\b${name}\\b`).test(code) || new RegExp(`\\b(?:var|val) ${name}\\b`).test(code));
  // The composables in a call's body, children moved out counting as one.
  const count = (k) => (!k ? 0 : k.kind === 'call' ? size(k) : k.kind === 'if' ? count(k.then) + count(k.otherwise)
    : k.kind === 'loop' ? k.content.reduce((t, c) => t + count(c), 0) : 0);
  const size = (c) => 1 + (c.content || []).reduce((t, k) => t + count(k), 0);
  const walk = (c) => {
    if (!c || c.kind !== 'call' || !c.content) return;
    c.content.forEach(walk);
    for (;;) {
      if (size(c) <= FUNCTION_CALLS) break;
      // The largest child that can stand alone moves out.
      let best = -1;
      let most = 1;
      c.content.forEach((k, j) => {
        if (!k || k.kind !== 'call' || !k.node) return;
        const n = size(k);
        if (n > most && standalone(print(k))) {
          best = j;
          most = n;
        }
      });
      if (best < 0) break;
      c.content[best] = extract(c.content[best]);
    }
  };
  walk(tree);
  return functions;
}

function sharedFile(writer, packageName) {
  const lines = [];
  if (writer.tokens.size) {
    lines.push('', '/** The design variables used, by their Figma names. */', 'object DesignTokens {');
    for (const t of writer.tokens.values()) lines.push(`    val ${t.ident}: ${t.type} = ${t.code} // ${t.name}`);
    lines.push('}');
  }
  if (writer.fonts.size) {
    lines.push('', '/** The design\'s font families, from the font files in res/font. */', 'object DesignFonts {');
    for (const [family, weights] of writer.fonts) {
      const faces = [...weights].sort().map((w) => {
        const [weight, italic] = w.split(' ');
        return `        Font(R.font.${fontResource(family, w)}, FontWeight.W${weight}${italic ? ', FontStyle.Italic' : ''}),`;
      });
      lines.push(`    val ${kIdent(family, 'font')} = FontFamily(`, ...faces, '    )');
    }
    lines.push('}');
  }
  if (writer.textStyles.size) {
    lines.push('', '/** The Figma text styles used. */', 'object AppTextStyles {');
    for (const t of writer.textStyles.values()) lines.push(`    val ${t.ident} = ${print(t.style, 1)} // ${t.name}`);
    lines.push('}');
  }
  const code = lines.join('\n');
  if (/DesignLineHeight/.test(code) || writer.usesLineHeight) {
    lines.push('', '/** Figma\'s line boxes: glyphs centred, half-leading kept above the first line and below the last. */',
      'val DesignLineHeight = LineHeightStyle(alignment = LineHeightStyle.Alignment.Center, trim = LineHeightStyle.Trim.None)');
  }
  if (/DesignTextMotion/.test(code) || writer.usesTextMotion) {
    lines.push('', '/**', ' * How text is drawn. Animated keeps glyphs unhinted at fractional positions, as Figma draws them;',
      ' * TextMotion.Static draws hinted glyphs, sharper on low-density screens.', ' */', 'val DesignTextMotion = TextMotion.Animated');
  }
  for (const name of ['ovalShape', 'linearBrush', 'radialBrush', 'sweepBrush', 'designBorder', 'sideBorder', 'baselineAt', 'textBox', 'overlapAbove', 'drawnPast']) {
    if (writer.helpers.has(name)) lines.push('', HELPERS[name]);
  }
  if (!lines.length) return null;
  const body = lines.join('\n');
  const imports = composeImports(body);
  return `${packageName ? `package ${packageName}\n\n` : ''}${imports.map((i) => `import ${i}`).join('\n')}\n${body}\n`;
}

const WEIGHT_NAMES = {
  100: 'thin', 200: 'extralight', 300: 'light', 400: 'regular', 500: 'medium',
  600: 'semibold', 700: 'bold', 800: 'extrabold', 900: 'black',
};

/** The res/font name of a face: family_style ("600 italic" -> inter_semibold_italic). */
export function fontResource(family, weight) {
  const [w, italic] = String(weight).split(' ');
  const style = `${WEIGHT_NAMES[w] || w}${italic ? '_italic' : ''}`.replace(/^regular_italic$/, 'italic');
  return `${resName(family, 'font')}_${style}`;
}

/**
 * Reference Compose code for [root]. Returns { code, shared, functionName,
 * screen, scrolls, resources, fonts, tokens, connected, rasterized,
 * warnings, systemFonts }:
 *   code is the screen's file, shared the design system file it uses;
 *   resources maps each res path (drawable/name.xml) to { source } or
 *   { content };
 *   fonts maps each family to the weights used ("600", "400 italic").
 *
 * [assets] turns embedded data into sources (file paths or URLs):
 *   { image(hash), imageExt?(hash), render?({ base64 }) }.
 * [connect] returns a mapping ({ componentName, source, label }) for an
 * instance, or null. [tags] adds designBox("id") to every layer's modifier
 * (used to measure the result). [screen] draws the root as a phone screen;
 * by default portrait frames of a phone's width are screens. [packageName]
 * starts the files with a package. [taken] tells whether the project
 * already has a resource of a name.
 */
export function toCompose(root, assets, options = {}) {
  if (!root || typeof root !== 'object' || !Number.isFinite(root.width) || !Number.isFinite(root.height)) {
    throw new Error('toCompose needs a layer with a width and a height');
  }
  const writer = new ComposeWriter(assets, options);
  writer.rootId = root.id;
  const functionName = options.functionName || kType(root.name, 'Design');
  writer.actionType = `${functionName}Action`;
  writer.typeNames = new Set([functionName, writer.actionType, `${functionName}Preview`]);
  writer.ratios = autoLineRatios(root);
  const rootNode = { ...root, x: root.x ?? 0, y: root.y ?? 0 };
  const screen = options.screen ?? isPhoneScreen(rootNode);
  writer.useRoles(detectRoles(rootNode), rootNode);
  let tree = null;
  if (screen) {
    const page = withoutChrome(rootNode);
    writer.screen = page;
    writer.chrome = page.chrome;
    try {
      tree = writer.screenRoot(page);
    } catch (e) {
      writer.warnings.push({ id: root.id, name: root.name, message: `drawn at its design size: ${e.message}` });
      writer.screen = null;
    }
  }
  if (!tree) {
    tree = writer.node(rootNode, { kind: 'root' }) || call('Box', []);
    const mod = tree.args.find(([k]) => k === 'modifier');
    if (mod) mod[1] = mod[1].kind === 'chain' ? { ...mod[1], base: raw('modifier') } : raw('modifier');
    else tree.args.unshift(['modifier', raw('modifier')]);
  }
  const sections = splitFunctions(tree, [functionName, `${functionName}Preview`, writer.actionType, ...writer.typeNames], writer.stateNames);
  const body = print(tree, 1);
  const optIn = writer.optIns.size ? [`@OptIn(${[...writer.optIns].map((o) => `${o}::class`).join(', ')})`] : [];
  const W = Math.round(root.width);
  const H = Math.round(root.height);
  const main = [
    ...[...writer.connected.values()].map((m) => `// ${m.componentName}: ${m.source}${m.label ? ` (${m.label})` : ''}`),
    ...(writer.connected.size ? [''] : []),
    ...optIn,
    '@Composable',
    writer.cases.size
      ? `fun ${functionName}(modifier: Modifier = Modifier, onAction: (${writer.actionType}) -> Unit = {}) {`
      : `fun ${functionName}(modifier: Modifier = Modifier) {`,
    `    ${body}`,
    '}',
    ...sections.flatMap((f) => [
      '',
      ...optIn,
      '@Composable',
      f.actions
        ? `private fun ${f.name}(modifier: Modifier = Modifier, onAction: (${writer.actionType}) -> Unit) {`
        : `private fun ${f.name}(modifier: Modifier = Modifier) {`,
      `    ${print(f.body, 1)}`,
      '}',
    ]),
    '',
    `@Preview(widthDp = ${W}, heightDp = ${H})`,
    '@Composable',
    `private fun ${functionName}Preview() {`,
    `    ${functionName}()`,
    '}',
    ...(writer.cases.size ? ['', actionInterface(writer.actionType, writer.cases)] : []),
    ...writer.models.flatMap((m) => ['', m]),
  ].join('\n');
  writer.usesLineHeight = /\bDesignLineHeight\b/.test(main);
  writer.usesTextMotion = /\bDesignTextMotion\b/.test(main);
  const imports = composeImports(main);
  const code = `${options.packageName ? `package ${options.packageName}\n\n` : ''}${imports.map((i) => `import ${i}`).join('\n')}\n\n${main}\n`;
  const resources = {};
  for (const [name, file] of writer.resources) {
    resources[`${file.dir}/${name}.${file.ext}`] = file.content !== undefined ? { content: file.content } : { source: file.source };
  }
  const fonts = {};
  for (const [family, weights] of writer.fonts) fonts[family] = [...weights].sort();
  return {
    code,
    shared: sharedFile(writer, options.packageName),
    functionName,
    screen: Boolean(writer.screen),
    scrolls: Boolean(writer.screen && writer.scrolls),
    resources,
    fonts,
    systemFonts: [...writer.systemFonts],
    tokens: [...writer.tokens.values()].map((t) => ({ name: t.name, kotlin: `DesignTokens.${t.ident}`, value: t.code })),
    connected: [...writer.connected.values()],
    actions: [...writer.cases].map(([name, payload]) => ({ name, payload })),
    rasterized: writer.rasterized,
    warnings: writer.warnings,
  };
}
