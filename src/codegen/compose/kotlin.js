// Kotlin source for Jetpack Compose: literals, identifiers, and an
// expression tree of composable calls with modifier chains, printed in the
// usual Kotlin style.

const HARD_KEYWORDS = new Set([
  'as', 'break', 'class', 'continue', 'do', 'else', 'false', 'for', 'fun', 'if', 'in', 'interface', 'is',
  'null', 'object', 'package', 'return', 'super', 'this', 'throw', 'true', 'try', 'typealias', 'typeof',
  'val', 'var', 'when', 'while',
]);
// Names a generated identifier must not shadow in a composable body.
const TAKEN = new Set(['modifier', 'Modifier', 'Color', 'Text', 'Box', 'Row', 'Column', 'Image', 'Spacer']);
const WIDTH = 100;

/** A Kotlin number literal, rounded to 4 decimals. */
export function kNum(v) {
  const n = Math.round(v * 10000) / 10000;
  return Object.is(n, -0) ? '0' : String(n);
}

/** A Float literal ('1f', '0.5f'). */
export function kFloat(v) {
  return `${kNum(v)}f`;
}

/** '12.dp' for a length in design pixels. */
export function dp(v) {
  return `${kNum(Math.round(v * 100) / 100)}.dp`;
}

/** '12.sp' for a text length. */
export function sp(v) {
  return `${kNum(Math.round(v * 100) / 100)}.sp`;
}

function byte(v) {
  return Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0');
}

/** 'Color(0xAARRGGBB)' for a Figma colour and extra opacity. */
export function kColor(color, opacity = 1) {
  const a = (color.a ?? 1) * opacity;
  return `Color(0x${[byte(a), byte(color.r), byte(color.g), byte(color.b)].join('').toUpperCase()})`;
}

/** A double-quoted Kotlin string literal. */
export function kString(value) {
  const body = String(value).replace(/[\\"$\n\r\t\u2028\u2029]|[\u0000-\u001f]/g, (c) => {
    switch (c) {
      case '\\': return '\\\\';
      case '"': return '\\"';
      case '$': return '\\$';
      case '\n': return '\\n';
      case '\r': return '\\r';
      case '\t': return '\\t';
      default: return `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`;
    }
  });
  return `"${body}"`;
}

function words(name) {
  return String(name).replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[^A-Za-z0-9]+/g, ' ').trim()
    .split(' ').filter(Boolean);
}

/** lowerCamelCase identifier that is valid Kotlin ('primary/900' -> 'primary900'). */
export function kIdent(name, fallback = 'value') {
  const w = words(name);
  let out = w.map((x, i) => (i ? x[0].toUpperCase() + x.slice(1) : x[0].toLowerCase() + x.slice(1))).join('');
  if (!out) out = fallback;
  if (/^[0-9]/.test(out)) out = `${fallback}${out[0].toUpperCase()}${out.slice(1)}`;
  if (HARD_KEYWORDS.has(out) || TAKEN.has(out)) out = `${out}Value`;
  return out;
}

/** UpperCamelCase type or function name. */
export function kType(name, fallback = 'Design') {
  const w = words(name);
  let out = w.map((x) => x[0].toUpperCase() + x.slice(1)).join('');
  if (!out) out = fallback;
  if (/^[0-9]/.test(out)) out = `${fallback}${out}`;
  if (TAKEN.has(out)) out = `${out}Design`;
  return out;
}

/**
 * An Android resource name: lowercase letters, digits and underscores,
 * starting with a letter ('nav-arrow Down' -> 'nav_arrow_down').
 */
export function resName(name, fallback = 'asset') {
  const out = words(name).map((x) => x.toLowerCase()).join('_').slice(0, 48).replace(/_+$/, '');
  if (!out) return fallback;
  return /^[a-z]/.test(out) ? out : `${fallback}_${out}`;
}

// Expression tree. A value is a number, boolean, null, or one of:
//   { kind: 'call', name, args: [[key|null, value]], content, scope }
//       name(args) { content }: content is a list of statements or null
//   { kind: 'chain', base, links: [{ name, args }] }   base.a(..).b(..)
//   { kind: 'lambda', params, body }                   { params -> body }
//   { kind: 'str', value }
//   { kind: 'raw', code }
//   { kind: 'stmt', code }                             a statement line
//   { kind: 'loop', open, content }                    open (ending in its brace) content }

export function call(name, args = [], { content = null } = {}) {
  const list = Array.isArray(args) ? args : Object.entries(args);
  return {
    kind: 'call', name,
    args: list.filter(([, v]) => v !== undefined && v !== null),
    content: content ? content.filter(Boolean) : null,
  };
}

/** Named arguments in order; positional ones use the key null. */
export function args(obj) {
  return Object.entries(obj);
}

export function chain(base, links = []) {
  return { kind: 'chain', base, links: links.filter(Boolean) };
}

/** A modifier chain from links ({ name, args }), or null when empty. */
export function modifier(links) {
  const list = links.filter(Boolean);
  return list.length ? chain(raw('Modifier'), list) : null;
}

/** One modifier link: name(args) with args [[key|null, value]] or positional values. */
export function link(name, ...values) {
  const list = values.length === 1 && Array.isArray(values[0]) && values[0].every((v) => Array.isArray(v))
    ? values[0] : values.map((v) => [null, v]);
  return { name, args: list.filter(([, v]) => v !== undefined && v !== null) };
}

/** A modifier link with a trailing lambda of statements: name { a; b }. */
export function block(name, statements, values = []) {
  return { name, args: values.filter(([, v]) => v !== undefined && v !== null), trailing: statements };
}

/** if (cond) { then } else { otherwise }, as content. */
export function ifElse(cond, then, otherwise) {
  return { kind: 'if', cond, then, otherwise };
}

export function lambda(params, body) {
  return { kind: 'lambda', params, body };
}

export function str(value) {
  return { kind: 'str', value };
}

export function raw(code) {
  return { kind: 'raw', code };
}

export function stmt(code) {
  return { kind: 'stmt', code };
}

/** A loop over content: [open] is its first line, ending in the opening brace. */
export function loop(open, content) {
  return { kind: 'loop', open, content: content.filter(Boolean) };
}

function pad(n) {
  return '    '.repeat(n);
}

function printArgs(list, indent) {
  return list.map(([k, v]) => (k ? `${k} = ${print(v, indent)}` : print(v, indent)));
}

function joinArgs(name, parts, indent) {
  const flat = `${name}(${parts.join(', ')})`;
  if (!parts.some((p) => p.includes('\n')) && pad(indent).length + flat.length <= WIDTH) return flat;
  return `${name}(\n${parts.map((p) => `${pad(indent + 1)}${p},`).join('\n')}\n${pad(indent)})`;
}

/** Prints [e] at [indent]. */
export function print(e, indent = 0) {
  if (e === null || e === undefined) return 'null';
  if (typeof e === 'number') return kNum(e);
  if (typeof e === 'boolean') return String(e);
  switch (e.kind) {
    case 'str': return kString(e.value);
    case 'raw': return e.code;
    case 'stmt': return e.code;
    case 'lambda': {
      const head = e.params.length ? `${e.params.join(', ')} -> ` : '';
      const body = print(e.body, indent + 1);
      const flat = `{ ${head}${body} }`;
      if (!body.includes('\n') && pad(indent).length + flat.length <= WIDTH) return flat;
      return `{ ${head}\n${pad(indent + 1)}${body}\n${pad(indent)}}`;
    }
    case 'chain': {
      const base = print(e.base, indent);
      const links = e.links.map((l) => (l.trailing
        ? `${l.args.length ? joinArgs(l.name, printArgs(l.args, indent + 2), indent + 1) : l.name} { ${l.trailing.join('; ')} }`
        : joinArgs(l.name, printArgs(l.args, indent + 2), indent + 1)));
      const flat = `${base}${links.map((l) => `.${l}`).join('')}`;
      if (!flat.includes('\n') && pad(indent).length + flat.length <= WIDTH) return flat;
      return `${base}\n${links.map((l) => `${pad(indent + 1)}.${l}`).join('\n')}`;
    }
    case 'call': {
      const parts = printArgs(e.args, indent + 1);
      const head = parts.length || !e.content ? joinArgs(e.name, parts, indent) : e.name;
      if (!e.content) return head;
      if (!e.content.length) return `${head} {}`;
      const body = e.content.map((c) => `${pad(indent + 1)}${print(c, indent + 1)}`).join('\n');
      return `${head} {\n${body}\n${pad(indent)}}`;
    }
    case 'loop':
      return `${e.open}\n${e.content.map((c) => `${pad(indent + 1)}${print(c, indent + 1)}`).join('\n')}\n${pad(indent)}}`;
    case 'if': {
      const branch = (c) => `{\n${pad(indent + 1)}${print(c, indent + 1)}\n${pad(indent)}}`;
      return `if (${e.cond}) ${branch(e.then)}${e.otherwise ? ` else ${branch(e.otherwise)}` : ''}`;
    }
    default:
      throw new Error(`Unknown Kotlin expression: ${JSON.stringify(e).slice(0, 80)}`);
  }
}
