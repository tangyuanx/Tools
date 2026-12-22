import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, open, rm, truncate, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright';

const root = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const evidence = process.argv[2] && path.resolve(root, process.argv[2]);
const executablePath = process.argv[3] && path.resolve(root, process.argv[3]);
const output = path.join(root, 'test-output');
if (evidence && !evidence.startsWith(output + path.sep)) throw new Error('Save evidence under test-output.');
if (evidence) await mkdir(evidence, { recursive: true });
await mkdir(output, { recursive: true });
const temp = await mkdtemp(path.join(output, 'hex-electron-'));
const profile = path.join(temp, 'profile');
const sample = path.join(temp, 'inspection.data');
const empty = path.join(temp, 'empty');
const large = path.join(temp, 'large.bin');
const boundary = 1024 * 1024 - 2;
const largeOffset = 0x100000020;
const bytes = Buffer.alloc(2 * 1024 * 1024 + 32);
Buffer.from([0xFF, 0xFF, 0, 0x20, 0x41, 0x7E, 0x7F, 0xFE, 0x3F, 0x80, 0, 0]).copy(bytes);
Buffer.from('CrossBlock').copy(bytes, boundary);
Buffer.from('CrossBlock').copy(bytes, boundary + 1024 * 1024);
let app, page;
try {
  await writeFile(sample, bytes);
  await writeFile(empty, '');
  await writeFile(large, '');
  if (process.platform === 'win32') {
    execFileSync('fsutil.exe', ['sparse', 'setflag', large], { windowsHide: true });
    execFileSync('fsutil.exe', ['sparse', 'queryflag', large], { windowsHide: true });
  }
  const handle = await open(large, 'r+');
  try {
    await handle.write(Buffer.from('SPARSE'), 0, 6, largeOffset);
    await handle.write(Buffer.from([0xA5]), 0, 1, largeOffset + 0x31);
  } finally { await handle.close(); }

  const env = { ...process.env, ELECTRON_LOG_FILE: path.join(temp, 'electron.log'), TMP: temp, TEMP: temp };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await electron.launch({ executablePath, args: [...(executablePath ? [] : [root]), '--user-data-dir=' + profile, '--workbench-background-suite'], env, cwd: root, timeout: 30000 });
  const child = app.process();
  page = await app.firstWindow();
  page.setDefaultTimeout(6500);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const stats = () => app.evaluate(() => globalThis.hexFixture);
  await app.evaluate(({ dialog }, { sample, temp }) => {
    const state = globalThis.hexFixture = { opens: [], closes: [], reads: [], dialog: [], failRead: false, selection: [] };
    const fs = process.mainModule.require('node:fs/promises');
    const open = fs.open;
    fs.open = async (name, ...args) => {
      const handle = await open(name, ...args);
      if (typeof name !== 'string' || !name.startsWith(temp) || name.includes('profile')) return handle;
      state.opens.push([name, args[0]]);
      const read = handle.read.bind(handle);
      const close = handle.close.bind(handle);
      handle.read = async (buffer, offset, length, position) => {
        state.reads.push([name, position, length]);
        if (state.failRead) throw new Error('测试读取错误');
        return read(buffer, offset, length, position);
      };
      handle.close = async () => { state.closes.push(name); return close(); };
      return handle;
    };
    state.selection = [sample];
    dialog.showOpenDialog = async (parent, options) => {
      state.dialog.push({ parent: parent.id, options });
      return { canceled: !state.selection.length, filePaths: state.selection };
    };
  }, { sample, temp });

  const awaitText = (selector, text) => page.waitForFunction(([selector, text]) => document.querySelector(selector)?.textContent.includes(text), [selector, text], { timeout: 6500 });
  const hex = page.getByRole('tab', { name: '二进制查看' });
  const scroll = page.locator('#hexScroll');
  const offset = page.locator('#hexOffset');
  const search = page.locator('#hexQuery');
  const cell = (column, n) => scroll.locator(`.hex-${column} [data-offset="${n}"]`);
  const clipboard = () => app.evaluate(({ clipboard }) => clipboard.readText());
  async function jump(value) {
    await offset.fill(String(value));
    await offset.press('Enter');
  }
  const cdp = await page.context().newCDPSession(page);
  async function drop(file) {
    const { x, y } = await scroll.boundingBox();
    const data = { items: [], files: [file], dragOperationsMask: 1 };
    for (const type of ['dragEnter', 'dragOver', 'drop']) {
      await cdp.send('Input.dispatchDragEvent', { type, x: x + 40, y: y + 70, data });
    }
  }
  async function resize(width, height) {
    await app.evaluate(({ BrowserWindow }, [width, height]) => BrowserWindow.getAllWindows()[0].setContentSize(width, height), [width, height]);
    await page.waitForFunction(([width, height]) => innerWidth === width && innerHeight === height, [width, height]);
  }

  await page.locator('#commandTab').waitFor();
  await page.keyboard.press('Control+k');
  await page.getByRole('searchbox', { name: '搜索工具' }).fill('hex viewer');
  await page.getByRole('searchbox', { name: '搜索工具' }).press('Enter');
  assert.equal(await hex.getAttribute('aria-selected'), 'true');
  await page.getByRole('button', { name: '使用说明' }).click();
  await page.getByRole('dialog', { name: '二进制查看使用说明' }).waitFor();
  await page.getByRole('button', { name: '知道了' }).click();
  await awaitText('#hexEmpty', '拖到这里');

  // Renderer code cannot supply a filename or synthesize an authorized native drop.
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.items.add(new File(['fake'], 'fake.bin'));
    document.getElementById('hexScroll').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }));
    if ('openDroppedHex' in window.desktop || 'ipcRenderer' in window) throw new Error('Unexpected privileged API');
  });
  assert.deepEqual((await stats()).opens, []);
  await page.locator('#hexOpen').click();
  await awaitText('#hexName', 'inspection.data');
  await cell('bytes', 0).waitFor();
  const dialog = (await stats()).dialog[0];
  assert.ok(dialog.parent > 0);
  assert.deepEqual(dialog.options.properties, ['openFile']);
  assert.equal(dialog.options.filters, undefined);
  const initial = await stats();
  assert.equal(initial.opens[0][1] & 3, 0);
  assert.ok(initial.reads.every(([, start, length]) => start <= 8192 && length <= 16 * 1024));
  await app.evaluate(() => { globalThis.hexFixture.selection = []; });
  await page.locator('#hexOpen').click();
  await page.waitForFunction(() => !document.querySelector('#hexOpen').disabled);
  assert.equal(await page.locator('#hexName').textContent(), 'inspection.data');

  assert.equal(await cell('ascii', 3).textContent(), ' ');
  assert.equal(await cell('ascii', 4).textContent(), 'A');
  assert.equal(await cell('ascii', 5).textContent(), '~');
  assert.equal(await cell('ascii', 6).textContent(), '.');
  assert.match(await cell('bytes', 2).getAttribute('class'), /b-zero/);
  await awaitText('[data-hex-value="uint64"] code', '0xFE7F7E412000FFFF');
  await page.getByRole('button', { name: '大端 BE' }).click();
  await awaitText('[data-hex-value="uint64"] code', '0xFFFF0020417E7FFE');
  await page.locator('[data-hex-value="uint64"]').click();
  assert.equal(await clipboard(), '0xFFFF0020417E7FFE');
  await awaitText('#hexBitText', '1111 1111');
  await jump(8);
  await awaitText('[data-hex-value="float32"] code', '1');
  await cell('ascii', 0).click();
  await awaitText('#hexCurrent', '0x00000000');
  const [start, end] = await Promise.all([cell('bytes', 0).boundingBox(), cell('bytes', 7).boundingBox()]);
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 5 });
  await page.mouse.up();
  await awaitText('#hexSelection', '8 字节');
  assert.equal(await scroll.locator('.hex-ascii .b-sel').count(), 8);
  await page.locator('#hexCopy').click();
  await page.waitForFunction(() => document.querySelector('#hexCopy').classList.contains('copied'));
  assert.equal(await clipboard(), 'FF FF 00 20 41 7E 7F FE');
  await page.locator('#hexRadix').click();
  await page.waitForFunction(() => document.querySelector('[data-radix-field="hex"]').value === '0xFFFF0020417E7FFE');
  assert.equal(await page.locator('[data-radix-field="dec"]').inputValue(), String(0xFFFF0020417E7FFEn));
  await hex.click();
  await cell('bytes', 0).click();
  await cell('bytes', 8).click({ modifiers: ['Shift'] });
  await page.locator('#hexRadix').click();
  await page.waitForFunction(() => document.querySelector('[data-radix-field="hex"]').value.split(' ').length === 9);
  assert.equal(await page.locator('[data-radix-field="hex"]').inputValue(), '0xFF 0xFF 0x00 0x20 0x41 0x7E 0x7F 0xFE 0x3F');
  await hex.click();
  await page.getByRole('button', { name: '8B' }).click();
  assert.equal(await scroll.locator('#hexColumns span').count(), 8);
  await page.getByRole('button', { name: '32B' }).click();
  assert.equal(await scroll.locator('#hexColumns span').count(), 32);
  await page.getByRole('button', { name: '16B' }).click();
  await jump('0x0');
  await search.fill(Buffer.from('CrossBlock').toString('hex'));
  await search.press('Enter');
  await awaitText('#hexCurrent', '0x000FFFFE');
  await page.locator('#hexNext').click();
  await awaitText('#hexCurrent', '0x001FFFFE');
  await search.press('Shift+Enter');
  await awaitText('#hexCurrent', '0x000FFFFE');
  await page.locator('#hexFindMode').selectOption('ascii');
  await search.fill('CrossBlock');
  await search.press('Enter');
  await awaitText('#hexStatus', '找到匹配');
  await awaitText('#hexSelection', '10 字节');
  assert.equal(await cell('ascii', boundary).textContent(), 'C');

  await resize(1180, 680);
  if (evidence) await page.screenshot({ path: path.join(evidence, 'hex-wide-light.png'), animations: 'disabled' });
  await resize(560, 440);
  await page.locator('#themeButton').click();
  const layout = await page.evaluate(() => {
    const left = document.querySelector('.hex-left').getBoundingClientRect();
    const right = document.querySelector('.hex-right').getBoundingClientRect();
    return [right.top >= left.bottom, document.querySelector('#hexQuery').offsetWidth > 0,
      document.querySelector('.title-right').getBoundingClientRect().right <= innerWidth,
      document.querySelector('#hexScroll').clientHeight > 85];
  });
  if (evidence) await page.screenshot({ path: path.join(evidence, 'hex-narrow-dark.png'), animations: 'disabled' });
  const titlebar = await page.evaluate(() =>
    Object.fromEntries(['.suite-titlebar', '#toolShortcuts', '.caption-drag', '.title-right', '#closeWindow'].map(selector => {
      const { x, width, right } = document.querySelector(selector).getBoundingClientRect();
      return [selector, { x, width, right }];
    })));
  assert.deepEqual(layout, [true, true, true, true], JSON.stringify(titlebar));
  await resize(1180, 680);

  await drop(large);
  await awaitText('#hexName', 'large.bin');
  await cell('bytes', 0).waitFor();
  const beforeJump = (await stats()).reads.filter(([name]) => name === large);
  assert.ok(beforeJump.length > 0 && beforeJump.every(([, position, length]) => position === 0 && length <= 16 * 1024));
  await jump('0x100000020');
  await awaitText('#hexCurrent', '0x100000020 (4,294,967,328)');
  await cell('ascii', largeOffset).waitFor();
  assert.equal(await cell('ascii', largeOffset).textContent(), 'S');
  assert.ok((await stats()).reads.some(([name, position, length]) => name === large && position >= 0xFFFF0000 && length <= 16 * 1024));
  await scroll.evaluate(node => { node.scrollTop = 0; });
  await cell('bytes', 0).waitFor();
  await scroll.evaluate(node => { node.scrollTop = node.scrollHeight; });
  await cell('bytes', largeOffset + 0x31).waitFor();
  assert.equal(await cell('bytes', largeOffset + 0x31).textContent(), 'A5');
  await jump(largeOffset + 0x31);
  await awaitText('[data-hex-value="byte"] code', '165 / -91');
  await awaitText('[data-hex-value="uint16"] code', '—');
  await scroll.press('Shift+Home');
  await page.locator('#hexCopy').click();
  await awaitText('#hexStatus', '选区超过 64 KiB');

  await scroll.press('Control+Home');
  await page.locator('#hexFindMode').selectOption('ascii');
  await search.fill('never-present');
  await search.press('Enter');
  await awaitText('#hexStatus', '正在查找');
  await search.press('Escape');
  await awaitText('#hexStatus', '查找已停止');

  await app.evaluate(() => { globalThis.hexFixture.failRead = true; });
  await scroll.press('r');
  await awaitText('#hexStatus', '测试读取错误');
  await app.evaluate(() => { globalThis.hexFixture.failRead = false; });
  await scroll.press('r');
  await cell('bytes', 0).waitFor();
  await truncate(large, 2);
  await scroll.press('r');
  await awaitText('#hexFileBytes', '2 B');
  await drop(empty);
  await awaitText('#hexEmpty', '空文件');
  assert.deepEqual((await stats()).closes, [sample, large]);
  await page.reload();
  await hex.click();
  await awaitText('#hexEmpty', '拖到这里');
  assert.deepEqual((await stats()).closes, [sample, large, empty]);
  await drop(sample);
  await cell('bytes', 0).waitFor();
  const reader = await page.evaluate(() => window.desktop.readHex(1, 0, 1));
  assert.equal(reader, null);
  assert.deepEqual(errors, []);
  const exit = once(child, 'exit');
  await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0];
    window.webContents.once('destroyed', () => {
      if (globalThis.hexFixture.closes.at(-1) === globalThis.hexFixture.opens.at(-1)[0]) return;
      process.exitCode = 1;
    });
    window.destroy();
  });
  assert.equal((await exit)[0], 0);
  console.log('PASS Electron/Playwright: catalog, help, open and cancel, trusted drop, selection, copy, endian/radix, two-way cross-chunk search, narrow layouts, sparse >4 GiB, bounded reads, cancellation, error, EOF, truncation and lifecycle.');
} finally {
  await app?.close().catch(() => {});
  await rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
