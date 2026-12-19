import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { mergeDesignSystem } from '../src/codegen/compose/design-system.js';
import { composeImports } from '../src/codegen/compose/imports.js';
import { fontResource, toCompose } from '../src/codegen/compose/index.js';
import { kColor, kString } from '../src/codegen/compose/kotlin.js';
import { lookAs } from '../src/codegen/compose/state.js';
import { chatScreen, travelScreen } from './fixtures/screens.js';
import { parsePath, pathData, svgToVector } from '../src/codegen/compose/vector.js';
import { olderReleases } from '../src/fonts.js';
import { composeModule, detectFramework } from '../src/project.js';
import { findAndroidSdk, findJdk } from '../tools/compose-check.js';

const CHECK = new URL('../tools/compose-check.js', import.meta.url);
const EXPORT = new URL('./fixtures/sample-export.json', import.meta.url);

const assets = { svg: () => '/tmp/icon.svg', image: (h) => `image:${h}`, imageExt: () => 'png', render: () => 'render:x' };
const ink = { r: 0.43, g: 0.44, b: 0.57, a: 1 };
const brand = { r: 0.24, g: 0.23, b: 0.85, a: 1 };
const white = { r: 1, g: 1, b: 1, a: 1 };
const solid = (color) => ({ type: 'SOLID', visible: true, color });
const ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><path fill="#6E7191" d="M2 2h16v16H2z"/></svg>';
let nextId = 100;
const id = () => `1:${nextId++}`;

function text(characters, { size = 13, w = 60, color = ink, family = 'Inter', style = 'Regular', weight = 400, ...rest } = {}) {
  return {
    id: id(), name: characters, type: 'TEXT', x: 0, y: 0, width: w, height: Math.round(size * 1.4), characters,
    textAutoResize: 'WIDTH_AND_HEIGHT', layoutSizingHorizontal: 'HUG', layoutSizingVertical: 'HUG',
    segments: [{ characters, fontSize: size, fontName: { family, style }, fontWeight: weight,
      lineHeight: { unit: 'PIXELS', value: Math.round(size * 1.4) }, fills: [solid(color)] }],
    ...rest,
  };
}

function frame(name, { w, h, mode = null, children = [], ...rest }) {
  return { id: id(), name, type: 'FRAME', x: 0, y: 0, width: w, height: h, layoutMode: mode, children,
    primaryAxisAlignItems: 'MIN', counterAxisAlignItems: 'CENTER', ...rest };
}

function card() {
  const button = frame('Button', {
    w: 280, h: 48, mode: 'HORIZONTAL', paddingLeft: 24, paddingRight: 24, primaryAxisAlignItems: 'CENTER', cornerRadius: 12,
    fills: [solid(brand)], layoutSizingHorizontal: 'FILL', layoutSizingVertical: 'FIXED',
    effects: [{ type: 'DROP_SHADOW', visible: true, color: { r: 0, g: 0, b: 0, a: 0.25 }, offset: { x: 0, y: 4 }, radius: 8, spread: 0 }],
    children: [text('Continue', { size: 16, w: 80, color: white, family: 'Inter', style: 'Semi Bold', weight: 600 })],
  });
  const icon = { ...frame('Icon', { w: 20, h: 20, layoutSizingHorizontal: 'FIXED', layoutSizingVertical: 'FIXED' }), svg: ICON };
  return frame('Profile Card', {
    w: 320, h: 200, mode: 'VERTICAL', itemSpacing: 12, paddingLeft: 20, paddingRight: 20, paddingTop: 20, paddingBottom: 20,
    cornerRadius: 16, fills: [solid(white)], strokes: [solid(ink)], strokeWeight: 1, strokeAlign: 'INSIDE',
    layoutSizingHorizontal: 'FIXED', layoutSizingVertical: 'FIXED', counterAxisAlignItems: 'MIN',
    children: [icon, text('Hello "world"', { size: 20, w: 140 }), button],
  });
}

test('toCompose writes a composable with its preview, tokens and resources', () => {
  const r = toCompose(card(), assets, { packageName: 'com.example.app' });
  assert.equal(r.functionName, 'ProfileCard');
  assert.match(r.code, /^package com\.example\.app\n/);
  assert.match(r.code, /@Composable\nfun ProfileCard\(modifier: Modifier = Modifier, onAction: \(ProfileCardAction\) -> Unit = \{\}\)/);
  assert.match(r.code, /\.clickable\(role = Role\.Button\) \{ onAction\(ProfileCardAction\.Continue\) \}/);
  assert.match(r.code, /sealed interface ProfileCardAction \{\n    data object Continue : ProfileCardAction\n\}/);
  assert.match(r.code, /import androidx\.compose\.ui\.semantics\.Role/);
  assert.match(r.code, /@Preview\(widthDp = 320, heightDp = 200\)/);
  assert.match(r.code, /Column\(/);
  assert.match(r.code, /Arrangement\.spacedBy\(12\.dp\)/);
  assert.match(r.code, /RoundedCornerShape\(16\.dp\)/);
  assert.match(r.code, /dropShadow\(/);
  assert.match(r.code, /BasicText\(/);
  assert.match(r.code, /"Hello \\"world\\""/);
  assert.match(r.code, /R\.drawable\.\w+/);
  for (const imp of ['androidx.compose.runtime.Composable', 'androidx.compose.ui.Modifier', 'androidx.compose.foundation.layout.Column',
    'androidx.compose.ui.unit.dp', 'androidx.compose.ui.tooling.preview.Preview']) {
    assert.ok(r.code.includes(`import ${imp}\n`), imp);
  }
  assert.doesNotMatch(r.code, /import com\.example\.app\.R\b/);
  const drawable = Object.keys(r.resources).find((k) => k.startsWith('drawable/'));
  assert.ok(drawable && /<vector/.test(r.resources[drawable].content), 'the icon becomes a vector drawable');
  assert.match(r.shared, /object DesignFonts/);
  assert.ok(r.fonts.Inter, 'Inter is listed as a font to bundle');
});

test('toCompose leaves Roboto and Apple system fonts to the platform default', () => {
  const root = frame('Screen', { w: 200, h: 100, mode: 'VERTICAL', children: [
    text('One', { family: 'Roboto' }), text('Two', { family: 'SF Pro' }),
  ] });
  const r = toCompose(root, assets, {});
  assert.match(`${r.code}\n${r.shared}`, /FontFamily\.Default/);
  assert.ok(!r.fonts.Roboto && !r.fonts['SF Pro']);
  assert.deepEqual(r.systemFonts, ['SF Pro']);
});

test('toCompose avoids resource names the project already has', () => {
  const r = toCompose(card(), assets, { taken: (n) => n === 'icon' });
  assert.ok(!Object.keys(r.resources).includes('drawable/icon.xml'));
  assert.ok(Object.keys(r.resources).some((k) => k.startsWith('drawable/icon')));
});

test('a large subtree is split into private composables', () => {
  const rows = Array.from({ length: 60 }, (_, i) => frame(`Row ${i}`, {
    w: 300, h: 24, mode: 'HORIZONTAL', itemSpacing: 4, layoutSizingHorizontal: 'FILL', layoutSizingVertical: 'HUG',
    children: [text(`Label ${i}`), text(`Value ${i}`)],
  }));
  const root = frame('Long List', { w: 320, h: 1600, mode: 'VERTICAL', children: [frame('Settings', {
    w: 320, h: 1600, mode: 'VERTICAL', layoutSizingHorizontal: 'FILL', layoutSizingVertical: 'HUG', children: rows,
  })] });
  const r = toCompose(root, assets, {});
  assert.match(r.code, /@Composable\nprivate fun \w+\(/);
});

test('fontResource names a face like Android resources', () => {
  assert.equal(fontResource('Inter', 400), 'inter_regular');
  assert.equal(fontResource('Plus Jakarta Sans', 600), 'plus_jakarta_sans_semibold');
});

test('kotlin literals', () => {
  assert.equal(kColor({ r: 1, g: 0, b: 0, a: 1 }), 'Color(0xFFFF0000)');
  assert.equal(kColor({ r: 0, g: 0, b: 0, a: 1 }, 0.5), 'Color(0x80000000)');
  assert.equal(kString('a$b"c\n'), '"a\\$b\\"c\\n"');
});

test('svgToVector converts paths, transforms and arcs', () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">'
    + '<g transform="translate(2 2)"><path fill="#FF0000" d="M0 0h10v10H0z"/></g>'
    + '<circle cx="12" cy="12" r="4" fill="none" stroke="#00FF00" stroke-width="2"/></svg>';
  const r = svgToVector(svg);
  assert.ok(r);
  assert.match(r.xml, /android:viewportWidth="24"/);
  assert.match(r.xml, /android:fillColor="#FFFF0000"/);
  assert.match(r.xml, /android:strokeColor="#FF00FF00"/);
  assert.match(r.xml, /android:pathData="M2,2 L12,2/);
  assert.doesNotMatch(r.xml, /\bA\b/, 'arcs are written as cubics');
  assert.equal(svgToVector('not svg'), null);
  assert.equal(pathData(parsePath('M0 0L10 0')), 'M0,0 L10,0');
});

test('svgToVector warns about what vector drawables cannot draw', () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><defs><filter id="f"><feGaussianBlur/></filter></defs>'
    + '<path filter="url(#f)" fill="#000" d="M0 0h10v10H0z"/></svg>';
  const r = svgToVector(svg);
  assert.ok(r.warnings.some((w) => /filter/i.test(w)));
});

test('composeImports imports what the code uses and nothing it declares', () => {
  const code = `package x

@Composable
fun Card(modifier: Modifier = Modifier) {
    Box(modifier.padding(8.dp).background(Color(0xFF000000))) {
        BasicText("Row Column", style = TextStyle(fontSize = 12.sp))
    }
}

fun Modifier.textBox(height: TextUnit): Modifier = this
val shadow = androidx.compose.ui.graphics.shadow.Shadow(radius = 4.dp)
`;
  const imports = composeImports(code);
  for (const i of ['androidx.compose.foundation.layout.Box', 'androidx.compose.foundation.layout.padding', 'androidx.compose.foundation.background',
    'androidx.compose.ui.graphics.Color', 'androidx.compose.foundation.text.BasicText', 'androidx.compose.ui.text.TextStyle',
    'androidx.compose.ui.unit.dp', 'androidx.compose.ui.unit.sp', 'androidx.compose.ui.Modifier', 'androidx.compose.runtime.Composable',
    'androidx.compose.ui.unit.TextUnit']) {
    assert.ok(imports.includes(i), i);
  }
  for (const i of ['androidx.compose.foundation.layout.Row', 'androidx.compose.foundation.layout.Column', 'androidx.compose.ui.graphics.shadow.Shadow']) {
    assert.ok(!imports.includes(i), i);
  }
});

test('mergeDesignSystem adds what the project lacks and reports conflicts', () => {
  const existing = `package com.example.ui

import androidx.compose.ui.graphics.Color

object DesignTokens {
    val brand = Color(0xFF3D3BD9)
    val ink = Color(0xFF111111)
}
`;
  const generated = `package com.example.ui

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp

object DesignTokens {
    val brand = Color(0xFF3D3BD9)
    val ink = Color(0xFF6E7191)
    val surface = Color(0xFFFFFFFF)
}

object DesignFonts {
    val inter = FontFamily.Default
}
`;
  const r = mergeDesignSystem(existing, generated);
  assert.deepEqual(r.added, ['DesignTokens.surface', 'DesignFonts.inter']);
  assert.equal(r.conflicts.length, 1);
  assert.match(r.conflicts[0], /DesignTokens\.ink/);
  assert.match(r.text, /val ink = Color\(0xFF111111\)/);
  assert.match(r.text, /val surface = Color\(0xFFFFFFFF\)\n}/);
  assert.match(r.text, /import androidx\.compose\.ui\.unit\.dp/);
  assert.equal(mergeDesignSystem(r.text, generated).added.length, 0);
});

test('detectFramework picks compose from the client and from a Gradle module', () => {
  assert.equal(detectFramework({ clientFrameworks: 'jetpack compose' }, os.tmpdir()), 'compose');
  assert.equal(detectFramework({ clientLanguages: 'kotlin' }, os.tmpdir()), 'compose');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'figmcp-compose-'));
  try {
    fs.mkdirSync(path.join(dir, 'app'));
    fs.writeFileSync(path.join(dir, 'settings.gradle.kts'), 'include(":app")\n');
    fs.writeFileSync(path.join(dir, 'app', 'build.gradle.kts'), `plugins {
    id("com.android.application")
}
android {
    namespace = "com.example.shop"
    buildFeatures { compose = true }
}
`);
    assert.equal(detectFramework({}, dir), 'compose');
    assert.deepEqual(composeModule(dir), { dir: 'app', namespace: 'com.example.shop', res: 'app/src/main/res' });
    fs.writeFileSync(path.join(dir, 'pubspec.yaml'), 'name: x\n');
    assert.equal(composeModule(dir), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const toolchain = Boolean(findJdk() && findAndroidSdk());

test('compose-check renders the generated code with Paparazzi', {
  skip: !toolchain ? 'no JDK or Android SDK' : !process.env.FIGMCP_COMPOSE_RENDER ? 'set FIGMCP_COMPOSE_RENDER=1 to run' : false,
  timeout: 900000,
}, () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'figmcp-compose-check-'));
  try {
    const r = spawnSync(process.execPath, [CHECK.pathname, '1:1', '--export', EXPORT.pathname, '--out', out, '--fetch-fonts'],
      { encoding: 'utf8', timeout: 900000 });
    assert.equal(r.status, 0, r.stderr);
    const report = JSON.parse(r.stdout);
    assert.deepEqual(report.compiler.errors, []);
    assert.ok(fs.existsSync(report.files.rendered));
    assert.ok(report.checkedBoxes > 0);
    // The fixture's render is a flat placeholder: only the size is comparable.
    assert.deepEqual(report.pixels.rendered, report.pixels.design);
    assert.ok(!report.geometryMismatches.some((m) => m.id === '10:1'), 'the root keeps its size');
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
});

test('a fixed row wrapped for overflow keeps its width for SpaceBetween', () => {
  const item = (label) => frame(label, { w: 34, h: 44, mode: 'VERTICAL', itemSpacing: 4, layoutSizingHorizontal: 'HUG', layoutSizingVertical: 'HUG',
    children: [text(label, { size: 12, w: 34 })] });
  const bar = frame('Tab bar', { w: 390, h: 80, mode: 'HORIZONTAL', primaryAxisAlignItems: 'SPACE_BETWEEN', paddingLeft: 36, paddingRight: 36,
    paddingTop: 13, paddingBottom: 28, layoutSizingHorizontal: 'FIXED', layoutSizingVertical: 'FIXED', children: ['Home', 'Menu', 'Profile'].map(item) });
  const { code } = toCompose(bar, assets, {});
  assert.match(code, /Row\(\n\s+modifier = Modifier\n\s+\.fillMaxWidth\(\)\n\s+\.padding\(/);
  assert.match(code, /wrapContentHeight\(Alignment\.CenterVertically, unbounded = true\)/);
});

test('a hugging row wider than its column overflows it beside a filling sibling', () => {
  const card = (label) => frame(label, { w: 280, h: 120, cornerRadius: 16, fills: [solid(brand)], layoutSizingHorizontal: 'FIXED', layoutSizingVertical: 'FIXED' });
  const row = frame('Row', { w: 604, h: 120, mode: 'HORIZONTAL', itemSpacing: 12, paddingLeft: 16, paddingRight: 16,
    layoutSizingHorizontal: 'HUG', layoutSizingVertical: 'HUG', children: [card('One'), card('Two')] });
  const head = text('Offers', { w: 390, layoutSizingHorizontal: 'FILL' });
  const col = frame('Offers', { w: 390, h: 160, mode: 'VERTICAL', itemSpacing: 10, counterAxisAlignItems: 'MIN',
    layoutSizingHorizontal: 'FIXED', layoutSizingVertical: 'HUG', children: [head, row] });
  const { code } = toCompose(col, assets, {});
  assert.match(code, /Row\(\n\s+modifier = Modifier(\n\s+)?\.wrapContentWidth\(Alignment\.Start, unbounded = true\)/);
});

test('text keeps Figma\'s unhinted glyph positions and photos scale with high quality', () => {
  const photo = frame('Photo', { w: 120, h: 80, layoutSizingHorizontal: 'FIXED', layoutSizingVertical: 'FIXED',
    fills: [{ type: 'IMAGE', visible: true, scaleMode: 'FILL', imageHash: 'abc' }] });
  const { code, shared } = toCompose(frame('Card', { w: 200, h: 120, mode: 'VERTICAL', children: [text('Hi'), photo] }), assets, {});
  assert.match(code, /textMotion = DesignTextMotion/);
  assert.match(shared, /val DesignTextMotion = TextMotion\.Animated/);
  assert.match(shared, /import androidx\.compose\.ui\.text\.style\.TextMotion/);
  assert.match(code, /ImageBitmap\.imageResource\(R\.drawable\.\w+\)/);
  assert.match(code, /filterQuality = FilterQuality\.High/);
  assert.doesNotMatch(code, /painterResource\(R\.drawable\.photo/);
});

test('a layer stretched in a hugging frame takes the frame\'s size, not the room offered', () => {
  const wallpaper = { ...frame('Wallpaper', { w: 390, h: 300, fills: [solid(ink)], layoutPositioning: 'ABSOLUTE',
    constraints: { horizontal: 'STRETCH', vertical: 'STRETCH' } }) };
  const messages = frame('Messages', { w: 390, h: 300, mode: 'VERTICAL', layoutSizingHorizontal: 'FIXED', layoutSizingVertical: 'HUG',
    children: [wallpaper, text('Hello', { w: 100 })] });
  const { code } = toCompose(messages, assets, {});
  assert.match(code, /matchParentSize\(\)/);
  assert.doesNotMatch(code, /fillMaxSize\(\)\.background\(Color\(0xFF6E7091\)\)/);
});

test('a layer a fraction wider than its frame keeps its size', () => {
  const image = { ...frame('Image', { x: -0.32, w: 369.5, h: 125, fills: [solid(brand)], constraints: { horizontal: 'MAX', vertical: 'CENTER' } }), type: 'RECTANGLE' };
  const { code } = toCompose(frame('Banner', { w: 369.17, h: 125, children: [image] }), assets, {});
  assert.match(code, /wrapContentSize\(Alignment\.TopStart, unbounded = true\)/);
  assert.match(code, /size\(369\.5\.dp, 125\.dp\)/);
});

test('olderReleases finds families Figma draws from an older release', () => {
  const t = text('Hi');
  t.segments[0].fontName = { family: 'Inter', style: 'Regular', variationSettings: { slnt: 0, wght: 400 } };
  const current = text('Yo');
  current.segments[0].fontName = { family: 'Inter', style: 'Regular', variationSettings: { opsz: 14, wght: 400 } };
  assert.deepEqual(Object.keys(olderReleases(frame('A', { w: 10, h: 10, children: [t] }))), ['Inter']);
  assert.deepEqual(olderReleases(frame('B', { w: 10, h: 10, children: [current] })), {});
});

const dark = { r: 0.16, g: 0.11, b: 0.08, a: 1 };
const line = { r: 0.9, g: 0.88, b: 0.86, a: 1 };

function chips(names, selected = 0) {
  let x = 20;
  const items = names.map((n, i) => {
    const label = text(n, { size: 14, w: n.length * 7, color: i === selected ? white : ink, x: x + 16, y: 108 });
    const chip = frame('Chip', {
      x, y: 100, w: n.length * 7 + 32, h: 36, mode: 'HORIZONTAL', paddingLeft: 16, paddingRight: 16, paddingTop: 8, paddingBottom: 8,
      cornerRadius: 18, layoutSizingHorizontal: 'HUG', layoutSizingVertical: 'HUG', type: 'INSTANCE',
      fills: [solid(i === selected ? dark : white)], ...(i === selected ? {} : { strokes: [solid(line)], strokeWeight: 1, strokeAlign: 'INSIDE' }),
      children: [label],
    });
    x += chip.width + 8;
    return chip;
  });
  return frame('Categories', { x: 20, y: 100, w: x - 28, h: 36, mode: 'HORIZONTAL', itemSpacing: 8, layoutSizingHorizontal: 'HUG', children: items });
}

test('lookAs draws an item the way another is drawn, with its own text and place', () => {
  const row = chips(['Hot drinks', 'Iced']);
  const [on, off] = row.children;
  const alt = lookAs(on, off);
  assert.equal(alt.fills[0].color, dark);
  assert.equal(alt.children[0].characters, 'Iced');
  assert.equal(alt.children[0].segments[0].fills[0].color, white);
  assert.equal(alt.x, off.x);
  assert.ok(alt.id.endsWith(':alt'));
  assert.equal(lookAs(on, frame('Other', { w: 10, h: 10 })), null);
});

test('a selection group keeps its selected item in state and draws each item both ways', () => {
  const screen = frame('Shop', { w: 390, h: 300, mode: 'VERTICAL', paddingLeft: 20, paddingRight: 20, fills: [solid(white)],
    children: [chips(['Hot drinks', 'Iced', 'Pastries', 'Beans'])] });
  const { code, actions } = toCompose(screen, assets, {});
  assert.match(code, /var selectedCategories by remember \{ mutableIntStateOf\(0\) \}/);
  assert.match(code, /if \(selectedCategories == 1\) \{/);
  assert.match(code, /\.selectable\(\s*selected = selectedCategories == 1,\s*role = Role\.RadioButton,?\s*\) \{ selectedCategories = 1; onAction\(ShopAction\.Categories\(1\)\) \}/);
  assert.match(code, /import androidx\.compose\.runtime\.getValue/);
  assert.deepEqual(actions, [{ name: 'Categories', payload: 'Int' }]);
});

test('a text input takes typing over its placeholder', () => {
  const placeholder = text('Search coffee, tea', { size: 15, w: 140, color: { r: 0.6, g: 0.6, b: 0.6, a: 1 }, x: 50, y: 15 });
  const glass = { ...frame('Search icon', { x: 20, y: 17, w: 20, h: 20 }), svg: ICON };
  const field = frame('Search field', { w: 350, h: 52, mode: 'HORIZONTAL', itemSpacing: 10, paddingLeft: 16, paddingRight: 16,
    cornerRadius: 14, strokes: [solid(line)], strokeWeight: 1, fills: [solid(white)], layoutSizingHorizontal: 'FILL', children: [glass, placeholder] });
  const screen = frame('Find', { w: 390, h: 200, mode: 'VERTICAL', paddingLeft: 20, paddingRight: 20, children: [field, text('Popular', { size: 20, color: dark })] });
  const { code } = toCompose(screen, assets, {});
  assert.match(code, /val searchField = rememberTextFieldState\(\)/);
  assert.match(code, /if \(searchField\.text\.isEmpty\(\)\) \{\n\s+BasicText\(\n?\s*"Search coffee, tea"/);
  assert.match(code, /BasicTextField\(\n\s+state = searchField,/);
  assert.match(code, /onAction\(FindAction\.SearchField\(searchField\.text\.toString\(\)\)\)/);
  assert.match(code, /Box\(modifier = Modifier\.weight\(1f\)\)/);
  assert.doesNotMatch(code, /onAction\(FindAction\.SearchIcon\)/);
});

test('a carousel wider than its column scrolls sideways', () => {
  const tile = (i) => frame(`Offer ${i}`, { x: 16 + i * 292, y: 0, w: 280, h: 120, fills: [solid(brand)], cornerRadius: 12,
    children: [text(`Offer number ${i}`, { size: 16, color: white, x: 30 + i * 292, y: 20 })] });
  const row = frame('Row', { w: 604, h: 120, mode: 'HORIZONTAL', itemSpacing: 12, paddingLeft: 16, paddingRight: 16,
    layoutSizingHorizontal: 'HUG', children: [tile(0), tile(1)] });
  const head = { ...text('Offers for you', { size: 18, color: dark }), layoutSizingHorizontal: 'FILL' };
  const section = frame('Offers', { w: 390, h: 150, mode: 'VERTICAL', itemSpacing: 8, counterAxisAlignItems: 'MIN', layoutSizingHorizontal: 'FILL',
    children: [head, row] });
  const screen = frame('Deals', { w: 390, h: 844, mode: 'VERTICAL', fills: [solid(white)], counterAxisAlignItems: 'MIN', children: [section] });
  const { code } = toCompose(screen, assets, { screen: true });
  assert.match(code, /\.fillMaxWidth\(\)\s*\.horizontalScroll\(rememberScrollState\(\)\)/);
  assert.doesNotMatch(code, /wrapContentWidth\(Alignment\.Start, unbounded = true\)/);
});

test('equal items wrapping across the width are rows that share it', () => {
  const cell = (i) => frame(`Product ${i}`, { w: 170, h: 200, fills: [solid(white)], layoutSizingHorizontal: 'FIXED', layoutSizingVertical: 'FIXED',
    x: 20 + (i % 2) * 180, y: 100 + Math.floor(i / 2) * 210, children: [text(`Item ${i}`)] });
  const grid = frame('Products', { x: 20, y: 100, w: 350, h: 410, mode: 'HORIZONTAL', layoutWrap: 'WRAP', itemSpacing: 10, counterAxisSpacing: 10,
    layoutSizingHorizontal: 'FILL', children: [0, 1, 2].map(cell) });
  const { code } = toCompose(frame('Shop', { w: 390, h: 844, mode: 'VERTICAL', paddingLeft: 20, paddingRight: 20, children: [grid] }), assets, { screen: true });
  assert.match(code, /Row\(\s*modifier = Modifier\.fillMaxWidth\(\),\s*horizontalArrangement = Arrangement\.spacedBy\(10\.dp\),?\s*\)/);
  assert.match(code, /Spacer\(modifier = Modifier\.weight\(1f\)\)/);
  assert.doesNotMatch(code, /FlowRow/);
});

test('on a screen, text grows with the font size and a full-width child fills the column', () => {
  const body = text('A paragraph that can wrap', { size: 15, w: 350, textAutoResize: 'HEIGHT', layoutSizingHorizontal: 'FIXED' });
  const boxed = text('Two fixed lines', { size: 15, w: 200, height: 42, textAutoResize: 'NONE', layoutSizingHorizontal: 'FIXED', layoutSizingVertical: 'FIXED' });
  const { code } = toCompose(frame('Read', { w: 390, h: 844, mode: 'VERTICAL', paddingLeft: 20, paddingRight: 20, counterAxisAlignItems: 'MIN',
    children: [body, boxed] }), assets, { screen: true });
  assert.match(code, /"A paragraph that can wrap",\n\s+modifier = Modifier\.fillMaxWidth\(\),/);
  assert.match(code, /heightIn\(min = 42\.dp\)/);
  assert.doesNotMatch(code, /width\(350\.dp\)/);
});

test('a column screen keeps its app bar and composer in place while the messages scroll', () => {
  const { code } = toCompose(chatScreen(), assets, { screen: true });
  const header = code.indexOf('"Support"');
  const scroll = code.indexOf('Modifier.weight(1f).fillMaxWidth()');
  const composer = code.indexOf('rememberTextFieldState()');
  assert.ok(header > 0 && header < scroll && scroll < composer, 'header, then the scrolling body, then the composer');
  assert.match(code, /verticalScroll\(rememberScrollState\(\)\)/);
  assert.match(code, /Column\(modifier = modifier\.fillMaxSize\(\)[^\n]*\.imePadding\(\)\)/);
});

test('sections drawn in place stack in a column that grows, over a tab bar kept at the bottom', () => {
  const { code, shared } = toCompose(travelScreen(), assets, { screen: true });
  assert.match(code, /Box\(modifier = Modifier\.fillMaxWidth\(\)\.heightIn\(min = pageHeight\)\)/);
  // The card tucked under the hero is pulled up over it, and the hero scrolls with the page.
  assert.match(code, /Modifier\.overlapAbove\(6\.dp\)/);
  assert.match(shared, /fun Modifier\.overlapAbove\(by: Dp\)/);
  assert.match(code, /padding\(start = 20\.dp, top = 26\.dp, end = 20\.dp\)/);
  // The page scrolls its end clear of the tab bar.
  assert.match(code, /maxOf\(maxHeight, 600\.dp\)/);
  assert.match(code, /Column\(modifier = Modifier\.fillMaxWidth\(\)\.padding\(bottom = 80\.dp\)\)/);
  assert.ok(code.indexOf('.align(Alignment.BottomStart)') > code.indexOf('verticalScroll'), 'the tab bar is drawn over the page');
});

test('a label meets a larger font by ending in an ellipsis, a heading with room wraps', () => {
  const { code } = toCompose(travelScreen(), assets, { screen: true });
  assert.match(code, /item\.title,[\s\S]*?softWrap = false,\s*overflow = TextOverflow\.Ellipsis/);
  assert.match(code, /Tab\(title = "Home"\)/);
  const roomy = frame('Read', { w: 390, h: 844, mode: 'VERTICAL', paddingLeft: 20, paddingRight: 20,
    children: [text('Find your favourite coffee', { size: 24, w: 300 })] });
  const out = toCompose(roomy, assets, { screen: true }).code;
  assert.doesNotMatch(out, /softWrap = false/);
});

test('lookAs recolours a two-colour icon in the template\'s colours, in order', () => {
  const icon = (fill, stroke) => ({ ...frame('Icon', { w: 20, h: 20 }), svg: `<svg viewBox="0 0 20 20"><path fill="${fill}" d="M0 0h20v20H0z"/><path stroke="${stroke}" d="M2 2h16"/></svg>` });
  const tile = (bg, fill, stroke) => frame('Tab', { w: 40, h: 40, fills: [solid(bg)], children: [icon(fill, stroke)] });
  const on = tile(dark, '#FFFFFF', '#FF0000');
  const off = tile(white, '#6E7191', '#222222');
  const alt = lookAs(on, off);
  assert.match(alt.children[0].svg, /fill="#FFFFFF"/);
  assert.match(alt.children[0].svg, /stroke="#FF0000"/);
});

/** A column of [n] rows built the same way: an icon and a label each, [vary] changing one row. */
function rowList(n, vary = (row) => row) {
  const rows = Array.from({ length: n }, (_, i) => vary(frame('Setting', {
    w: 350, h: 48, mode: 'HORIZONTAL', itemSpacing: 12, layoutSizingHorizontal: 'FILL', layoutSizingVertical: 'FIXED',
    children: [
      { ...frame('Icon', { w: 20, h: 20 }), svg: ICON.replace('M2 2h16v16H2z', `M2 2h${10 + i}v16H2z`) },
      text(`Option ${i + 1}`, { w: 80 }),
    ],
  }), i));
  return frame('Settings', { w: 390, h: 400, mode: 'VERTICAL', itemSpacing: 8, paddingLeft: 20, paddingRight: 20, children: rows });
}

test('items built the same way are a loop over a list of what differs', () => {
  const { code, resources } = toCompose(rowList(4), assets, {});
  assert.match(code, /for \(item in settings\) \{/);
  assert.match(code, /private data class Setting\(val icon: Int, val title: String\)/);
  assert.match(code, /Setting\(icon = R\.drawable\.icon_2, title = "Option 2"\)/);
  assert.match(code, /painterResource\(item\.icon\)/);
  assert.match(code, /BasicText\(\s*item\.title,/);
  assert.equal((code.match(/BasicText\(/g) || []).length, 1);
  // Every item's icon is still a resource.
  assert.equal(Object.keys(resources).filter((r) => r.startsWith('drawable/icon')).length, 4);
});

test('a looped item measures as its own layer', () => {
  const list = rowList(3);
  const { code } = toCompose(list, assets, { tags: true });
  const ids = list.children.map((r) => r.id);
  assert.match(code, new RegExp(`for \\(\\(index, item\\) in settings\\.withIndex\\(\\)\\)`));
  assert.ok(code.includes(`designBox(listOf(${ids.map((i) => `"${i}"`).join(', ')})[index])`));
});

test('two items, or items that differ in more than data, are drawn one by one', () => {
  assert.doesNotMatch(toCompose(rowList(2), assets, {}).code, /for \(/);
  const odd = toCompose(rowList(4, (row, i) => (i === 2 ? { ...row, fills: [solid(brand)] } : row)), assets, {});
  assert.doesNotMatch(odd.code, /for \(/);
  assert.equal((odd.code.match(/BasicText\(/g) || []).length, 4);
});

test('tapped items of a carousel tell which item by the loop index', () => {
  const tile = (i) => frame(`Offer ${i}`, { w: 200, h: 120, fills: [solid(brand)], cornerRadius: 12, layoutSizingHorizontal: 'FIXED',
    children: [text(`Offer number ${i}`, { size: 16, color: white, x: 20, y: 20 })] });
  const row = frame('Row', { w: 636, h: 120, mode: 'HORIZONTAL', itemSpacing: 12, layoutSizingHorizontal: 'HUG', children: [0, 1, 2].map(tile) });
  const head = { ...text('Offers for you', { size: 18 }), layoutSizingHorizontal: 'FILL' };
  const screen = frame('Shop', { w: 390, h: 844, mode: 'VERTICAL', itemSpacing: 8, paddingLeft: 20, counterAxisAlignItems: 'MIN',
    fills: [solid(white)], children: [head, row] });
  const { code } = toCompose(screen, assets, { screen: true });
  assert.match(code, /for \(\(index, item\) in offers\.withIndex\(\)\)/);
  assert.match(code, /onAction\(ShopAction\.OffersForYou\(index\)\)/);
});

test('an icon button is described for TalkBack', () => {
  const data = JSON.parse(fs.readFileSync(EXPORT, 'utf8'));
  const { code } = toCompose(data.frames[0].tree, assets, {});
  assert.match(code, /\.clickable\(role = Role\.Button\) \{ onAction\(\w+Action\.Back\) \}\s*\.semantics \{ contentDescription = "Back" \}/);
  assert.match(code, /import androidx\.compose\.ui\.semantics\.contentDescription/);
});

test('toCompose refuses a layer without a size', () => {
  assert.throws(() => toCompose({ id: '1:1', name: 'X', type: 'FRAME' }, assets, {}), /width and a height/);
});

test('a layer larger than its frame draws past it without sizing a row that asks intrinsics', () => {
  const photo = { ...frame('Photo', { w: 135, h: 135, x: -21, y: -29, fills: [{ type: 'IMAGE', visible: true, scaleMode: 'FILL', imageHash: 'p' }] }) };
  const thumb = frame('Thumb', { w: 95, h: 75, clipsContent: true, layoutSizingHorizontal: 'FIXED', layoutSizingVertical: 'FILL', children: [photo] });
  const card = frame('Card', { w: 369, h: 99, mode: 'HORIZONTAL', itemSpacing: 12, paddingLeft: 12, paddingTop: 12, paddingRight: 12, paddingBottom: 12,
    layoutSizingVertical: 'HUG', children: [thumb, text('Electrolink', { w: 200, layoutSizingHorizontal: 'FILL' })] });
  const { code, shared } = toCompose(card, assets, {});
  assert.match(code, /\.drawnPast\(\)[\s\S]*?\.wrapContentSize\(\s*Alignment\.TopStart,\s*unbounded = true,?\s*\)/);
  assert.match(shared, /override fun IntrinsicMeasureScope\.minIntrinsicHeight\(measurable: IntrinsicMeasurable, width: Int\) = 0/);
  assert.match(shared, /import androidx\.compose\.ui\.layout\.LayoutModifier/);
});
