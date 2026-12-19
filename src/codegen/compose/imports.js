// The imports a Compose source file needs, from the names it uses.

// Types and functions called by name: Name( or Name. or Name {.
const NAMES = {
  'androidx.compose.foundation.layout': ['Arrangement', 'Box', 'BoxWithConstraints', 'Column', 'ExperimentalLayoutApi',
    'FlowColumn', 'FlowRow', 'IntrinsicSize', 'Row', 'Spacer', 'WindowInsets'],
  'androidx.compose.foundation': ['Image'],
  'androidx.compose.foundation.text': ['BasicText', 'BasicTextField', 'KeyboardOptions'],
  'androidx.compose.foundation.text.input': ['TextFieldLineLimits'],
  'androidx.compose.ui.semantics': ['Role'],
  'androidx.compose.ui.text.input': ['ImeAction'],
  'androidx.compose.foundation.shape': ['CircleShape', 'GenericShape', 'RoundedCornerShape'],
  'androidx.compose.runtime': ['Composable'],
  'androidx.compose.ui': ['Alignment', 'BiasAlignment', 'Modifier'],
  'androidx.compose.ui.draw': ['BlurredEdgeTreatment'],
  'androidx.compose.ui.geometry': ['Offset', 'Rect', 'Size'],
  'androidx.compose.ui.graphics': ['BlendMode', 'Brush', 'Color', 'CompositingStrategy', 'FilterQuality', 'ImageBitmap', 'ImageShader',
    'LinearGradientShader', 'PathEffect', 'RadialGradientShader', 'RectangleShape', 'Shader', 'ShaderBrush', 'Shape',
    'SolidColor', 'SweepGradientShader', 'TileMode'],
  'androidx.compose.ui.graphics.drawscope': ['Stroke'],
  'androidx.compose.ui.graphics.shadow': ['Shadow'],
  'androidx.compose.ui.layout': ['AlignmentLine', 'ContentScale', 'FirstBaseline', 'IntrinsicMeasurable', 'IntrinsicMeasureScope',
    'LayoutModifier', 'Measurable', 'MeasureResult', 'MeasureScope'],
  'androidx.compose.ui.text': ['SpanStyle', 'TextStyle'],
  'androidx.compose.ui.text.font': ['Font', 'FontFamily', 'FontStyle', 'FontWeight'],
  'androidx.compose.ui.text.style': ['LineHeightStyle', 'TextAlign', 'TextDecoration', 'TextMotion', 'TextOverflow'],
  'androidx.compose.ui.tooling.preview': ['Preview'],
  'androidx.compose.ui.unit': ['Constraints', 'Dp', 'DpOffset', 'TextUnit'],
};

// Extension and top-level functions: imported when called (.name( or name().
const FUNCTIONS = {
  'androidx.compose.foundation': ['background', 'clickable', 'horizontalScroll', 'rememberScrollState', 'verticalScroll'],
  'androidx.compose.foundation.selection': ['selectable'],
  'androidx.compose.foundation.text.input': ['rememberTextFieldState'],
  'androidx.compose.runtime': ['mutableIntStateOf', 'mutableStateOf', 'remember'],
  'androidx.compose.foundation.layout': ['fillMaxHeight', 'fillMaxSize', 'fillMaxWidth', 'height', 'heightIn', 'imePadding', 'offset',
    'padding', 'requiredHeight', 'requiredSize', 'requiredWidth', 'size', 'width', 'widthIn', 'wrapContentHeight',
    'union', 'windowInsetsPadding', 'wrapContentSize', 'wrapContentWidth'],
  'androidx.compose.ui.draw': ['alpha', 'blur', 'clip', 'drawWithContent', 'dropShadow', 'innerShadow'],
  'androidx.compose.ui.graphics': ['drawOutline', 'graphicsLayer'],
  'androidx.compose.ui.graphics.drawscope': ['translate'],
  'androidx.compose.ui.layout': ['layout'],
  'androidx.compose.ui.res': ['imageResource', 'painterResource'],
  'androidx.compose.ui.semantics': ['semantics'],
  'androidx.compose.ui.text': ['buildAnnotatedString', 'withStyle'],
};

// Properties used as receivers: 16.dp, 14.sp.
const PROPERTIES = { 'androidx.compose.ui.unit': ['dp', 'sp'] };

// Extension properties of a companion: WindowInsets.statusBars.
const COMPANION_PROPERTIES = { 'androidx.compose.foundation.layout': ['navigationBars', 'statusBars'] };

function strip(code) {
  // Leave out string literals and comments, so their words import nothing.
  return code.replace(/"(?:[^"\\\n]|\\.)*"/g, '""').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
}

/** Sorted import paths for [code]. */
export function composeImports(code) {
  const text = strip(code);
  const out = new Set();
  // Names declared in the file are not imported.
  const declared = new Set([...text.matchAll(/\b(?:fun\s+(?:[\w.]+\.)?|(?:val|object|class)\s+)(\w+)/g)].map((m) => m[1]));
  for (const [pkg, names] of Object.entries(NAMES)) {
    for (const name of names) {
      if (declared.has(name)) continue;
      // A qualified use (androidx.compose.ui.graphics.Shadow) needs no import.
      if (new RegExp(`(^|[^\\w.])${name}\\b(?=\\s*[({.<:]|\\s*$|\\s*[,)\\]\\n])`, 'm').test(text)) out.add(`${pkg}.${name}`);
    }
  }
  for (const [pkg, names] of Object.entries(FUNCTIONS)) {
    for (const name of names) {
      if (declared.has(name)) continue;
      if (new RegExp(`(^|[^\\w])${name}\\s*[({]`, 'm').test(text)) out.add(`${pkg}.${name}`);
    }
  }
  for (const [pkg, names] of Object.entries(PROPERTIES)) {
    for (const name of names) if (new RegExp(`[\\d)]\\.${name}\\b`).test(text)) out.add(`${pkg}.${name}`);
  }
  for (const [pkg, names] of Object.entries(COMPANION_PROPERTIES)) {
    for (const name of names) if (new RegExp(`\\.${name}\\b`).test(text)) out.add(`${pkg}.${name}`);
  }
  // A semantics property set in its block.
  if (/\bsemantics\s*\{[^}]*\bcontentDescription\s*=/.test(text)) out.add('androidx.compose.ui.semantics.contentDescription');
  // State read and written through a delegate.
  if (/\bby remember\b/.test(text)) out.add('androidx.compose.runtime.getValue').add('androidx.compose.runtime.setValue');
  // A type used only in a declaration's signature.
  for (const m of text.matchAll(/:\s*(\w+)/g)) {
    for (const [pkg, names] of Object.entries(NAMES)) if (names.includes(m[1]) && !declared.has(m[1])) out.add(`${pkg}.${m[1]}`);
  }
  return [...out].sort();
}
