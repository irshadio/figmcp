// Checks for file paths that tools take from the client. Every failure gives
// the same error, so an answer never tells whether a path exists, how large
// it is or what it holds.
import fs from 'node:fs';
import path from 'node:path';

/**
 * [file] resolved against [base] (or [full], when the caller resolved it),
 * when it is a regular file whose extension is one of [exts] and whose size
 * is at most [maxBytes]; otherwise throws "[file] is not [what]".
 */
export function checkedFile(file, { exts, what, base = process.cwd(), full = path.resolve(base, String(file)), maxBytes = Infinity }) {
  let ok = exts.includes(path.extname(full).toLowerCase());
  if (ok) {
    try {
      const stat = fs.statSync(full);
      ok = stat.isFile() && stat.size <= maxBytes;
    } catch {
      ok = false;
    }
  }
  if (!ok) throw new Error(`${file} is not ${what}.`);
  return full;
}

/** The JSON in [full]; a parse error names [file] but never quotes its text. */
export function readJson(full, file, what) {
  try {
    return JSON.parse(fs.readFileSync(full, 'utf8'));
  } catch {
    throw new Error(`${file} is not ${what}.`);
  }
}
