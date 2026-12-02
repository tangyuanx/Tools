const radices = {
  hex: { base: 16, prefix: '0x', digits: /^[0-9a-f]+$/i, byteDigits: 2 },
  dec: { base: 10, prefix: '', digits: /^[0-9]+$/, byteDigits: 3 },
  bin: { base: 2, prefix: '0b', digits: /^[01]+$/, byteDigits: 8 },
  oct: { base: 8, prefix: '0o', digits: /^[0-7]+$/, byteDigits: 3 },
};
const escapes = { r: 13, n: 10, t: 9, 0: 0, '\\': 92 };
const byteEscapes = { 13: '\\r', 10: '\\n', 9: '\\t', 0: '\\0', 92: '\\\\' };
const encoder = new TextEncoder();
const numericFields = Object.keys(radices);
export const WHOLE_BYTE_LIMIT = 8;

function stripPrefix(text, prefix) {
  return text.toLowerCase().startsWith(prefix) ? text.slice(prefix.length) : text;
}

export function parseWhole(text, field) {
  const { prefix, digits } = radices[field];
  const raw = text.replace(/[\s_]/g, '');
  if (!raw) return 0n;
  const negative = raw.startsWith('-');
  const unsigned = /^[+-]/.test(raw) ? raw.slice(1) : raw;
  const clean = stripPrefix(unsigned, prefix);
  if (!digits.test(clean)) throw new Error(`请输入有效的 ${field.toUpperCase()} 整值`);
  const value = BigInt(prefix + clean);
  return negative ? -value : value;
}

export function parseByteSequence(text, field) {
  const { base, prefix, digits, byteDigits } = radices[field];
  return text.split(/[\s,]+/).filter(Boolean).map(token => {
    const clean = stripPrefix(token, prefix);
    const byte = Number.parseInt(clean, base);
    if (!digits.test(clean) || clean.length > byteDigits || byte > 255) {
      throw new Error(`请输入以空格分隔的 ${field.toUpperCase()} 字节（每字节 0–255）`);
    }
    return byte;
  });
}

export function decodeAscii(text) {
  const bytes = [];
  // Encode intact text runs so surrogate pairs stay together.
  const parts = text.matchAll(/[^\\]+|\\(?:[xX][0-9a-fA-F]{2}|[\s\S])?/g);
  for (const [part] of parts) {
    if (!part.startsWith('\\')) {
      for (const byte of encoder.encode(part)) bytes.push(byte);
    } else if (part.length === 2 && Object.hasOwn(escapes, part[1])) {
      bytes.push(escapes[part[1]]);
    } else if (/^\\x[0-9a-f]{2}$/i.test(part)) {
      bytes.push(Number.parseInt(part.slice(2), 16));
    } else {
      throw new Error('请输入有效转义：\\r \\n \\t \\0 \\xNN \\\\');
    }
  }
  return bytes;
}

export function formatAscii(bytes) {
  return bytes.map(byte => {
    if (Object.hasOwn(byteEscapes, byte)) return byteEscapes[byte];
    if (byte >= 32 && byte <= 126) return String.fromCharCode(byte);
    return '\\x' + byte.toString(16).toUpperCase().padStart(2, '0');
  }).join('');
}

export function packBytes(bytes) {
  return bytes.reduce((value, byte) => (value << 8n) | BigInt(byte), 0n);
}

export function unpackBytes(value, minimumBytes = 1) {
  const magnitude = value < 0n ? -value : value;
  const hex = magnitude.toString(16);
  const bytes = Math.max(minimumBytes, Math.ceil(hex.length / 2));
  return hex.padStart(bytes * 2, '0').match(/../g).map(byte => Number.parseInt(byte, 16));
}

export function exceedsWholeByteLimit(bytes) {
  return bytes.length > WHOLE_BYTE_LIMIT;
}

export function normalizeWhole(value, bits, signed) {
  if (bits) return BigInt.asUintN(bits, value);
  return !signed && value < 0n ? -value : value;
}

export function flipBit(value, bit, bits = 0) {
  const mask = 1n << BigInt(bit);
  if (bits) return BigInt.asUintN(bits, value ^ mask);
  return value < 0n ? -((-value) ^ mask) : value ^ mask;
}

export function formatWhole(value, { bits, signed, prefix, minimumBytes }) {
  const unsigned = normalizeWhole(value, bits, signed);
  const magnitude = unsigned < 0n ? -unsigned : unsigned;
  const sign = unsigned < 0n ? '-' : '';
  const shown = bits && signed ? BigInt.asIntN(bits, unsigned) : unsigned;
  const hex = magnitude.toString(16).toUpperCase().padStart(bits / 4, '0');
  const binary = magnitude.toString(2);
  const binaryWidth = bits || Math.ceil(binary.length / 4) * 4;
  const grouped = binary.padStart(binaryWidth, '0').match(/.{1,4}/g).join(' ');
  return {
    hex: sign + (prefix ? '0x' : '') + hex,
    dec: String(shown),
    bin: sign + (prefix ? '0b' : '') + grouped,
    oct: sign + (prefix ? '0o' : '') + magnitude.toString(8),
    ascii: sign ? '' : formatAscii(unpackBytes(magnitude, minimumBytes)),
  };
}

export function formatBytes(bytes, prefix) {
  const values = { ascii: formatAscii(bytes) };
  for (const field of numericFields) {
    const { base, prefix: marker, byteDigits } = radices[field];
    values[field] = bytes.map(byte => {
      const digits = byte.toString(base).toUpperCase();
      return base === 10 ? digits : (prefix ? marker : '') + digits.padStart(byteDigits, '0');
    }).join(' ');
  }
  return values;
}
