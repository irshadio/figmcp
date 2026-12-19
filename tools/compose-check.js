#!/usr/bin/env node
// Checks Jetpack Compose code against the design: compiles it in a scratch
// Android library with Gradle, renders it with Paparazzi (Android's own
// layout library, no emulator) at the design size and 2x, then compares
// every layer's box with the node's box in Figma (geometry) and the render
// with Figma's own 2x render (pixels).
//
// Usage: node tools/compose-check.js <nodeId|selection> [--snapshot <frame id>]
//          [--export <design export.json>] [--fonts <dir>]... [--fetch-fonts]
//          [--out <dir>] [--code <Screen.kt> [--shared <DesignSystem.kt>]
//          [--resources <resources.json>]]
// Reads live through the running MCP server (the plugin must be connected),
// a saved snapshot with --snapshot, or a design export JSON with --export.
// By default it checks the code get_design_context generates. With --code
// it checks the given file instead (its first @Composable function that
// takes no other arguments), with the design system file the response gave
// (--shared) and its resources { "drawable/name.xml": "/path/on/disk" };
// that code has no layer ids, so only compiling and pixels are checked.
// Needs JDK 17 or later and the Android SDK (ANDROID_HOME, or the usual
// install folder); Gradle is taken from GRADLE_HOME, PATH or the Gradle
// cache, else downloaded once into the data folder. Without the JDK or the
// SDK the check exits with 3.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { fontResource, toCompose } from '../src/codegen/compose/index.js';
import { isPhoneScreen } from '../src/codegen/compose/index.js';
import { holds, systemUi } from '../src/codegen/system-ui.js';
import { olderReleases } from '../src/fonts.js';
import { DATA_DIR, imageExt } from '../src/store.js';
import { compareBoxes, expectedBoxes, families, loadDesign, pixelDiff } from './compare.js';
import { faceOf, resolveFonts } from './fonts.js';

export const HARNESS_DIR = path.join(DATA_DIR, 'compose-check');
const GRADLE_VERSION = '8.14.3';
const PACKAGE = 'check';
// Below the 10 minutes verify_code waits.
const RUN_TIMEOUT = 540000;
const NO_TOOLCHAIN = 3;

class ToolchainError extends Error {}

function args(argv) {
  const out = { fonts: [], target: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--fonts') out.fonts.push(argv[++i]);
    else if (a === '--out') out.out = argv[++i];
    else if (a === '--export') out.export = argv[++i];
    else if (a === '--snapshot') out.snapshot = argv[++i];
    else if (a === '--fetch-fonts') out.fetchFonts = true;
    else if (a === '--code') out.code = argv[++i];
    else if (a === '--shared') out.shared = argv[++i];
    else if (a === '--resources') out.resources = argv[++i];
    else out.target = a;
  }
  return out;
}

function javaVersion(home) {
  const bin = path.join(home, 'bin', process.platform === 'win32' ? 'java.exe' : 'java');
  if (!fs.existsSync(bin)) return 0;
  const run = spawnSync(bin, ['-version'], { encoding: 'utf8' });
  const m = /version "(\d+)(?:\.(\d+))?/.exec(`${run.stderr}${run.stdout}`);
  if (!m) return 0;
  return m[1] === '1' ? Number(m[2]) : Number(m[1]);
}

/** A JDK 17 or later: JAVA_HOME, the macOS java_home tool, Android Studio's own; null when none. */
export function findJdk() {
  const candidates = [process.env.JAVA_HOME];
  if (process.platform === 'darwin') {
    const run = spawnSync('/usr/libexec/java_home', ['-v', '17+'], { encoding: 'utf8' });
    if (run.status === 0) candidates.push(run.stdout.trim());
    candidates.push('/Applications/Android Studio.app/Contents/jbr/Contents/Home');
    for (const app of fs.existsSync('/Applications') ? fs.readdirSync('/Applications') : []) {
      if (/^Android Studio.*\.app$/.test(app)) candidates.push(path.join('/Applications', app, 'Contents/jbr/Contents/Home'));
    }
  } else if (process.platform === 'win32') {
    candidates.push(path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Android', 'Android Studio', 'jbr'));
  } else {
    candidates.push(path.join(os.homedir(), 'android-studio', 'jbr'), '/opt/android-studio/jbr');
  }
  return candidates.find((c) => c && javaVersion(c) >= 17) || null;
}

/** The Android SDK folder: ANDROID_HOME, ANDROID_SDK_ROOT or the usual install folder; null when none. */
export function findAndroidSdk() {
  const candidates = [
    process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT,
    path.join(os.homedir(), 'Library', 'Android', 'sdk'),
    path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Android', 'Sdk'),
    path.join(os.homedir(), 'Android', 'Sdk'),
  ];
  return candidates.find((c) => c && fs.existsSync(path.join(c, 'platforms'))) || null;
}

function gradleBin(home) {
  return path.join(home, 'bin', process.platform === 'win32' ? 'gradle.bat' : 'gradle');
}

/** A Gradle 8 install: GRADLE_HOME, PATH, the Gradle wrapper cache, or a download into the data folder. */
export function findGradle({ download = true } = {}) {
  if (process.env.GRADLE_HOME && fs.existsSync(gradleBin(process.env.GRADLE_HOME))) return gradleBin(process.env.GRADLE_HOME);
  const own = path.join(DATA_DIR, 'gradle', `gradle-${GRADLE_VERSION}`);
  if (fs.existsSync(gradleBin(own))) return gradleBin(own);
  const dists = path.join(os.homedir(), '.gradle', 'wrapper', 'dists');
  if (fs.existsSync(dists)) {
    const found = fs.readdirSync(dists).filter((d) => /^gradle-8\.\d+(\.\d+)?-(all|bin)$/.test(d))
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
    for (const d of found) {
      for (const hash of fs.readdirSync(path.join(dists, d))) {
        const home = path.join(dists, d, hash, d.replace(/-(all|bin)$/, ''));
        if (fs.existsSync(gradleBin(home))) return gradleBin(home);
      }
    }
  }
  const which = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['gradle'], { encoding: 'utf8' });
  const onPath = (which.stdout || '').split(/\r?\n/)[0].trim();
  if (onPath) {
    const v = spawnSync(onPath, ['--version'], { encoding: 'utf8', shell: process.platform === 'win32' });
    if (/Gradle 8\./.test(v.stdout || '')) return onPath;
  }
  if (!download) return null;
  const dir = path.join(DATA_DIR, 'gradle');
  fs.mkdirSync(dir, { recursive: true });
  const zip = path.join(dir, `gradle-${GRADLE_VERSION}-bin.zip`);
  const url = `https://services.gradle.org/distributions/gradle-${GRADLE_VERSION}-bin.zip`;
  for (let attempt = 0; attempt < 3 && !fs.existsSync(gradleBin(own)); attempt++) {
    const got = spawnSync('curl', ['-fsSL', '--retry', '3', '-o', zip, url], { encoding: 'utf8' });
    if (got.status !== 0) continue;
    const unzip = process.platform === 'win32'
      ? spawnSync('powershell', ['-NoProfile', '-Command', `Expand-Archive -Force '${zip}' '${dir}'`], { encoding: 'utf8' })
      : spawnSync('unzip', ['-q', '-o', zip, '-d', dir], { encoding: 'utf8' });
    fs.rmSync(zip, { force: true });
    if (unzip.status !== 0) continue;
  }
  if (!fs.existsSync(gradleBin(own))) throw new ToolchainError(`Gradle ${GRADLE_VERSION} could not be downloaded from ${url}`);
  if (process.platform !== 'win32') fs.chmodSync(gradleBin(own), 0o755);
  return gradleBin(own);
}

function writeIfChanged(file, text) {
  if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === text) return false;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return true;
}

const BUILD = `plugins {
    id("com.android.library") version "8.11.1"
    id("org.jetbrains.kotlin.android") version "2.2.10"
    id("org.jetbrains.kotlin.plugin.compose") version "2.2.10"
    id("app.cash.paparazzi") version "2.0.0-alpha02"
}

android {
    namespace = "${PACKAGE}"
    compileSdk = 36
    defaultConfig { minSdk = 24 }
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
    testImplementation("junit:junit:4.13.2")
}

// The render writes the layer boxes as a side effect: it runs every time.
tasks.withType<Test>().configureEach {
    outputs.upToDateWhen { false }
    outputs.cacheIf { false }
}
`;

const CHECK_KT = `// Written by tools/compose-check.js: the layer boxes the render measures.
package ${PACKAGE}

import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot

object DesignBoxes {
    val rects = linkedMapOf<String, FloatArray>()
}

fun Modifier.designBox(id: String): Modifier = onGloballyPositioned {
    val p = it.positionInRoot()
    DesignBoxes.rects[id] = floatArrayOf(p.x, p.y, it.size.width.toFloat(), it.size.height.toFloat())
}
`;

function renderTest({ width, height, call, out }) {
  const px = (v) => Math.max(1, Math.round(v * 2));
  return `// Written by tools/compose-check.js.
package ${PACKAGE}

import app.cash.paparazzi.DeviceConfig
import app.cash.paparazzi.Paparazzi
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import com.android.resources.Density
import com.android.resources.ScreenOrientation
import java.io.File
import org.junit.Rule
import org.junit.Test

class Render {
    @get:Rule
    val paparazzi = Paparazzi(
        deviceConfig = DeviceConfig.PIXEL_5.copy(
            screenWidth = ${px(width)},
            screenHeight = ${px(height)},
            xdpi = 320,
            ydpi = 320,
            density = Density.XHIGH,
            orientation = ScreenOrientation.${width > height ? 'LANDSCAPE' : 'PORTRAIT'},
            softButtons = false,
        ),
        theme = "android:Theme.Material.Light.NoActionBar.Fullscreen",
        maxPercentDifference = 100.0,
        useDeviceResolution = true,
    )

    @Test
    fun render() {
        DesignBoxes.rects.clear()
        paparazzi.snapshot("design") {
            Box(Modifier.fillMaxSize().background(Color.White), contentAlignment = Alignment.TopStart) {
                ${call}
            }
        }
        val json = DesignBoxes.rects.entries.joinToString(",", "{", "}") { (id, r) ->
            "\\"" + id.replace("\\\\", "\\\\\\\\").replace("\\"", "\\\\\\"") + "\\":[" + r.joinToString(",") { (it / 2f).toString() } + "]"
        }
        File(${JSON.stringify(path.join(out, 'boxes.json'))}).writeText(json)
    }
}
`;
}

/** The scratch Android library; [sdk] is the Android SDK folder. */
export function harness(sdk, dir = HARNESS_DIR) {
  writeIfChanged(path.join(dir, 'settings.gradle.kts'), `pluginManagement { repositories { google(); mavenCentral(); gradlePluginPortal() } }
dependencyResolutionManagement { repositories { google(); mavenCentral() } }
rootProject.name = "compose-check"
`);
  writeIfChanged(path.join(dir, 'build.gradle.kts'), BUILD);
  writeIfChanged(path.join(dir, 'gradle.properties'), 'android.useAndroidX=true\norg.gradle.jvmargs=-Xmx3g\norg.gradle.caching=true\nkotlin.code.style=official\n');
  writeIfChanged(path.join(dir, 'local.properties'), `sdk.dir=${sdk.replace(/\\/g, '\\\\').replace(/:/g, '\\:')}\n`);
  writeIfChanged(path.join(dir, 'src', 'main', 'java', PACKAGE, 'Check.kt'), CHECK_KT);
  return dir;
}

/** Kotlin compiler and resource errors and warnings in Gradle's [output]: [{ severity, file, line, message }]. */
export function compilerMessages(output) {
  const out = [];
  const re = /^([ew]): (?:file:\/\/)?(.+?\.kt):(\d+):(\d+) (.+)$/gm;
  let m;
  while ((m = re.exec(output))) {
    out.push({ severity: m[1] === 'e' ? 'error' : 'warning', file: path.basename(m[2]), line: Number(m[3]), message: m[5].trim() });
  }
  // Resource and manifest errors from aapt.
  for (const a of output.matchAll(/^ERROR: (.+)$/gm)) out.push({ severity: 'error', file: null, line: null, message: a[1].trim() });
  for (const a of output.matchAll(/AAPT: error: (.+)$/gm)) out.push({ severity: 'error', file: null, line: null, message: a[1].trim() });
  return out;
}

/** The failure message of the render test from Gradle's test report, or null. */
function testFailure(dir) {
  const results = path.join(dir, 'build', 'test-results');
  if (!fs.existsSync(results)) return null;
  for (const file of fs.readdirSync(results, { recursive: true })) {
    if (!String(file).endsWith('.xml')) continue;
    const xml = fs.readFileSync(path.join(results, file), 'utf8');
    const m = /<failure message="([^"]*)"[^>]*>([\s\S]*?)<\/failure>/.exec(xml);
    if (m) {
      const decode = (s) => s.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#10;/g, '\n').replace(/&amp;/g, '&');
      const where = /\(Screen\.kt:(\d+)\)/.exec(m[2]);
      return `${decode(m[1]).split('\n')[0]}${where ? ` (Screen.kt line ${where[1]})` : ''}`;
    }
  }
  return null;
}

/** Runs Gradle in [dir] with [jdk]: { status, output }. */
export function gradle(bin, dir, jdk, tasks) {
  const run = spawnSync(bin, ['--console=plain', '-p', dir, ...tasks], {
    cwd: dir, encoding: 'utf8', timeout: RUN_TIMEOUT, maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, JAVA_HOME: jdk }, shell: process.platform === 'win32',
  });
  return { status: run.status, output: `${run.stdout || ''}\n${run.stderr || ''}`, timedOut: run.error && run.error.code === 'ETIMEDOUT' };
}

/** Copies the faces each family uses into res/font under the names the code gives them: { bundled, missing }. */
function bundleFonts(fontDir, used, found) {
  fs.rmSync(fontDir, { recursive: true, force: true });
  fs.mkdirSync(fontDir, { recursive: true });
  const bundled = new Set();
  const missing = [];
  for (const [family, weights] of Object.entries(used)) {
    const files = (found[family] || []).map((file) => ({ file, ...faceOf(family, file) }));
    for (const w of weights) {
      const [weight, italic] = w.split(' ');
      const exact = files.find((f) => (f.weight === weight || f.weight === '100 900') && f.italic === Boolean(italic));
      const near = exact || files.sort((a, b) => Math.abs(Number(a.weight.split(' ')[0]) - weight) - Math.abs(Number(b.weight.split(' ')[0]) - weight))[0];
      const name = fontResource(family, w);
      if (near) {
        fs.copyFileSync(near.file, path.join(fontDir, `${name}${path.extname(near.file).toLowerCase()}`));
        if (exact) bundled.add(family);
      } else {
        missing.push(family);
      }
    }
  }
  return { bundled, missing: [...new Set(missing)] };
}

/** A project's Kotlin source moved into the harness package: its R and its own package's names resolve there. */
function toHarness(code, shared = '') {
  const own = (/^\s*package\s+([\w.]+)/m.exec(code) || [])[1];
  const declared = new Set([...shared.matchAll(/^(?:(?:internal|public)\s+)?(?:object|class|val|fun)\s+(?:[\w.]+\.)?(\w+)/gm)].map((m) => m[1]));
  let out = code.replace(/^\s*package\s+[\w.]+[^\n]*/m, `package ${PACKAGE}`);
  if (!/^\s*package\s/m.test(out)) out = `package ${PACKAGE}\n\n${out}`;
  out = out.replace(/^import\s+[\w.]+\.R(\s*$|\.[^\n]*)\n?/gm, '');
  out = out.replace(/^import\s+[\w.]+\.(\w+)\s*\n/gm, (line, name) => (declared.has(name) ? '' : line));
  if (own) out = out.replace(new RegExp(`^import\\s+${own.replace(/\./g, '\\.')}\\.\\w+\\s*\n`, 'gm'), '');
  return out;
}

async function main() {
  const opts = args(process.argv.slice(2));
  const jdk = findJdk();
  if (!jdk) throw new ToolchainError('No JDK 17 or later was found: install one (or Android Studio) or set JAVA_HOME');
  const sdk = findAndroidSdk();
  if (!sdk) throw new ToolchainError('The Android SDK was not found: install Android Studio or set ANDROID_HOME');
  const bin = findGradle();
  const design = await loadDesign(opts);
  const tree = design.tree;
  const out = path.resolve(opts.out || path.join(DATA_DIR, 'compose-check-out', tree.id.replace(/[^0-9A-Za-z]+/g, '_')));
  fs.mkdirSync(out, { recursive: true });
  const dir = harness(sdk);
  const main = path.join(dir, 'src', 'main');
  const src = path.join(main, 'java', PACKAGE);

  let code;
  let plainCode;
  let shared = null;
  let functionName;
  let generated = null;
  const resources = {};
  let fontsUsed = {};
  if (opts.code) {
    shared = opts.shared ? toHarness(fs.readFileSync(opts.shared, 'utf8')) : null;
    code = toHarness(fs.readFileSync(opts.code, 'utf8'), shared || '');
    plainCode = code;
    functionName = (/@Composable\s+(?:@\w+\s+)*fun\s+(\w+)\s*\(\s*(?:modifier\s*:\s*Modifier\s*=\s*Modifier\s*,?\s*)?\)/.exec(code) || [])[1];
    if (!functionName) throw new Error(`${opts.code} has no @Composable function without arguments (other than modifier)`);
    const mapping = opts.resources ? JSON.parse(fs.readFileSync(opts.resources, 'utf8')) : {};
    for (const [res, file] of Object.entries(mapping)) resources[res] = fs.readFileSync(file);
  } else {
    const bytes = (b64) => Buffer.from(b64, 'base64');
    const assets = {
      image: (hash) => (design.images[hash] ? `image:${hash}` : null),
      imageExt: (hash) => (design.images[hash] ? imageExt(bytes(design.images[hash])) : 'png'),
      render: (r) => `render:${r.base64}`,
    };
    const resolve = (source) => (source.startsWith('image:') ? bytes(design.images[source.slice(6)]) : bytes(source.slice(7)));
    generated = toCompose(tree, assets, { tags: true, packageName: PACKAGE });
    const plain = toCompose(tree, assets, { packageName: PACKAGE });
    code = generated.code;
    plainCode = plain.code;
    shared = generated.shared;
    functionName = generated.functionName;
    fontsUsed = generated.fonts;
    for (const [res, file] of Object.entries(generated.resources)) resources[res] = file.content !== undefined ? Buffer.from(file.content) : resolve(file.source);
  }

  // Resources: drawables and fonts.
  const res = path.join(main, 'res');
  for (const d of fs.existsSync(res) ? fs.readdirSync(res) : []) {
    if (d.startsWith('drawable')) fs.rmSync(path.join(res, d), { recursive: true, force: true });
  }
  for (const [file, data] of Object.entries(resources)) {
    fs.mkdirSync(path.join(res, path.dirname(file)), { recursive: true });
    fs.writeFileSync(path.join(res, file), data);
  }
  const used = [...families(tree)];
  const found = await resolveFonts(used, opts.fonts, { fetch: Boolean(opts.fetchFonts), older: olderReleases(tree) });
  let fonts;
  let fontsAdded = [];
  if (opts.code) {
    // Faces the code names (R.font.x) that the project did not give are
    // filled in from the fonts found, under the names the generator uses.
    const given = new Set(Object.keys(resources).filter((f) => f.startsWith('font/')).map((f) => path.basename(f).replace(/\.[^.]+$/, '')));
    const refs = new Set([...`${code}\n${shared || ''}`.matchAll(/R\.font\.(\w+)/g)].map((m) => m[1]));
    const wanted = {};
    for (const [family, weights] of Object.entries(toCompose(tree, { image: () => null, imageExt: () => 'png', render: () => null }).fonts)) {
      const lacking = weights.filter((w) => refs.has(fontResource(family, w)) && !given.has(fontResource(family, w)));
      if (lacking.length) wanted[family] = lacking;
    }
    fonts = bundleFonts(path.join(res, 'font'), wanted, found);
    fontsAdded = Object.entries(wanted).flatMap(([family, ws]) => ws.map((w) => fontResource(family, w)))
      .filter((n) => fs.readdirSync(path.join(res, 'font')).some((f) => f.startsWith(`${n}.`)));
    for (const b of Object.keys(found)) fonts.bundled.add(b);
    for (const [file, data] of Object.entries(resources)) if (file.startsWith('font/')) fs.writeFileSync(path.join(res, file), data);
  } else {
    fonts = bundleFonts(path.join(res, 'font'), fontsUsed, found);
  }
  if (fonts.missing.length) {
    throw new Error(`No font files were found for ${fonts.missing.join(', ')}: pass --fonts <dir> or --fetch-fonts`);
  }

  fs.writeFileSync(path.join(src, 'Screen.kt'), code);
  if (shared) fs.writeFileSync(path.join(src, 'DesignSystem.kt'), shared);
  else fs.rmSync(path.join(src, 'DesignSystem.kt'), { force: true });
  fs.writeFileSync(path.join(out, 'Screen.kt'), plainCode);
  if (shared) fs.writeFileSync(path.join(out, 'DesignSystem.kt'), shared);
  const test = path.join(dir, 'src', 'test', 'java', PACKAGE, 'Render.kt');
  writeIfChanged(test, renderTest({ width: tree.width, height: tree.height, call: `${functionName}()`, out }));
  for (const stale of ['boxes.json', 'report.json', 'rendered.png', 'diff.png']) fs.rmSync(path.join(out, stale), { force: true });
  const snapshots = path.join(dir, 'src', 'test', 'snapshots');
  fs.rmSync(snapshots, { recursive: true, force: true });

  const run = gradle(bin, dir, jdk, ['recordPaparazziDebug', '--tests', `${PACKAGE}.Render`]);
  const messages = compilerMessages(run.output);
  const image = fs.existsSync(snapshots)
    ? fs.readdirSync(snapshots, { recursive: true }).find((f) => String(f).endsWith('.png')) : null;
  if (!image) {
    const errors = messages.filter((m) => m.severity === 'error');
    const failure = testFailure(dir);
    const listed = errors.length ? `Compiler errors:\n${errors.map((e) => `- ${e.file || ''}${e.line ? ` line ${e.line}` : ''}: ${e.message}`).join('\n')}\n\n` : '';
    throw new Error(`Gradle did not render the design${run.timedOut ? ' (timed out)' : ''}:\n${listed}${failure ? `Render failed: ${failure}\n\n` : ''}${errors.length || failure ? '' : run.output.slice(-6000)}`);
  }
  fs.copyFileSync(path.join(snapshots, image), path.join(out, 'rendered.png'));
  const rects = {};
  if (fs.existsSync(path.join(out, 'boxes.json'))) {
    for (const [id, [x, y, w, h]] of Object.entries(JSON.parse(fs.readFileSync(path.join(out, 'boxes.json'), 'utf8')))) {
      rects[id] = { x, y, width: w, height: h };
    }
  }
  // The design's status bar and home indicator are the phone's: left out of both comparisons.
  const chrome = isPhoneScreen(tree) ? systemUi(tree) : [];
  const chromeIds = new Set(chrome.map((c) => c.id));
  const byId = new Map();
  (function index(n) { byId.set(n.id, n); (n.children || []).forEach(index); })(tree);
  // Layers that held them end at the phone's bars instead: their own boxes are not compared.
  const holder = (n) => n !== tree && [...chromeIds].some((id) => holds(n, id));
  const boxes = expectedBoxes(tree, { skip: (n) => chromeIds.has(n.id) }).filter((b) => !holder(byId.get(b.id)));
  const cmp = generated ? compareBoxes(boxes, rects, fonts.bundled, tree)
    : { mismatches: [], roundingMismatches: [], fontMismatches: [], missing: [], unbundled: [] };
  const rendered = fs.readFileSync(path.join(out, 'rendered.png'));
  fs.writeFileSync(path.join(out, 'design.png'), design.render);
  const pixels = pixelDiff(design.render, rendered, chrome.map((c) => ({ x: c.box[0] * 2, y: c.box[1] * 2, width: c.box[2] * 2, height: c.box[3] * 2 })));
  fs.writeFileSync(path.join(out, 'diff.png'), pixels.image);
  const report = {
    node: { id: tree.id, name: tree.name, width: tree.width, height: tree.height },
    compiler: {
      errors: messages.filter((m) => m.severity === 'error' && m.file !== 'Render.kt'),
      warnings: messages.filter((m) => m.severity === 'warning' && m.file !== 'Render.kt'),
    },
    checkedBoxes: generated ? boxes.length : 0,
    geometryMismatches: cmp.mismatches,
    textRoundingMismatches: cmp.roundingMismatches,
    mismatchesFromUnbundledFonts: cmp.fontMismatches,
    missingElements: cmp.missing,
    fontsNotBundled: [...new Set([...cmp.unbundled, ...used.filter((f) => !found[f])])],
    fonts: found,
    ...(fontsAdded.length ? { fontsNotInProject: fontsAdded } : {}),
    ...(generated ? {} : { geometry: 'not measured: the given code has no layer ids' }),
    generatorWarnings: generated ? generated.warnings : [],
    systemUiLeftOut: chrome.map((c) => `${c.id} "${c.name}" (${c.kind})`),
    rasterized: generated ? generated.rasterized : [],
    pixels: { ...pixels.sizes, differingPixels: pixels.differingPixels, differingPercent: pixels.differingPercent },
    files: {
      out, code: path.join(out, 'Screen.kt'), design: path.join(out, 'design.png'),
      rendered: path.join(out, 'rendered.png'), diff: path.join(out, 'diff.png'), harness: dir,
    },
  };
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    process.stderr.write(`${e instanceof ToolchainError ? e.message : e.stack || e}\n`);
    process.exit(e instanceof ToolchainError ? NO_TOOLCHAIN : 1);
  });
}
