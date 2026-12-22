export const MAX_HEX_COPY = 64 * 1024;
const MAX_PATTERN = 4096;
export const HEX_ROW_HEIGHT = 24;
const MAX_SCROLL_HEIGHT = 1_000_000;

export const hexByte = Array.from({ length: 256 }, (_, byte) => byte.toString(16).toUpperCase().padStart(2, '0'));
export const clamp = (value, min, max) => Math.min(Math.max(value, min), max);

export function formatOffset(offset, digits = 8) {
  return offset.toString(16).toUpperCase().padStart(digits, '0');
}

export function parseOffset(text, size) {
  const value = text.trim();
  if (!/^(?:0x[\da-f]+|\d+)$/i.test(value)) throw new Error('输入十进制偏移，或以 0x 开头的十六进制偏移');
  const offset = Number(value);
  if (!Number.isSafeInteger(offset) || offset >= size) throw new Error('偏移超出文件范围');
  return offset;
}

export function parsePattern(text, mode) {
  if (mode === 'ascii') {
    if (!text.length) throw new Error('输入要查找的 ASCII 文本');
    if (/[^\x00-\x7F]/.test(text)) throw new Error('请输入 ASCII 字符（0x00–0x7F）');
    if (text.length > MAX_PATTERN) throw new Error('查找内容最多 4,096 字节');
    return Uint8Array.from(text, char => char.charCodeAt(0));
  }
  const groups = text.trim().split(/\s+/);
  if (!groups.every(group => /^(?:[\da-f]{2})+$/i.test(group))) throw new Error('输入完整的十六进制字节，如 7F 45 4C 46');
  const digits = groups.join('');
  if (digits.length > MAX_PATTERN * 2) throw new Error('查找内容最多 4,096 字节');
  const pattern = new Uint8Array(digits.length / 2);
  for (let i = 0; i < pattern.length; i++) pattern[i] = Number.parseInt(digits.slice(i * 2, i * 2 + 2), 16);
  return pattern;
}

export function scrollGeometry(size, width, bodyHeight) {
  const rows = Math.ceil(size / width);
  const visible = Math.max(1, Math.floor(bodyHeight / HEX_ROW_HEIGHT));
  const maxRow = Math.max(0, rows - visible);
  const travel = Math.min(MAX_SCROLL_HEIGHT, maxRow * HEX_ROW_HEIGHT);
  return { rows, visible, maxRow, travel, compressed: travel < maxRow * HEX_ROW_HEIGHT };
}

export function scrollToRow(scrollTop, { maxRow, travel }) {
  return travel ? clamp(Math.round((scrollTop / travel) * maxRow), 0, maxRow) : 0;
}

export function rowToScroll(row, { maxRow, travel }) {
  return maxRow ? Math.round((row / maxRow) * travel) : 0;
}

export function inspectBytes(bytes, littleEndian) {
  if (!bytes.length) return {};
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const values = { uint8: view.getUint8(0), int8: view.getInt8(0) };
  if (bytes.length >= 2) {
    values.uint16 = view.getUint16(0, littleEndian);
    values.int16 = view.getInt16(0, littleEndian);
  }
  if (bytes.length >= 4) {
    values.uint32 = view.getUint32(0, littleEndian);
    values.int32 = view.getInt32(0, littleEndian);
    values.float32 = view.getFloat32(0, littleEndian);
  }
  if (bytes.length >= 8) values.uint64 = view.getBigUint64(0, littleEndian);
  return values;
}
