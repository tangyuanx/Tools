import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile, truncate } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { formatOffset, inspectBytes, parseOffset, parsePattern, rowToScroll, scrollGeometry, scrollToRow } from '../src/tools/hex-core.js';

const { HexFileSession, MAX_READ, MAX_PATTERN, SEARCH_CHUNK } = createRequire(import.meta.url)('../electron/hex-file.cjs');
const fixtureRoot = fileURLToPath(new URL('../test-output/', import.meta.url));

async function fixture(t) {
  await mkdir(fixtureRoot, { recursive: true });
  const dir = await mkdtemp(path.join(fixtureRoot, 'hex-unit-'));
  const file = new HexFileSession();
  t.after(async () => {
    await file.dispose();
    await rm(dir, { recursive: true, force: true });
  });
  return { dir, file };
}

test('offsets retain exact addresses, and a bounded scroll thumb reaches the final row', () => {
  const size = 0x10000004C;
  assert.equal(parseOffset('0x100000010', size), 4294967312);
  assert.equal(parseOffset('4294967312', size), 0x100000010);
  assert.equal(formatOffset(0x100000010), '100000010');
  assert.equal(formatOffset(15), '0000000F');
  for (const text of ['-1', '0xffz', '4294967372', '9007199254740993']) assert.throws(() => parseOffset(text, size));
  const geometry = scrollGeometry(size, 16, 240);
  assert.equal(geometry.compressed, true);
  assert.equal(geometry.visible, 10);
  assert.equal(scrollToRow(rowToScroll(geometry.maxRow, geometry), geometry), geometry.maxRow);
  assert.equal(scrollToRow(0, geometry), 0);
  assert.equal(scrollToRow(240, scrollGeometry(4096, 16, 240)), 10);
});

test('Hex and ASCII input and exact unsigned data inspection', () => {
  assert.deepEqual([...parsePattern(' 7f454C 46', 'hex')], [127, 69, 76, 70]);
  assert.deepEqual([...parsePattern(' A ', 'ascii')], [32, 65, 32]);
  for (const pattern of ['A', 'XY', '', 'ABC D', 'AB'.repeat(MAX_PATTERN + 1)]) assert.throws(() => parsePattern(pattern, 'hex'));
  assert.throws(() => parsePattern('你好', 'ascii'));
  const bytes = Uint8Array.of(0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFE);
  assert.equal(inspectBytes(bytes, false).uint64, 0xFFFFFFFFFFFFFFFEn);
  assert.equal(inspectBytes(bytes, true).uint64, 0xFEFFFFFFFFFFFFFFn);
  assert.equal(inspectBytes(bytes.subarray(1, 2), false).int8, -1);
  assert.equal(inspectBytes(bytes.subarray(1, 2), false).uint16, undefined);
  assert.equal(inspectBytes(Uint8Array.of(0x3F, 0x80, 0, 0), false).float32, 1);
});

test('bounded positional reads survive EOF and truncation, and handles are replaced and closed', async t => {
  const { dir, file } = await fixture(t);
  const sample = path.join(dir, 'sample.bin');
  const empty = path.join(dir, 'empty');
  await writeFile(sample, Uint8Array.of(0, 1, 2, 3));
  await writeFile(empty, '');
  const first = await file.open(() => sample);
  assert.equal(first.size, 4);
  assert.deepEqual(await file.read(first.id, 2, 8), { size: 4, bytes: Uint8Array.of(2, 3) });
  assert.deepEqual(await file.read(first.id, 4, 1), { size: 4, bytes: new Uint8Array() });
  await assert.rejects(file.read(first.id, 1, MAX_READ + 1), /范围/);
  await assert.rejects(file.read(first.id, Number.MAX_SAFE_INTEGER + 1, 1), /范围/);
  assert.equal(await file.open(() => null), null);
  await assert.rejects(file.open(() => dir));
  await truncate(sample, 1);
  assert.deepEqual(await file.read(first.id, 2, 8), { size: 1, bytes: new Uint8Array() });
  const second = await file.open(() => empty);
  assert.equal(second.size, 0);
  assert.equal(await file.read(first.id, 0, 1), null);
  assert.deepEqual(await file.read(second.id, 0, 1), { size: 0, bytes: new Uint8Array() });
  const clearing = file.clear();
  assert.equal(await file.read(second.id, 0, 1), null);
  await clearing;
  let confirm;
  const pending = file.open(() => new Promise(resolve => { confirm = resolve; }));
  await file.dispose();
  confirm(sample);
  assert.equal(await pending, null);
  assert.equal(await file.open(() => sample), null);
});

test('forward and backward streaming match across chunk boundaries and cancel superseded work', async t => {
  const { dir, file } = await fixture(t);
  const sample = path.join(dir, 'scan.bin');
  const data = Buffer.alloc(3 * SEARCH_CHUNK);
  const pattern = Buffer.from('ABCDEF');
  const first = SEARCH_CHUNK - 2, second = 2 * SEARCH_CHUNK - 2;
  pattern.copy(data, first);
  pattern.copy(data, second);
  await writeFile(sample, data);
  const { id } = await file.open(() => sample);
  assert.equal((await file.search(id, pattern, 0, 1)).offset, first);
  assert.equal((await file.search(id, pattern, first + 1, 1)).offset, second);
  assert.equal((await file.search(id, pattern, second + SEARCH_CHUNK - 2, -1)).offset, second);
  assert.equal((await file.search(id, pattern, second - 1, -1)).offset, first);
  assert.equal((await file.search(id, pattern, first - 1, -1)).offset, null);
  const pending = file.search(id, Buffer.from('MISSING'), 0, 1);
  file.cancelSearch(id);
  assert.equal(await pending, null);
  const stale = file.search(id, Buffer.from('MISSING'), 0, 1);
  assert.equal((await file.search(id, pattern, 0, 1)).offset, first);
  assert.equal(await stale, null);
  await assert.rejects(file.search(id, Buffer.alloc(MAX_PATTERN + 1), 0, 1), /查找条件/);
});
