import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateExpression, formatMemorySummary, IncompleteExpressionError, pickBitWidth } from '../src/tools/radix-expr.js';

const valueOf = (expression, options) => evaluateExpression(expression, options).value;

test('combines exact integers in four radices with digit separators', () => {
  assert.equal(valueOf('0X1_0000 + 0B1010_0101 + 0O7_0 + 1_000'), 66757n);
  assert.equal(valueOf('0xFFFF_8000_1000_0000'), 0xffff800010000000n);
});

test('interprets bare digits as hexadecimal in HEX mode', () => {
  const options = { base: 16, ans: 0x123n };
  for (const [expression, expected] of [
    ['FF + 1', 0x100n],
    ['a + b', 0x15n],
    ['1A2B + 40', 0x1a6bn],
    ['80000000 + 1000', 0x80001000n],
    ['DEAD_BEEF & FFFF', 0xbeefn],
    ['80000000 + 16MB', 0x81000000n],
    ['0x10B', 267n],
    ['0B + 1', 0xcn],
    ['10B', 267n],
    ['(100234 + fff) & ~fff', 0x101000n],
    ['align(ffff800010001234, 4K)', 0xffff800010002000n],
    ['ALIGN_UP(ff1, 0x100)', 0x1000n],
    ['align_down(ff1, 0x100)', 0xf00n],
    ['AnS + 100', 0x223n],
  ]) {
    assert.equal(valueOf(expression, options), expected, expression);
  }
  assert.deepEqual(evaluateExpression('80000000 + 16MB', { base: 16, bits: 16 }), {
    value: 0x81000000n, bits: 32,
  });
});

test('uses the selected base for bare binary, octal, and decimal digits', () => {
  assert.equal(valueOf('1010 + 1', { base: 2 }), 0b1011n);
  assert.equal(valueOf('77 + 1', { base: 8 }), 0o100n);
  assert.throws(() => valueOf('102', { base: 2 }), /无效的 2 进制数值「102」/);
  assert.throws(() => valueOf('89', { base: 8 }), /无效的 8 进制数值「89」/);
  assert.equal(valueOf('10 + 10', { base: 10 }), 20n);
  assert.equal(valueOf('0xFF + 1', { base: 10 }), 256n);
  assert.equal(valueOf('10B', { base: 10 }), 10n);
  assert.equal(valueOf('10 + 10'), 20n);
});

test('prioritizes explicit prefixes and decimal capacity literals in every base', () => {
  for (const base of [2, 8, 10, 16]) {
    const options = { base };
    assert.equal(valueOf('0X10KB + 0b1010 + 0O1_0', options), 16n * 1024n + 18n);
    assert.equal(valueOf('0x1_0B', options), 267n);
    assert.equal(valueOf('0b + 0B', options), base === 16 ? 22n : 0n);
    for (const [index, aliases] of ['K KB KiB', 'M MB MiB', 'G GB GiB', 'T TB TiB'].entries()) {
      for (const suffix of aliases.split(' ')) {
        const scale = 1024n ** BigInt(index + 1);
        assert.equal(valueOf(`1_6${suffix}`, options), 16n * scale);
        assert.equal(valueOf(`0x1_6${suffix}`, options), 0x16n * scale);
      }
    }
    assert.throws(() => valueOf('0b102', options), /无效的整数「0b102」/);
    assert.throws(() => valueOf('0o89', options), /无效的整数「0o89」/);
  }
});

test('scales every memory suffix on its literal', () => {
  for (const [index, aliases] of ['B', 'K KB KiB', 'M MB MiB', 'G GB GiB', 'T TB TiB'].entries()) {
    for (const suffix of aliases.split(' ')) {
      assert.equal(valueOf('2' + suffix.toLowerCase()), 2n * 1024n ** BigInt(index));
    }
  }
  assert.equal(valueOf('0B'), 0n);
  assert.equal(valueOf('0xFFB + 0x10KiB'), 0x4ffbn);
  assert.equal(valueOf('0b10KB + 0o10KB'), 10240n);
  assert.equal(valueOf('0x80000000 + 16MB'), 0x81000000n);
  assert.equal(valueOf('512KB / 4KB'), 128n);
  assert.equal(valueOf('0x100000000 - 64M'), 0xfc000000n);
});

test('uses standard precedence, left associativity, and BigInt arithmetic', () => {
  assert.equal(valueOf('2 + 3 * (4 + 1) - 9 / 2 + 9 % 5'), 17n);
  assert.equal(valueOf('-7 / +2'), -3n);
  assert.equal(valueOf('-7 % 2'), -1n);
  assert.equal(valueOf('18 / 3 / 2 - 1 - 2'), 0n);
  assert.equal(valueOf('1 + 2 << 3 - 1'), 12n);
  assert.equal(valueOf('64 >> 2 >> 1'), 8n);
  assert.equal(valueOf('-1 >> 256'), -1n);
  assert.equal(valueOf('1 << 256'), 2n ** 256n);
  assert.equal(valueOf('1 | 3 ^ 3 & 1 << 1'), 1n);
  assert.equal(valueOf('0xF0 & 0x3F ^ 0x22 | 0x100'), 0x112n);
});

test('keeps intermediate complements infinite and masks final unsigned complements', () => {
  assert.deepEqual(evaluateExpression('0xFFFF800010001234 & ~0xFFF', { bits: 16 }), {
    value: 0xffff800010001000n, bits: 64,
  });
  assert.deepEqual(evaluateExpression('0x100234 & ~0xFFF', { bits: 16 }), { value: 0x100000n, bits: 32 });
  assert.deepEqual(evaluateExpression('~0', { bits: 32 }), { value: 0xffffffffn, bits: 32 });
  assert.deepEqual(evaluateExpression('(~0xFF)', { bits: 32 }), { value: 0xffffff00n, bits: 32 });
  assert.deepEqual(evaluateExpression('~0x100', { bits: 8 }), { value: 0xfeffn, bits: 16 });
  assert.deepEqual(evaluateExpression('~(1 << 64)', { bits: 64 }), { value: -((1n << 64n) + 1n), bits: 0 });
  assert.deepEqual(evaluateExpression('~0', { bits: 32, signed: true }), { value: -1n, bits: 32 });
  assert.deepEqual(evaluateExpression('~0'), { value: -1n, bits: 0 });
  assert.deepEqual(evaluateExpression('~0 + 2', { bits: 32 }), { value: 1n, bits: 32 });
});

test('supports alignment to any positive integer and the ans variable', () => {
  assert.equal(valueOf('align(0x100234, 4K)'), 0x101000n);
  assert.equal(valueOf('ALIGN_UP(0x101000, 4KB)'), 0x101000n);
  assert.equal(valueOf('align_down(0x100234, 4KiB)'), 0x100000n);
  assert.equal(valueOf('align_up(-11, 6)'), -6n);
  assert.equal(valueOf('align_down(-11, 6)'), -12n);
  assert.equal(valueOf('align(align_down(AnS, 4K) + 1, 4K)', { ans: 0xffff800010001234n }), 0xffff800010002000n);
  assert.equal(valueOf('ANS + 0x1000', { ans: -1n }), 0xfffn);
});

test('rejects division by zero, unsafe shifts, and malformed expressions', () => {
  for (const expression of ['1 / (3 - 3)', '1 % 0']) assert.throws(() => valueOf(expression), /除数不能为 0/);
  for (const expression of ['1 << 257', '1 >> -1']) assert.throws(() => valueOf(expression), /移位量必须在 0 到 256 之间/);
  for (const expression of ['align(1, 0)', 'align_down(1, -2)']) assert.throws(() => valueOf(expression), /对齐量必须是正整数/);
  for (const expression of ['', '1+', '(1', '1)', '0x', '0b102', '0o8', '1.5', '1__2', '1_', '_1', '1 KB', '1KB2', '1**2', '2 >>> 1', 'foo(1)', 'align(1)', 'align(1, 2, 3)']) {
    assert.throws(() => valueOf(expression), /请输入|缺少|无效|意外|无法识别/, expression);
  }
  assert.throws(() => valueOf('1PB'), /未知的容量单位/);
  assert.throws(() => valueOf('('.repeat(65) + '1' + ')'.repeat(65)), /嵌套过深/);
  assert.throws(() => valueOf('1'.repeat(2049)), /最多支持 2048/);
});

test('selects the smallest wider fixed width that can hold the exact value', () => {
  assert.equal(pickBitWidth(1n << 80n, 0, false), 0);
  assert.equal(pickBitWidth(0xffn, 8, false), 8);
  assert.equal(pickBitWidth(0x100n, 8, false), 16);
  assert.equal(pickBitWidth(0x10000n, 16, false), 32);
  assert.equal(pickBitWidth(0x1_0000_0000n, 32, false), 64);
  assert.equal(pickBitWidth(0xffff_ffff_ffff_ffffn, 64, false), 64);
  assert.equal(pickBitWidth(1n << 64n, 64, false), 0);
  assert.equal(pickBitWidth(255n, 64, false), 64);
  assert.equal(pickBitWidth(-1n, 16, false), 0);
  assert.equal(pickBitWidth(-128n, 8, true), 8);
  assert.equal(pickBitWidth(128n, 8, true), 16);
  assert.equal(pickBitWidth(-32769n, 16, true), 32);
  assert.equal(pickBitWidth(0x8000_0000n, 32, true), 64);
  assert.equal(pickBitWidth(1n << 63n, 64, true), 0);
  assert.equal(pickBitWidth(-(1n << 63n), 64, true), 64);
});

test('formats capacities and 4K alignment without converting BigInt to Number', () => {
  assert.equal(formatMemorySummary(0n), '');
  assert.equal(formatMemorySummary(1023n), '');
  assert.equal(formatMemorySummary(0x4142n), '16.31 KB');
  assert.equal(formatMemorySummary(-1536n), '1.5 KB');
  assert.equal(formatMemorySummary(4096n), '4 KB · 1×4K');
  assert.equal(formatMemorySummary(256n * 1024n), '256 KB · 64×4K');
  assert.equal(formatMemorySummary(-(16n << 20n)), '16 MB · 4096×4K');
  assert.equal(formatMemorySummary(16n << 20n, { pageCount: false }), '16 MB · 4K对齐');
  assert.equal(formatMemorySummary(4n << 30n), '4 GB · 4K对齐');
  assert.equal(formatMemorySummary(2n << 40n), '2 TB · 4K对齐');
  assert.equal(formatMemorySummary(1n << 64n), '16777216 TB · 4K对齐');
});

test('normalizes pasted calculator glyphs before parsing', () => {
  assert.equal(valueOf('2 × (10 − 1) ÷ 3'), 6n);
  assert.equal(valueOf('−9 ÷ 2 − 1'), -5n);
  assert.equal(valueOf('0x80000000 + 16 × 1MB'), 0x81000000n);
  assert.equal(valueOf('align(x, 4K)', { ans: 0x100234n }), 0x101000n);
});

test('distinguishes editable intermediate input from invalid syntax', () => {
  for (const expression of ['0x80000000 + ', '0X', '0o', '1_', '0x1_', 'align(x, 4K', 'align_', '1 <', '1Ki']) {
    assert.throws(() => valueOf(expression), { constructor: IncompleteExpressionError }, expression);
  }
  for (const expression of ['0xXX', '1 + )', 'align(1)', '1 ÷ 0']) {
    assert.throws(() => valueOf(expression), error => !(error instanceof IncompleteExpressionError), expression);
  }
  for (const expression of ['ff + ', 'DEAD_', '0x', '16Mi', 'an', 'align(ff, 4K']) {
    assert.throws(() => valueOf(expression, { base: 16 }), { constructor: IncompleteExpressionError }, expression);
  }
  assert.throws(() => valueOf('fg', { base: 16 }), /无效的 16 进制数值「fg」/);
});
