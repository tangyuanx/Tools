import assert from 'node:assert/strict';
import test from 'node:test';
import {
  decodeAscii, exceedsWholeByteLimit, flipBit, formatAscii, formatBytes, formatWhole,
  normalizeWhole, packBytes, parseByteSequence, parseWhole, unpackBytes,
} from '../src/tools/radix-core.js';

const whole = (value, bits = 0, signed = false, prefix = true) =>
  formatWhole(value, { bits, signed, prefix });
const full64 = 18446744073709551615n;
const high64 = 9223372036854775808n;

test('whole mode parses and formats 64-bit limits without rounding', () => {
  const result = whole(full64, 64);
  assert.equal(result.dec, '18446744073709551615');
  assert.equal(result.hex, '0xFFFFFFFFFFFFFFFF');
  assert.equal(result.oct, '0o1777777777777777777777');
  assert.deepEqual(result.bin.slice(2).split(' '), Array(16).fill('1111'));
  assert.equal(result.ascii, '\\xFF'.repeat(8));
  for (const field of ['hex', 'dec', 'bin', 'oct']) assert.equal(parseWhole(result[field], field), full64);
  assert.equal(parseWhole(' +0XFFFF_FFFF FFFF_FFFF ', 'hex'), full64);
  assert.equal(parseWhole('   ', 'dec'), 0n);
  assert.equal(parseWhole('-0b1000_0000', 'bin'), -128n);
  assert.equal(whole(full64 + 1n).dec, '18446744073709551616');
  assert.equal(whole(-128n, 0, true).hex, '-0x80');
  assert.equal(whole(-128n).dec, '128');
});

test('fixed widths truncate both directions and interpret signed decimal as two’s complement', () => {
  for (const bits of [8, 16, 32, 64]) {
    const boundary = 1n << BigInt(bits);
    const sign = boundary / 2n;
    assert.equal(normalizeWhole(boundary + 0x42n, bits, false), 0x42n);
    assert.equal(normalizeWhole(-boundary - 1n, bits, true), boundary - 1n);
    assert.equal(whole(-1n, bits, true).hex, '0x' + 'F'.repeat(bits / 4));
    assert.equal(whole(-1n, bits, true).dec, '-1');
    assert.equal(whole(-1n, bits, false).dec, String(boundary - 1n));
    assert.equal(whole(sign, bits, true).dec, String(-sign));
    assert.equal(whole(sign - 1n, bits, true).dec, String(sign - 1n));
    assert.equal(whole(0x41n, bits, false, false).hex, '41'.padStart(bits / 4, '0'));
  }
});

test('the bit flipper flips only the selected bit, including bit 63', () => {
  assert.equal(flipBit(0n, 63, 64), high64);
  assert.equal(flipBit(high64, 63, 64), 0n);
  assert.equal(flipBit(full64, 63, 64), high64 - 1n);
  assert.equal(flipBit(0x4142n, 0, 16), 0x4143n);
  assert.equal(flipBit(0n, 8, 8), 0n);
  assert.equal(flipBit(-5n, 0), -4n);
});

test('byte sequences round-trip through every radix with and without prefixes', () => {
  const bytes = [0, 65, 66, 10, 255];
  assert.deepEqual(formatBytes(bytes, true), {
    hex: '0x00 0x41 0x42 0x0A 0xFF',
    dec: '0 65 66 10 255',
    bin: '0b00000000 0b01000001 0b01000010 0b00001010 0b11111111',
    oct: '0o000 0o101 0o102 0o012 0o377',
    ascii: '\\0AB\\n\\xFF',
  });
  for (const prefix of [true, false]) {
    const values = formatBytes(bytes, prefix);
    for (const field of ['hex', 'dec', 'bin', 'oct']) assert.deepEqual(parseByteSequence(values[field], field), bytes);
    assert.deepEqual(decodeAscii(values.ascii), bytes);
  }
  assert.deepEqual(parseByteSequence(' 0X41,42\t0xFF ', 'hex'), [65, 66, 255]);
  assert.deepEqual(parseByteSequence('   ', 'dec'), []);
  assert.equal(packBytes(bytes), 0x41420affn);
  assert.deepEqual(unpackBytes(packBytes(bytes), bytes.length), bytes);
  assert.deepEqual(unpackBytes(full64), Array(8).fill(255));
});

test('ASCII handles control escapes, literal backslashes, and whole UTF-8 code points', () => {
  const text = String.raw`A\r\n\t\0\x1b\\n \xFF`;
  const bytes = [65, 13, 10, 9, 0, 27, 92, 110, 32, 255];
  assert.deepEqual(decodeAscii(text), bytes);
  assert.equal(formatAscii(bytes), String.raw`A\r\n\t\0\x1B\\n \xFF`);
  assert.deepEqual(decodeAscii('中文😀'), [0xe4, 0xb8, 0xad, 0xe6, 0x96, 0x87, 0xf0, 0x9f, 0x98, 0x80]);
  const allBytes = Array.from({ length: 256 }, (_, i) => i);
  assert.deepEqual(decodeAscii(formatAscii(allBytes)), allBytes);
});

test('the transition threshold counts decoded bytes rather than source characters', () => {
  assert.equal(exceedsWholeByteLimit(decodeAscii(String.raw`\x00\x01你好`)), false);
  assert.equal(exceedsWholeByteLimit(decodeAscii('😀😀')), false);
  assert.equal(exceedsWholeByteLimit(decodeAscii('😀😀A')), true);
  assert.equal(exceedsWholeByteLimit(decodeAscii('123456789')), true);
});

test('invalid numeric tokens and escapes fail without a partial conversion', () => {
  for (const [text, field] of [['0x', 'hex'], ['G1', 'hex'], ['1.4', 'dec'], ['-', 'dec'], ['102', 'bin'], ['08', 'oct']]) {
    assert.throws(() => parseWhole(text, field), /整值/);
  }
  for (const [text, field] of [['41 100', 'hex'], ['65 256', 'dec'], ['1 100000000', 'bin'], ['101 400', 'oct'], ['0x', 'hex'], ['65 -1', 'dec']]) {
    assert.throws(() => parseByteSequence(text, field), /每字节/);
  }
  for (const text of ['A\\', 'A\\x', 'A\\xF', 'A\\xFG', 'A\\q']) assert.throws(() => decodeAscii(text), /有效转义/);
});
