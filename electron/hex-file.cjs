'use strict';
const { constants } = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');

const MAX_READ = 64 * 1024;
const MAX_PATTERN = 4096;
const SEARCH_CHUNK = 1024 * 1024;

function fileSize(stat) {
  if (!stat.isFile()) throw new Error('请选择普通文件');
  if (!Number.isSafeInteger(stat.size) || stat.size < 0) throw new Error('文件大小超出可寻址范围');
  return stat.size;
}

async function readAt(handle, buffer, offset, length) {
  let total = 0;
  while (total < length) {
    const { bytesRead } = await handle.read(buffer, total, length - total, offset + total);
    if (!bytesRead) break;
    total += bytesRead;
  }
  return total;
}

class HexFileSession {
  #file;
  #openEpoch = 0;
  #searchEpoch = 0;
  #searchWork;
  #disposed = false;

  async open(choosePath) {
    if (this.#disposed) return null;
    const id = ++this.#openEpoch;
    const filename = await choosePath();
    if (!filename || id !== this.#openEpoch) return null;
    if (typeof filename !== 'string' || !path.isAbsolute(filename) || /^\\\\\.\\/.test(filename)) {
      throw new Error('请选择本地普通文件');
    }
    // Nonblocking open keeps a FIFO from waiting for a writer before fstat on Unix.
    const handle = await fs.open(filename, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
    let installed = false;
    try {
      const size = fileSize(await handle.stat());
      if (id !== this.#openEpoch) return null;
      const previous = this.#file;
      this.#file = { id, handle, reads: 0 };
      installed = true;
      this.cancelSearch();
      await previous?.handle.close();
      return this.#file?.id === id ? { id, name: path.basename(filename), path: filename, size } : null;
    } finally {
      if (!installed) await handle.close();
    }
  }

  async clear() {
    ++this.#openEpoch;
    this.cancelSearch();
    const file = this.#file;
    this.#file = undefined;
    await file?.handle.close();
  }

  dispose() {
    this.#disposed = true;
    return this.clear();
  }

  async read(id, offset, length) {
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isInteger(length) || length < 1 || length > MAX_READ) {
      throw new Error('无效的文件读取范围');
    }
    const file = this.#file;
    if (file?.id !== id || !file) return null;
    if (file.reads >= 4) throw new Error('文件读取请求过多');
    ++file.reads;
    try {
      let size = fileSize(await file.handle.stat());
      if (file !== this.#file) return null;
      const lengthToRead = Math.min(length, Math.max(0, size - offset));
      const buffer = Buffer.allocUnsafe(lengthToRead);
      const count = await readAt(file.handle, buffer, offset, lengthToRead);
      if (file !== this.#file) return null;
      if (count < lengthToRead) size = fileSize(await file.handle.stat());
      return file === this.#file ? { size, bytes: Uint8Array.from(buffer.subarray(0, count)) } : null;
    } catch (error) {
      if (file === this.#file) throw error;
      return null;
    } finally {
      --file.reads;
    }
  }

  cancelSearch(id) {
    if (id === undefined || this.#file?.id === id) ++this.#searchEpoch;
  }

  async search(id, pattern, from, direction) {
    if (!(pattern instanceof Uint8Array) || !pattern.length || pattern.length > MAX_PATTERN ||
        !Number.isSafeInteger(from) || (direction !== 1 && direction !== -1)) {
      throw new Error('无效的查找条件');
    }
    const file = this.#file;
    if (file?.id !== id || !file) return null;
    const epoch = ++this.#searchEpoch;
    const current = () => file === this.#file && epoch === this.#searchEpoch;
    // At most one scan owns a buffer, even when requests are cancelled rapidly.
    await this.#searchWork?.catch(() => {});
    if (!current()) return null;
    const work = scan(file.handle, Buffer.from(pattern), from, direction, current);
    this.#searchWork = work;
    try {
      return await work;
    } catch (error) {
      if (current()) throw error;
      return null;
    } finally {
      if (this.#searchWork === work) this.#searchWork = undefined;
    }
  }
}

async function scan(handle, pattern, from, direction, current) {
  let size = fileSize(await handle.stat());
  let last = size - pattern.length;
  let candidate = direction === 1 ? Math.max(0, from) : Math.min(last, from);
  const buffer = Buffer.allocUnsafe(SEARCH_CHUNK + pattern.length - 1);
  while (current() && candidate >= 0 && candidate <= last) {
    const start = direction === 1 ? candidate : Math.max(0, candidate - SEARCH_CHUNK + 1);
    const end = direction === 1 ? candidate + Math.min(SEARCH_CHUNK - 1, last - candidate) : candidate;
    // Read the last candidate's trailing bytes as well, so matches can straddle chunks.
    const length = end - start + pattern.length;
    const count = await readAt(handle, buffer, start, length);
    if (!current()) return null;
    const bytes = buffer.subarray(0, count);
    const match = direction === 1 ? bytes.indexOf(pattern) : bytes.lastIndexOf(pattern);
    if (count < length) {
      size = fileSize(await handle.stat());
      last = size - pattern.length;
    }
    if (match !== -1 && start + match <= last) return current() ? { offset: start + match, size } : null;
    candidate = direction === 1 ? end + 1 : Math.min(last, start - 1);
  }
  return current() ? { offset: null, size: fileSize(await handle.stat()) } : null;
}

module.exports = { HexFileSession, MAX_READ, MAX_PATTERN, SEARCH_CHUNK };
