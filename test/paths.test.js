import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'figma-local-paths-'));
process.env.FIGMA_LOCAL_MCP_DIR = path.join(dir, 'data');

const { checkedFile } = await import('../src/paths.js');
const { importFile } = await import('../src/store.js');
const { flutterTool } = await import('../src/tools/verify.js');

const SECRET = 'root:x:0:0:secret-line';

function write(name, content) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, content);
  return file;
}

test('importFile never quotes a file it cannot read as an export', () => {
  const files = [
    write('passwd', SECRET),
    write('secret.json', SECRET),
    write('other.json', JSON.stringify({ secret: SECRET })),
  ];
  for (const file of files) {
    assert.throws(() => importFile(file), (e) => {
      assert.equal(e.message.includes('root'), false, e.message);
      assert.match(e.message, /is not a design export/);
      return true;
    });
  }
});

test('importFile gives one error for a missing file, a folder and a file of the wrong kind', () => {
  const messages = [path.join(dir, 'missing.json'), dir, write('notes.txt', SECRET)].map((file) => {
    try {
      importFile(file);
    } catch (e) {
      return e.message.replace(file, '<file>');
    }
    return null;
  });
  assert.equal(new Set(messages).size, 1);
});

test('importFile still saves a design export', () => {
  const file = write('frame.json', JSON.stringify({ frames: [{ tree: { id: '1:2', name: 'Home', type: 'FRAME' } }] }));
  assert.match(importFile(file), /\.json$/);
});

test('checkedFile refuses other extensions and files over the limit', () => {
  const png = write('logo.png', Buffer.alloc(64));
  assert.equal(checkedFile(png, { exts: ['.png'], what: 'an image' }), png);
  assert.throws(() => checkedFile(png, { exts: ['.png'], what: 'an image', maxBytes: 10 }), /is not an image/);
  assert.throws(() => checkedFile(write('a.txt', 'x'), { exts: ['.png'], what: 'an image' }), /is not an image/);
  assert.equal(checkedFile('logo.png', { base: dir, exts: ['.png'], what: 'an image' }), png);
});

test('flutterTool runs only a path that names the flutter tool', () => {
  assert.throws(() => flutterTool('/bin/sh'), /must be the path of the flutter tool/);
  assert.throws(() => flutterTool('/tmp/flutter.sh'), /must be the path of the flutter tool/);
  assert.doesNotThrow(() => flutterTool(path.join(dir, 'bin', 'flutter')));
});
