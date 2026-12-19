// What the project the agent works in expects: the code framework, for
// Flutter the asset folders it declares, for SwiftUI its asset catalog, for
// Compose its app module, and for React its Tailwind version and public
// folder.
import fs from 'node:fs';
import path from 'node:path';

export const FRAMEWORKS = ['react', 'html', 'flutter', 'swiftui', 'compose'];
const DEFAULT_ASSETS = 'assets/figma';
const DEFAULT_CATALOG = 'Assets.xcassets';
// Folders never holding a project's own asset catalog.
const SKIPPED_DIRS = new Set(['node_modules', '.build', '.git', 'Pods', 'DerivedData', 'build', 'Carthage']);
const CATALOG_DEPTH = 3;

const XCODE = /\.(xcodeproj|xcworkspace)$/;

function list(dir) {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
}

/**
 * Whether [cwd] holds a Swift app: a Swift package, an Xcode project or
 * workspace, an XcodeGen project.yml or a Tuist Project.swift, at the top or
 * one folder down (ios/App.xcodeproj) when no other app's manifest is at the top.
 */
function isSwiftProject(cwd) {
  const top = list(cwd);
  const swift = (names) => names.some((f) => XCODE.test(f) || f === 'Package.swift' || f === 'Project.swift' || f === 'Tuist') ||
    (names.includes('project.yml') && /^\s*targets:/m.test(read(path.join(cwd, 'project.yml'))));
  if (swift(top)) return true;
  // React Native, Ionic and Flutter apps keep an ios/ folder of their own.
  if (top.includes('package.json') || top.includes('pubspec.yaml')) return false;
  return top.filter((f) => !f.startsWith('.') && !SKIPPED_DIRS.has(f)).some((f) => list(path.join(cwd, f)).some((g) => XCODE.test(g)));
}

function read(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

/** Whether [cwd] is a Swift package without an app project: its resources load from Bundle.module. */
export function isSwiftPackage(cwd = process.cwd()) {
  const top = list(cwd);
  return top.includes('Package.swift') && !top.some((f) => XCODE.test(f));
}

const GRADLE_FILES = ['build.gradle.kts', 'build.gradle'];
// A module that builds with Compose: the build feature, the Compose compiler
// plugin or a Compose dependency (version catalog aliases included).
const COMPOSE_BUILD = /\bcompose\s*(=\s*)?true\b|plugin\.compose"\)?(?![^\n]*apply\s+false)|plugins\.(kotlin\.)?compose\b(?![^\n]*apply\s+false)|androidx[.-]compose|compose[.-]bom/;
const ANDROID_MODULE = /com\.android\.(application|library)["')]?(?![^\n]*apply\s+false)|plugins\.android\.(application|library)\b(?![^\n]*apply\s+false)/;

/**
 * The Compose module of [cwd]: [cwd] itself or a folder in it whose Gradle
 * build applies the Android plugin and Compose, an app module first:
 * { dir, namespace, res } with dir relative to [cwd] ('' for [cwd]), or
 * null. Flutter and React Native apps keep an android/ folder of their own,
 * so a top-level pubspec.yaml or package.json means no Compose module.
 */
export function composeModule(cwd = process.cwd()) {
  const top = list(cwd);
  if (top.includes('pubspec.yaml') || top.includes('package.json')) return null;
  const dirs = ['', ...top.filter((f) => !f.startsWith('.') && !SKIPPED_DIRS.has(f) && f !== 'gradle')];
  const found = [];
  for (const dir of dirs) {
    const file = GRADLE_FILES.map((f) => path.join(cwd, dir, f)).find((f) => fs.existsSync(f));
    if (!file) continue;
    const text = read(file);
    if (!ANDROID_MODULE.test(text) || !COMPOSE_BUILD.test(text)) continue;
    const namespace = (/\bnamespace\s*=?\s*["']([\w.]+)["']/.exec(text) || [])[1] || null;
    found.push({ dir, namespace, res: path.posix.join(dir, 'src/main/res'), app: /application/.test((ANDROID_MODULE.exec(text) || [''])[0]) });
  }
  found.sort((a, b) => Number(b.app) - Number(a.app) || (a.dir === 'app' ? -1 : b.dir === 'app' ? 1 : 0) || a.dir.localeCompare(b.dir));
  if (!found.length) return null;
  const { app, ...module } = found[0];
  return module;
}

/** Resource names (drawable, mipmap) the Compose module already has, as a set. */
export function composeResources(cwd = process.cwd()) {
  const module = composeModule(cwd);
  const out = new Set();
  if (!module) return out;
  const res = path.join(cwd, module.res);
  for (const dir of list(res)) {
    if (!/^(drawable|mipmap)/.test(dir)) continue;
    for (const f of list(path.join(res, dir))) out.add(f.replace(/\.[^.]+$/, '').replace(/\.9$/, ''));
  }
  return out;
}

/** The project's DesignSystem.kt, relative to [cwd], or null: the shallowest one outside test folders. */
export function composeDesignSystemFile(cwd = process.cwd()) {
  const found = [];
  const walk = (dir, depth) => {
    for (const e of (() => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } })()) {
      const full = path.join(dir, e.name);
      if (e.isFile() && e.name === 'DesignSystem.kt') found.push({ rel: path.relative(cwd, full), depth });
      else if (e.isDirectory() && !SKIPPED_DIRS.has(e.name) && !e.name.startsWith('.') && depth < 9) walk(full, depth + 1);
    }
  };
  walk(cwd, 1);
  const aside = (f) => /[\\/](test|androidTest)[\\/]/.test(f.rel);
  found.sort((a, b) => aside(a) - aside(b) || a.depth - b.depth || a.rel.localeCompare(b.rel));
  return found.length ? found[0].rel : null;
}

/** The frameworks [said] names, in the order they are tested. */
function namedFrameworks(said) {
  const out = [];
  if (/flutter|dart/.test(said)) out.push('flutter');
  if (/react.?native|expo|ionic|capacitor|cordova/.test(said)) out.push('react');
  if (/swiftui|\bswift\b|\bios\b|xcode|uikit|objective-?c/.test(said)) out.push('swiftui');
  if (/compose|kotlin|android|\bkmp\b/.test(said)) out.push('compose');
  if (/\bhtml\b/.test(said) && !/react|next|vue|svelte|angular|jsx|tsx/.test(said)) out.push('html');
  if (/react|next|vue|svelte|angular|tailwind|javascript|typescript/.test(said)) out.push('react');
  return [...new Set(out)];
}

/** The framework of the project in [cwd] by its files, or null. */
function projectFramework(cwd) {
  if (fs.existsSync(path.join(cwd, 'pubspec.yaml'))) return 'flutter';
  if (isSwiftProject(cwd)) return 'swiftui';
  if (composeModule(cwd)) return 'compose';
  if (fs.existsSync(path.join(cwd, 'package.json'))) return 'react';
  // A static site: an index.html without a package.json.
  return fs.existsSync(path.join(cwd, 'index.html')) ? 'html' : null;
}

/**
 * 'flutter', 'swiftui', 'compose', 'html' or 'react': the explicit
 * [framework], then the client's frameworks and languages (the project
 * decides between several), then FIGMA_LOCAL_MCP_FRAMEWORK, then the
 * project's files (a pubspec.yaml, a Swift package or Xcode project, an
 * Android module built with Compose, a static site's index.html without a
 * package.json); React otherwise.
 */
export function detectFramework({ framework, clientFrameworks, clientLanguages } = {}, cwd = process.cwd()) {
  if (FRAMEWORKS.includes(framework)) return framework;
  const said = `${clientFrameworks || ''} ${clientLanguages || ''}`.toLowerCase();
  // Cross-platform frameworks name iOS too: they decide.
  if (/flutter|dart/.test(said)) return 'flutter';
  if (/react.?native|expo|ionic|capacitor|cordova/.test(said)) return 'react';
  if (/compose|jetpack/.test(said)) return 'compose';
  const named = namedFrameworks(said);
  const own = projectFramework(cwd);
  if (named.length === 1) return named[0];
  if (named.length > 1) return named.includes(own) ? own : named[0];
  const env = String(process.env.FIGMA_LOCAL_MCP_FRAMEWORK || '').toLowerCase();
  if (FRAMEWORKS.includes(env)) return env;
  return own || 'react';
}

/** Whether the project's pubspec.yaml depends on flutter_screenutil. */
export function usesScreenUtil(cwd = process.cwd()) {
  try {
    return /^\s+flutter_screenutil:/m.test(fs.readFileSync(path.join(cwd, 'pubspec.yaml'), 'utf8'));
  } catch {
    return false;
  }
}

/**
 * Folders for SVGs and images: those the project's pubspec.yaml declares
 * under flutter: assets: (assets/svg, assets/png, assets/images, ...), else
 * assets/figma.
 */
export function flutterAssetDirs(cwd = process.cwd()) {
  let text;
  try {
    text = fs.readFileSync(path.join(cwd, 'pubspec.yaml'), 'utf8');
  } catch {
    return { svg: DEFAULT_ASSETS, image: DEFAULT_ASSETS };
  }
  const dirs = [...text.matchAll(/^\s*-\s*(assets\/[^\s#'"]*)\s*$/gm)]
    .map((m) => m[1].replace(/\/$/, ''))
    .filter((d) => !/\.[a-z0-9]+$/i.test(d));
  const last = (d) => d.split('/').pop();
  const pick = (exact, loose) => dirs.find((d) => exact.test(last(d))) || dirs.find((d) => loose.test(last(d)));
  return {
    svg: pick(/^(svgs?|icons?|vectors?)$/i, /svg|icon/i) || DEFAULT_ASSETS,
    image: pick(/^(pngs?|images?|imgs?|pictures?|photos?)$/i, /png|image|img/i) || DEFAULT_ASSETS,
  };
}

/**
 * The project's asset catalog, relative to [cwd]: the shallowest
 * *.xcassets folder (an Assets.xcassets first), else Assets.xcassets.
 */
export function assetCatalog(cwd = process.cwd()) {
  const found = [];
  const walk = (dir, depth) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (!e.isDirectory() || SKIPPED_DIRS.has(e.name)) continue;
      const full = path.join(dir, e.name);
      if (e.name.endsWith('.xcassets')) found.push({ rel: path.relative(cwd, full), depth });
      else if (depth < CATALOG_DEPTH) walk(full, depth + 1);
    }
  };
  walk(cwd, 1);
  // The app's own catalog: not a preview, widget, extension or test target's.
  const aside = (f) => /preview|widget|extension|intent|tests?\b|watch|clip/i.test(f.rel);
  const named = (f) => path.basename(f.rel) === DEFAULT_CATALOG;
  found.sort((a, b) => aside(a) - aside(b) || a.depth - b.depth || named(b) - named(a) || a.rel.localeCompare(b.rel));
  return found.length ? found[0].rel.split(path.sep).join('/') : DEFAULT_CATALOG;
}

/**
 * The project's DesignSystem.swift, relative to [cwd], or null: the
 * shallowest one outside preview, widget and test targets.
 */
export function designSystemFile(cwd = process.cwd()) {
  const found = [];
  const walk = (dir, depth) => {
    for (const e of (() => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } })()) {
      const full = path.join(dir, e.name);
      if (e.isFile() && e.name === 'DesignSystem.swift') found.push({ rel: path.relative(cwd, full), depth });
      else if (e.isDirectory() && !SKIPPED_DIRS.has(e.name) && !e.name.startsWith('.') && !e.name.endsWith('.xcassets') && depth < 5) walk(full, depth + 1);
    }
  };
  walk(cwd, 1);
  const aside = (f) => /preview|widget|extension|tests?\b/i.test(f.rel);
  found.sort((a, b) => aside(a) - aside(b) || a.depth - b.depth || a.rel.localeCompare(b.rel));
  return found.length ? found[0].rel : null;
}

function packageJson(cwd) {
  try {
    return JSON.parse(fs.readFileSync(path.join(cwd, 'package.json'), 'utf8'));
  } catch {
    return null;
  }
}

function dependencies(pkg) {
  return { ...(pkg && pkg.dependencies), ...(pkg && pkg.devDependencies), ...(pkg && pkg.peerDependencies) };
}

/**
 * The Tailwind major version the project's package.json uses (3 or 4), or
 * null: Tailwind 4 ships its PostCSS and Vite plugins as @tailwindcss/*.
 */
export function tailwindVersion(cwd = process.cwd()) {
  const deps = dependencies(packageJson(cwd));
  if (deps['@tailwindcss/postcss'] || deps['@tailwindcss/vite'] || deps['@tailwindcss/cli']) return 4;
  const m = /(\d+)/.exec(String(deps.tailwindcss || ''));
  return m ? Number(m[1]) : null;
}

/**
 * The folder React code loads assets from by URL: SvelteKit serves
 * static/, other web frameworks public/.
 */
export function reactAssetDir(cwd = process.cwd()) {
  const deps = dependencies(packageJson(cwd));
  const base = deps['@sveltejs/kit'] || fs.existsSync(path.join(cwd, 'static')) && !fs.existsSync(path.join(cwd, 'public'))
    ? 'static' : 'public';
  return `${base}/figma`;
}
