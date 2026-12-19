#!/usr/bin/env node
// Regression check of generated Jetpack Compose screens on an Android
// device or emulator. Generates every screen into one app, builds it, then
// on the device:
//   - capture: draws each screen at 2x and its design size and compares it
//     with Figma's own 2x render (pixels, the design's status bar left out);
//   - audit: draws each screen as an app would under several display and
//     font settings and reads its text from the semantics tree: text drawn
//     over other text, text cut off or ellipsized, text leaving the screen.
// Results are compared with a saved baseline: a screen whose pixels or
// audit got worse fails the run (exit 1).
//
// Usage: node tools/compose-device-check.js [frame ids...] [--serial <id>]
//          [--configs default|all] [--update] [--out <dir>] [--fonts <dir>]...
//          [--fetch-fonts] [--allow-device]
// With no frame ids, every saved snapshot of a phone screen is checked.
// Settings are changed only on emulators unless --allow-device is given.
// --update saves this run as the baseline. Needs JDK 17+, the Android SDK
// and adb; exits 3 without them.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { fontResource, isPhoneScreen, toCompose } from '../src/codegen/compose/index.js';
import { systemUi } from '../src/codegen/system-ui.js';
import { olderReleases } from '../src/fonts.js';
import { DATA_DIR, imageExt } from '../src/store.js';
import { compilerMessages, findAndroidSdk, findGradle, findJdk, gradle } from './compose-check.js';
import { families, loadDesign, pixelDiff } from './compare.js';
import { faceOf, resolveFonts } from './fonts.js';

const ROOT = path.join(DATA_DIR, 'compose-device-check');
const APP_DIR = path.join(ROOT, 'app');
const BASELINE = path.join(ROOT, 'baseline.json');
const PKG = 'design.check';
const NO_TOOLCHAIN = 3;
// A screen fails when its differing pixels grow by more than this (percentage points).
const PIXEL_SLACK = 0.5;

// Display settings the audit runs under: width in dp (density for the
// emulator's 1080 px width) and font scale.
const CONFIGS = {
  default: [
    { name: 'base', density: null, font: 1 },
    { name: 'narrow-360', density: 480, font: 1 },
    { name: 'font-1.3', density: null, font: 1.3 },
    { name: 'font-2.0', density: null, font: 2 },
  ],
  all: [
    { name: 'base', density: null, font: 1 },
    { name: 'narrow-360', density: 480, font: 1 },
    { name: 'narrow-320', density: 540, font: 1 },
    { name: 'font-1.3', density: null, font: 1.3 },
    { name: 'font-1.5', density: null, font: 1.5 },
    { name: 'font-2.0', density: null, font: 2 },
    { name: 'narrow-320-font-1.3', density: 540, font: 1.3 },
  ],
};

class ToolchainError extends Error {}

function args(argv) {
  const out = { frames: [], fonts: [], configs: 'default' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--serial') out.serial = argv[++i];
    else if (a === '--configs') out.configs = argv[++i];
    else if (a === '--update') out.update = true;
    else if (a === '--out') out.out = argv[++i];
    else if (a === '--fonts') out.fonts.push(argv[++i]);
    else if (a === '--fetch-fonts') out.fetchFonts = true;
    else if (a === '--allow-device') out.allowDevice = true;
    else out.frames.push(a.replace(/-/g, ':'));
  }
  if (!CONFIGS[out.configs]) throw new Error(`--configs is default or all, not ${out.configs}`);
  return out;
}

const write = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};

/** Frame ids of the saved snapshots that are phone screens with a preview. */
function savedScreens() {
  const dir = path.join(DATA_DIR, 'snapshots');
  const ids = [];
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    if (!f.endsWith('.json')) continue;
    try {
      const data = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
      for (const fr of data.frames || []) {
        const t = fr.tree;
        if (t && fr.previewPng2x && isPhoneScreen({ ...t, x: t.x ?? 0, y: t.y ?? 0 })) ids.push(t.id);
      }
    } catch {
      // An unreadable snapshot is not a screen to check.
    }
  }
  return [...new Set(ids)];
}

const GRADLE_ROOT = `plugins {
    id("com.android.application") version "8.11.1" apply false
    id("org.jetbrains.kotlin.android") version "2.2.10" apply false
    id("org.jetbrains.kotlin.plugin.compose") version "2.2.10" apply false
}
`;

const GRADLE_APP = `plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

android {
    namespace = "${PKG}"
    compileSdk = 36
    defaultConfig {
        applicationId = "${PKG}"
        minSdk = 24
        targetSdk = 36
        versionCode = 1
        versionName = "1.0"
    }
    buildFeatures { compose = true }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

kotlin { compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17) } }

dependencies {
    implementation(platform("androidx.compose:compose-bom:2025.08.00"))
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-tooling-preview")
    implementation("androidx.activity:activity-compose:1.10.1")
}
`;

const MANIFEST = `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
    <application android:label="Design Check" android:theme="@android:style/Theme.Material.Light.NoActionBar">
        <activity
            android:name=".MainActivity"
            android:exported="true"
            android:configChanges="orientation|screenSize|screenLayout|uiMode|fontScale|density">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>
    </application>
</manifest>
`;

// The device side: "capture" saves the screen at 2x and its design size;
// "audit" draws it as an app would and writes what its text does.
const MAIN_ACTIVITY = `package ${PKG}

import android.graphics.Bitmap
import android.os.Bundle
import android.util.Log
import android.view.View
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.wrapContentSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.layer.drawLayer
import androidx.compose.ui.graphics.rememberGraphicsLayer
import androidx.compose.ui.node.RootForTest
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import kotlinx.coroutines.delay
import java.io.File

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val screen = SCREENS.firstOrNull { it.slug == intent.getStringExtra("screen") } ?: SCREENS.first()
        val mode = intent.getStringExtra("mode") ?: "audit"
        val tag = intent.getStringExtra("tag") ?: "base"
        if (mode == "capture") {
            WindowCompat.getInsetsController(window, window.decorView).apply {
                systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                hide(WindowInsetsCompat.Type.systemBars())
            }
        }
        setContent {
            if (mode == "capture") {
                Capture(screen) { save(File(getExternalFilesDir(null), "capture_\${screen.slug}.png"), it) }
            } else {
                Audit(screen) { write(File(getExternalFilesDir(null), "audit_\${screen.slug}_\$tag.json"), it) }
            }
        }
    }

    private fun save(file: File, bitmap: Bitmap) {
        file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
        Log.i("DesignCheck", "DONE \${file.name}")
    }

    private fun write(file: File, json: String) {
        file.writeText(json)
        Log.i("DesignCheck", "DONE \${file.name}")
    }
}

@Composable
private fun Capture(screen: Screen, onCaptured: (Bitmap) -> Unit) {
    val layer = rememberGraphicsLayer()
    CompositionLocalProvider(LocalDensity provides Density(2f, 1f)) {
        Box(Modifier.fillMaxSize().background(Color.White)) {
            Box(
                Modifier
                    .wrapContentSize(Alignment.TopStart, unbounded = true)
                    .requiredSize(screen.width.dp, screen.height.dp)
                    .drawWithContent {
                        layer.record { this@drawWithContent.drawContent() }
                        drawLayer(layer)
                    },
            ) { screen.content() }
        }
    }
    LaunchedEffect(screen.slug) {
        delay(2500)
        onCaptured(layer.toImageBitmap().asAndroidBitmap())
    }
}

@Composable
private fun Audit(screen: Screen, onAudited: (String) -> Unit) {
    val view = LocalView.current
    screen.content()
    LaunchedEffect(screen.slug) {
        delay(2500)
        onAudited(audit(view))
    }
}

private fun q(s: String) = "\\"" + s.replace("\\\\", "\\\\\\\\").replace("\\"", "\\\\\\"").replace("\\n", "\\\\n") + "\\""
private fun r(v: Float) = Math.round(v).toString()

/** Every text on the screen with the box it draws in, in px: JSON. */
private fun audit(view: View): String {
    val owner = (view as RootForTest).semanticsOwner
    val root = owner.unmergedRootSemanticsNode
    val density = view.resources.displayMetrics.density
    val texts = mutableListOf<String>()
    var tapsTooSmall = 0
    fun visit(node: SemanticsNode, sideways: Boolean, scroller: Int) {
        val scrolls = sideways || node.config.getOrNull(SemanticsProperties.HorizontalScrollAxisRange) != null
        val within = if (node.config.getOrNull(SemanticsProperties.VerticalScrollAxisRange) != null) node.id else scroller
        if (node.config.getOrNull(SemanticsActions.OnClick) != null) {
            val s = node.size
            if (s.width < 48 * density - 1 || s.height < 48 * density - 1) tapsTooSmall++
        }
        val text = node.config.getOrNull(SemanticsProperties.Text)?.joinToString(" ") { it.text }
        val layouts = mutableListOf<TextLayoutResult>()
        node.config.getOrNull(SemanticsActions.GetTextLayoutResult)?.action?.invoke(layouts)
        val layout = layouts.firstOrNull()
        if (text != null && text.isNotBlank() && layout != null) {
            val p = node.positionInRoot
            val w = node.size.width.toFloat()
            val h = node.size.height.toFloat()
            val lineW = (0 until layout.lineCount).maxOfOrNull { layout.getLineRight(it) - layout.getLineLeft(it) } ?: 0f
            val ellipsized = (0 until layout.lineCount).any { layout.isLineEllipsized(it) }
            // Text wider than its box spills out on the side its alignment leaves open.
            val align = layout.layoutInput.style.textAlign
            val f = when (align) { TextAlign.Center -> 0.5f; TextAlign.End, TextAlign.Right -> 1f; else -> 0f }
            val inkW = if (lineW > w + 1 && !ellipsized) lineW else w
            val inkX = p.x - (inkW - w) * f
            val inkH = maxOf(h, layout.multiParagraph.height)
            texts += "{" + listOf(
                "\\"text\\":" + q(text.take(80)),
                "\\"box\\":[" + r(p.x) + "," + r(p.y) + "," + r(w) + "," + r(h) + "]",
                "\\"ink\\":[" + r(inkX) + "," + r(p.y) + "," + r(inkW) + "," + r(inkH) + "]",
                "\\"lines\\":" + layout.lineCount,
                "\\"ellipsized\\":" + ellipsized,
                "\\"cut\\":" + (layout.didOverflowHeight && !ellipsized),
                "\\"sideways\\":" + scrolls,
                "\\"scroller\\":" + within,
            ).joinToString(",") + "}"
        }
        node.children.forEach { visit(it, scrolls, within) }
    }
    visit(root, false, -1)
    return "{\\"width\\":" + view.width + ",\\"height\\":" + view.height + ",\\"density\\":" + density +
        ",\\"tapsTooSmall\\":" + tapsTooSmall + ",\\"texts\\":[" + texts.joinToString(",") + "]}"
}
`;

function screensKt(screens) {
  return `package ${PKG}

import androidx.compose.runtime.Composable

class Screen(val slug: String, val name: String, val width: Float, val height: Float, val content: @Composable () -> Unit)

val SCREENS = listOf(
${screens.map((s) => `    Screen(${JSON.stringify(s.slug)}, ${JSON.stringify(s.name)}, ${s.width}f, ${s.height}f) { ${PKG}.${s.slug}.${s.fn}() },`).join('\n')}
)
`;
}

/** Writes the app for [designs] into [dir]: [{ slug, name, width, height, fn, warnings }]. */
async function generate(designs, dir, sdk, opts) {
  const main = path.join(dir, 'app', 'src', 'main');
  fs.rmSync(path.join(main, 'java'), { recursive: true, force: true });
  fs.rmSync(path.join(main, 'res'), { recursive: true, force: true });
  write(path.join(dir, 'settings.gradle.kts'), `pluginManagement { repositories { google(); mavenCentral(); gradlePluginPortal() } }
dependencyResolutionManagement { repositories { google(); mavenCentral() } }
rootProject.name = "design-check"
include(":app")
`);
  write(path.join(dir, 'build.gradle.kts'), GRADLE_ROOT);
  write(path.join(dir, 'gradle.properties'), 'android.useAndroidX=true\norg.gradle.jvmargs=-Xmx4g\norg.gradle.caching=true\nkotlin.code.style=official\n');
  write(path.join(dir, 'local.properties'), `sdk.dir=${sdk.replace(/\\/g, '\\\\').replace(/:/g, '\\:')}\n`);
  write(path.join(dir, 'app', 'build.gradle.kts'), GRADLE_APP);
  write(path.join(main, 'AndroidManifest.xml'), MANIFEST);
  write(path.join(main, 'java', ...PKG.split('.'), 'MainActivity.kt'), MAIN_ACTIVITY);

  const taken = new Set();
  const screens = [];
  const fontsUsed = {};
  const allFamilies = new Set();
  const older = {};
  for (const d of designs) {
    const tree = d.tree;
    const slug = `s${tree.id.replace(/[^0-9A-Za-z]+/g, '_')}`;
    const pkg = `${PKG}.${slug}`;
    const bytes = (b64) => Buffer.from(b64, 'base64');
    const assets = {
      image: (hash) => (d.images[hash] ? `image:${hash}` : null),
      imageExt: (hash) => (d.images[hash] ? imageExt(bytes(d.images[hash])) : 'png'),
      render: (r) => `render:${r.base64}`,
    };
    const resolve = (source) => (source.startsWith('image:') ? bytes(d.images[source.slice(6)]) : bytes(source.slice(7)));
    const out = toCompose(tree, assets, { packageName: pkg, taken: (name) => taken.has(name) });
    const withR = (code) => code.replace(/^(package [^\n]+\n)/, `$1\nimport ${PKG}.R\n`);
    const src = path.join(main, 'java', ...pkg.split('.'));
    write(path.join(src, 'Screen.kt'), withR(out.code));
    if (out.shared) write(path.join(src, 'DesignSystem.kt'), withR(out.shared));
    for (const [file, res] of Object.entries(out.resources)) {
      taken.add(path.basename(file).replace(/\.[^.]+$/, ''));
      const data = res.content !== undefined ? Buffer.from(res.content) : resolve(res.source);
      fs.mkdirSync(path.join(main, 'res', path.dirname(file)), { recursive: true });
      fs.writeFileSync(path.join(main, 'res', file), data);
    }
    for (const [family, weights] of Object.entries(out.fonts)) {
      fontsUsed[family] = [...new Set([...(fontsUsed[family] || []), ...weights])];
    }
    for (const f of families(tree)) allFamilies.add(f);
    Object.assign(older, olderReleases(tree));
    screens.push({ slug, name: tree.name, width: tree.width, height: tree.height, fn: out.functionName, warnings: out.warnings.length, design: d });
  }
  write(path.join(main, 'java', ...PKG.split('.'), 'Screens.kt'), screensKt(screens));

  // Fonts: each face the code names, from the files found.
  const found = await resolveFonts([...allFamilies], opts.fonts, { fetch: Boolean(opts.fetchFonts), older });
  const fontDir = path.join(main, 'res', 'font');
  fs.mkdirSync(fontDir, { recursive: true });
  const missing = new Set();
  for (const [family, weights] of Object.entries(fontsUsed)) {
    const files = (found[family] || []).map((file) => ({ file, ...faceOf(family, file) }));
    for (const w of weights) {
      const [weight, italic] = w.split(' ');
      const exact = files.find((f) => (f.weight === weight || f.weight === '100 900') && f.italic === Boolean(italic));
      const near = exact || [...files].sort((a, b) => Math.abs(Number(a.weight.split(' ')[0]) - weight) - Math.abs(Number(b.weight.split(' ')[0]) - weight))[0];
      if (!near) { missing.add(family); continue; }
      fs.copyFileSync(near.file, path.join(fontDir, `${fontResource(family, w)}${path.extname(near.file).toLowerCase()}`));
    }
  }
  if (missing.size) throw new Error(`No font files were found for ${[...missing].join(', ')}: pass --fonts <dir> or --fetch-fonts`);
  return screens;
}

function adbPath(sdk) {
  const bin = path.join(sdk, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb');
  return fs.existsSync(bin) ? bin : 'adb';
}

/** The device to run on: [serial], else the only one, else the only emulator. */
function pickDevice(adb, serial) {
  const run = spawnSync(adb, ['devices'], { encoding: 'utf8' });
  if (run.status !== 0) throw new ToolchainError('adb is not available');
  const devices = run.stdout.split('\n').slice(1).map((l) => l.trim().split(/\s+/)).filter((p) => p[1] === 'device').map((p) => p[0]);
  if (serial) {
    if (!devices.includes(serial)) throw new Error(`${serial} is not connected (connected: ${devices.join(', ') || 'none'})`);
    return serial;
  }
  if (devices.length === 1) return devices[0];
  const emulators = devices.filter((d) => d.startsWith('emulator-'));
  if (emulators.length === 1) return emulators[0];
  if (!devices.length) throw new ToolchainError('No Android device or emulator is connected');
  throw new Error(`More than one device is connected (${devices.join(', ')}): pass --serial`);
}

function device(adb, serial) {
  const sh = (...a) => spawnSync(adb, ['-s', serial, ...a], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const bin = (...a) => spawnSync(adb, ['-s', serial, ...a], { maxBuffer: 256 * 1024 * 1024 });
  return { sh, bin };
}

const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

/** Starts the screen in [mode] and waits for its file: the file's bytes, or null. */
async function runScreen(dev, slug, mode, tag, file) {
  dev.sh('logcat', '-c');
  dev.sh('shell', 'am', 'start', '-S', '-W', '-n', `${PKG}/.MainActivity`, '--es', 'screen', slug, '--es', 'mode', mode, '--es', 'tag', tag);
  for (let i = 0; i < 40; i++) {
    await sleep(500);
    const log = dev.sh('logcat', '-d', '-s', 'DesignCheck:I', 'AndroidRuntime:E').stdout || '';
    if (log.includes(`DONE ${file}`)) {
      const got = dev.bin('exec-out', 'cat', `/sdcard/Android/data/${PKG}/files/${file}`);
      return got.status === 0 && got.stdout.length ? got.stdout : null;
    }
    if (/FATAL EXCEPTION/.test(log)) return { crash: log.split('\n').filter((l) => /AndroidRuntime/.test(l)).slice(0, 12).join('\n') };
  }
  return null;
}

const area = ([, , w, h]) => Math.max(0, w) * Math.max(0, h);
function intersect(a, b) {
  const x = Math.max(0, Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]));
  const y = Math.max(0, Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]));
  return x * y;
}

/** What the audit found wrong: { overlaps, cut, offscreen, ellipsized, tapsTooSmall }. */
export function judgeAudit(report) {
  const px = 2 * report.density;
  const texts = report.texts;
  const overlaps = [];
  for (let i = 0; i < texts.length; i++) {
    for (let j = i + 1; j < texts.length; j++) {
      const a = texts[i].ink;
      const b = texts[j].ink;
      // Text in a scrolling page and text kept over it (an app bar, a tab bar) pass each other.
      if (texts[i].scroller !== texts[j].scroller) continue;
      const hit = intersect(a, b);
      // Text over text by more than a sliver (shadows and stacked labels of the same words aside).
      if (hit > px * px * 4 && hit > 0.08 * Math.min(area(a), area(b)) && texts[i].text !== texts[j].text) {
        overlaps.push(`"${texts[i].text}" over "${texts[j].text}"`);
      }
    }
  }
  const offscreen = texts.filter((t) => !t.sideways && (t.ink[0] < -px || t.ink[0] + t.ink[2] > report.width + px)).map((t) => t.text);
  return {
    overlaps,
    cut: texts.filter((t) => t.cut).map((t) => t.text),
    offscreen,
    ellipsized: texts.filter((t) => t.ellipsized).map((t) => t.text),
    tapsTooSmall: report.tapsTooSmall,
  };
}

async function main() {
  const opts = args(process.argv.slice(2));
  const jdk = findJdk();
  if (!jdk) throw new ToolchainError('No JDK 17 or later was found');
  const sdk = findAndroidSdk();
  if (!sdk) throw new ToolchainError('The Android SDK was not found');
  const adb = adbPath(sdk);
  const serial = pickDevice(adb, opts.serial);
  const dev = device(adb, serial);
  const emulator = serial.startsWith('emulator-');
  const configs = emulator || opts.allowDevice ? CONFIGS[opts.configs] : CONFIGS.default.slice(0, 1);

  const ids = opts.frames.length ? opts.frames : savedScreens();
  if (!ids.length) throw new Error('No saved snapshot of a phone screen was found: pass frame ids');
  const designs = [];
  for (const id of ids) designs.push(await loadDesign({ snapshot: id }));
  const out = path.resolve(opts.out || path.join(ROOT, 'out'));
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });

  const screens = await generate(designs, APP_DIR, sdk, opts);
  const build = gradle(findGradle(), APP_DIR, jdk, [':app:assembleDebug']);
  const errors = compilerMessages(build.output).filter((m) => m.severity === 'error');
  const apk = path.join(APP_DIR, 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk');
  if (build.status !== 0 || !fs.existsSync(apk)) {
    const report = { ok: false, stage: 'build', errors, output: errors.length ? undefined : build.output.slice(-6000) };
    write(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    process.exit(1);
  }
  const install = dev.sh('install', '-r', apk);
  if (install.status !== 0) throw new Error(`adb install failed: ${install.stderr || install.stdout}`);

  const results = {};
  for (const s of screens) {
    const r = { name: s.name, generatorWarnings: s.warnings, configs: {} };
    results[s.slug] = r;
    const shot = await runScreen(dev, s.slug, 'capture', 'base', `capture_${s.slug}.png`);
    if (!shot || shot.crash) {
      r.capture = { error: shot && shot.crash ? `crashed:\n${shot.crash}` : 'no capture' };
    } else {
      fs.writeFileSync(path.join(out, `${s.slug}_capture.png`), shot);
      const tree = s.design.tree;
      const chrome = systemUi(tree);
      const diff = pixelDiff(s.design.render, shot, chrome.map((c) => ({ x: c.box[0] * 2, y: c.box[1] * 2, width: c.box[2] * 2, height: c.box[3] * 2 })));
      fs.writeFileSync(path.join(out, `${s.slug}_design.png`), s.design.render);
      fs.writeFileSync(path.join(out, `${s.slug}_diff.png`), diff.image);
      r.capture = { differingPercent: diff.differingPercent, ...(diff.sizeMismatch ? { sizeMismatch: diff.sizeMismatch } : {}) };
    }
  }
  try {
    for (const c of configs) {
      dev.sh('shell', 'wm', 'density', c.density ? String(c.density) : 'reset');
      dev.sh('shell', 'settings', 'put', 'system', 'font_scale', String(c.font));
      await sleep(1500);
      for (const s of screens) {
        const got = await runScreen(dev, s.slug, 'audit', c.name, `audit_${s.slug}_${c.name}.json`);
        const shot = dev.bin('exec-out', 'screencap', '-p').stdout;
        if (shot && shot.length) fs.writeFileSync(path.join(out, `${s.slug}_${c.name}.png`), shot);
        if (!got || got.crash) {
          results[s.slug].configs[c.name] = { error: got && got.crash ? `crashed:\n${got.crash}` : 'no audit' };
          continue;
        }
        fs.writeFileSync(path.join(out, `${s.slug}_${c.name}.json`), got);
        results[s.slug].configs[c.name] = judgeAudit(JSON.parse(got.toString('utf8')));
      }
    }
  } finally {
    dev.sh('shell', 'wm', 'density', 'reset');
    dev.sh('shell', 'settings', 'put', 'system', 'font_scale', '1.0');
  }

  // Against the baseline: worse pixels, new overlaps, cut or off-screen text, crashes.
  const baseline = fs.existsSync(BASELINE) ? JSON.parse(fs.readFileSync(BASELINE, 'utf8')) : null;
  const regressions = [];
  for (const [slug, r] of Object.entries(results)) {
    const was = baseline && baseline.screens[slug];
    if (r.capture.error) regressions.push(`${r.name}: capture ${r.capture.error.split('\n')[0]}`);
    else if (was && was.capture && typeof was.capture.differingPercent === 'number'
      && r.capture.differingPercent > was.capture.differingPercent + PIXEL_SLACK) {
      regressions.push(`${r.name}: pixels differ ${r.capture.differingPercent}% (baseline ${was.capture.differingPercent}%)`);
    }
    for (const [cfg, a] of Object.entries(r.configs)) {
      if (a.error) { regressions.push(`${r.name} [${cfg}]: ${a.error.split('\n')[0]}`); continue; }
      const before = (was && was.configs && was.configs[cfg]) || { overlaps: [], cut: [], offscreen: [] };
      for (const kind of ['overlaps', 'cut', 'offscreen']) {
        const known = new Set(before[kind] || []);
        const fresh = a[kind].filter((x) => !known.has(x));
        // Without a baseline every problem counts.
        if (fresh.length) regressions.push(`${r.name} [${cfg}]: ${kind} ${fresh.slice(0, 4).join('; ')}${fresh.length > 4 ? ` (+${fresh.length - 4})` : ''}`);
      }
    }
  }
  const report = {
    ok: regressions.length === 0,
    device: serial,
    configs: configs.map((c) => c.name),
    baseline: baseline ? baseline.savedAt : null,
    regressions,
    screens: results,
    files: { out, app: APP_DIR },
  };
  write(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
  if (opts.update) {
    write(BASELINE, JSON.stringify({ savedAt: new Date().toISOString(), screens: results }, null, 2));
    report.baselineSaved = BASELINE;
  }
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (!report.ok && !opts.update) process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    process.stderr.write(`${e instanceof ToolchainError ? e.message : e.stack || e}\n`);
    process.exit(e instanceof ToolchainError ? NO_TOOLCHAIN : 1);
  });
}
