// Fills, strokes, shapes, shadows and blurs as Compose paint objects.
import { gradientHandles } from '../geometry.js';
import { sideWeights } from '../paint.js';
import { call, dp, kFloat, kNum, raw } from './kotlin.js';

const NAMED_ALIGNMENTS = {
  '-1,-1': 'TopStart', '0,-1': 'TopCenter', '1,-1': 'TopEnd',
  '-1,0': 'CenterStart', '0,0': 'Center', '1,0': 'CenterEnd',
  '-1,1': 'BottomStart', '0,1': 'BottomCenter', '1,1': 'BottomEnd',
};

/**
 * Compose's shadow and blur radius for a Figma blur radius. Figma blurs like
 * CSS (a Gaussian with sigma = radius / 2); Android turns a blur radius into
 * sigma = radius * 0.57735 + 0.5.
 */
export function composeBlur(radius) {
  const sigma = (radius || 0) / 2;
  return sigma > 0.5 ? Math.round(((sigma - 0.5) / 0.57735) * 100) / 100 : 0;
}

/** An Alignment for biases -1..1 on both axes. */
export function alignment(bx, by) {
  const ax = Math.round(bx * 1000) / 1000;
  const ay = Math.round(by * 1000) / 1000;
  const named = NAMED_ALIGNMENTS[`${kNum(ax)},${kNum(ay)}`];
  return named ? raw(`Alignment.${named}`) : call('BiasAlignment', [[null, raw(kFloat(ax))], [null, raw(kFloat(ay))]]);
}

function stopPairs(paint, color) {
  const opacity = paint.opacity ?? 1;
  return (paint.gradientStops || []).map((s) => raw(`${kFloat(Math.round(s.position * 1000) / 1000)} to ${color(s.color, opacity).code}`));
}

function offset(x, y) {
  return call('Offset', [[null, raw(kFloat(Math.round(x * 1000) / 1000))], [null, raw(kFloat(Math.round(y * 1000) / 1000))]]);
}

/**
 * A Brush for a Figma gradient paint in a [w] x [h] box, with handles as
 * fractions of the box so it fits any size. [helpers] collects the helper
 * functions used.
 */
export function gradient(paint, w, h, color, helpers, warn = () => {}) {
  const g = gradientHandles(paint);
  const stops = stopPairs(paint, color);
  if (paint.type === 'GRADIENT_LINEAR') {
    helpers.add('linearBrush');
    return call('linearBrush', [...stops.map((s) => [null, s]), ['start', offset(...g.start)], ['end', offset(...g.end)]]);
  }
  const [cx, cy] = g.center;
  const dx = (g.rx[0] - cx) * w;
  const dy = (g.rx[1] - cy) * h;
  if (paint.type === 'GRADIENT_ANGULAR') {
    helpers.add('sweepBrush');
    const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
    return call('sweepBrush', [
      ...stops.map((s) => [null, s]), ['center', offset(cx, cy)],
      ['rotation', Math.abs(angle) > 0.05 ? raw(kFloat(Math.round(angle * 100) / 100)) : null],
    ]);
  }
  if (paint.type === 'GRADIENT_DIAMOND') warn('a diamond gradient is drawn as a radial gradient');
  const rx = Math.hypot(dx, dy);
  const ry = Math.hypot((g.ry[0] - cx) * w, (g.ry[1] - cy) * h);
  helpers.add('radialBrush');
  const r = (v) => raw(kFloat(Math.round((v / (w || 1)) * 1000) / 1000));
  const elliptical = Math.abs(rx - ry) > Math.max(1, 0.02 * Math.max(rx, ry));
  return call('radialBrush', [
    ...stops.map((s) => [null, s]), ['center', offset(cx, cy)], ['radius', r(rx)],
    ['scaleY', elliptical ? raw(kFloat(Math.round((ry / (rx || 1)) * 1000) / 1000)) : null],
  ]);
}

/** The node's corner radii as [topLeft, topRight, bottomRight, bottomLeft] { v, name }, or null. */
export function corners(node) {
  if (node.type === 'ELLIPSE') return null;
  const keys = ['topLeftRadius', 'topRightRadius', 'bottomRightRadius', 'bottomLeftRadius'];
  const vars = node.vars || {};
  const list = keys.map((k) => ({
    v: typeof node[k] === 'number' ? node[k] : typeof node.cornerRadius === 'number' ? node.cornerRadius : 0,
    name: vars[k] || null,
  }));
  if (!list.some((c) => c.v > 0)) return null;
  // A radius larger than half the shorter side is drawn as a pill in Figma.
  const cap = Math.min(node.width || Infinity, node.height || Infinity) / 2;
  return list.map((c) => (c.v > cap ? { v: Math.round(cap * 100) / 100, name: null } : c));
}

/**
 * The node's outline shape: CircleShape, OvalShape, a RoundedCornerShape,
 * or null for a plain rectangle. [value] turns a radius into a Dp value.
 */
export function shapeOf(node, value, helpers) {
  if (node.type === 'ELLIPSE') {
    if (Math.abs(node.width - node.height) < 0.01) return raw('CircleShape');
    helpers.add('ovalShape');
    return raw('OvalShape');
  }
  const c = corners(node);
  if (!c) return null;
  if (c.every((x) => x.v === c[0].v && x.name === c[0].name)) return call('RoundedCornerShape', [[null, value(c[0].v, c[0].name)]]);
  return call('RoundedCornerShape', [
    ['topStart', value(c[0].v, c[0].name)], ['topEnd', value(c[1].v, c[1].name)],
    ['bottomEnd', value(c[2].v, c[2].name)], ['bottomStart', value(c[3].v, c[3].name)],
  ]);
}

/**
 * The node's strokes as a designBorder modifier link's arguments, or null.
 * Solid and gradient paints are drawn; the top paint only.
 */
export function strokeOf(node, color, brush, warn = () => {}) {
  const paints = (Array.isArray(node.strokes) ? node.strokes : []).filter((p) => p && p.visible !== false);
  if (!paints.length) return null;
  const sides = sideWeights(node);
  if (!sides.some((s) => s > 0)) return null;
  const vars = node.vars || {};
  const top = paints[paints.length - 1];
  const index = node.strokes.indexOf(top);
  let paint;
  if (top.type === 'SOLID') paint = call('SolidColor', [[null, color(top.color, top.opacity ?? 1, vars[`stroke.${index}`] || vars.strokes)]]);
  else if (String(top.type).startsWith('GRADIENT') && top.gradientStops && top.gradientStops.length) paint = brush(top);
  else return null;
  if (paints.length > 1) warn('only the top stroke paint is drawn');
  const dash = Array.isArray(node.dashPattern) && node.dashPattern.length ? node.dashPattern : null;
  const outset = { CENTER: 0.5, OUTSIDE: 1 }[node.strokeAlign] ?? 0;
  const even = sides.every((s) => s === sides[0]);
  return { paint, sides, even, outset, dash };
}

/** Shadow(...) arguments for the node's shadows of [type] (DROP_SHADOW or INNER_SHADOW). */
export function shadowsOf(node, color, type = 'DROP_SHADOW') {
  const effects = (Array.isArray(node.effects) ? node.effects : []).filter((e) => e && e.visible !== false);
  return effects.filter((e) => e.type === type).map((e) => call('Shadow', [
    ['radius', raw(dp(composeBlur(e.radius)))],
    ['color', color(e.color || { r: 0, g: 0, b: 0, a: 0.25 })],
    ['spread', e.spread ? raw(dp(e.spread)) : null],
    ['offset', e.offset && (e.offset.x || e.offset.y)
      ? call('DpOffset', [[null, raw(dp(e.offset.x || 0))], [null, raw(dp(e.offset.y || 0))]]) : null],
  ]));
}

/** { layer, background } blur radii of the node, 0 when none. */
export function blurs(node) {
  const effects = (Array.isArray(node.effects) ? node.effects : []).filter((e) => e && e.visible !== false);
  const find = (type) => effects.filter((e) => e.type === type).reduce((m, e) => Math.max(m, e.radius || 0), 0);
  return { layer: find('LAYER_BLUR'), background: find('BACKGROUND_BLUR') };
}

// Figma blend modes Compose draws the same way; LINEAR_BURN has no match.
const BLEND_MODES = {
  DARKEN: 'Darken', MULTIPLY: 'Multiply', COLOR_BURN: 'ColorBurn', LIGHTEN: 'Lighten',
  SCREEN: 'Screen', COLOR_DODGE: 'ColorDodge', LINEAR_DODGE: 'Plus', PLUS_LIGHTER: 'Plus',
  OVERLAY: 'Overlay', SOFT_LIGHT: 'Softlight', HARD_LIGHT: 'Hardlight', DIFFERENCE: 'Difference',
  EXCLUSION: 'Exclusion', HUE: 'Hue', SATURATION: 'Saturation', COLOR: 'Color', LUMINOSITY: 'Luminosity',
};

/** 'normal' for no blend, the Compose BlendMode name, or null when Compose has none. */
export function blendMode(mode) {
  if (!mode || mode === 'NORMAL' || mode === 'PASS_THROUGH') return 'normal';
  return BLEND_MODES[mode] || null;
}

/** Composites solid [top] over solid [bottom] (both { color, opacity }). */
export function composite(bottom, top) {
  const ta = (top.color.a ?? 1) * (top.opacity ?? 1);
  const ba = (bottom.color.a ?? 1) * (bottom.opacity ?? 1);
  const a = ta + ba * (1 - ta);
  if (a <= 0) return { color: { r: 0, g: 0, b: 0, a: 0 }, opacity: 1 };
  const mix = (k) => (top.color[k] * ta + bottom.color[k] * ba * (1 - ta)) / a;
  return { color: { r: mix('r'), g: mix('g'), b: mix('b'), a }, opacity: 1 };
}

// Helpers added to the design system file when the code uses them.
export const HELPERS = {
  ovalShape: `/** An ellipse filling the layer's box. */
val OvalShape: Shape = GenericShape { size, _ -> addOval(Rect(Offset.Zero, size)) }`,
  linearBrush: `/** A linear gradient between two points given as fractions of the box. */
fun linearBrush(vararg stops: Pair<Float, Color>, start: Offset, end: Offset): Brush = object : ShaderBrush() {
    override fun createShader(size: Size): Shader = LinearGradientShader(
        from = Offset(start.x * size.width, start.y * size.height),
        to = Offset(end.x * size.width, end.y * size.height),
        colors = stops.map { it.second },
        colorStops = stops.map { it.first },
    )
}`,
  radialBrush: `/**
 * A radial gradient with its centre as a fraction of the box and its radius
 * as a fraction of the box's width, stretched vertically by [scaleY].
 */
fun radialBrush(vararg stops: Pair<Float, Color>, center: Offset, radius: Float, scaleY: Float = 1f): Brush =
    object : ShaderBrush() {
        override fun createShader(size: Size): Shader {
            val c = Offset(center.x * size.width, center.y * size.height)
            return RadialGradientShader(
                center = c,
                radius = (radius * size.width).coerceAtLeast(0.01f),
                colors = stops.map { it.second },
                colorStops = stops.map { it.first },
            ).apply {
                if (scaleY != 1f) setLocalMatrix(android.graphics.Matrix().apply { setScale(1f, scaleY, c.x, c.y) })
            }
        }
    }`,
  sweepBrush: `/** An angular gradient around a centre given as a fraction of the box, turned by [rotation] degrees. */
fun sweepBrush(vararg stops: Pair<Float, Color>, center: Offset, rotation: Float = 0f): Brush = object : ShaderBrush() {
    override fun createShader(size: Size): Shader {
        val c = Offset(center.x * size.width, center.y * size.height)
        return SweepGradientShader(center = c, colors = stops.map { it.second }, colorStops = stops.map { it.first })
            .apply { if (rotation != 0f) setLocalMatrix(android.graphics.Matrix().apply { setRotate(rotation, c.x, c.y) }) }
    }
}`,
  designBorder: `/**
 * A stroke along [shape] drawn over the content, as Figma draws strokes:
 * [outset] 0 keeps it inside the box, 0.5 centres it on the edge and 1 puts
 * it outside. [dash] is Figma's dash pattern in dp.
 */
fun Modifier.designBorder(
    width: Dp,
    brush: Brush,
    shape: Shape = RectangleShape,
    outset: Float = 0f,
    dash: List<Dp>? = null,
): Modifier = drawWithContent {
    drawContent()
    val w = width.toPx()
    val inset = w / 2 - w * outset
    val outline = shape.createOutline(Size(size.width - 2 * inset, size.height - 2 * inset), layoutDirection, this)
    val effect = dash?.let { d -> PathEffect.dashPathEffect(d.map { it.toPx() }.toFloatArray()) }
    translate(inset, inset) { drawOutline(outline, brush, style = Stroke(width = w, pathEffect = effect)) }
}`,
  baselineAt: `/**
 * Text trimmed to its cap height, as Figma's leading trim draws it: the box
 * is [height] tall and the first baseline sits [firstBaseline] from its top.
 */
fun Modifier.baselineAt(firstBaseline: Dp, height: Dp): Modifier = layout { measurable, constraints ->
    val placeable = measurable.measure(constraints.copy(minHeight = 0, maxHeight = Constraints.Infinity))
    val baseline = placeable[FirstBaseline].takeIf { it != AlignmentLine.Unspecified } ?: 0
    val h = height.roundToPx().coerceIn(constraints.minHeight, constraints.maxHeight)
    layout(placeable.width, h) { placeable.place(0, firstBaseline.roundToPx() - baseline) }
}`,
  textBox: `/**
 * Text whose lines are set smaller than its font draws them: the box keeps
 * Figma's [height] (in sp, so it grows with the font size setting) and the
 * lines stay centred in it, as Figma draws them.
 */
fun Modifier.textBox(height: TextUnit): Modifier = layout { measurable, constraints ->
    val placeable = measurable.measure(constraints.copy(minHeight = 0, maxHeight = Constraints.Infinity))
    val h = height.roundToPx().coerceIn(constraints.minHeight, constraints.maxHeight)
    layout(placeable.width, h) { placeable.place(0, (h - placeable.height) / 2) }
}`,
  drawnPast: `/** Drawn at its own size past its frame, without making the frame's intrinsic size larger. */
fun Modifier.drawnPast(): Modifier = this then object : LayoutModifier {
    override fun MeasureScope.measure(measurable: Measurable, constraints: Constraints): MeasureResult {
        val placeable = measurable.measure(constraints)
        return layout(placeable.width, placeable.height) { placeable.place(0, 0) }
    }
    override fun IntrinsicMeasureScope.minIntrinsicWidth(measurable: IntrinsicMeasurable, height: Int) = 0
    override fun IntrinsicMeasureScope.maxIntrinsicWidth(measurable: IntrinsicMeasurable, height: Int) = 0
    override fun IntrinsicMeasureScope.minIntrinsicHeight(measurable: IntrinsicMeasurable, width: Int) = 0
    override fun IntrinsicMeasureScope.maxIntrinsicHeight(measurable: IntrinsicMeasurable, width: Int) = 0
}`,
  overlapAbove: `/** Drawn [by] higher, over the end of what is above it, and taking that much less room. */
fun Modifier.overlapAbove(by: Dp): Modifier = layout { measurable, constraints ->
    val placeable = measurable.measure(constraints)
    val y = by.roundToPx()
    layout(placeable.width, (placeable.height - y).coerceAtLeast(constraints.minHeight)) { placeable.place(0, -y) }
}`,
  sideBorder: `/** Strokes of their own width on each side of a rectangle, drawn over the content. */
fun Modifier.sideBorder(top: Dp, end: Dp, bottom: Dp, start: Dp, brush: Brush): Modifier = drawWithContent {
    drawContent()
    val (t, e, b, s) = listOf(top, end, bottom, start).map { it.toPx() }
    if (t > 0) drawRect(brush, Offset.Zero, Size(size.width, t))
    if (b > 0) drawRect(brush, Offset(0f, size.height - b), Size(size.width, b))
    if (s > 0) drawRect(brush, Offset.Zero, Size(s, size.height))
    if (e > 0) drawRect(brush, Offset(size.width - e, 0f), Size(e, size.height))
}`,
};
