// Merging a screen's DesignSystem.kt into the one a project already has:
// the project's text is kept as it is, and only what it lacks is added.

// Objects of design values, one `val` member each.
const VALUE_OBJECTS = ['DesignTokens', 'DesignFonts', 'AppTextStyles'];

/** The end of the bracketed block opening at [open] (the index after its bracket). */
function closeOf(text, open) {
  let depth = 1;
  let i = open;
  for (; i < text.length && depth; i++) {
    const c = text[i];
    if (c === '"') {
      for (i++; i < text.length && text[i] !== '"'; i++) if (text[i] === '\\') i++;
    } else if (c === '{' || c === '(') depth++;
    else if (c === '}' || c === ')') depth--;
  }
  return i - 1;
}

/** The body of the object [name] in [text]: { start, end } (the body between the braces), or null. */
function objectBody(text, name) {
  const m = new RegExp(`(?:^|\\n)\\s*(?:(?:internal|public|private)\\s+)?object\\s+${name}\\b[^{]*\\{`).exec(text);
  if (!m) return null;
  const start = m.index + m[0].length;
  return { start, end: closeOf(text, start) };
}

/** The `val` members of the object [name] in [text]: Map name -> { code, value }. */
function members(text, name) {
  const out = new Map();
  const body = objectBody(text, name);
  if (!body) return out;
  const inner = text.slice(body.start, body.end);
  const re = /(^|\n)[ \t]*(?:(?:internal|public|private)\s+)?val\s+(\w+)(?:\s*:\s*[\w.<>]+)?\s*=\s*/g;
  let m;
  while ((m = re.exec(inner))) {
    let i = m.index + m[0].length;
    // The value runs to the end of its line, past any brackets it opens.
    let depth = 0;
    for (; i < inner.length; i++) {
      const c = inner[i];
      if (c === '(' || c === '{') depth++;
      else if (c === ')' || c === '}') depth--;
      else if (c === '\n' && depth <= 0) break;
    }
    const code = inner.slice(m.index + m[1].length, i).replace(/^\s+/, '');
    const value = code.replace(/^[^=]*=\s*/, '').replace(/\s*\/\/[^\n]*$/, '').replace(/\s+/g, ' ').trim();
    out.set(m[2], { code: `    ${code.trim()}`, value });
    re.lastIndex = i;
  }
  return out;
}

/** Top-level blocks of a generated DesignSystem.kt (after its package and imports), with their doc comments. */
function blocks(text) {
  const body = text.replace(/^(package [^\n]*\n|import [^\n]*\n|\s)+/, '');
  return body.split(/\n\n(?=\/\*\*|object |val |fun |class )/).map((b) => b.trim()).filter(Boolean);
}

/** What a block declares: an object name, a `val` name, or a function name (extensions as Type.name). */
function declared(block) {
  const code = block.replace(/\/\*\*[\s\S]*?\*\/\s*/, '');
  const m = /^(?:object|class)\s+(\w+)|^val\s+(\w+)|^fun\s+(?:([\w.]+)\.)?(\w+)/.exec(code);
  if (!m) return code.split('\n')[0];
  return m[1] || m[2] || (m[3] ? `${m[3]}.${m[4]}` : m[4]);
}

function has(existing, name) {
  const [receiver, fn] = name.includes('.') ? name.split('.') : [null, name];
  if (receiver) return new RegExp(`\\bfun\\s+${receiver}\\.${fn}\\s*\\(`).test(existing);
  return new RegExp(`\\b(object|class|val|var|fun)\\s+${fn}\\b`).test(existing);
}

/**
 * [existing] (the project's DesignSystem.kt) with what [generated] (a
 * screen's) declares and it lacks: { text, added, conflicts, patch }.
 * Tokens, fonts and text styles go into the project's objects; helpers it
 * lacks are appended, with the imports they need. A value the project sets
 * differently is left as it is and listed in conflicts.
 */
export function mergeDesignSystem(existing, generated) {
  let text = existing.endsWith('\n') ? existing : `${existing}\n`;
  const added = [];
  const conflicts = [];
  const patch = [];
  for (const block of blocks(generated)) {
    const name = declared(block);
    if (VALUE_OBJECTS.includes(name)) {
      const ours = members(block, name);
      if (!objectBody(text, name)) {
        text = `${text}\n${block}\n`;
        added.push(...[...ours.keys()].map((k) => `${name}.${k}`));
        patch.push(block);
        continue;
      }
      const theirs = members(text, name);
      const missing = [];
      for (const [key, m] of ours) {
        if (!theirs.has(key)) {
          missing.push(m.code);
          added.push(`${name}.${key}`);
        } else if (theirs.get(key).value !== m.value) {
          conflicts.push(`${name}.${key} is ${theirs.get(key).value} in the project and ${m.value} in this screen`);
        }
      }
      if (missing.length) {
        const body = objectBody(text, name);
        text = `${text.slice(0, body.end).replace(/\s*$/, '\n')}${missing.join('\n')}\n${text.slice(body.end)}`;
        patch.push(`// Add to object ${name}:\n${missing.join('\n')}`);
      }
    } else if (!has(text, name)) {
      text = `${text}\n${block}\n`;
      added.push(name);
      patch.push(block);
    }
  }
  if (added.length) {
    // The imports the additions need, after the project's own.
    const own = new Set([...text.matchAll(/^import\s+([\w.]+)/gm)].map((m) => m[1]));
    const needed = [...generated.matchAll(/^import\s+([\w.]+)/gm)].map((m) => m[1]).filter((i) => !own.has(i));
    if (needed.length) {
      const lines = needed.map((i) => `import ${i}`).join('\n');
      const last = [...text.matchAll(/^import [^\n]*\n/gm)].pop();
      text = last ? `${text.slice(0, last.index + last[0].length)}${lines}\n${text.slice(last.index + last[0].length)}`
        : text.replace(/^(package [^\n]*\n)?/, (p) => `${p}${p ? '\n' : ''}${lines}\n`);
      patch.unshift(lines);
    }
  }
  return { text, added, conflicts, patch: patch.join('\n\n') };
}
