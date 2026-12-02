import assert from 'node:assert/strict';
import {mkdtemp,writeFile,mkdir,rm} from 'node:fs/promises';
import {createRequire} from 'node:module';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const require=createRequire(import.meta.url);
const {_electron:electron}=require('playwright');
const root=path.resolve(fileURLToPath(new URL('../',import.meta.url)));
const installed=process.argv[2];
const temp=await mkdtemp(path.join(os.tmpdir(),'tools-workbench-'));
const profile=path.join(temp,'profile');
const evidence=path.join(root,'test-output','suite');
const source=path.join(temp,'台架巡检.txt');
let desktop, child;
try{
  await mkdir(profile,{recursive:true});
  await mkdir(evidence,{recursive:true});
  await writeFile(source,'[设备信息]\r\necho "设备状态"\r\n\r\n[接口]\r\necho "检查"\r\n');
  await writeFile(path.join(profile,'session.json'),JSON.stringify({paths:[source],active:source}));
  const env={...process.env};
  delete env.ELECTRON_RUN_AS_NODE;
  desktop=await electron.launch({
    ...(installed?{executablePath:installed}:{}),
    args:[...(installed?[]:[root]),'--user-data-dir='+profile],
    cwd:root,
    env,
    timeout:45000,
  });
  child=desktop.process();
  const page=await desktop.firstWindow();
  page.setDefaultTimeout(15000);
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  const command=page.getByRole('tab',{name:'命令定向'});
  const collector=page.getByRole('tab',{name:'日志采集'});
  const editor=page.locator('#editor');
  const rail=page.locator('.suite-rail');
  const drawer=page.locator('#drawerToggle');
  const catalog=page.getByRole('dialog',{name:'全部工具'});
  const search=catalog.getByRole('searchbox',{name:'搜索工具'});
  const order=()=>rail.locator('[role=tab]').evaluateAll(tabs=>tabs.map(tab=>tab.id));
  async function dragTab(from,to,{cancel=false,after=false}={}){
    const source=await from.boundingBox(),target=await to.boundingBox();
    await page.mouse.move(source.x+source.width/2,source.y+source.height/2);
    await page.mouse.down();
    await page.mouse.move(target.x+target.width/2,target.y+target.height*(after ? .75 : .25),{steps:6});
    await rail.locator('.rail-ghost').waitFor();
    await rail.locator(after?'.drop-after':'.drop-before').waitFor();
    if(cancel)await page.keyboard.press('Escape');
    await page.mouse.up();
    await rail.locator('.rail-ghost').waitFor({state:'detached'});
  }
  await command.waitFor();
  await page.waitForFunction(()=>document.querySelector('#fileName').textContent==='台架巡检.txt');
  assert.match(await editor.inputValue(),/echo "设备状态"/);
  assert.equal(await rail.evaluate(el=>el.getBoundingClientRect().width),48);
  assert.equal(await page.locator('.suite-titlebar').evaluate(el=>el.getBoundingClientRect().height),40);
  assert.equal(await page.locator('#bgChip').isHidden(),true);
  assert.equal(await rail.locator('.rail-dot:visible').count(),0);
  await dragTab(collector,command,{cancel:true});
  assert.deepEqual(await order(),['commandTab','collectorTab']);
  await dragTab(collector,command);
  assert.deepEqual(await order(),['collectorTab','commandTab']);
  assert.equal(await command.getAttribute('aria-selected'),'true');
  await drawer.click();
  assert.equal(await rail.evaluate(el=>el.getBoundingClientRect().width),210);
  await dragTab(command,collector);
  assert.deepEqual(await order(),['commandTab','collectorTab']);
  assert.equal(await page.evaluate(()=>localStorage.getItem('tools-suite-pinned')),'["command","collector"]');
  await drawer.click();
  const selected=await editor.evaluate(el=>{
    const start=el.value.indexOf('设备状态');
    el.setSelectionRange(start,start+4);
    el.dispatchEvent(new Event('select',{bubbles:true}));
    return [el.selectionStart,el.selectionEnd];
  });
  await page.screenshot({path:path.join(evidence,'command.png')});
  await collector.click();
  const expected=process.platform==='win32'?'等待选择会话':'窗口采集仅支持 Windows';
  await page.waitForFunction(stage=>document.querySelector('#logStage').textContent===stage,expected);
  assert.equal(await page.locator('#logAction').isDisabled(),true);
  if(process.platform==='win32'){
    assert.equal(await page.locator('#logTarget').isEnabled(),true);
    assert.match(await page.locator('#logOutputPath').textContent(),/LogCollector$/);
  }
  await page.screenshot({path:path.join(evidence,'collector.png')});
  await page.locator('#helpButton').click();
  await page.getByRole('dialog',{name:'采集指定会话的日志'}).waitFor();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+K');
  await search.fill('绑定终端');
  assert.equal(await catalog.locator('.suite-catalog-item').count(),1);
  await catalog.getByRole('button',{name:'取消固定 · 命令定向'}).click();
  assert.deepEqual(await order(),['collectorTab']);
  await catalog.getByRole('button',{name:'固定到左侧栏 · 命令定向'}).click();
  assert.deepEqual(await order(),['collectorTab','commandTab']);
  await search.press('Escape');
  await catalog.waitFor({state:'hidden'});
  await page.locator('#titleSwitcher').click();
  await search.waitFor();
  await page.keyboard.press('Escape');
  await page.locator('#toolCatalogButton').click();
  await search.fill('cmd send');
  await search.press('Enter');
  await editor.waitFor({state:'visible'});
  assert.deepEqual(await editor.evaluate(el=>[el.selectionStart,el.selectionEnd]),selected);
  await command.focus();
  await page.keyboard.press('ArrowDown');
  assert.equal(await collector.getAttribute('aria-selected'),'true');
  await page.locator('#themeButton').click();
  const theme=await page.locator('html').getAttribute('data-theme');
  await rail.getByRole('button',{name:'偏好设置'}).click();
  assert.equal(await page.locator(`#settingsDialog button[data-theme="${theme}"]`).getAttribute('aria-pressed'),'true');
  await page.keyboard.press('Escape');
  await page.locator('#themeButton').click();
  const initial=await page.locator('#pinButton').getAttribute('aria-pressed');
  await page.locator('#pinButton').click();
  await page.waitForFunction(before=>document.querySelector('#pinButton').getAttribute('aria-pressed')!==before,initial);
  await page.locator('#pinButton').click();
  assert.deepEqual(errors,[]);
  await page.locator('#closeWindow').click();
  await new Promise((resolve,reject)=>{
    if(child.exitCode!==null){resolve();return;}
    const timer=setTimeout(()=>reject(new Error('窗口关闭超时')),10000);
    child.once('exit',()=>{clearTimeout(timer);resolve();});
  });
  assert.equal(child.exitCode,0);
  console.log('Title bar, drawer, rail reorder, theme, tool switching, editor selection, log engine startup, pin and app exit passed.');
}finally{
  if(child&&child.exitCode===null)await desktop.close().catch(()=>child.kill());
  await rm(temp,{recursive:true,force:true,maxRetries:4,retryDelay:200});
}
