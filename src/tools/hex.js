import {
  MAX_HEX_COPY, HEX_ROW_HEIGHT, clamp, formatOffset, hexByte, inspectBytes,
  parseOffset, parsePattern, rowToScroll, scrollGeometry, scrollToRow,
} from './hex-core.js';

const PAGE = 4096;
const humanSize = size => {
  if (size < 1024) return `${size} B`;
  const power = Math.floor(Math.log2(size) / 10);
  return `${(size / 1024 ** power).toFixed(1)} ${['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'][power]}`;
};
const number = value => value.toLocaleString('zh-CN');
const range = (a, b) => [Math.min(a, b), Math.max(a, b)];

export function initHex(view, { desktop, copy, openRadix }) {
  const get = id => view.querySelector('#' + id);
  const open = get('hexOpen');
  const offset = get('hexOffset');
  const query = get('hexQuery');
  const mode = get('hexFindMode');
  const scroller = get('hexScroll');
  const header = get('hexHead');
  const space = get('hexSpace');
  const rows = get('hexRows');
  const empty = get('hexEmpty');
  const status = get('hexStatus');
  const copyButton = get('hexCopy');
  const radixButton = get('hexRadix');
  const widths = [...view.querySelectorAll('[data-hex-width]')];
  const orders = [...view.querySelectorAll('[data-hex-order]')];
  const values = [...get('hexValues').querySelectorAll('button')];
  const requiresFile = [offset, get('hexJump').querySelector('button'), query, mode, get('hexNext'), get('hexPrevious')];
  const bitCells = [];
  for (const high of [7, 3]) {
    const nibble = document.createElement('div');
    nibble.className = 'nibble';
    nibble.innerHTML = '<div class="nibble-bits"></div><div class="nibble-idx"></div>';
    for (let bit = high; bit > high - 4; bit--) {
      const cell = document.createElement('span');
      cell.className = 'bit-btn hex-bit';
      cell.textContent = '—';
      cell.setAttribute('aria-label', `b${bit}：无数据`);
      const label = document.createElement('span');
      label.textContent = `b${bit}`;
      nibble.firstElementChild.append(cell);
      nibble.lastElementChild.append(label);
      bitCells.push(cell);
    }
    get('hexBits').append(nibble);
  }

  let file;
  let active = false;
  let opening = false;
  let exporting = false;
  let width = 16;
  let littleEndian = true;
  let top = 0;
  let physicalTop = 0;
  let geometry;
  let digits;
  let anchor = 0, tail = 0, cursor = 0;
  let block, inspected;
  let viewportPending = false, inspectorPending = false;
  let readSerial = 0, knownSizeSerial = 0;
  let failedViewport, failedInspector;
  let searchEpoch = 0, searching = false, lastMatch;
  let frame = 0, wheelBuffer = 0, drag;

  function message(text = '', error = false) {
    status.textContent = text;
    status.toggleAttribute('data-error', error);
  }

  function scheduleDraw() {
    if (active && !frame) frame = requestAnimationFrame(draw);
  }

  function updateColumns() {
    digits = Math.max(8, Math.max(0, (file?.size ?? 0) - 1).toString(16).length);
    scroller.style.setProperty('--hex-columns', `${digits}ch`);
    scroller.style.setProperty('--hex-pairs', String(width));
    scroller.style.setProperty('--hex-groups', String(width / 8 - 1));
    get('hexColumns').replaceChildren(...Array.from({ length: width }, (_, index) => {
      const cell = document.createElement('span');
      cell.textContent = hexByte[index];
      return cell;
    }));
  }

  function updateGeometry() {
    const bodyHeight = Math.max(0, scroller.clientHeight - header.offsetHeight);
    geometry = scrollGeometry(file?.size ?? 0, width, bodyHeight);
    space.style.height = (geometry.maxRow ? geometry.travel + bodyHeight : geometry.rows * HEX_ROW_HEIGHT) + 'px';
    setTop(top);
  }

  function setTop(row) {
    top = clamp(row, 0, geometry.maxRow);
    scroller.scrollTop = rowToScroll(top, geometry);
    physicalTop = scroller.scrollTop;
    scheduleDraw();
  }

  function updateFileSize() {
    const pill = get('hexFile');
    pill.hidden = !file;
    get('hexName').textContent = file?.name ?? '';
    get('hexSize').textContent = file ? humanSize(file.size) : '';
    get('hexFileBytes').textContent = file ? `${number(file.size)} B` : '—';
    pill.title = file ? `${file.path} · ${number(file.size)} 字节` : '';
    open.disabled = opening;
    for (const control of requiresFile) control.disabled = opening || !file?.size;
    updateColumns();
    if (active) updateGeometry();
  }

  function observeSize(size, serial) {
    if (serial < knownSizeSerial) return false;
    knownSizeSerial = serial;
    if (size === file.size) return false;
    file.size = size;
    const end = Math.max(0, size - 1);
    anchor = Math.min(anchor, end);
    tail = Math.min(tail, end);
    cursor = Math.min(cursor, end);
    block = inspected = undefined;
    failedViewport = failedInspector = undefined;
    lastMatch = undefined;
    offset.value = size ? `0x${formatOffset(cursor)}` : '';
    updateFileSize();
    message('文件大小已变更');
    return true;
  }

  function renderSelection() {
    const [start, end] = range(anchor, tail);
    const length = end - start + 1;
    get('hexCurrent').textContent = file?.size ? `0x${formatOffset(cursor, digits)} (${number(cursor)})` : '—';
    get('hexSelection').textContent = file?.size ? `${number(length)} 字节 [0x${formatOffset(start)}–0x${formatOffset(end)}]` : '—';
    for (const button of [copyButton, radixButton]) {
      button.disabled = opening || exporting || !file?.size;
      button.title = length > MAX_HEX_COPY ? '选区超过 64 KiB，请缩小后重试' : '';
    }
  }

  function cancelSearch(clearStatus = true) {
    ++searchEpoch;
    if (searching) {
      searching = false;
      if (clearStatus) message();
      if (file) void desktop.cancelHexSearch(file.id).catch(() => {});
    }
    lastMatch = undefined;
  }

  function acceptFile(next) {
    if (!next) return;
    cancelSearch();
    stopDrag();
    file = next;
    top = anchor = tail = cursor = 0;
    block = inspected = undefined;
    failedViewport = failedInspector = undefined;
    scroller.scrollLeft = 0;
    offset.value = next.size ? '0x00000000' : '';
    offset.removeAttribute('aria-invalid');
    query.removeAttribute('aria-invalid');
    message();
  }

  function setOpening(value) {
    opening = value;
    if (opening) cancelSearch();
    updateFileSize();
    renderSelection();
    scheduleDraw();
  }

  function select(start, end = start, point = end, keepSearch = false) {
    if (!keepSearch) {
      cancelSearch();
      if (!status.hasAttribute('data-error')) message();
    }
    anchor = start;
    tail = end;
    cursor = point;
    offset.value = `0x${formatOffset(point)}`;
    offset.removeAttribute('aria-invalid');
    scheduleDraw();
  }

  function reveal(point, alignTop = false) {
    const row = Math.floor(point / width);
    if (alignTop || row < top) setTop(row);
    else if (row >= top + geometry.visible) setTop(row - geometry.visible + 1);
  }

  function paintRows() {
    const fragment = document.createDocumentFragment();
    if (block && file?.size) {
      const [start, end] = range(anchor, tail);
      const endRow = Math.min(geometry.rows, top + geometry.visible + 1);
      for (let row = top; row < endRow; row++) {
        const begin = row * width;
        const length = Math.min(width, file.size - begin);
        if (begin < block.offset || begin + length > block.offset + block.bytes.length) continue;
        const line = document.createElement('div');
        line.className = 'hex-row hex-line' + (Math.floor(cursor / width) === row ? ' is-active' : '');
        line.style.translate = `0 ${(row - top) * HEX_ROW_HEIGHT}px`;
        const address = document.createElement('span');
        address.className = 'hex-off';
        address.textContent = formatOffset(begin, digits);
        const bytes = document.createElement('span');
        const ascii = document.createElement('span');
        bytes.className = 'hex-bytes';
        ascii.className = 'hex-ascii';
        for (let i = 0; i < length; i++) {
          const index = begin + i;
          const byte = block.bytes[index - block.offset];
          const hexCell = document.createElement('span');
          const asciiCell = document.createElement('span');
          hexCell.textContent = hexByte[byte];
          asciiCell.textContent = byte >= 0x20 && byte <= 0x7E ? String.fromCharCode(byte) : '.';
          for (const cell of [hexCell, asciiCell]) {
            cell.dataset.offset = String(index);
            cell.classList.toggle('b-sel', index >= start && index <= end);
            cell.classList.toggle('b-cursor', index === cursor);
          }
          hexCell.classList.toggle('b-zero', byte === 0);
          bytes.append(hexCell);
          ascii.append(asciiCell);
        }
        line.append(address, bytes, ascii);
        fragment.append(line);
      }
    }
    rows.style.top = physicalTop + 'px';
    rows.replaceChildren(fragment);
    empty.hidden = Boolean(rows.childElementCount);
    if (!empty.hidden) {
      if (opening) empty.textContent = '正在打开文件…';
      else if (!file) empty.textContent = '打开文件，或将文件拖到这里';
      else if (!file.size) empty.textContent = '空文件';
      else if (failedViewport === top) empty.textContent = '读取失败，聚焦视口后按 R 重试';
      else empty.textContent = '正在读取…';
    }
  }

  function cachedBytes(point, length) {
    const index = point - (block?.offset ?? 0);
    if (block && index >= 0 && index + length <= block.bytes.length) return block.bytes.subarray(index, index + length);
    return inspected?.offset === point ? inspected.bytes : undefined;
  }

  function paintInspector(bytes) {
    const result = inspectBytes(bytes ?? new Uint8Array(), littleEndian);
    const { uint8, int8 } = result;
    const descriptions = {
      byte: uint8 === undefined ? undefined : `${uint8} / ${int8} (0x${hexByte[uint8]})`,
      uint16: result.uint16 === undefined ? undefined : `${number(result.uint16)} (0x${formatOffset(result.uint16, 4)})`,
      int16: result.int16 === undefined ? undefined : number(result.int16),
      uint32: result.uint32 === undefined ? undefined : `${number(result.uint32)} (0x${formatOffset(result.uint32)})`,
      int32: result.int32 === undefined ? undefined : number(result.int32),
      uint64: result.uint64 === undefined ? undefined : `0x${formatOffset(result.uint64, 16)}`,
      float32: result.float32 === undefined ? undefined : Object.is(result.float32, -0) ? '-0' : String(result.float32),
    };
    for (const button of values) {
      const key = button.dataset.hexValue;
      const display = descriptions[key];
      button.disabled = opening || display === undefined;
      button.querySelector('code').textContent = display ?? '—';
      button.title = display === undefined ? (file?.size ? '当前位置可用字节不足或正在读取' : '') : '点击复制';
      button.dataset.copyValue = key === 'byte' || key === 'uint64' || key === 'float32' ? (display ?? '') : String(result[key] ?? '');
    }
    const bits = uint8?.toString(2).padStart(8, '0');
    get('hexFirstByte').textContent = bits ? `(0x${hexByte[uint8]})` : '';
    get('hexBitText').textContent = bits ? `${bits.slice(0, 4)} ${bits.slice(4)}` : '—';
    bitCells.forEach((cell, index) => {
      cell.textContent = bits?.[index] ?? '—';
      cell.setAttribute('aria-label', `b${7 - index}：${bits?.[index] ?? '无数据'}`);
      cell.toggleAttribute('data-one', bits?.[index] === '1');
    });
  }

  async function readViewport() {
    const first = top * width;
    const end = Math.min(file.size, (top + geometry.visible + 1) * width);
    if (viewportPending || failedViewport === top || (block && first >= block.offset && end <= block.offset + block.bytes.length)) return;
    const source = file, requestTop = top;
    const start = Math.max(0, Math.floor(first / PAGE) * PAGE - PAGE);
    const length = Math.min(MAX_HEX_COPY, Math.ceil((end - start) / PAGE) * PAGE + PAGE);
    const serial = ++readSerial;
    viewportPending = true;
    try {
      const result = await desktop.readHex(source.id, start, length);
      if (!result || file !== source) return;
      observeSize(result.size, serial);
      const latestStart = top * width;
      if (result.size === source.size && latestStart >= start && latestStart < start + result.bytes.length) {
        block = { offset: start, bytes: result.bytes };
      }
    } catch (error) {
      if (file === source && top === requestTop) {
        failedViewport = top;
        message(`读取失败：${error.message}`, true);
      }
    } finally {
      viewportPending = false;
      scheduleDraw();
    }
  }

  async function readInspector() {
    const source = file, point = cursor;
    const serial = ++readSerial;
    inspectorPending = true;
    try {
      const result = await desktop.readHex(source.id, point, 8);
      if (!result || file !== source) return;
      observeSize(result.size, serial);
      if (cursor === point && result.size === source.size) inspected = { offset: point, bytes: result.bytes };
    } catch (error) {
      if (file === source && cursor === point) {
        failedInspector = point;
        message(`数据检视读取失败：${error.message}`, true);
      }
    } finally {
      inspectorPending = false;
      scheduleDraw();
    }
  }

  function draw() {
    frame = 0;
    if (!active) return;
    paintRows();
    renderSelection();
    const bytes = file?.size ? cachedBytes(cursor, Math.min(8, file.size - cursor)) : undefined;
    paintInspector(bytes);
    if (!file?.size || opening) return;
    void readViewport();
    if (!bytes && !inspectorPending && cursor !== failedInspector) {
      const start = top * width;
      const inViewport = cursor >= start && cursor < start + (geometry.visible + 1) * width;
      if (!inViewport || !viewportPending) void readInspector();
    }
  }

  async function find(direction) {
    if (!file?.size || opening) return;
    let pattern;
    try {
      pattern = parsePattern(query.value, mode.value);
      query.removeAttribute('aria-invalid');
    } catch (error) {
      query.setAttribute('aria-invalid', 'true');
      message(error.message, true);
      return;
    }
    const source = file, epoch = ++searchEpoch, serial = ++readSerial;
    const from = lastMatch === undefined ? cursor : lastMatch + direction;
    searching = true;
    message('正在查找… · Esc 停止');
    try {
      const result = await desktop.searchHex(source.id, pattern, from, direction);
      if (!result || epoch !== searchEpoch || file !== source) return;
      observeSize(result.size, serial);
      if (result.offset === null || result.offset + pattern.length > source.size) {
        message(direction === 1 ? '向后没有匹配' : '向前没有匹配');
        return;
      }
      lastMatch = result.offset;
      select(result.offset, result.offset + pattern.length - 1, result.offset, true);
      reveal(result.offset, true);
      message(`找到匹配 · 0x${formatOffset(result.offset)}`);
    } catch (error) {
      if (epoch === searchEpoch && file === source) message(`查找失败：${error.message}`, true);
    } finally {
      if (epoch === searchEpoch) searching = false;
    }
  }

  async function exportSelection(button, toRadix) {
    if (!file?.size || opening || exporting) return;
    const source = file, [start, end] = range(anchor, tail);
    const length = end - start + 1;
    if (length > MAX_HEX_COPY) {
      message('选区超过 64 KiB，请缩小后重试', true);
      return;
    }
    const point = cursor, endian = littleEndian, serial = ++readSerial;
    exporting = true;
    renderSelection();
    try {
      const result = await desktop.readHex(source.id, start, length);
      const [currentStart, currentEnd] = range(anchor, tail);
      if (!result || file !== source || opening || !active || cursor !== point || currentStart !== start || currentEnd !== end) return;
      observeSize(result.size, serial);
      if (result.bytes.length !== length) throw new Error('文件已截断，当前选区不完整');
      message();
      if (toRadix) openRadix(result.bytes, endian);
      else await copy(Array.from(result.bytes, byte => hexByte[byte]).join(' '), button);
    } catch (error) {
      if (file === source) message(error.message, true);
    } finally {
      exporting = false;
      renderSelection();
      scheduleDraw();
    }
  }

  function cellAt(x, y) {
    const cell = document.elementFromPoint(x, y)?.closest('[data-offset]');
    return cell && rows.contains(cell) ? Number(cell.dataset.offset) : undefined;
  }

  function moveDrag() {
    if (!drag) return;
    const bounds = scroller.getBoundingClientRect();
    const firstY = bounds.top + header.offsetHeight + 1;
    const lastY = bounds.top + scroller.clientHeight - 1;
    const step = drag.y < firstY ? -1 : drag.y > lastY ? 1 : 0;
    const point = cellAt(drag.x, clamp(drag.y, firstY, lastY));
    if (point !== undefined && point !== tail) select(anchor, point);
    if (step && top !== clamp(top + step, 0, geometry.maxRow)) {
      setTop(top + step);
      if (!drag.timer) drag.timer = setInterval(moveDrag, 65);
    } else if (drag.timer) {
      clearInterval(drag.timer);
      drag.timer = undefined;
    }
  }

  function stopDrag() {
    if (!drag) return;
    const { id, timer } = drag;
    drag = undefined;
    clearInterval(timer);
    if (scroller.hasPointerCapture(id)) scroller.releasePointerCapture(id);
  }

  open.addEventListener('click', async () => {
    setOpening(true);
    try { acceptFile(await desktop.openHex()); }
    catch (error) { message(`无法打开文件：${error.message}`, true); }
    finally { setOpening(false); }
  });
  desktop.onHexDrop(event => {
    if (event.opening) { setOpening(true); return; }
    acceptFile(event.file);
    if (event.error) message(`无法打开文件：${event.error}`, true);
    setOpening(false);
  });
  for (const type of ['dragenter', 'dragover']) view.addEventListener(type, event => {
    if (!event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = opening ? 'none' : 'copy';
    if (!opening) view.classList.add('is-dropping');
  });
  view.addEventListener('dragleave', event => {
    if (!view.contains(event.relatedTarget)) view.classList.remove('is-dropping');
  });
  view.addEventListener('drop', () => view.classList.remove('is-dropping'));

  get('hexJump').addEventListener('submit', event => {
    event.preventDefault();
    if (!file?.size || opening) return;
    try {
      const point = parseOffset(offset.value, file.size);
      failedViewport = failedInspector = undefined;
      block = inspected = undefined;
      message();
      select(point);
      reveal(point, true);
      scroller.focus({ preventScroll: true });
    } catch (error) {
      offset.setAttribute('aria-invalid', 'true');
      message(error.message, true);
    }
  });
  offset.addEventListener('input', () => offset.removeAttribute('aria-invalid'));
  get('hexFind').addEventListener('submit', event => { event.preventDefault(); void find(1); });
  get('hexPrevious').addEventListener('click', () => void find(-1));
  query.addEventListener('keydown', event => {
    if (event.key === 'Enter' && event.shiftKey && !event.isComposing) {
      event.preventDefault();
      void find(-1);
    }
  });
  query.addEventListener('input', () => { cancelSearch(); query.removeAttribute('aria-invalid'); message(); });
  mode.addEventListener('change', () => {
    cancelSearch();
    query.placeholder = mode.value === 'ascii' ? 'ASCII 文本' : '7F 45 4C 46';
    query.removeAttribute('aria-invalid');
    message();
  });
  view.addEventListener('keydown', event => {
    if (event.key === 'Escape' && searching) { cancelSearch(); message('查找已停止'); }
  });
  widths.forEach(button => button.addEventListener('click', () => {
    const first = top * width;
    width = Number(button.dataset.hexWidth);
    top = Math.floor(first / width);
    failedViewport = undefined;
    widths.forEach(option => option.setAttribute('aria-pressed', String(option === button)));
    updateColumns();
    updateGeometry();
  }));
  orders.forEach(button => button.addEventListener('click', () => {
    littleEndian = button.dataset.hexOrder === 'le';
    orders.forEach(option => option.setAttribute('aria-pressed', String(option === button)));
    scheduleDraw();
  }));
  values.forEach(button => button.addEventListener('click', () => void copy(button.dataset.copyValue, button)));
  copyButton.addEventListener('click', () => void exportSelection(copyButton, false));
  radixButton.addEventListener('click', () => void exportSelection(radixButton, true));

  new ResizeObserver(() => { if (active) updateGeometry(); }).observe(scroller);
  scroller.addEventListener('scroll', () => {
    if (scroller.scrollTop === physicalTop || !geometry || !active) return;
    physicalTop = scroller.scrollTop;
    top = scrollToRow(physicalTop, geometry);
    scheduleDraw();
  });
  scroller.addEventListener('wheel', event => {
    if (!geometry?.compressed || !event.deltaY || event.shiftKey || event.ctrlKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
    // On compressed files the thumb covers the whole file, while the wheel moves local rows.
    event.preventDefault();
    wheelBuffer += event.deltaY * (event.deltaMode === 1 ? HEX_ROW_HEIGHT : event.deltaMode === 2 ? scroller.clientHeight : 1);
    const step = Math.trunc(wheelBuffer / HEX_ROW_HEIGHT);
    wheelBuffer -= step * HEX_ROW_HEIGHT;
    if (step) setTop(top + step);
  }, { passive: false });
  scroller.addEventListener('keydown', event => {
    if (event.ctrlKey && event.key.toLowerCase() === 'c') {
      event.preventDefault();
      void exportSelection(copyButton, false);
      return;
    }
    if ((event.ctrlKey || event.metaKey) && !['Home', 'End'].includes(event.key)) return;
    if (event.key.toLowerCase() === 'r') {
      failedViewport = failedInspector = undefined;
      block = inspected = undefined;
      message();
      scheduleDraw();
      // An empty file can grow externally, refresh its size on an explicit retry.
      if (file && !file.size && !inspectorPending) void readInspector();
      return;
    }
    if (!file?.size || opening) return;
    const page = width * geometry.visible;
    const positions = {
      ArrowLeft: cursor - 1, ArrowRight: cursor + 1, ArrowUp: cursor - width, ArrowDown: cursor + width,
      PageUp: cursor - page, PageDown: cursor + page, Home: 0, End: file.size - 1,
    };
    if (!Object.hasOwn(positions, event.key)) return;
    event.preventDefault();
    const point = clamp(positions[event.key], 0, file.size - 1);
    select(event.shiftKey ? anchor : point, point);
    reveal(point);
  });
  scroller.addEventListener('pointerdown', event => {
    const cell = event.target.closest('[data-offset]');
    if (!cell || event.button !== 0 || opening || drag) return;
    event.preventDefault();
    const point = Number(cell.dataset.offset);
    scroller.focus({ preventScroll: true });
    select(event.shiftKey ? anchor : point, point);
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
    scroller.setPointerCapture(event.pointerId);
  });
  scroller.addEventListener('pointermove', event => {
    if (event.pointerId !== drag?.id) return;
    drag.x = event.clientX;
    drag.y = event.clientY;
    moveDrag();
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) scroller.addEventListener(type, event => {
    if (event.pointerId === drag?.id) stopDrag();
  });

  updateFileSize();
  renderSelection();
  return { setActive(value) {
    if (active === value) return;
    active = value;
    if (active) updateGeometry();
    else { cancelSearch(); stopDrag(); view.classList.remove('is-dropping'); }
  } };
}
