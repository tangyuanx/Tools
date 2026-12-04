const widths = [8, 16, 32, 64];
const memoryUnits = ['B', 'KB', 'MB', 'GB', 'TB'];
const units = new Map([['', 1n], ['b', 1n]]);
for (const [power, letter] of [...'kmgt'].entries()) {
  const scale = 1024n ** BigInt(power + 1);
  for (const suffix of ['', 'b', 'ib']) units.set(letter + suffix, scale);
}

const literalPatterns = {
  '0x': /^([\da-f]+(?:_[\da-f]+)*)([a-z]*)$/i,
  '0b': /^([01]+(?:_[01]+)*)([a-z]*)$/i,
  '0o': /^([0-7]+(?:_[0-7]+)*)([a-z]*)$/i,
  '': /^(\d+(?:_\d+)*)([a-z]*)$/i,
};
const prefixes = { 16: '0x', 10: '', 8: '0o', 2: '0b' };
const tokens = /\s+|[\da-z_]+|<<|>>|./gis;
const precedence = [['|'], ['^'], ['&'], ['<<', '>>'], ['+', '-'], ['*', '/', '%']];
const names = ['ans', 'x', 'align', 'align_up', 'align_down'];

export class IncompleteExpressionError extends Error {}

function readLiteral(raw, base, atEnd) {
  const marker = raw.slice(0, 2).toLowerCase();
  if (raw.length === 2 && marker === '0b') return base === 16 ? 0x0bn : 0n;
  const explicit = Object.hasOwn(literalPatterns, marker);
  if (!explicit) {
    const capacity = /^(\d+(?:_\d+)*)([kmgt](?:i?b)?)$/i.exec(raw);
    if (capacity) return BigInt(capacity[1].replaceAll('_', '')) * units.get(capacity[2].toLowerCase());
    if (atEnd && /^\d+(?:_\d+)*[kmgt]i$/i.test(raw)) {
      throw new IncompleteExpressionError('请输入完整的容量单位');
    }
  }

  const prefix = explicit ? marker : prefixes[base];
  const body = explicit ? raw.slice(marker.length) : raw;
  const pattern = literalPatterns[prefix];
  const digitsBeforeSeparator = body.endsWith('_') && pattern.exec(body.slice(0, -1));
  if (atEnd && (!body || digitsBeforeSeparator?.[2] === '')) {
    throw new IncompleteExpressionError('请输入完整的整数');
  }
  const match = pattern.exec(body);
  if (!match || (!explicit && base !== 10 && match[2])) {
    if (atEnd && names.some(name => name.startsWith(raw.toLowerCase()))) {
      throw new IncompleteExpressionError('请输入完整的名称');
    }
    if (explicit) throw new Error(`无效的整数「${raw}」`);
    throw new Error(`无效的 ${base} 进制数值「${raw}」`);
  }
  const [, digits, suffix] = match;
  const scale = units.get(suffix.toLowerCase());
  if (atEnd && scale === undefined && [...units.keys()].some(unit => unit.startsWith(suffix.toLowerCase()))) {
    throw new IncompleteExpressionError('请输入完整的容量单位');
  }
  if (scale === undefined) throw new Error(`未知的容量单位「${suffix}」`);
  return BigInt(prefix + digits.replaceAll('_', '')) * scale;
}

function tokenize(expression) {
  return Array.from(expression.matchAll(tokens), ([token]) => token).filter(token => token.trim());
}

function operate(operator, left, right) {
  if ((operator === '/' || operator === '%') && right === 0n) throw new Error('除数不能为 0');
  if ((operator === '<<' || operator === '>>') && (right < 0n || right > 256n)) {
    throw new Error('移位量必须在 0 到 256 之间');
  }
  switch (operator) {
    case '+': return left + right;
    case '-': return left - right;
    case '*': return left * right;
    case '/': return left / right;
    case '%': return left % right;
    case '<<': return left << right;
    case '>>': return left >> right;
    case '&': return left & right;
    case '^': return left ^ right;
    case '|': return left | right;
  }
}

export function pickBitWidth(value, currentBits, signed) {
  if (!currentBits) return 0;
  for (const width of widths) {
    if (width < currentBits) continue;
    const fits = signed ? BigInt.asIntN(width, value) === value : BigInt.asUintN(width, value) === value;
    if (fits) return width;
  }
  return 0;
}

export function evaluateExpression(expression, { ans = 0n, bits = 0, signed = false, base = 10 } = {}) {
  if (expression.length > 2048) throw new Error('表达式最多支持 2048 个字符');
  if (!Object.hasOwn(prefixes, base)) throw new Error(`不支持的进制「${base}」`);
  const input = tokenize(expression.replaceAll('×', '*').replaceAll('÷', '/').replaceAll('−', '-'));
  let cursor = 0;

  function expect(token) {
    if (cursor === input.length) throw new IncompleteExpressionError(`缺少「${token}」`);
    if (input[cursor] !== token) throw new Error(`缺少「${token}」`);
    cursor++;
  }

  function parseOperand(depth) {
    if (depth > 64) throw new Error('表达式嵌套过深');
    const token = input[cursor++];
    if (token === '+' || token === '-' || token === '~') {
      const { value } = parseOperand(depth + 1);
      if (token === '~') return { value: ~value, complementOperand: value };
      return { value: token === '-' ? -value : value };
    }
    if (token === '(') {
      const result = parseBinary(0, depth + 1);
      expect(')');
      return result;
    }
    if (!token) throw new IncompleteExpressionError('请输入完整的表达式');
    const name = token.toLowerCase();
    if (name === 'ans' || name === 'x') return { value: ans };
    if (name === 'align' || name === 'align_up' || name === 'align_down') {
      expect('(');
      const { value } = parseBinary(0, depth + 1);
      expect(',');
      const { value: alignment } = parseBinary(0, depth + 1);
      expect(')');
      if (alignment <= 0n) throw new Error('对齐量必须是正整数');
      // BigInt remainder is signed, so convert it to the offset from the lower multiple.
      const remainder = ((value % alignment) + alignment) % alignment;
      const down = value - remainder;
      return { value: name === 'align_down' || remainder === 0n ? down : down + alignment };
    }
    if (/^[\da-z_]+$/i.test(token)) return { value: readLiteral(token, base, cursor === input.length) };
    throw new Error(`无法识别「${token}」`);
  }

  function parseBinary(level, depth) {
    if (level === precedence.length) return parseOperand(depth);
    const operators = precedence[level];
    let left = parseBinary(level + 1, depth);
    while (operators.includes(input[cursor])) {
      const operator = input[cursor++];
      const right = parseBinary(level + 1, depth);
      left = { value: operate(operator, left.value, right.value) };
    }
    return left;
  }

  const { value, complementOperand } = parseBinary(0, 0);
  if (cursor === input.length - 1 && ['<', '>'].includes(input[cursor])) {
    throw new IncompleteExpressionError('请输入完整的移位运算符');
  }
  if (cursor < input.length) throw new Error(`意外的符号「${input[cursor]}」`);
  // Final unsigned complements use a finite mask. Intermediate complements stay infinite.
  if (bits && !signed && complementOperand !== undefined && complementOperand >= 0n) {
    const maskBits = pickBitWidth(complementOperand, bits, false);
    return { value: maskBits ? BigInt.asUintN(maskBits, value) : value, bits: maskBits };
  }
  return { value, bits: pickBitWidth(value, bits, signed) };
}

export function formatMemorySummary(value, { pageCount = true } = {}) {
  const magnitude = value < 0n ? -value : value;
  if (magnitude < 1024n) return '';
  let unit = 1;
  let scale = 1024n;
  while (unit < memoryUnits.length - 1 && magnitude >= scale * 1024n) {
    unit++;
    scale *= 1024n;
  }
  const hundredths = (magnitude * 100n + scale / 2n) / scale;
  const decimal = (hundredths % 100n).toString().padStart(2, '0').replace(/0+$/, '');
  const capacity = `${hundredths / 100n}${decimal ? '.' + decimal : ''} ${memoryUnits[unit]}`;
  if (magnitude % 4096n !== 0n) return capacity;
  const pages = magnitude / 4096n;
  return `${capacity} · ${pageCount && pages <= 9999n ? `${pages}×4K` : '4K对齐'}`;
}
