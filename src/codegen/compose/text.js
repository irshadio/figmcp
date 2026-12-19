// Text nodes as Text composables with TextStyles and annotated strings.
import { boxLineHeight, casedRuns, fontWeight, paragraphs, segmentsOf, SOFT_BREAK, topPaint } from '../text.js';
import { call, kNum, print, raw, sp, str } from './kotlin.js';
import { composeBlur } from './paint.js';

const ALIGN = { CENTER: 'TextAlign.Center', RIGHT: 'TextAlign.End', JUSTIFIED: 'TextAlign.Justify' };
const DECORATION = { UNDERLINE: 'TextDecoration.Underline', STRIKETHROUGH: 'TextDecoration.LineThrough' };
// What a Figma text style sets; paints and decorations stay on the text.
const TYPOGRAPHY = ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'lineHeight', 'letterSpacing', 'fontFeatureSettings', 'lineHeightStyle'];
const LINE_HEIGHT_STYLE = raw('DesignLineHeight');
const TEXT_MOTION = raw('DesignTextMotion');

/** The gradient of a run's top fill, or null. */
export function runGradient(seg) {
  const paint = topPaint(seg.fills);
  return paint && paint.type !== 'SOLID' ? paint : null;
}

/**
 * TextStyle arguments of a run as an object of name -> value. [ctx] gives
 * value(v, varName, unit), color(color, opacity, varName), family(seg),
 * brush(paint, node) and ratios (AUTO line heights by font).
 */
function styleArgs(seg, node, ctx) {
  const vars = seg.vars || {};
  const args = {};
  const font = seg.fontName || {};
  const family = ctx.family(seg);
  if (family) args.fontFamily = family;
  const size = typeof seg.fontSize === 'number' ? seg.fontSize : null;
  if (size) args.fontSize = ctx.value(size, vars.fontSize, 'sp');
  args.fontWeight = raw(`FontWeight.W${fontWeight(seg)}`);
  if (/italic|oblique/i.test(font.style || '')) args.fontStyle = raw('FontStyle.Italic');
  const lh = seg.lineHeight;
  let height = null;
  if (lh && lh.unit === 'PIXELS') height = lh.value;
  else if (size && lh && lh.unit === 'PERCENT') height = (size * lh.value) / 100;
  const fromBox = boxLineHeight(node, ctx.ratios);
  if (fromBox && (!lh || lh.unit !== 'PIXELS')) height = fromBox;
  if (height) {
    args.lineHeight = lh && lh.unit === 'PIXELS' ? ctx.value(height, vars.lineHeight, 'sp') : raw(sp(height));
    // Figma centres glyphs in the line box, and keeps the half-leading
    // above the first line and below the last.
    args.lineHeightStyle = LINE_HEIGHT_STYLE;
  }
  args.textMotion = TEXT_MOTION;
  const ls = seg.letterSpacing;
  if (ls && ls.value) {
    const px = ls.unit === 'PIXELS' ? ls.value : (ls.value / 100) * (size || 0);
    args.letterSpacing = ctx.value(Math.round(px * 100) / 100, vars.letterSpacing, 'sp');
  }
  const paint = topPaint(seg.fills);
  if (paint && paint.type === 'SOLID') {
    args.color = ctx.color(paint.color, paint.opacity ?? 1, vars[`fill.${seg.fills.indexOf(paint)}`]);
  } else if (paint) {
    args.brush = ctx.brush(paint, node);
  }
  if (DECORATION[seg.textDecoration]) args.textDecoration = raw(DECORATION[seg.textDecoration]);
  if (seg.textDecorationStyle && seg.textDecorationStyle !== 'SOLID' && DECORATION[seg.textDecoration]) {
    ctx.warn(`a ${String(seg.textDecorationStyle).toLowerCase()} text decoration is drawn solid`);
  }
  const features = [];
  if (seg.textCase === 'SMALL_CAPS') features.push('"smcp"');
  if (seg.textCase === 'SMALL_CAPS_FORCED') features.push('"smcp"', '"c2sc"');
  if (features.length) args.fontFeatureSettings = str(features.map((f) => f.slice(1, -1)).join(', '));
  const shadows = (Array.isArray(node.effects) ? node.effects : [])
    .filter((e) => e && e.visible !== false && e.type === 'DROP_SHADOW');
  if (shadows.length) {
    const e = shadows[shadows.length - 1];
    if (shadows.length > 1) ctx.warn('only the top text shadow is drawn');
    args.shadow = call('androidx.compose.ui.graphics.Shadow', [
      ['color', ctx.color(e.color || { r: 0, g: 0, b: 0, a: 0.25 })],
      ['offset', call('Offset', [[null, raw(`${kNum(e.offset?.x ?? 0)}f`)], [null, raw(`${kNum(e.offset?.y ?? 0)}f`)]])],
      ['blurRadius', raw(`${kNum(composeBlur(e.radius))}f`)],
    ]);
  }
  return args;
}

function sameValue(a, b) {
  return print(a) === print(b);
}

function textStyle(obj) {
  return call('TextStyle', Object.entries(obj));
}

/** AppTextStyles.<style>, with copy() for the rest of [shared]; null when the style cannot be named. */
function namedStyle(name, shared, ctx) {
  const typography = Object.fromEntries(TYPOGRAPHY.filter((k) => k in shared).map((k) => [k, shared[k]]));
  if (!Object.keys(typography).length) return null;
  const ref = ctx.textStyle(name, textStyle(typography));
  if (!ref) return null;
  const rest = Object.entries(shared).filter(([k]) => !TYPOGRAPHY.includes(k));
  return rest.length ? call(`${ref.code}.copy`, rest) : ref;
}

/**
 * The text of [node] as a Text composable without its modifier: { name,
 * args } where args are the Text arguments before `modifier`, plus the
 * paragraph layout when paragraphs are spaced or listed ({ column }).
 */
export function textParts(node, ctx) {
  const segs = segmentsOf(node);
  const cased = casedRuns(node);
  const styles = segs.map((seg) => styleArgs(seg, node, ctx));
  const keys = Object.keys(styles[0]).filter((k) => styles.every((s) => k in s && sameValue(s[k], styles[0][k])));
  const shared = Object.fromEntries(keys.map((k) => [k, styles[0][k]]));
  const named = segs[0].textStyle && segs.every((s) => s.textStyle === segs[0].textStyle) && ctx.textStyle
    ? namedStyle(segs[0].textStyle, shared, ctx) : null;
  const own = styles.map((s) => Object.fromEntries(Object.entries(s).filter(([k]) => !keys.includes(k))));
  const align = ALIGN[node.textAlignHorizontal] ? raw(ALIGN[node.textAlignHorizontal]) : null;
  const hug = node.textAutoResize === 'WIDTH_AND_HEIGHT';
  const lines = (text) => text.split(SOFT_BREAK).join('\n');
  const indexed = segs.map((s, i) => ({ ...s, characters: cased[i], index: i }));
  const paras = paragraphs({ ...node, segments: indexed });
  const spacing = node.paragraphSpacing || 0;
  const listed = paras.some((p) => p.list);
  const truncate = node.textTruncation === 'ENDING';
  const maxLines = node.maxLines || (truncate && hug ? 1 : null);
  const sharedStyle = () => named || (Object.keys(shared).length ? textStyle(shared) : null);
  const common = [
    ['style', sharedStyle()],
    ['textAlign', align],
    ['softWrap', hug ? false : null],
    ['maxLines', maxLines],
    ['overflow', truncate ? raw('TextOverflow.Ellipsis') : null],
  ];
  const build = (pieces, prefix = '') => {
    const runs = [];
    for (const piece of pieces) {
      const text = piece.br ? '\n' : lines(piece.text);
      const last = runs[runs.length - 1];
      if (last && last.index === piece.seg.index) last.text += text;
      else runs.push({ index: piece.seg.index, text });
    }
    if (prefix) {
      if (runs.length) runs[0].text = prefix + runs[0].text;
      else runs.push({ index: 0, text: prefix });
    }
    if (runs.length <= 1 && segs.length === 1) return str(runs.length ? runs[0].text : '');
    const content = runs.map((r) => {
      const append = call('append', [[null, str(r.text)]]);
      const span = own[r.index];
      if (!Object.keys(span).length) return append;
      const spanArgs = Object.entries(span).filter(([k]) => k !== 'lineHeight' && k !== 'lineHeightStyle');
      if (spanArgs.length !== Object.keys(span).length) ctx.warn('runs with their own line height take the paragraph\'s');
      if (!spanArgs.length) return append;
      return call('withStyle', [[null, call('SpanStyle', spanArgs)]], { content: [append] });
    });
    return call('buildAnnotatedString', [], { content });
  };
  if (listed || (spacing && paras.length > 1)) {
    let k = 0;
    const texts = paras.map((p) => {
      k = p.list === 'ORDERED' ? k + 1 : 0;
      const prefix = p.list === 'ORDERED' ? `${k}. ` : p.list ? '• ' : '';
      return build(p.pieces, prefix);
    });
    return { column: { texts, spacing, align: node.textAlignHorizontal, hug }, common };
  }
  const pieces = [];
  paras.forEach((p, i) => {
    if (i) pieces.push({ seg: pieces.length ? pieces[pieces.length - 1].seg : indexed[0], br: true });
    pieces.push(...p.pieces);
  });
  return { text: build(pieces), common };
}
