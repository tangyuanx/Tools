import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {mkdtemp,writeFile,readFile,mkdir,rm,stat} from 'node:fs/promises';
import {createRequire} from 'node:module';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const require=createRequire(import.meta.url);
const {_electron:electron}=require('playwright');
const root=path.resolve(fileURLToPath(new URL('../',import.meta.url)));
const installed=process.argv[2]?path.resolve(process.argv[2]):undefined;
const temp=await mkdtemp(path.join(os.tmpdir(),'tools-workbench-'));
const profile=path.join(temp,'profile');
const evidence=path.join(root,'test-output','suite');
const source=path.join(temp,'台架巡检.txt');
const second=path.join(temp,'专项夹具','校验清单.txt');
let desktop, child;
const errors=[];
async function launch(){
  const env={...process.env};
  delete env.ELECTRON_RUN_AS_NODE;
  desktop=await electron.launch({
    ...(installed?{executablePath:installed}:{}),
    args:[...(installed?[]:[root]),'--user-data-dir='+profile,'--workbench-background-suite'],
    cwd:root,
    env,
    timeout:45000,
  });
  child=desktop.process();
  const page=await desktop.firstWindow();
  assert.deepEqual(await desktop.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()
    .map(window=>[window.isVisible(),window.isFocused(),window.webContents.isOffscreen()])),[[false,false,true]]);
  page.setDefaultTimeout(15000);
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',message=>{
    if(/Content Security Policy/i.test(message.text()))errors.push(message.text());
  });
  await page.exposeFunction('recordSuiteCspViolation',message=>errors.push(message));
  await page.evaluate(()=>{
    document.addEventListener('securitypolicyviolation',event=>{
      void window.recordSuiteCspViolation(`${event.violatedDirective}: ${event.blockedURI}`);
    });
  });
  return page;
}
async function closeApp(page){
  await page.locator('#closeWindow').click();
  await new Promise((resolve,reject)=>{
    if(child.exitCode!==null||child.signalCode!==null){resolve();return;}
    const timer=setTimeout(()=>reject(new Error('窗口关闭超时')),10000);
    child.once('exit',()=>{clearTimeout(timer);resolve();});
  });
  assert.equal(child.exitCode,0);
}
try{
  await mkdir(profile,{recursive:true});
  await mkdir(evidence,{recursive:true});
  await mkdir(path.dirname(second));
  await writeFile(second,`[协作]\n# 注释\n// 注释\n; 注释\n\necho "校验" ${'x'.repeat(220)} 末尾词\n`);
  await writeFile(source,'[设备信息]\r\necho "设备状态"\r\n\r\n[接口]\r\necho "检查"\r\n');
  await writeFile(path.join(profile,'session.json'),JSON.stringify({paths:[source],active:source}));
  const scheduleFile=path.join(profile,'schedules.json');
  await writeFile(scheduleFile,JSON.stringify({
    version:2,groups:[{id:'bench',name:'台架'}],
    jobs:[
      {id:'inspection',name:'设备巡检',commands:['echo inspection'],periodMs:5000,groupId:'bench'},
      {id:'verification',name:'夹具校验',commands:['echo verification'],periodMs:30000},
    ],
  }));
  const page=await launch();
  const command=page.getByRole('tab',{name:'命令定向'});
  const collector=page.getByRole('tab',{name:'日志采集'});
  const timestamp=page.getByRole('tab',{name:'时间换算'});
  const radix=page.getByRole('tab',{name:'进制转换'});
  const checksum=page.getByRole('tab',{name:'校验与编码'});
  const utilityTabs=['timestampTab','radixTab','checksumTab'];
  const editor=page.locator('#editor');
  const rail=page.locator('.suite-rail');
  const drawer=page.locator('#drawerToggle');
  const catalog=page.getByRole('dialog',{name:'全部工具'});
  const search=catalog.getByRole('searchbox',{name:'搜索工具'});
  const order=()=>rail.locator('[role=tab]').evaluateAll(tabs=>tabs.map(tab=>tab.id));
  async function resize(width,height=640){
    await desktop.evaluate(({BrowserWindow},[width,height])=>BrowserWindow.getAllWindows()[0].setContentSize(width,height),[width,height]);
    await page.waitForFunction(([width,height])=>innerWidth===width&&innerHeight===height,[width,height]);
  }
  const screenshot=name=>page.screenshot({path:path.join(evidence,name+'.png'),animations:'disabled'});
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
  assert.deepEqual(await order(),['commandTab','collectorTab',...utilityTabs]);
  // Reopen an existing Batch 4 profile to exercise one-time pin migration.
  await page.evaluate(()=>{
    localStorage.setItem('tools-suite-pinned','["collector","command"]');
    localStorage.removeItem('tools-suite-pinned-offline-tools');
  });
  await page.reload();
  await command.waitFor();
  assert.deepEqual(await order(),['collectorTab','commandTab',...utilityTabs]);
  await dragTab(command,collector);
  await dragTab(checksum,timestamp);
  assert.deepEqual(await order(),['commandTab','collectorTab','checksumTab','timestampTab','radixTab']);
  await dragTab(checksum,radix,{after:true});
  await dragTab(timestamp,collector);
  await dragTab(radix,timestamp);
  assert.deepEqual(await order(),['commandTab','radixTab','timestampTab','collectorTab','checksumTab']);
  await dragTab(collector,radix);
  await dragTab(timestamp,radix);
  await page.waitForFunction(()=>document.querySelector('#fileName').textContent==='台架巡检.txt');
  assert.match(await editor.inputValue(),/echo "设备状态"/);
  assert.equal(await rail.evaluate(el=>el.getBoundingClientRect().width),48);
  assert.equal(await page.locator('.suite-titlebar').evaluate(el=>el.getBoundingClientRect().height),40);
  assert.equal(await page.locator('#bgChip').isHidden(),true);
  assert.equal(await rail.locator('.rail-dot:visible').count(),0);
  await dragTab(collector,command,{cancel:true});
  assert.deepEqual(await order(),['commandTab','collectorTab',...utilityTabs]);
  await dragTab(collector,command);
  assert.deepEqual(await order(),['collectorTab','commandTab',...utilityTabs]);
  assert.equal(await command.getAttribute('aria-selected'),'true');
  await drawer.click();
  assert.equal(await rail.evaluate(el=>el.getBoundingClientRect().width),210);
  await dragTab(command,collector);
  assert.deepEqual(await order(),['commandTab','collectorTab',...utilityTabs]);
  assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('tools-suite-pinned'))),
    ['command','collector','timestamp','radix','checksum']);
  await drawer.click();
  const railTip=radix.locator('.rail-tip');
  await radix.hover();
  await page.waitForFunction(el=>getComputedStyle(el).opacity==='1',await railTip.elementHandle());
  await radix.click();
  assert.equal(await railTip.evaluate(el=>getComputedStyle(el).opacity),'0');
  await command.click();
  await drawer.click();
  await command.focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  assert.equal(await command.evaluate(el=>el.matches(':focus-visible')&&parseFloat(getComputedStyle(el).outlineOffset)>0),true);
  await drawer.click();
  const view=page.locator('#commandView');
  const header=view.locator('.sheet-header');
  const footer=view.locator('.sheet-footer');
  const fileButton=page.locator('.doc-trigger');
  const docs=page.getByRole('dialog',{name:'切换 TXT 文件'});
  const docSearch=docs.getByRole('searchbox');
  const sceneToggle=page.getByRole('button',{name:'场景',exact:true});
  const findBar=page.locator('.find-pill');
  const settingsDialog=page.getByRole('dialog',{name:'发送设置'});
  const target=footer.locator('.target-anchor');
  const commandTarget=target.locator('.target-drag-zone');
  const targetMeasurements=[];
  async function assertTarget(button,{unbound=false,record=false}={}){
    await page.mouse.move(0,0);
    const sizes=await button.evaluate(el=>{
      const puck=el.querySelector('.target-puck'),svg=puck.querySelector('svg');
      const rect=node=>[node.getBoundingClientRect().width,node.getBoundingClientRect().height];
      return {
        button:el.id,viewport:innerWidth,theme:document.documentElement.dataset.theme,
        hitArea:rect(el),puck:[puck.offsetWidth,puck.offsetHeight],
        icon:[parseFloat(getComputedStyle(svg).width),parseFloat(getComputedStyle(svg).height)],
        border:['Top','Right','Bottom','Left'].map(side=>getComputedStyle(el.closest('#targetAnchor')||el)[`border${side}Style`]),
      };
    });
    const height=sizes.button==='targetButton'?34:sizes.button==='scheduleTarget'&&sizes.viewport<=680?32:36;
    assert.equal(sizes.hitArea[1],height);
    assert.deepEqual(sizes.puck,[26,26]);
    assert.deepEqual(sizes.icon,[15,15]);
    assert.ok(sizes.border.every(style=>style===(unbound?'dashed':'solid')),JSON.stringify(sizes));
    if(unbound)assert.ok(sizes.hitArea[0]>=184,JSON.stringify(sizes));
    if(record)targetMeasurements.push(sizes);
  }
  async function at560InBothThemes(fn){
    const [width,height,original]=await page.evaluate(()=>[innerWidth,innerHeight,document.documentElement.dataset.theme]);
    await resize(560);
    for(const theme of ['light','dark']){
      if(await page.locator('html').getAttribute('data-theme')!==theme)await page.locator('#themeButton').click();
      await fn(theme);
    }
    if(await page.locator('html').getAttribute('data-theme')!==original)await page.locator('#themeButton').click();
    await resize(width,height);
  }

  assert.equal(await view.locator('.action-sidebar').count(),0);
  assert.equal(await header.evaluate(el=>el.getBoundingClientRect().height),48);
  assert.equal(await footer.evaluate(el=>el.getBoundingClientRect().height),44);
  assert.equal(await sceneToggle.getAttribute('aria-expanded'),'true');
  assert.equal(await sceneToggle.evaluate(el=>getComputedStyle(el).backgroundColor),'rgba(0, 0, 0, 0)');
  const paletteColor=async(el,token)=>{
    const probe=document.createElement('span');
    probe.style.color=`var(${token})`;
    el.after(probe);
    const color=getComputedStyle(probe).color;
    probe.remove();
    getComputedStyle(el).backgroundColor;
    await Promise.allSettled(el.getAnimations().map(animation=>animation.finished));
    return [getComputedStyle(el).backgroundColor,color];
  };
  const assertBackground=async(locator,token)=>{
    const [actual,expected]=await locator.evaluate(paletteColor,token);
    assert.equal(actual,expected);
  };
  async function assertDialogLayout(dialog){
    await dialog.waitFor();
    const result=await dialog.evaluate(el=>{
      const rect=el.getBoundingClientRect();
      const overflowing=[document.documentElement,el,...el.querySelectorAll(
        '.dialog-heading,.settings-body,.help-content,.dialog-footer,.close-actions,#updateBody,#updateNotes,.update-actions,.catalog-search,.suite-catalog-list,.catalog-footer',
      )].filter(node=>node.clientWidth&&node.scrollWidth>node.clientWidth).map(node=>node.id||node.className);
      return {withinWindow:rect.x>=0&&rect.right<=innerWidth&&rect.y>=0&&rect.bottom<=innerHeight,overflowing};
    });
    assert.deepEqual(result,{withinWindow:true,overflowing:[]});
  }
  async function assertFlatDialog(dialog,panel){
    await assertDialogLayout(dialog);
    await assertBackground(dialog,'--mica');
    await assertBackground(dialog.locator(panel),'--sheet');
    assert.deepEqual(await dialog.evaluate(el=>{
      const style=getComputedStyle(el);
      return [style.boxShadow,style.borderWidth,style.borderRadius];
    }),['none','0px','10px']);
  }
  await assertBackground(fileButton,'--fill-soft');
  await assertBackground(target,'--fill-soft');
  await assertBackground(target.locator('.target-puck'),'--pri');
  await assertBackground(page.locator('#editorArea'),'--sheet');
  await sceneToggle.click();
  assert.equal(await page.locator('#scenePane').isHidden(),true);
  await page.mouse.move(0,0);
  await assertBackground(sceneToggle,'--fill-soft');
  await sceneToggle.click();
  await page.locator('#scenePane').getByRole('button',{name:/接口/}).click();
  assert.equal(await page.locator('#scenePane [aria-current=location]').getAttribute('title'),'接口');
  assert.equal(await page.locator('#positionText').textContent(),'行 4，列 1');

  // Replace only the system picker in this test. The app opens, saves and closes
  // real temporary files through its normal IPC and file store.
  await desktop.evaluate(({dialog},file)=>{
    dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});
  },second);
  await fileButton.click();
  await docs.waitFor();
  assert.equal(await docSearch.evaluate(el=>el===document.activeElement),true);
  assert.match(await docs.locator('.doc-row-meta').textContent(),/2 条命令 · UTF-8 · CRLF/);
  await docs.getByRole('button',{name:'打开 TXT 文件…'}).click();
  await page.waitForFunction(()=>document.querySelector('#fileName').textContent==='校验清单.txt');
  assert.equal(await page.locator('#openFileCount').textContent(),'2');
  await fileButton.click();
  await docSearch.fill('专项夹具');
  assert.equal(await docs.locator('.doc-row').count(),1);
  assert.match(await docs.locator('.doc-row-dir').getAttribute('title'),/专项夹具$/);
  assert.match(await docs.locator('.doc-row-meta').textContent(),/1 条命令 · UTF-8 · LF/);
  await docSearch.fill('无此文件');
  assert.equal(await docs.getByText('没有匹配的文件').isVisible(),true);
  await docSearch.press('Escape');
  assert.equal(await docs.isHidden(),true);
  assert.equal(await fileButton.getAttribute('aria-expanded'),'false');

  await page.keyboard.press('Control+F');
  const longFindInput=findBar.getByRole('textbox',{name:'查找文本'});
  await longFindInput.fill('末尾词');
  const longMatch=await page.locator('.find-current').boundingBox();
  const longScroller=await page.locator('#editorScroller').boundingBox();
  assert.ok(longMatch.x+longMatch.width<=longScroller.x+longScroller.width);
  assert.ok(await page.locator('#editorScroller').evaluate(el=>el.scrollLeft>0));
  await longFindInput.press('Escape');
  await editor.evaluate(el=>el.setSelectionRange(0,0));

  await editor.focus();
  await page.keyboard.insertText('echo added\n');
  assert.equal(await page.locator('#dirtyDot').isVisible(),true);
  assert.equal(await header.getByRole('button',{name:'保存',exact:true}).evaluate(el=>el.classList.contains('is-dirty')),true);
  await page.keyboard.press(process.platform==='darwin'?'Meta+z':'Control+z');
  assert.equal(await page.locator('#dirtyDot').isHidden(),true);
  await page.keyboard.insertText('echo added\n');
  await fileButton.click();
  const secondRow=docs.locator('.doc-row').filter({hasText:'校验清单.txt'});
  assert.equal(await secondRow.getByText('未保存',{exact:true}).isVisible(),true);
  assert.match(await secondRow.locator('.doc-row-meta').textContent(),/2 条命令/);
  await secondRow.hover();
  await secondRow.getByRole('button',{name:'关闭 校验清单.txt'}).click();
  const closeFile=page.getByRole('dialog',{name:'保存文件修改？'});
  await assertFlatDialog(closeFile,'#closeDescription');
  await closeFile.getByRole('button',{name:'取消'}).click();
  assert.equal(await page.locator('#dirtyDot').isVisible(),true);
  await header.getByRole('button',{name:'保存',exact:true}).click();
  await page.locator('#dirtyDot').waitFor({state:'hidden'});
  assert.match(await readFile(second,'utf8'),/^echo added\n/);

  const schedules=page.locator('#schedulesDialog');
  const openSchedules=()=>header.getByRole('button',{name:'定时发送',exact:true}).click();
  const scheduleCommands=schedules.locator('#scheduleCommands');
  const editScheduleName=schedules.getByRole('textbox',{name:'任务名称'});
  const editorPickButton=schedules.getByRole('button',{name:'去编辑区框选 →'});
  const banner=page.locator('#editorPickBanner');
  const checklist=schedules.locator('#scheduleFilePicker');
  const chooseFromFile=schedules.getByRole('button',{name:'从文件勾选 ▾'});
  const bench=schedules.getByRole('region',{name:'台架',exact:true});
  const ungrouped=schedules.getByRole('region',{name:'未分组',exact:true});
  await openSchedules();
  await schedules.waitFor();
  await assertBackground(schedules.locator('.schedule-sidebar'),'--sheet-sub');
  await assertBackground(bench,'--sheet');
  const fold=bench.locator('.schedule-group-fold');
  const job=bench.getByRole('button',{name:'编辑 设备巡检'});
  await job.waitFor();
  await fold.click();
  assert.equal(await fold.getAttribute('aria-expanded'),'false');
  assert.equal(await job.isHidden(),true);
  await fold.click();
  assert.equal(await fold.getAttribute('aria-expanded'),'true');
  await job.waitFor();
  await bench.getByRole('button',{name:'全开',exact:true}).click();
  await schedules.getByRole('alert').filter({hasText:'设备巡检'}).waitFor();
  assert.equal(await bench.getByRole('button',{name:'全停',exact:true}).isDisabled(),true);
  await schedules.getByRole('button',{name:'新建分组'}).click();
  await schedules.getByRole('textbox',{name:'组名'}).fill('临时分组');
  await schedules.getByRole('button',{name:'保存组名'}).click();
  const tempGroup=schedules.getByRole('region',{name:'临时分组',exact:true});
  const groupMenuButton=tempGroup.getByRole('button',{name:'临时分组：更多操作'});
  const renameGroup=tempGroup.getByRole('button',{name:'重命名分组 临时分组'});
  await groupMenuButton.click();
  await renameGroup.focus();
  await page.keyboard.press('Escape');
  await renameGroup.waitFor({state:'hidden'});
  assert.equal(await schedules.isVisible(),true);
  assert.equal(await groupMenuButton.evaluate(el=>el===document.activeElement),true);
  await groupMenuButton.click();
  await renameGroup.click();
  await schedules.getByRole('textbox',{name:'组名'}).fill('待删除分组');
  await schedules.getByRole('button',{name:'保存组名'}).click();
  const renamed=schedules.getByRole('region',{name:'待删除分组',exact:true});
  await renamed.getByRole('button',{name:'待删除分组：更多操作'}).click();
  await renamed.getByRole('button',{name:'删除分组',exact:true}).click();
  await schedules.getByRole('button',{name:'删除组',exact:true}).click();
  await renamed.waitFor({state:'detached'});
  const moveJob=ungrouped.getByRole('button',{name:'移动 夹具校验'});
  await moveJob.hover();
  await moveJob.dragTo(fold);
  const moved=bench.getByRole('button',{name:'移动 夹具校验'});
  await moved.waitFor();
  await moved.press('Alt+ArrowUp');
  await page.waitForFunction(()=>document.querySelector('.schedule-group[data-group="bench"] .schedule-job')?.dataset.job==='verification');

  await job.click();
  await editScheduleName.fill('保留的巡检草稿');
  await scheduleCommands.fill('# 草稿\necho draft\n');
  assert.equal(await schedules.locator('#scheduleCommandCount').textContent(),'1 条有效');
  await chooseFromFile.click();
  const fileSelect=checklist.getByRole('combobox');
  assert.deepEqual(await fileSelect.locator('option').allTextContents(),['台架巡检.txt','校验清单.txt']);
  await fileSelect.selectOption({label:'台架巡检.txt'});
  const scene=checklist.getByRole('checkbox',{name:/设备信息/});
  const statusCommand=checklist.getByRole('checkbox',{name:'echo "设备状态"'});
  await scene.check();
  assert.equal(await statusCommand.isChecked(),true);
  await scene.uncheck();
  assert.equal(await statusCommand.isChecked(),false);
  await statusCommand.check();
  assert.equal(await scene.isChecked(),true);
  assert.equal(await checklist.locator('#schedulePickCount').textContent(),'已勾 1 条');
  await checklist.getByRole('button',{name:'追加到任务'}).click();
  assert.equal(await scheduleCommands.inputValue(),'# 草稿\necho draft\necho "设备状态"');
  await chooseFromFile.click();
  await fileSelect.selectOption({label:'台架巡检.txt'});
  await checklist.getByRole('checkbox',{name:/接口/}).check();
  await checklist.getByRole('button',{name:'替换任务指令'}).click();
  assert.equal(await scheduleCommands.inputValue(),'echo "检查"');

  await schedules.getByRole('button',{name:'指定时间'}).click();
  await schedules.getByRole('button',{name:'30 分钟后'}).click();
  const date=schedules.locator('#scheduleDate'),clock=schedules.locator('#scheduleTime');
  const originalDate=await date.inputValue(),originalTime=await clock.inputValue();
  await schedules.locator('#scheduleOptions summary').click();
  const options=schedules.locator('.schedule-options-panel');
  assert.ok((await options.boundingBox()).y+(await options.boundingBox()).height<(await schedules.locator('#scheduleOptions summary').boundingBox()).y);
  await options.getByRole('checkbox',{name:'每条指令后回车'}).uncheck();
  await options.getByRole('spinbutton',{name:'命令间隔 · ms'}).fill('1200');
  await options.getByRole('spinbutton',{name:'字符间隔 · ms'}).fill('9');
  await editorPickButton.click();
  await schedules.waitFor({state:'hidden'});
  await banner.waitFor();
  assert.match(await banner.textContent(),/保留的巡检草稿/);
  await fileButton.click();
  await docSearch.fill('巡检');
  await docSearch.press('Enter');
  assert.equal(await page.locator('#fileName').textContent(),'台架巡检.txt');
  const rowMetrics=await editor.evaluate(el=>{
    const style=getComputedStyle(el),rect=el.getBoundingClientRect();
    return {x:rect.x+parseFloat(style.paddingLeft),y:rect.y+parseFloat(style.paddingTop),line:parseFloat(style.lineHeight)};
  });
  await page.mouse.move(rowMetrics.x+1,rowMetrics.y+rowMetrics.line*1.5);
  await page.mouse.down();
  await page.mouse.move(rowMetrics.x+175,rowMetrics.y+rowMetrics.line*4.5,{steps:9});
  await page.mouse.up();
  await page.waitForFunction(()=>document.querySelector('#editorPickInfo').textContent.endsWith('2 条'));
  await banner.getByRole('button',{name:'追加到任务'}).click();
  await schedules.waitFor();
  assert.equal(await banner.isHidden(),true);
  assert.equal(await scheduleCommands.inputValue(),'echo "检查"\necho "设备状态"\necho "检查"');
  assert.equal(await editScheduleName.inputValue(),'保留的巡检草稿');
  assert.equal(await schedules.getByRole('combobox',{name:'所属分组'}).inputValue(),'bench');
  assert.equal(await schedules.getByRole('button',{name:'指定时间'}).getAttribute('aria-pressed'),'true');
  assert.deepEqual([await date.inputValue(),await clock.inputValue()],[originalDate,originalTime]);
  await schedules.locator('#scheduleOptions summary').click();
  assert.equal(await options.getByRole('checkbox',{name:'每条指令后回车'}).isChecked(),false);
  assert.equal(await options.getByRole('spinbutton',{name:'命令间隔 · ms'}).inputValue(),'1200');
  assert.equal(await options.getByRole('spinbutton',{name:'字符间隔 · ms'}).inputValue(),'9');
  await editorPickButton.click();
  await banner.getByRole('button',{name:'替换任务指令'}).click();
  assert.equal(await scheduleCommands.inputValue(),'echo "设备状态"\necho "检查"');
  await editorPickButton.click();
  await banner.getByRole('button',{name:'返回'}).click();
  assert.equal(await scheduleCommands.inputValue(),'echo "设备状态"\necho "检查"');
  await editorPickButton.click();
  await page.keyboard.press('Escape');
  await schedules.waitFor();
  assert.equal(await editScheduleName.inputValue(),'保留的巡检草稿');
  await schedules.getByRole('button',{name:'保存为暂停'}).click();
  await bench.getByRole('button',{name:'编辑 保留的巡检草稿'}).waitFor();
  const persisted=JSON.parse(await readFile(scheduleFile,'utf8')).jobs.find(job=>job.id==='inspection');
  assert.deepEqual(persisted.commands,['echo "设备状态"','echo "检查"']);
  assert.deepEqual([persisted.mode,persisted.enter,persisted.commandInterval,persisted.characterInterval],['once',false,1200,9]);
  await schedules.getByRole('button',{name:'新建任务'}).click();
  await editScheduleName.fill('未保存的新任务');
  await editorPickButton.click();
  await page.keyboard.press('Escape');
  assert.equal(await editScheduleName.inputValue(),'未保存的新任务');
  assert.equal(await schedules.getByRole('button',{name:'删除任务'}).isHidden(),true);
  await page.keyboard.press('Escape');
  await schedules.waitFor({state:'hidden'});

  await fileButton.click();
  await docSearch.fill('专项夹具');
  await docSearch.press('Enter');
  await fileButton.click();
  await docSearch.fill('巡检');
  await docSearch.press('Enter');
  assert.equal(await page.locator('#fileName').textContent(),'台架巡检.txt');
  await fileButton.click();
  await secondRow.hover();
  await secondRow.getByRole('button',{name:'关闭 校验清单.txt'}).click();
  await secondRow.waitFor({state:'detached'});
  assert.equal(await page.locator('#openFileCount').isHidden(),true);
  await docSearch.press('Escape');

  const scroller=page.locator('#editorScroller');
  const editHeight=(await scroller.boundingBox()).height;
  const findToggle=header.getByRole('button',{name:'查找文本'});
  const findInput=findBar.getByRole('textbox',{name:'查找文本'});
  await findToggle.click();
  assert.equal(await findBar.evaluate(el=>getComputedStyle(el).position),'absolute');
  assert.equal((await scroller.boundingBox()).height,editHeight);
  await findInput.fill('echo');
  assert.equal(await page.locator('.find-match').count(),2);
  const currentMatch=page.locator('.find-current');
  const currentIndex=()=>currentMatch.getAttribute('data-find-index');
  const first=await currentIndex();
  await findInput.press('Enter');
  assert.notEqual(await currentIndex(),first);
  await findInput.press('Shift+Enter');
  assert.equal(await currentIndex(),first);
  await findBar.getByRole('button',{name:'下一处匹配'}).click();
  assert.notEqual(await currentIndex(),first);
  await findBar.getByRole('button',{name:'上一处匹配'}).click();
  assert.equal(await currentIndex(),first);
  await findInput.press('Escape');
  assert.equal(await findBar.isHidden(),true);
  assert.equal((await scroller.boundingBox()).height,editHeight);
  await page.keyboard.press('Control+F');
  await findInput.waitFor();
  await findToggle.click();
  assert.equal(await findBar.isHidden(),true);

  assert.equal(await target.locator('#targetLabel').textContent(),'按住拖到目标输入区');
  await page.locator('#toast').waitFor({state:'hidden'});
  await at560InBothThemes(async theme=>{
    await assertTarget(commandTarget,{unbound:true,record:true});
    await screenshot(`target-command-unbound-560-${theme}`);
  });
  for(const id of ['repeatButton','sendButton']){
    const button=page.locator('#'+id);
    await button.focus();
    assert.equal(await button.evaluate(el=>el===document.activeElement),true);
    assert.equal(await button.getAttribute('aria-disabled'),'true');
    assert.equal(await button.evaluate(el=>document.getElementById(el.getAttribute('aria-describedby')).textContent),'请先绑定发送目标');
  }
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('#runControls').isHidden(),true);
  const editTarget=target.getByRole('button',{name:'编辑目标备注或查看帮助'});
  const note=await editTarget.boundingBox();
  assert.deepEqual([note.width,note.height],[28,28]);
  assert.equal(await editTarget.evaluate(el=>getComputedStyle(el,'::before').borderLeftWidth),'1px');
  await page.mouse.move(note.x+note.width/2,note.y+note.height/2);
  await page.mouse.down();
  await page.mouse.move(note.x+note.width+12,note.y+note.height/2);
  await page.mouse.up();
  assert.equal(await target.and(page.locator('.picking')).count(),0);
  assert.equal(await page.locator('#targetDialog').isHidden(),true);
  await editTarget.click();
  await assertFlatDialog(page.locator('#targetDialog'),'.help-content');
  await page.keyboard.press('Escape');
  const sendSettings=footer.getByRole('button',{name:'发送设置',exact:true});
  await sendSettings.click();
  await assertFlatDialog(settingsDialog,'.settings-body');
  await page.locator('#repeatSelect').selectOption('count');
  await settingsDialog.getByRole('button',{name:'完成'}).click();
  assert.equal(await page.locator('#repeatLabel').textContent(),'重复');
  await sendSettings.click();
  await page.locator('#repeatSelect').selectOption('loop');
  await settingsDialog.getByRole('button',{name:'完成'}).click();
  assert.equal(await page.locator('#repeatLabel').textContent(),'循环');
  // The suite exercises pointer and preload IPC wiring without changing system
  // accessibility permissions or typing into an external application.
  await desktop.evaluate(({BrowserWindow,ipcMain})=>{
    const window=BrowserWindow.getAllWindows()[0];
    let firstPick, schedulePick, pickCount=0, queued;
    function handle(channel,fn){
      const key='desktop:'+channel;
      ipcMain.removeHandler(key);
      ipcMain.handle(key,async(event,...args)=>({ok:true,value:await fn(...args)}));
    }
    function send(type,paused=false,detail={}){
      window.webContents.send('desktop:queue',{
        type,paused,id:'suite-run',total:0,index:0,round:1,
        commandCount:queued.commands.length,rounds:queued.rounds==='loop'?null:queued.rounds,
        ...detail,
      });
    }
    window.suiteFinishSend=(type,detail)=>send(type,false,detail);
    handle('pick',options=>{
      if(options?.scope==='schedule')return new Promise(resolve=>{schedulePick=resolve;});
      if(++pickCount===1)return new Promise(resolve=>{firstPick=resolve;});
      return {id:'suite-target',name:'测试终端',sessionName:'用于验证长窗口名称截断的测试会话'};
    });
    handle('cancel-pick',()=>{
      if(schedulePick){schedulePick({cancelled:true});schedulePick=null;}
      else firstPick({cancelled:true});
    });
    window.suiteFinishSchedulePick=()=>{
      schedulePick({id:'suite-draft',name:'测试定时目标',sessionName:'用于验证长定时目标名称截断的测试会话'.repeat(8)});
      schedulePick=null;
    };
    handle('start',options=>{
      queued=options;
      window.suiteQueued=options;
      send('started');
      return {id:'suite-run'};
    });
    handle('pause',()=>send('paused',true));
    handle('resume',()=>send('resumed'));
    handle('stop',()=>send('stopped'));
  });
  async function dragTarget(button=commandTarget){
    const {x,y,width,height}=await button.boundingBox();
    const start=x+width-5;
    await page.mouse.move(start,y+height/2);
    await page.mouse.down();
    await page.mouse.move(start+3,y+height/2);
    assert.equal(await page.locator('.picking:visible').count(),0);
    await page.mouse.move(start+4,y+height/2);
  }
  await commandTarget.hover();
  await assertBackground(target,'--fill-soft-hover');
  assert.deepEqual(await target.evaluate(el=>{
    const transform=node=>new DOMMatrixReadOnly(getComputedStyle(node).transform);
    return [transform(el).m42,transform(el.querySelector('.target-puck')).a];
  }),[-1,1.06]);
  await page.emulateMedia({reducedMotion:'reduce'});
  await assertBackground(target,'--fill-soft-hover');
  assert.deepEqual(await target.evaluate(el=>[el,el.querySelector('.target-puck')].map(node=>getComputedStyle(node).transform)),['none','none']);
  await page.emulateMedia({reducedMotion:'no-preference'});
  await page.mouse.move(0,0);
  await editTarget.focus();
  await page.keyboard.press('Shift+Tab');
  assert.equal(await commandTarget.evaluate(el=>el.matches(':focus-visible')&&getComputedStyle(el).outlineWidth==='2px'),true);
  await dragTarget();
  await footer.locator('.target-anchor.picking').waitFor();
  assert.equal(await target.locator('#targetLabel').textContent(),'松开绑定 · Esc 取消');
  await assertBackground(target,'--pri');
  await assertBackground(target.locator('.target-puck'),'--pri-ink');
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await footer.locator('.target-anchor.picking').waitFor({state:'detached'});
  assert.equal(await target.locator('#targetLabel').textContent(),'按住拖到目标输入区');
  await dragTarget();
  await page.mouse.up();
  await target.getByText('测试终端 · 用于验证长窗口名称截断的测试会话').waitFor();
  await editor.evaluate(el=>el.setSelectionRange(0,el.value.length));
  const send=header.getByRole('button',{name:'发送',exact:true});
  await send.click();
  const progress=header.locator('#sendProgress');
  await progress.waitFor();
  assert.equal(await commandTarget.isDisabled(),true);
  assert.equal(await editTarget.isDisabled(),true);
  assert.equal(await sendSettings.isDisabled(),true);
  await collector.click();
  const railSettings=page.locator('#railSettingsButton');
  assert.equal(await railSettings.isDisabled(),true);
  await railSettings.evaluate(button=>button.dispatchEvent(new MouseEvent('click',{bubbles:true})));
  assert.equal(await settingsDialog.isHidden(),true);
  await command.click();
  assert.equal((await progress.boundingBox()).height,1.5);
  assert.equal(await send.isHidden(),true);
  const delivery=await desktop.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].suiteQueued);
  assert.deepEqual(delivery.commands,['echo "设备状态"','echo "检查"']);
  assert.equal(delivery.targetId,'suite-target');
  assert.equal(delivery.rounds,1);
  await header.getByRole('button',{name:'暂停',exact:true}).click();
  const resume=header.getByRole('button',{name:'继续',exact:true});
  await resume.waitFor();
  assert.equal(await progress.evaluate(el=>getComputedStyle(el,'::before').animationPlayState),'paused');
  await resume.click();
  await header.getByRole('button',{name:'暂停',exact:true}).waitFor();
  await header.getByRole('button',{name:'停止',exact:true}).click();
  await send.waitFor();
  assert.equal(await progress.isHidden(),true);
  assert.match(await footer.locator('#statusText').textContent(),/已停止/);
  await page.locator('#toast').waitFor({state:'hidden'});

  const deliveryStatus=footer.locator('#statusText');
  const finishSend=(type,detail)=>desktop.evaluate(({BrowserWindow},[event,result])=>
    BrowserWindow.getAllWindows()[0].suiteFinishSend(event,result),[type,detail]);
  async function assertDeliveryStatus(pattern){
    await page.waitForFunction(([id,source])=>new RegExp(source).test(document.querySelector(id).textContent),['#statusText',pattern.source]);
    const text=await deliveryStatus.textContent();
    assert.equal(await deliveryStatus.getAttribute('title'),text);
    assert.equal(await deliveryStatus.getAttribute('aria-atomic'),'true');
    assert.match(await deliveryStatus.ariaSnapshot(),pattern);
    if(await deliveryStatus.evaluate(el=>el.parentElement.hasAttribute('data-delivery'))){
      assert.equal(await deliveryStatus.evaluate(el=>el.scrollWidth<=el.clientWidth&&el.scrollHeight<=el.clientHeight),true);
    }
    return text;
  }
  await resize(820,680);
  if(await page.locator('html').getAttribute('data-theme')!=='light')await page.locator('#themeButton').click();
  await send.click();
  await assertDeliveryStatus(/正在投递/);
  await finishSend('failed',{delivery:{phase:'enter',body:'possible',enterStatus:'pending',reason:'modifiers',modifiers:1}});
  const blocked=await assertDeliveryStatus(/输入 Enter 时停止 · Ctrl 仍按下 · 正文可能已进入目标 · Enter 尚未尝试/);
  await sendSettings.click();
  await settingsDialog.getByRole('button',{name:'完成'}).click();
  await page.locator('#toast').waitFor({state:'hidden'});
  await collector.click();await command.click();
  await dragTarget();await page.mouse.up();
  await target.getByText('测试终端 · 用于验证长窗口名称截断的测试会话').waitFor();
  await page.locator('#toast').waitFor({state:'hidden'});
  assert.equal(await deliveryStatus.textContent(),blocked);
  await page.mouse.move(0,0);
  await screenshot('delivery-enter-blocked-820-light');

  await resize(560,640);
  if(await page.locator('html').getAttribute('data-theme')!=='dark')await page.locator('#themeButton').click();
  await send.click();
  await assertDeliveryStatus(/正在投递/);
  await finishSend('failed',{delivery:{phase:'enter',body:'possible',enterStatus:'uncertain',reason:'input-incomplete'}});
  await assertDeliveryStatus(/Windows 接收的按键不完整 · 正文可能已进入目标 · Enter 插入结果不确定/);
  await page.mouse.move(0,0);
  await screenshot('delivery-enter-short-560-dark');
  await send.click();
  await assertDeliveryStatus(/正在投递/);
  await finishSend('completed',{total:2,delivery:{phase:'finish',body:'possible',enterStatus:'windows-input',reason:'none'}});
  await assertDeliveryStatus(/已将 2 条命令的 Enter 提交到 Windows 系统输入流/);

  for(const width of [560,600,640,740,1080]){
    await resize(width,width===1080?720:width===740?660:640);
    if(width===560){
      const scenePane=page.locator('#scenePane');
      await scenePane.waitFor({state:'hidden'});
      await sceneToggle.click();
      await scenePane.getByRole('button',{name:/接口/}).click();
      assert.equal(await scenePane.locator('[aria-current=location]').getAttribute('title'),'接口');
      assert.ok((await page.locator('#editorArea').boundingBox()).width>=300);
      await sceneToggle.click();
      await editor.selectText();
      await send.click();
      await header.getByRole('button',{name:'停止',exact:true}).click();
      await send.waitFor();
    }
    for(const theme of ['light','dark']){
      if(await page.locator('html').getAttribute('data-theme')!==theme)await page.locator('#themeButton').click();
      await page.mouse.move(0,0);
      assert.equal(await page.locator('html').getAttribute('data-theme'),theme);
      assert.equal(await page.locator('.encoding-meta').isVisible(),width>660);
      if(width===560){
        await assertTarget(commandTarget,{record:true});
        await editor.selectText();
        await footer.locator('#selectionText').waitFor();
      }
      await assertBackground(fileButton,'--fill-soft');
      await assertBackground(target,'--fill-soft');
      await assertBackground(footer,'--sheet');
      for(const openFind of [false,true]){
        if(openFind)await findToggle.click();
        const layout=await view.evaluate(panel=>{
          const outside=[];
          for(const region of panel.querySelectorAll('.sheet-header,.sheet-footer,.find-pill')){
            if(region.hidden)continue;
            const frame=region.getBoundingClientRect();
            if(region.scrollWidth>region.clientWidth)outside.push(region.className);
            for(const el of region.querySelectorAll('button,.doc-trigger,[data-icon],.foot-status,.editor-metadata,.encoding-meta')){
              if(el.closest('[hidden]')||!el.getClientRects().length)continue;
              const rect=el.getBoundingClientRect();
              if(rect.left<frame.left||rect.right>frame.right||rect.top<frame.top||rect.bottom>frame.bottom||el.scrollWidth>el.clientWidth){
                outside.push(el.id||el.className||el.dataset.icon);
              }
            }
          }
          return {outside,documentOverflow:document.documentElement.scrollWidth>innerWidth};
        });
        assert.deepEqual(layout,{outside:[],documentOverflow:false},`${width}px ${theme}, find=${openFind}`);
      }
      if(width!==640)await screenshot(`command-${width}-${theme}`);
      await findToggle.click();
      if(width===560){
        await editor.selectText();
        await footer.locator('#selectionText').waitFor();
        await footer.locator('#commandStatus').waitFor();
        await screenshot(`target-command-bound-560-${theme}`);
      }
      await openSchedules();
      await schedules.waitFor();
      await assertBackground(schedules.locator('.schedule-sidebar'),'--sheet-sub');
      await assertBackground(bench,'--sheet');
      const scheduleLayout=await schedules.evaluate(dialog=>{
        const form=dialog.querySelector('#scheduleForm');
        return {
          width:dialog.getBoundingClientRect().width,
          editorShare:dialog.querySelector('.schedule-editor').clientHeight/form.clientHeight,
          textareaShare:dialog.querySelector('#scheduleCommands').clientHeight/form.clientHeight,
          overflow:[dialog,form,dialog.querySelector('.schedule-sidebar')].some(el=>el.scrollWidth>el.clientWidth),
        };
      });
      assert.equal(scheduleLayout.width,Math.min(820,width-24));
      assert.equal(scheduleLayout.overflow,false,`Schedules overflow at ${width}px ${theme}`);
      if(width!==640)await screenshot(`schedules-${width}-${theme}`);
      assert.ok(scheduleLayout.editorShare>=.60&&scheduleLayout.textareaShare>=(width<=680?.45:.50),`Schedules editor layout at ${width}px ${theme}: ${JSON.stringify(scheduleLayout)}`);
      if(width===560){
        const scheduleTarget=schedules.locator('#scheduleTarget');
        await assertTarget(scheduleTarget,{unbound:true,record:true});
        const [hitArea,group]=await Promise.all([scheduleTarget.boundingBox(),schedules.locator('.schedule-group-field').boundingBox()]);
        assert.ok(hitArea.y+hitArea.height<group.y&&hitArea.width===group.width,JSON.stringify({hitArea,group}));
        assert.ok((await schedules.locator('#scheduleGroup').boundingBox()).width>=170);
        const unbound=schedules.locator('.schedule-job-state[data-status=unbound]').first();
        assert.equal(await unbound.textContent(),'待绑定');
        assert.equal(await unbound.evaluate(el=>getComputedStyle(el,'::before').content),'none');
        const preset=schedules.getByRole('button',{name:'30秒',exact:true});
        const summary=schedules.locator('#scheduleOptions summary');
        assert.equal((await preset.boundingBox()).y,(await summary.boundingBox()).y);
        await preset.click();
        assert.equal(await preset.getAttribute('aria-pressed'),'true');
        await schedules.locator('#schedulePeriod').fill('31');
        assert.equal(await preset.getAttribute('aria-pressed'),'false');
        await schedules.getByRole('button',{name:'指定时间',exact:true}).click();
        const relativePreset=schedules.getByRole('button',{name:'1 分钟后',exact:true});
        assert.equal((await relativePreset.boundingBox()).y,(await summary.boundingBox()).y);
        await schedules.getByRole('button',{name:'倒计时',exact:true}).click();
        await chooseFromFile.click();
        for(const id of ['schedulePickFile','repeatSelect']){
          assert.equal(await page.locator('#'+id).evaluate(el=>getComputedStyle(el).appearance),'none');
        }
        await checklist.getByRole('checkbox',{name:/设备信息/}).check();
        await page.screenshot({path:path.join(evidence,`schedules-picker-${theme}.png`),animations:'disabled'});
        await page.keyboard.press('Escape');
        await checklist.waitFor({state:'hidden'});
        await schedules.locator('#scheduleNew').click();
        await dragTarget(scheduleTarget);
        await scheduleTarget.and(page.locator('.picking')).waitFor();
        assert.match(await scheduleTarget.textContent(),/Esc 取消/);
        await page.keyboard.press('Escape');
        await page.mouse.up();
        await scheduleTarget.and(page.locator('.unbound:not(.picking)')).waitFor();
        await dragTarget(scheduleTarget);
        await scheduleTarget.and(page.locator('.picking')).waitFor();
        await page.mouse.up();
        await desktop.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].suiteFinishSchedulePick());
        const scheduleName=scheduleTarget.locator('.target-name');
        await scheduleName.filter({hasText:'测试定时目标'}).waitFor();
        assert.equal(await scheduleName.evaluate(el=>el.scrollWidth>el.clientWidth&&getComputedStyle(el).textOverflow==='ellipsis'),true);
        await assertTarget(scheduleTarget,{record:true});
        await schedules.locator('#scheduleName').focus();
        await screenshot(`target-schedules-bound-560-${theme}`);
      }
      await page.keyboard.press('Escape');
      await schedules.waitFor({state:'hidden'});
    }
  }
  await page.locator('#themeButton').click();
  await desktop.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(820,680));
  await page.waitForFunction(()=>innerWidth===820);

  await fileButton.click();
  const sourceRow=docs.locator('.doc-row').filter({hasText:'台架巡检.txt'});
  await sourceRow.hover();
  await sourceRow.getByRole('button',{name:'关闭 台架巡检.txt'}).click();
  const empty=page.locator('#emptyState');
  await empty.waitFor();
  await docSearch.press('Escape');
  await desktop.evaluate(({dialog},file)=>{
    dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});
  },source);
  await empty.getByRole('button',{name:'打开 TXT 文件…'}).click();
  await empty.waitFor({state:'hidden'});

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
  assert.equal(await page.locator('#logSaved').isHidden(),true);
  assert.equal(await page.locator('#logRecent').isHidden(),true);
  const logView=page.locator('#collectorView');
  const logHeader=logView.locator('.sheet-header');
  const logFooter=logView.locator('.sheet-footer');
  const logTarget=page.locator('#logTarget');
  const logAction=page.locator('#logAction');
  const logIndicator=page.locator('#logIndicator');
  const logRailDot=collector.locator('.rail-dot');
  const savedName=page.locator('#logSavedName');
  const logMenu=page.locator('#logCopyMenu');
  const recentRows=page.locator('#logRecentList li');
  const logFolder=path.join(temp,'测试日志'.repeat(12),'仅用于验证长路径截断'.repeat(8));
  const firstLog=path.join(logFolder,'基准文件名'.repeat(16)+'.log');
  const secondLog=path.join(temp,'历史日志','第二份日志.log');
  const sessionName='MobaXterm · '+'用于验证长会话名称截断的测试会话'.repeat(8);
  await mkdir(logFolder,{recursive:true});
  await mkdir(path.dirname(secondLog));
  await writeFile(firstLog,'x'.repeat(190874));
  await writeFile(secondLog,'x'.repeat(190874));

  // Feed worker snapshots through the real bridge on every platform. The only
  // system actions substituted here are native hit-testing, the picker, clipboard and open.
  await desktop.evaluate(({app,BrowserWindow,clipboard,dialog,ipcMain,shell},{firstLog,secondLog,logFolder,sessionName})=>{
    const window=BrowserWindow.getAllWindows()[0];
    const {join,dirname}=process.getBuiltinModule('node:path');
    const {existsSync,renameSync}=process.getBuiltinModule('node:fs');
    const appRequire=process.getBuiltinModule('node:module').createRequire(join(app.getAppPath(),'electron','main.cjs'));
    const {LogWorker}=appRequire('./log-worker.cjs');
    let worker,pick,holdRename,saveIndex=0;
    window.suiteRenameAttempts=[];
    window.suiteHoldNextRename=()=>{
      holdRename=new Promise(resolve=>{window.suiteReleaseRename=resolve;});
    };
    const base={active:false,busy:false,canStart:false,detail:'',retryable:false,output:dirname(logFolder)};
    const files=[firstLog,secondLog,firstLog];
    const transitions={
      retry:()=>({stage:'ready',canStart:true,retryable:false,detail:''}),
      output:output=>({output}),
      start:()=>({stage:'running',active:true,lastFile:null,lineCount:1284,byteCount:190874,elapsedSeconds:258,detail:'最近写入 20:48:12 · 末行写入中'}),
      stop:()=>({stage:'saved',active:false,lastFile:files[saveIndex++]??firstLog,detail:''}),
    };
    LogWorker.prototype.connect=function(){
      if(!worker){
        worker=this;
        this.child??={stdin:{end(){}}};
        this.request=async(operation,value)=>{
          if(operation==='rename'){
            const {file,destination}=value;
            window.suiteRenameAttempts.push(value);
            this.pending.set('suite-rename',value);
            try{
              if(holdRename){
                const held=holdRename;
                holdRename=null;
                await held;
              }
              if(existsSync(destination))throw new Error('该目录已有同名日志，请换一个名称。');
              renameSync(file,destination);
            }finally{this.pending.delete('suite-rename');}
            const lastFile=this.state.lastFile===file?destination:this.state.lastFile;
            this.update({...this.state,lastFile},value);
          }else this.update({...this.state,...transitions[operation](value)});
          return this.state;
        };
        this.update({...base,stage:'unavailable',detail:'采集引擎无法启动，请检查安装或重试。'});
      }else{
        this.update({...base,stage:'unbound'});
      }
    };
    for(const [channel,action] of [
      ['desktop:log-pick',()=>new Promise(resolve=>{pick=resolve;})],
      ['desktop:log-cancel-pick',()=>{pick({cancelled:true});pick=null;}],
    ]){
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel,async()=>({ok:true,value:await action()}));
    }
    window.suiteUpdateCapture=()=>worker.update({...base,...transitions.start()});
    window.suiteBindLog=()=>{
      worker.update({...base,stage:'waiting',session:sessionName,retryable:true,detail:'等待会话日志'});
      pick(worker.state);
      pick=null;
    };
    window.suiteOutputChoices=0;
    dialog.showOpenDialog=async()=>{
      window.suiteOutputChoices++;
      return {canceled:false,filePaths:[logFolder]};
    };
    window.suiteClipboardWrites=[];
    clipboard.writeText=value=>window.suiteClipboardWrites.push(value);
    window.suiteOpenedLogs=[];
    shell.openPath=async file=>{window.suiteOpenedLogs.push(file);return '';};
  },{firstLog,secondLog,logFolder,sessionName});
  await page.evaluate(()=>window.desktop.connectLog());
  await page.locator('#logConnect').click();
  await logTarget.waitFor();
  await at560InBothThemes(async theme=>{
    await assertTarget(logTarget,{unbound:true,record:true});
    const [area,pathname,change]=await Promise.all([
      logFooter.boundingBox(),page.locator('#logOutputPath').boundingBox(),page.locator('#logOutputChange').boundingBox(),
    ]);
    assert.equal(area.height,44);
    assert.ok(pathname.x+pathname.width<=change.x&&change.x+change.width<=area.x+area.width);
    await screenshot(`target-collector-unbound-560-${theme}`);
  });
  assert.equal(await logAction.isDisabled(),true);
  await assertBackground(logIndicator,'--ink-3');
  await dragTarget(logTarget);
  await logFooter.locator('.picking').waitFor();
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await logFooter.locator('.picking').waitFor({state:'detached'});
  await logTarget.getByText('按住拖到日志会话').waitFor();
  await dragTarget(logTarget);
  await logFooter.locator('.picking').waitFor();
  await page.mouse.up();
  await desktop.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].suiteBindLog());
  await page.locator('#logRetry').click();
  await logHeader.getByText('准备就绪').waitFor();
  await assertBackground(logIndicator,'--ink');
  await page.locator('#logOutputChange').click();
  await page.waitForFunction(dir=>document.querySelector('#logOutputText').textContent===dir,logFolder);

  async function checkCopy(button,value){
    const writeCount=await desktop.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].suiteClipboardWrites.length);
    await button.click();
    const copied=await desktop.evaluate(async({BrowserWindow},index)=>{
      const writes=BrowserWindow.getAllWindows()[0].suiteClipboardWrites;
      for(let i=0;i<100&&writes.length===index;i++)await new Promise(resolve=>setTimeout(resolve,20));
      return writes[index];
    },writeCount);
    assert.equal(copied,value);
  }
  await checkCopy(page.locator('#logOutputPath'),logFolder);
  await page.getByText('已复制保存目录',{exact:true}).waitFor();
  await logAction.click();
  await logHeader.getByText('采集中',{exact:true}).waitFor();
  await page.locator('#logActivity').getByText('最近写入 20:48:12 · 末行写入中').waitFor();
  assert.equal(await page.locator('#logSaved').isHidden(),true);
  assert.equal(await page.locator('#logRecent').isHidden(),true);
  assert.equal(await page.locator('#logOutputChange').isDisabled(),true);
  for(const dot of [logIndicator,logRailDot]){
    assert.equal((await dot.boundingBox()).width,5.5);
    await assertBackground(dot,'--led');
  }
  await command.click();
  await page.locator('#bgChip').getByText('后台 · 日志采集中').waitFor();
  await page.keyboard.press('Control+K');
  await search.waitFor();
  assert.match(await catalog.getByRole('heading').first().textContent(),/^正在运行/);
  assert.equal(await catalog.locator('.catalog-live:visible').count(),1);
  await search.press('Escape');
  await page.locator('#bgChip').click();
  await logView.waitFor();
  assert.equal(await page.locator('#bgChip').isHidden(),true);
  await logAction.click();
  await savedName.waitFor();
  assert.equal(await logRailDot.isHidden(),true);
  assert.equal(await page.locator('#logActivity').textContent(),'最近写入 20:48:12');
  assert.equal(await savedName.textContent(),path.basename(firstLog));
  assert.equal(await recentRows.count(),1);

  await logAction.click();
  await logHeader.getByText('采集中',{exact:true}).waitFor();
  await command.click();
  await page.locator('#bgChip').waitFor();
  await page.evaluate(()=>window.desktop.toggleLog());
  await page.locator('#bgChip').waitFor({state:'hidden'});
  assert.equal(await logRailDot.isHidden(),true);
  await collector.click();
  assert.deepEqual(await recentRows.locator('.collector-filename').allTextContents(),[secondLog,firstLog].map(file=>path.basename(file)));

  await logAction.click();
  await logHeader.getByText('采集中',{exact:true}).waitFor();
  await logAction.click();
  await savedName.waitFor();
  assert.deepEqual(await recentRows.locator('.collector-filename').allTextContents(),[firstLog,secondLog].map(file=>path.basename(file)));
  assert.match(await recentRows.first().locator('time').textContent(),/^186\.4 KB · \d{2}:\d{2}:\d{2}$/);
  await checkCopy(savedName,path.basename(firstLog));
  await checkCopy(page.locator('#logCopyPath'),firstLog);

  const menuLabels=['复制文件名','复制绝对路径','打开日志','打开所在目录','重命名'];
  const menuAt={x:12,y:12};
  async function openLogMenu(){
    await savedName.click({button:'right',position:menuAt});
    await logMenu.waitFor({timeout:3000}).catch(error=>{
      assert.deepEqual(errors,[]);
      throw error;
    });
    assert.deepEqual(await logMenu.getByRole('button').allTextContents(),menuLabels);
    const [menuBox,nameBox]=await Promise.all([logMenu.boundingBox(),savedName.boundingBox()]);
    assert.ok(Math.abs(menuBox.x-nameBox.x-menuAt.x)<=1);
    assert.ok(Math.abs(menuBox.y-nameBox.y-menuAt.y)<=1);
  }
  await openLogMenu();
  await checkCopy(logMenu.getByRole('button',{name:menuLabels[0]}),path.basename(firstLog));
  await openLogMenu();
  await checkCopy(logMenu.getByRole('button',{name:menuLabels[1]}),firstLog);
  await openLogMenu();
  await page.keyboard.press('Escape');
  await logMenu.waitFor({state:'hidden'});
  assert.equal(await savedName.evaluate(el=>el===document.activeElement),true);
  await openLogMenu();
  await page.locator('#logStage').click();
  await logMenu.waitFor({state:'hidden'});
  await checkCopy(recentRows.last().getByRole('button',{name:'复制路径'}),secondLog);
  await page.locator('#logOpen').click();
  await openLogMenu();
  await logMenu.getByRole('button',{name:menuLabels[2]}).click();
  await recentRows.last().getByRole('button',{name:'打开日志'}).click();
  await assert.rejects(page.evaluate(file=>window.desktop.openLog(file),source),/找不到本次会话中保存的日志/);
  await openLogMenu();
  await logMenu.getByRole('button',{name:'打开所在目录'}).click();
  const olderLogName=recentRows.last().locator('.collector-filename');
  await olderLogName.click({button:'right'});
  await logMenu.getByRole('button',{name:'打开所在目录'}).click();
  await assert.rejects(page.evaluate(file=>window.desktop.openLogDirectory(file),source),/找不到本次会话中保存的日志/);
  await assert.rejects(page.evaluate(file=>window.desktop.renameLog(file,'其他文件'),source),/找不到本次会话中保存的日志/);
  const openedLogs=()=>desktop.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].suiteOpenedLogs);
  assert.deepEqual(await openedLogs(),[firstLog,firstLog,secondLog,logFolder,path.dirname(secondLog)]);

  const renameInput=page.getByRole('textbox',{name:'日志文件名（保留 .log 扩展名）'});
  const renameAttempts=()=>desktop.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].suiteRenameAttempts);
  const saveRename=page.getByRole('button',{name:'保存文件名'});
  const cancelRename=page.getByRole('button',{name:'取消重命名'});
  const outsideRename=page.locator('.collector-stats');
  const clipboardCount=()=>desktop.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].suiteClipboardWrites.length);
  const writesBeforeRename=await clipboardCount();
  await savedName.dblclick();
  await renameInput.waitFor();
  assert.equal(await renameInput.evaluate(input=>input.value.slice(input.selectionStart,input.selectionEnd)),path.basename(firstLog,'.log'));
  await page.screenshot({path:path.join(evidence,'collector-rename.png')});
  await renameInput.fill('../越界');
  await outsideRename.click();
  await page.getByText('文件名无效，请换一个名称。',{exact:true}).waitFor();
  assert.equal(await renameInput.getAttribute('aria-invalid'),'true');
  assert.equal(await renameInput.evaluate(el=>document.activeElement===el),false);
  const duplicate=path.join(logFolder,'重复.log');
  await writeFile(duplicate,'已有日志');
  await renameInput.fill('重复');
  await renameInput.press('Enter');
  await page.getByText('该目录已有同名日志，请换一个名称。',{exact:true}).waitFor();
  await outsideRename.click();
  await outsideRename.click();
  assert.equal((await renameAttempts()).length,1);
  assert.equal(await readFile(duplicate,'utf8'),'已有日志');
  assert.equal((await stat(firstLog)).size,190874);
  await renameInput.fill('巡检完成');
  await outsideRename.click();
  await savedName.and(page.getByRole('button',{name:'巡检完成.log',exact:true})).waitFor();
  const renamedLog=path.join(logFolder,'巡检完成.log');
  await assert.rejects(stat(firstLog),{code:'ENOENT'});
  assert.equal(await readFile(renamedLog,'utf8'),'x'.repeat(190874));
  assert.deepEqual(await recentRows.locator('.collector-filename').allTextContents(),['巡检完成.log',path.basename(secondLog)]);
  assert.equal(await clipboardCount(),writesBeforeRename);
  assert.equal((await renameAttempts()).length,2);
  await checkCopy(savedName,'巡检完成.log');
  await checkCopy(recentRows.first().getByRole('button',{name:'复制路径'}),renamedLog);
  await page.locator('#logOpen').click();
  await assert.rejects(page.evaluate(file=>window.desktop.openLog(file),firstLog),/找不到本次会话中保存的日志/);
  assert.equal((await openedLogs()).at(-1),renamedLog);

  const logViewport=await page.evaluate(()=>[innerWidth,innerHeight]);
  await resize(560,680);
  await olderLogName.dblclick();
  await renameInput.fill('台架串口巡检 · 待归档');
  assert.ok(await renameInput.evaluate(el=>{
    const row=el.closest('li');
    return el.getBoundingClientRect().width>=row.getBoundingClientRect().width*.75
      && [...row.querySelectorAll('time,.collector-file-action')].every(node=>getComputedStyle(node).display==='none');
  }));
  await page.locator('#toast').waitFor({state:'hidden'});
  await screenshot('collector-recent-rename-560');
  await renameInput.fill('取消的名称');
  await cancelRename.click();
  assert.equal((await renameAttempts()).length,2);
  await resize(...logViewport);
  await olderLogName.dblclick();
  await renameInput.fill('Esc 取消的名称');
  await renameInput.press('Escape');
  await olderLogName.and(page.getByRole('button',{name:path.basename(secondLog),exact:true})).waitFor();
  assert.equal(await olderLogName.evaluate(button=>button===document.activeElement),true);
  await olderLogName.click({button:'right'});
  await logMenu.getByRole('button',{name:'重命名'}).click();
  await renameInput.fill('历史日志已复核');
  await renameInput.press('Tab');
  assert.equal(await saveRename.evaluate(el=>el===document.activeElement),true);
  assert.equal((await renameAttempts()).length,2);
  await saveRename.click();
  await olderLogName.and(page.getByRole('button',{name:'历史日志已复核.log',exact:true})).waitFor();
  assert.equal((await stat(path.join(path.dirname(secondLog),'历史日志已复核.log'))).size,190874);
  assert.equal(await savedName.textContent(),'巡检完成.log');
  await savedName.press('F2');
  await renameInput.fill('  巡检完成  ');
  await outsideRename.click();
  await renameInput.waitFor({state:'hidden'});
  await savedName.dblclick();
  await renameInput.fill('   ');
  await page.locator('#logCopyPath').click();
  await renameInput.waitFor({state:'hidden'});
  assert.equal(await savedName.textContent(),'巡检完成.log');
  assert.equal((await renameAttempts()).length,3);

  // Hold the first filesystem operation across a second edit. The request for
  // the second file waits for the worker, and neither result takes its focus.
  await desktop.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].suiteHoldNextRename());
  await savedName.dblclick();
  await renameInput.fill('巡检归档');
  await olderLogName.dblclick();
  await renameInput.fill('历史日志归档');
  await renameInput.press('Tab');
  await page.keyboard.press('Tab');
  assert.equal(await cancelRename.evaluate(el=>el===document.activeElement),true);
  await page.keyboard.press('Tab');
  assert.equal(await renameInput.evaluate(el=>el.readOnly),true);
  await page.locator('#logRenameForm').evaluate(form=>form.requestSubmit());
  await outsideRename.click();
  assert.deepEqual((await renameAttempts()).slice(3).map(rename=>rename.file),[renamedLog]);
  await desktop.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].suiteReleaseRename());
  await olderLogName.and(page.getByRole('button',{name:'历史日志归档.log',exact:true})).waitFor();
  await savedName.and(page.getByRole('button',{name:'巡检归档.log',exact:true})).waitFor();
  assert.deepEqual((await renameAttempts()).slice(3).map(rename=>path.basename(rename.destination)),['巡检归档.log','历史日志归档.log']);
  assert.equal((await stat(path.join(path.dirname(secondLog),'历史日志归档.log'))).size,190874);

  await desktop.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].suiteHoldNextRename());
  await savedName.dblclick();
  await renameInput.fill('重复');
  await olderLogName.dblclick();
  await renameInput.fill('请保留这份编辑');
  await desktop.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].suiteReleaseRename());
  await page.getByText('巡检归档.log · 该目录已有同名日志，请换一个名称。',{exact:true}).waitFor();
  assert.equal(await renameInput.inputValue(),'请保留这份编辑');
  assert.equal(await renameInput.getAttribute('aria-invalid'),null);
  await cancelRename.click();
  await savedName.dblclick();
  assert.equal(await renameInput.inputValue(),'重复');
  assert.equal(await renameInput.getAttribute('aria-invalid'),'true');
  const outputChoices=()=>desktop.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].suiteOutputChoices);
  const beforeChoosingOutput=await outputChoices();
  await desktop.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].suiteHoldNextRename());
  await renameInput.fill('更改目录前保存');
  const changeOutput=page.locator('#logOutputChange');
  await changeOutput.click();
  assert.equal(await outputChoices(),beforeChoosingOutput);
  await desktop.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].suiteReleaseRename());
  await savedName.and(page.getByRole('button',{name:'更改目录前保存.log',exact:true})).waitFor();
  await page.waitForFunction(()=>!document.querySelector('#logOutputChange').disabled);
  assert.equal(await outputChoices(),beforeChoosingOutput+1);

  // Restore the long title for the existing truncation and layout checks.
  await savedName.press('F2');
  await renameInput.fill(path.basename(firstLog,'.log'));
  await renameInput.press('Enter');
  await savedName.and(page.getByRole('button',{name:path.basename(firstLog),exact:true})).waitFor();
  await page.locator('#toast').waitFor({state:'hidden'});

  await page.keyboard.press('Control+K');
  await search.fill('开发换算 checksum');
  assert.equal(await catalog.locator('.suite-catalog-item').count(),1);
  await catalog.getByRole('button',{name:'取消固定 · 校验与编码'}).click();
  assert.deepEqual(await order(),['commandTab','collectorTab','timestampTab','radixTab']);
  await catalog.getByRole('button',{name:'固定到左侧栏 · 校验与编码'}).click();
  assert.deepEqual(await order(),['commandTab','collectorTab',...utilityTabs]);
  await search.fill('实用工具 timestamp');
  await search.press('Enter');
  assert.equal(await timestamp.getAttribute('aria-selected'),'true');

  const timestampClock=page.locator('#nowTsVal');
  const tsInput=page.locator('#tsInput');
  const dtInput=page.locator('#dtInput');
  const utc=page.locator('#resUtc');
  assert.match(await timestampClock.textContent(),/^\d{10}$/);
  await page.locator('#tsUnitSeg [data-u="ms"]').click();
  assert.match(await timestampClock.textContent(),/^\d{13}$/);
  await page.locator('#togglePauseClock').click();
  const frozen=await timestampClock.textContent();
  await page.waitForTimeout(320);
  assert.equal(await timestampClock.textContent(),frozen);
  await checkCopy(page.locator('#copyNowBtn'),frozen);
  await checkCopy(timestampClock,frozen);
  await page.getByText('已复制',{exact:true}).waitFor();
  await page.locator('#togglePauseClock').click();
  await page.waitForFunction(previous=>document.querySelector('#nowTsVal').textContent!==previous,frozen);
  await page.locator('#fillNowBtn').click();
  assert.match(await tsInput.inputValue(),/^\d{13}$/);
  assert.match(await dtInput.inputValue(),/^\d{4}-\d{2}-\d{2} /);
  await tsInput.fill('1700000000');
  await page.locator('#tsToDateBtn').click();
  assert.equal(await utc.textContent(),'2023-11-14T22:13:20.000Z');
  await tsInput.fill('0');
  await tsInput.press('Enter');
  assert.equal(await utc.textContent(),'1970-01-01T00:00:00.000Z');
  await tsInput.fill('1700000000123');
  await tsInput.press('Enter');
  assert.equal(await utc.textContent(),'2023-11-14T22:13:20.123Z');
  const local=await dtInput.inputValue();
  await page.locator('#dateToTsBtn').click();
  assert.equal(await tsInput.inputValue(),'1700000000123');
  assert.equal(await page.locator('#resLocal').textContent(),local);
  await dtInput.fill('2023-11-15T06:13:20.123+08:00');
  await page.locator('#dateToTsBtn').click();
  assert.equal(await tsInput.inputValue(),'1700000000123');
  assert.match(await page.locator('#resRelative').textContent(),/前/);
  assert.equal(await page.locator('#resUnix').textContent(),'1700000000  /  1700000000123');
  await checkCopy(utc.locator('..'),'2023-11-14T22:13:20.123Z');
  await dtInput.fill('2023-02-30 08:00:00');
  await dtInput.press('Enter');
  assert.equal(await utc.textContent(),'2023-11-14T22:13:20.123Z');
  await dtInput.fill(local);
  await page.locator('#tsUnitSeg [data-u="s"]').click();
  await dtInput.press('Enter');
  assert.equal(await tsInput.inputValue(),'1700000000');
  await page.locator('#togglePauseClock').click();

  await resize(560);
  await radix.click();
  const radixView=page.locator('#radixView');
  const wholeMode=radixView.getByRole('button',{name:'整值',exact:true});
  const bytesMode=radixView.getByRole('button',{name:'逐字节',exact:true});
  const hex=radixView.locator('#rxHex');
  const dec=radixView.locator('#rxDec');
  const bin=radixView.locator('#rxBin');
  const oct=radixView.locator('#rxOct');
  const ascii=radixView.locator('#rxAscii');
  const expr=radixView.locator('#calcExprInput');
  const calcPanel=radixView.locator('#rxCalcSection');
  const calcError=radixView.locator('#calcErr');
  const calcGrid=radixView.locator('#calcGrid');
  const key=text=>calcGrid.getByRole('button',{name:text,exact:true});
  const shortcut=text=>radixView.locator('#calcMemBar').getByRole('button',{name:text,exact:true});
  const bits=radixView.locator('#rxBitSection');
  const subtabs=radixView.locator('#radixSubTabs');
  const panelButton=name=>subtabs.getByRole('button',{name,exact:true});
  const calcButton=panelButton('计算键盘');
  const bitButton=panelButton('按位翻转');
  const inlineBase=radixView.locator('#calcBaseSegInline');
  const histToggle=radixView.locator('#calcHistBtnInline');
  const historyPop=radixView.locator('#calcHistPop');
  const historyEntries=historyPop.locator('.calc-hist-row');
  const footMeta=radixView.locator('#radixFootMeta');
  const clearRadix=radixView.getByRole('button',{name:'清零',exact:true});
  const selectWidth=bits=>radixView.getByRole('button',{name:bits?`${bits}位`:'自动',exact:true});
  const fieldsAbove=await hex.evaluate(input=>[...input.closest('.util-body').querySelectorAll('input')]
    .filter(el=>el.compareDocumentPosition(input)&Node.DOCUMENT_POSITION_FOLLOWING).map(el=>el.id));
  assert.deepEqual(fieldsAbove,[]);
  assert.deepEqual(await radixView.locator('input').evaluateAll(inputs=>inputs.map(input=>input.id)),
    ['rxHex','rxDec','rxBin','rxOct','rxAscii','calcExprInput']);
  assert.equal(await radixView.getByRole('textbox').count(),6);
  assert.equal(await wholeMode.getAttribute('aria-pressed'),'true');
  assert.equal(await expr.inputValue(),'0x4142');

  async function assertCalcInput(wide){
    assert.equal(await calcPanel.locator('input').count(),1);
    assert.equal(await calcPanel.locator(':scope > input#calcExprInput + #calcErr').count(),1);
    assert.equal(await calcPanel.locator('.calc-screen,.calc-screen-main').count(),0);
    assert.equal(await expr.getAttribute('placeholder'),null);
    assert.equal(await expr.getAttribute('aria-label'),'计算器表达式输入');
    assert.deepEqual(await expr.evaluate(input=>{
      const style=getComputedStyle(input);
      return [style.height,style.fontSize,style.fontFamily===getComputedStyle(document.querySelector('#rxHex')).fontFamily];
    }),wide?['42px','16px',true]:['30px','13.5px',true]);
  }

  for(const width of [560,740]){
    await resize(width,width===560?640:660);
    assert.equal(await subtabs.isVisible(),true);
    assert.equal(await expr.isVisible(),true);
    await assertCalcInput(false);
    assert.equal(await bits.isHidden(),true);
    await bitButton.click();
    assert.equal(await bitButton.getAttribute('aria-pressed'),'true');
    assert.equal(await bits.isVisible(),true);
    for(const control of [calcPanel,inlineBase,histToggle])assert.equal(await control.isHidden(),true);
    await calcButton.click();
    assert.equal(await calcButton.getAttribute('aria-pressed'),'true');
    assert.equal(await bits.isHidden(),true);

    for(const [field,label,base] of [[dec,'DEC',10],[oct,'OCT',8],[bin,'BIN',2],[hex,'HEX',16]]){
      await field.click();
      assert.equal(await inlineBase.getByRole('button',{name:label,exact:true}).getAttribute('aria-pressed'),'true');
      assert.equal(await field.evaluate(el=>el.closest('.radix-row').classList.contains('active-base')),true);
      for(const digit of '0123456789ABCDEF')assert.equal(await key(digit).isDisabled(),parseInt(digit,16)>=base);
    }
    await inlineBase.getByRole('button',{name:'DEC',exact:true}).click();
    assert.equal(await key('A').isDisabled(),true);
    assert.equal(await expr.inputValue(),await dec.inputValue());
    await key('AC').click();
    await key('7').click();
    await key('退格').click();
    assert.equal(await expr.inputValue(),'0');
    await inlineBase.getByRole('button',{name:'HEX',exact:true}).click();
    assert.equal(await expr.inputValue(),'0x0');
    await key('AC').click();
    await key('A').click();
    await key('F').click();
    assert.equal(await expr.inputValue(),'0xAF');
    await key('退格').click();
    assert.equal(await expr.inputValue(),'0xA');
    await expr.fill('1 ÷ 0');
    assert.equal(await calcError.isVisible(),true);
    await key('AC').click();
    assert.equal(await expr.inputValue(),'0x0');
    assert.equal(await expr.getAttribute('aria-invalid'),null);
    assert.equal(await calcError.isHidden(),true);
    assert.equal(await dec.inputValue(),'0');
  }
  await resize(560);
  await bitButton.click();
  await hex.fill('0x0041');
  assert.deepEqual(await Promise.all([dec,bin,oct,ascii].map(field=>field.inputValue())),['65','0b0000 0000 0100 0001','0o101','A']);
  assert.equal(await expr.inputValue(),'0x41');
  await dec.fill('66');
  assert.equal(await ascii.inputValue(),'B');
  assert.equal(await expr.inputValue(),'66');
  await bin.fill('0100 0011');
  assert.equal(await ascii.inputValue(),'C');
  assert.equal(await expr.inputValue(),'0b1000011');
  await oct.fill('104');
  assert.equal(await ascii.inputValue(),'D');
  assert.equal(await expr.inputValue(),'0o104');
  await ascii.fill('AB');
  assert.equal(await hex.inputValue(),'0x4142');
  assert.equal(await expr.inputValue(),'0o40502');
  await radixView.getByRole('button',{name:'Bit 0',exact:true}).click();
  assert.deepEqual(await Promise.all([hex,dec,bin,oct,ascii].map(field=>field.inputValue())),
    ['0x4143','16707','0b0100 0001 0100 0011','0o40503','AC']);
  assert.equal(await expr.inputValue(),'0o40503');
  await radixView.getByRole('button',{name:'64位',exact:true}).click();
  await clearRadix.click();
  await radixView.getByRole('button',{name:'Bit 63',exact:true}).press('Space');
  assert.equal(await hex.inputValue(),'0x8000000000000000');
  assert.equal(await dec.inputValue(),'9223372036854775808');
  await radixView.getByRole('button',{name:'有符号',exact:true}).click();
  assert.equal(await dec.inputValue(),'-9223372036854775808');
  await radixView.locator('#radixPrefixBtn').click();
  assert.equal(await hex.inputValue(),'8000000000000000');
  await radixView.locator('#radixPrefixBtn').click();
  await radixView.getByRole('button',{name:'无符号',exact:true}).click();
  await radixView.getByRole('button',{name:'16位',exact:true}).click();
  await ascii.fill('AB');
  await bytesMode.click();
  assert.equal(await radixView.locator('#rxBitSection').isHidden(),true);
  assert.equal(await expr.isHidden(),true);
  assert.equal(await radixView.getByRole('textbox').count(),5);
  assert.equal(await hex.inputValue(),'0x41 0x42');
  await hex.fill('41 42 100');
  assert.equal(await hex.inputValue(),'41 42 100');
  assert.equal(await hex.getAttribute('aria-invalid'),'true');
  assert.match(await radixView.locator('#rxHexError').textContent(),/每字节/);
  assert.equal(await ascii.inputValue(),'AB');
  await hex.fill('43 44');
  assert.equal(await hex.getAttribute('aria-invalid'),null);
  assert.equal(await ascii.inputValue(),'CD');
  await dec.fill('65 66');
  await bin.fill('01000001 01000011');
  assert.equal(await ascii.inputValue(),'AC');
  await oct.fill('101 102');
  assert.equal(await ascii.inputValue(),'AB');
  await ascii.fill('A\\xG');
  assert.equal(await ascii.getAttribute('aria-invalid'),'true');
  assert.equal(await ascii.inputValue(),'A\\xG');
  await ascii.fill('AB');
  await ascii.evaluate(el=>el.setSelectionRange(1,1));
  await radixView.getByRole('button',{name:'LF 0x0A',exact:true}).click();
  assert.equal(await ascii.inputValue(),'A\\nB');
  assert.equal(await hex.inputValue(),'0x41 0x0A 0x42');
  await checkCopy(radixView.locator('[data-copy-rx="ascii"]'),'A\\nB');
  await wholeMode.click();
  assert.equal(await ascii.inputValue(),'\\nB');
  assert.equal(await footMeta.textContent(),'2 字节 · 2.56 KB');
  await ascii.fill('😀😀');
  assert.equal(await wholeMode.getAttribute('aria-pressed'),'true');
  await ascii.fill('😀😀A');
  assert.equal(await bytesMode.getAttribute('aria-pressed'),'true');
  assert.equal(await ascii.inputValue(),'😀😀A');
  assert.equal(await radixView.locator('#radixFootMeta').textContent(),'9 字节');
  await page.getByText('超过 8 字节，已自动切换为「逐字节」模式',{exact:true}).waitFor();
  await ascii.fill('AB\\r\\n\\t\\0\\x1B');
  assert.equal(await hex.inputValue(),'0x41 0x42 0x0D 0x0A 0x09 0x00 0x1B');
  await checkCopy(radixView.locator('#radixCopyPrimaryBtn'),await hex.inputValue());
  await wholeMode.click();

  await calcButton.click();
  const expression='80000000 + 16MB';
  await selectWidth(16).click();
  await hex.click();
  await hex.press('ControlOrMeta+a');
  await page.keyboard.insertText('0x80000000');
  await page.waitForFunction(()=>document.querySelector('#rxHex').value==='0x80000000');
  assert.equal(await dec.inputValue(),'2147483648');
  assert.equal(await expr.inputValue(),'0x80000000');
  assert.equal(await selectWidth(32).getAttribute('aria-pressed'),'true');
  await page.getByText('结果超出 16位，已自动切换为 32位',{exact:true}).waitFor();
  await key('+').click();
  assert.equal(await expr.inputValue(),'0x80000000 + ');
  assert.equal(await calcError.isHidden(),true);
  await key('=').click();
  assert.match(await calcError.textContent(),/完整/);
  assert.equal(await expr.getAttribute('aria-invalid'),'true');
  await expr.evaluate(async el=>{
    getComputedStyle(el).borderTopColor;
    await Promise.allSettled(el.getAnimations().map(animation=>animation.finished));
  });
  assert.equal(await expr.evaluate(el=>getComputedStyle(el).borderTopColor),
    await calcError.evaluate(el=>getComputedStyle(el).color));
  await key('退格').click();
  assert.equal(await expr.inputValue(),'0x80000000');
  assert.equal(await expr.getAttribute('aria-invalid'),null);
  await key('+').click();
  await key('1').click();
  await key('0').click();
  await shortcut('×MB').click();
  assert.equal(await expr.inputValue(),'0x80000000 + 0x10MB');
  assert.equal(await hex.inputValue(),'0x81000000');
  await key('=').click();
  assert.equal(await expr.inputValue(),'0x81000000');
  assert.equal(await historyEntries.count(),1);
  await expr.press('End');
  await page.keyboard.insertText(' + 16MB');
  assert.equal(await expr.inputValue(),'0x81000000 + 16MB');
  assert.equal(await hex.inputValue(),'0x82000000');

  await selectWidth(16).click();
  await expr.click();
  await expr.press('ControlOrMeta+a');
  await expr.pressSequentially(expression);
  const wholeFields=[hex,dec,bin,oct,ascii];
  const converted=['0x81000000','2164260864','0b1000 0001 0000 0000 0000 0000 0000 0000','0o20100000000','\\x81\\0\\0\\0'];
  assert.deepEqual(await Promise.all(wholeFields.map(field=>field.inputValue())),converted);
  assert.equal(await selectWidth(32).getAttribute('aria-pressed'),'true');
  assert.equal(await footMeta.textContent(),'4 字节 · 2.02 GB · 4K对齐');
  await checkCopy(footMeta,'4 字节 · 2.02 GB · 4K对齐');
  await expr.press('Enter');
  assert.equal(await expr.inputValue(),'0x81000000');
  await expr.press('Enter');
  assert.equal(await historyEntries.count(),2);
  await expr.fill('1 ÷ 0');
  assert.equal(await calcError.isVisible(),true);
  await expr.press('Enter');
  assert.equal(await expr.inputValue(),'1 ÷ 0');
  assert.equal(await calcError.textContent(),'除数不能为 0');
  assert.deepEqual(await Promise.all(wholeFields.map(field=>field.inputValue())),converted);
  assert.equal(await historyEntries.count(),2);
  await expr.fill('1 + )');
  assert.match(await calcError.textContent(),/无法识别/);
  await expr.fill('ans + ');
  assert.equal(await calcError.isHidden(),true);
  await expr.press('ArrowUp');
  assert.equal(await expr.inputValue(),expression);
  assert.deepEqual(await Promise.all(wholeFields.map(field=>field.inputValue())),converted);
  await expr.press('ArrowUp');
  assert.equal(await expr.inputValue(),'0x80000000 + 0x10MB');
  await expr.press('ArrowDown');
  await expr.press('ArrowDown');
  assert.equal(await expr.inputValue(),'ans + ');
  await expr.press('End');
  await expr.press('1');
  assert.equal(await hex.inputValue(),'0x81000001');
  await expr.press('Enter');
  assert.equal(await expr.inputValue(),'0x81000001');
  assert.equal(await hex.inputValue(),'0x81000001');
  await histToggle.click();
  assert.equal(await histToggle.getAttribute('aria-expanded'),'true');
  assert.equal(await historyPop.isVisible(),true);
  assert.deepEqual(await historyEntries.allTextContents(),
    ['ans + 10x81000001',`${expression}0x81000000`,'0x80000000 + 0x10MB0x81000000']);
  await historyEntries.filter({hasText:'ans + 1'}).click();
  assert.equal(await historyPop.isHidden(),true);
  assert.equal(await expr.inputValue(),'ans + 1');
  assert.equal(await hex.inputValue(),'0x81000001');
  await expr.press('End');
  await expr.press('Backspace');
  await expr.press('2');
  assert.equal(await hex.inputValue(),'0x81000002');

  await selectWidth(16).click();
  const selectBase=label=>inlineBase.getByRole('button',{name:label,exact:true}).click();
  await expr.fill('10 + 10');
  assert.equal(await dec.inputValue(),'32');
  for(const [base,value] of [['DEC','20'],['BIN','4'],['OCT','16'],['HEX','32']]){
    await selectBase(base);
    assert.equal(await expr.inputValue(),'10 + 10');
    assert.equal(await dec.inputValue(),value);
  }
  await expr.fill('1B');
  await shortcut('×KB').click();
  assert.equal(await expr.inputValue(),'0x1BKB');
  assert.equal(await hex.inputValue(),'0x6C00');
  const bareHex='ff + 1a';
  const bareHexConverted=['0x0119','281','0b0000 0001 0001 1001','0o431','\\x01\\x19'];
  await expr.fill(bareHex);
  assert.deepEqual(await Promise.all(wholeFields.map(field=>field.inputValue())),bareHexConverted);
  await selectBase('DEC');
  assert.equal(await expr.inputValue(),bareHex);
  assert.match(await calcError.textContent(),/无效的 10 进制数值/);
  assert.deepEqual(await Promise.all(wholeFields.map(field=>field.inputValue())),bareHexConverted);
  await selectBase('HEX');
  assert.equal(await calcError.isHidden(),true);
  await expr.press('Enter');
  await selectBase('DEC');
  assert.equal(await expr.inputValue(),'281');
  await expr.press('ArrowUp');
  assert.equal(await expr.inputValue(),bareHex);
  assert.equal(await inlineBase.getByRole('button',{name:'HEX',exact:true}).getAttribute('aria-pressed'),'true');
  await expr.press('ArrowDown');
  assert.equal(await expr.inputValue(),'281');
  assert.equal(await inlineBase.getByRole('button',{name:'DEC',exact:true}).getAttribute('aria-pressed'),'true');
  await histToggle.click();
  await historyEntries.filter({hasText:bareHex}).click();
  assert.equal(await expr.inputValue(),bareHex);
  assert.equal(await inlineBase.getByRole('button',{name:'HEX',exact:true}).getAttribute('aria-pressed'),'true');
  assert.deepEqual(await Promise.all(wholeFields.map(field=>field.inputValue())),bareHexConverted);

  await resize(740,660);
  await expr.click();
  await expr.press('ControlOrMeta+a');
  await page.keyboard.insertText('(0x100234 + 0xFFF) & ~0xFFF');
  await page.waitForFunction(()=>document.querySelector('#rxHex').value==='0x00101000');
  await expr.press('Enter');
  await expr.fill('0xFFFF_8000_1000_1234');
  assert.equal(await selectWidth(64).getAttribute('aria-pressed'),'true');
  await shortcut('4K↑').click();
  assert.equal(await expr.inputValue(),'0xFFFF800010002000');
  assert.equal(await hex.inputValue(),'0xFFFF800010002000');
  await expr.fill('0xFFFF800010001234');
  await shortcut('4K↓').click();
  assert.equal(await expr.inputValue(),'0xFFFF800010001000');
  assert.equal(await hex.inputValue(),'0xFFFF800010001000');
  await histToggle.click();
  assert.equal(await historyEntries.first().getAttribute('title'),'align_down(0xFFFF800010001234, 4K) = 0xFFFF800010001000');
  await page.keyboard.press('Escape');
  assert.equal(await historyPop.isHidden(),true);

  await expr.fill('1 << 0x40');
  assert.equal(await selectWidth(0).getAttribute('aria-pressed'),'true');
  assert.equal(await hex.inputValue(),'0x10000000000000000');
  await selectWidth(8).click();
  await expr.fill('0x80');
  await key('<<').click();
  assert.equal(await expr.inputValue(),'0x80 << ');
  await key('退格').click();
  assert.equal(await expr.inputValue(),'0x80');
  await key('<<').click();
  await key('1').click();
  await key('=').click();
  assert.equal(await selectWidth(16).getAttribute('aria-pressed'),'true');
  assert.equal(await hex.inputValue(),'0x0100');
  await key('~').click();
  assert.equal(await expr.inputValue(),'0xFEFF');
  assert.equal(await hex.inputValue(),'0xFEFF');
  await shortcut('+4K').click();
  assert.equal(await selectWidth(32).getAttribute('aria-pressed'),'true');
  assert.equal(await hex.inputValue(),'0x00010EFF');
  await shortcut('-4K').click();
  assert.equal(await hex.inputValue(),'0x0000FEFF');

  await resize(900,720);
  assert.ok(await radixView.evaluate(view=>view.clientWidth<860));
  assert.equal(await subtabs.isVisible(),true);
  await resize(1080,720);
  const left=await radixView.locator('.radix-left').boundingBox();
  const right=await radixView.locator('.radix-right').boundingBox();
  assert.ok(left.x+left.width<right.x&&left.y===right.y);
  assert.equal(await radixView.locator('.radix-right').evaluate(el=>getComputedStyle(el).borderLeftWidth),'1px');
  assert.equal(await subtabs.isHidden(),true);
  for(const control of [bits,expr,calcGrid]){
    assert.equal(await control.isVisible(),true);
  }
  await assertCalcInput(true);
  assert.equal(await expr.inputValue(),'0xFEFF');
  await radixView.locator('#calcHistBtn').click();
  await historyEntries.filter({hasText:expression}).click();
  assert.equal(await expr.inputValue(),expression);
  assert.deepEqual(await Promise.all(wholeFields.map(field=>field.inputValue())),converted);
  await expr.press('Enter');
  assert.equal(await expr.inputValue(),'0x81000000');
  await bytesMode.click();
  for(const control of [subtabs,bits,calcPanel])assert.equal(await control.isHidden(),true);
  assert.equal(await radixView.locator('#rxAsciiQuickSection').isVisible(),true);
  assert.equal(await footMeta.isDisabled(),true);
  await wholeMode.click();

  await checksum.click();
  const checksumView=page.locator('#checksumView');
  const hashInput=checksumView.locator('#hashInput');
  const sha256=checksumView.locator('#outSha256');
  const sha1=checksumView.locator('#outSha1');
  const b64=checksumView.locator('#outB64');
  const utf8=checksumView.locator('#outHex');
  await checksumView.getByRole('button',{name:'填入示例',exact:true}).click();
  assert.equal(await hashInput.inputValue(),'ifconfig eth0 192.168.1.100');
  await checksumView.getByRole('button',{name:'清空',exact:true}).click();
  assert.equal(await hashInput.inputValue(),'');
  assert.equal(await b64.textContent(),'—');
  const payload='中文😀';
  await hashInput.fill(payload);
  const expected256=createHash('sha256').update(payload).digest('hex');
  const expected1=createHash('sha1').update(payload).digest('hex');
  await page.waitForFunction(value=>document.querySelector('#outSha256').textContent===value,expected256);
  assert.equal(await sha256.textContent(),expected256);
  assert.equal(await sha1.textContent(),expected1);
  assert.equal(await b64.textContent(),Buffer.from(payload).toString('base64'));
  assert.equal(await utf8.textContent(),'e4 b8 ad e6 96 87 f0 9f 98 80');
  assert.equal(await checksumView.locator('#hashStats').textContent(),'3 字符 · 10 字节 (UTF-8)');
  await checkCopy(sha256.locator('..'),expected256);
  await checkCopy(b64.locator('..'),Buffer.from(payload).toString('base64'));
  // Force an older digest to complete after the current one.
  await page.evaluate(async()=>{
    const input=document.querySelector('#hashInput');
    const digest=crypto.subtle.digest.bind(crypto.subtle);
    const previous=[],current=[];
    let release;
    const gate=new Promise(resolve=>{release=resolve;});
    crypto.subtle.digest=(name,bytes)=>{
      const result=digest(name,bytes);
      if(bytes[0]!==120){current.push(result);return result;}
      const delayed=gate.then(()=>result);
      previous.push(delayed);
      return delayed;
    };
    try{
      for(const text of ['x previous','current']){
        input.value=text;
        input.dispatchEvent(new Event('input'));
      }
      await Promise.all(current);
      release();
      await Promise.all(previous);
      await new Promise(resolve=>requestAnimationFrame(resolve));
    }finally{delete crypto.subtle.digest;}
  });
  const finalHash=createHash('sha256').update('current').digest('hex');
  await page.waitForFunction(value=>document.querySelector('#outSha256').textContent===value,finalHash);
  await hashInput.fill('hello tools workbench\n'+payload);
  await page.locator('#toast').waitFor({state:'hidden'});

  async function captureUtility(tab,id,width,theme,suffix=''){
    await tab.click();
    const panel=page.locator('#'+id+'View');
    const body=panel.locator('.util-body');
    await assertBackground(body,'--sheet');
    const layout=await panel.evaluate(view=>{
      const nodes=[document.documentElement,view,...view.querySelectorAll(
        '.sheet-header,.sheet-footer,.util-body,.conv-grid,.conv-row,.conv-out,.conv-kv,.radix-opts,.radix-stage,.radix-row,.radix-subtabs,.bit-nibbles,.ascii-chips,.calc-head,.calc-mem-bar,.calc-grid,.calc-hist-pop',
      )];
      const overflow=nodes.filter(el=>el.clientWidth&&el.scrollWidth>el.clientWidth).map(el=>el.id||el.className);
      const controls=[...view.querySelectorAll('button,input,textarea')].filter(el=>el.getClientRects().length);
      const bounds=view.getBoundingClientRect();
      const outside=controls.filter(el=>{
        const rect=el.getBoundingClientRect();
        return rect.left<bounds.left||rect.right>bounds.right;
      }).map(el=>el.id||el.textContent);
      const wrapping=controls.filter(el=>el.matches('.calc-key,.calc-chip,.calc-hist-btn,.seg-pill button')
        && (getComputedStyle(el).whiteSpace!=='nowrap'||el.scrollWidth>el.clientWidth)).map(el=>el.textContent);
      const rows=selector=>Object.values(Object.groupBy(controls.filter(el=>el.matches(selector)),
        el=>el.getBoundingClientRect().top)).map(row=>row.length);
      const chipRows=rows('.calc-chip');
      const keyRows=rows('.calc-key');
      return {
        overflow,outside,wrapping,chipRows,keyRows,
        header:view.querySelector('.sheet-header').offsetHeight,
        footer:view.querySelector('.sheet-footer').offsetHeight,
      };
    });
    const calculator=id==='radix'&&!suffix;
    assert.deepEqual(layout,{
      overflow:[],outside:[],wrapping:[],chipRows:calculator?[10]:[],keyRows:calculator?[6,6,6,6,6]:[],header:48,footer:44,
    },`${id}${suffix} at ${width}px ${theme}`);
    const atAcceptanceHeight=calculator&&width<860;
    const height=await page.evaluate(()=>innerHeight);
    if(atAcceptanceHeight)await resize(width,680);
    if(calculator){
      await body.evaluate(el=>{el.scrollTop=0;});
      const [keys,viewport]=await Promise.all([calcGrid.boundingBox(),body.boundingBox()]);
      assert.ok(keys.y+keys.height<=viewport.y+viewport.height,`Whole keypad visible at ${width}px ${theme}`);
      assert.equal(await panel.locator('.radix-input:visible').count(),5);
      const equals=calcGrid.locator('[data-cact="="]');
      const box=await equals.boundingBox();
      assert.equal(await equals.evaluate((el,{x,y})=>el.contains(document.elementFromPoint(x,y)),
        {x:box.x+box.width/2,y:box.y+box.height/2}),true);
      assert.equal(await calcGrid.getByRole('button',{name:'退格'}).locator('svg').evaluate(el=>getComputedStyle(el).width),'14px');
    }
    await page.mouse.move(0,0);
    await page.screenshot({path:path.join(evidence,`${id}${suffix}-${width}-${theme}.png`),animations:'disabled'});
    if(atAcceptanceHeight)await resize(width,height);
  }

  const rects=async(top,bottom)=>{
    const [head,foot,puck]=await Promise.all([
      top.boundingBox(),bottom.boundingBox(),bottom.locator('.target-puck').boundingBox(),
    ]);
    return {head,foot,puck};
  };
  for(const width of [560,600,740,1080]){
    await resize(width,width===1080?720:width===740?660:640);
    for(const theme of ['light','dark']){
      if(await page.locator('html').getAttribute('data-theme')!==theme)await page.locator('#themeButton').click();
      await command.click();
      const commandRects=await rects(header,footer);
      const sendBox=await page.locator('#sendButton').boundingBox();
      await collector.click();
      await page.mouse.move(0,0);
      const logRects=await rects(logHeader,logFooter);
      if(width===560)await assertTarget(logTarget,{record:true});
      assert.deepEqual(logRects,commandRects,`Log anchors at ${width}px ${theme}`);
      assert.equal(logRects.head.height,48);
      assert.equal(logRects.foot.height,44);
      const actionBox=await logAction.boundingBox();
      assert.equal(actionBox.x+actionBox.width,sendBox.x+sendBox.width);
      await assertBackground(logFooter.locator('.target-anchor'),'--fill-soft');
      await assertBackground(logFooter.locator('.target-puck'),'--pri');
      await assertBackground(logAction,'--pri');
      await assertBackground(logView.locator('.collector-workspace'),'--sheet');
      await assertBackground(page.locator('#logSaved'),'--fill-soft');
      const layout=await logView.evaluate(panel=>{
        const get=selector=>panel.querySelector(selector);
        const stats=get('.collector-stats'), style=getComputedStyle(stats);
        const widths=[...stats.children].map(el=>el.getBoundingClientRect().width);
        return {
          metrics:[...stats.querySelectorAll('dt')].map(el=>el.textContent),
          metricValues:[...stats.querySelectorAll('dd')].map(el=>el.textContent),
          equalWidths:Math.max(...widths)-Math.min(...widths)<.1,
          borders:[style.borderTopWidth,style.borderBottomWidth,...[...stats.children].slice(1).map(el=>getComputedStyle(el).borderLeftWidth)],
          digits:[...stats.querySelectorAll('dd')].every(el=>getComputedStyle(el).fontVariantNumeric==='tabular-nums'),
          overflow:[document.documentElement,panel,...panel.querySelectorAll('.sheet-header,.sheet-footer,.foot-right,.collector-workspace,.collector-stats,.collector-saved,.collector-recent li')].some(el=>el.scrollWidth>el.clientWidth),
          truncated:['#logTargetTitle','#logOutputText','#logSavedName'].every(selector=>{
            const el=get(selector);
            return el.scrollWidth>el.clientWidth&&getComputedStyle(el).textOverflow==='ellipsis';
          }),
        };
      });
      assert.deepEqual(layout.metrics,['日志行数','日志大小','采集时长']);
      assert.deepEqual(layout.metricValues,[(1284).toLocaleString(await page.evaluate(()=>navigator.language)),'186.4 KB','04:18']);
      assert.deepEqual(layout.borders,['1px','1px','1px','1px']);
      assert.ok(layout.equalWidths&&layout.digits&&layout.truncated&&!layout.overflow,`Log layout at ${width}px ${theme}: ${JSON.stringify(layout)}`);
      await page.screenshot({path:path.join(evidence,`collector-${width}-${theme}.png`),animations:'disabled'});
      await openLogMenu();
      const menuBounds=await logMenu.boundingBox();
      assert.ok(menuBounds.x>=0&&menuBounds.x+menuBounds.width<=width&&menuBounds.y+menuBounds.height<=await page.evaluate(()=>innerHeight));
      await assertBackground(logMenu,'--sheet');
      await page.screenshot({path:path.join(evidence,`collector-menu-${width}-${theme}.png`),animations:'disabled'});
      await page.keyboard.press('Escape');
      await logMenu.waitFor({state:'hidden'});

      await captureUtility(timestamp,'timestamp',width,theme);
      await captureUtility(checksum,'checksum',width,theme);
      await radix.click();
      await wholeMode.click();
      if(width<860)await calcButton.click();
      await assertCalcInput(width>=860);
      await expr.fill(expression);
      await assertBackground(expr,'--sheet');
      await expr.press('Enter');
      assert.equal(await expr.inputValue(),'0x81000000');
      await expr.blur();
      await assertBackground(expr,'--sheet-sub');
      await captureUtility(radix,'radix',width,theme);
      if(width<860){
        await bitButton.click();
        await captureUtility(radix,'radix',width,theme,'-bits');
      }
      await bytesMode.click();
      await captureUtility(radix,'radix',width,theme,'-bytes');
      await collector.click();
    }
  }
  const catalogRows=catalog.locator('.suite-catalog-row');
  const registeredTools=[
    ['命令定向','设备调试 cmd send','commandTab'],
    ['日志采集','日志处理 mobaxterm','collectorTab'],
    ['时间换算','常用效率 timestamp','timestampTab'],
    ['进制转换','常用效率 ascii 位翻转','radixTab'],
    ['校验与编码','常用效率 checksum base64','checksumTab'],
  ];
  for(const [width,height] of [[560,640],[600,640],[740,660],[1080,720]]){
    await resize(width,height);
    await drawer.click();
    assert.equal((await rail.boundingBox()).width,210);
    assert.equal(await page.locator('#drawerScrim').isVisible(),width<980);
    const sheet=await page.locator('.sheet-wrap').boundingBox();
    assert.equal(sheet.x,width<980?48:210);
    assert.equal(sheet.x+sheet.width,width);
    await drawer.click();
    for(const theme of ['light','dark']){
      if(await page.locator('html').getAttribute('data-theme')!==theme)await page.locator('#themeButton').click();
      await page.keyboard.press('Control+K');
      await assertDialogLayout(catalog);
      assert.equal(await search.evaluate(el=>document.activeElement===el),true);
      assert.deepEqual(await catalog.locator('.catalog-name > span:first-child').allTextContents(),registeredTools.map(([name])=>name));
      assert.equal(await page.locator('#toolCatalogStats').textContent(),'共 5 个工具 · 已固定 5/6');
      await screenshot(`catalog-${width}-${theme}`);
      await search.press('Escape');
      await catalog.waitFor({state:'hidden'});
    }
  }
  await page.locator('#titleSwitcher').click();
  for(const [name,query,id] of registeredTools){
    await search.fill(query);
    assert.equal(await catalogRows.count(),1);
    assert.equal(await catalogRows.locator('.catalog-name > span').first().textContent(),name);
    await search.press('Enter');
    await catalog.waitFor({state:'hidden'});
    assert.equal(await page.locator('#'+id).getAttribute('aria-selected'),'true');
    await page.keyboard.press('Control+K');
    await search.fill(query);
    const before=await order();
    const unpin=catalog.getByRole('button',{name:'取消固定 · '+name});
    await unpin.click();
    assert.deepEqual(await order(),before.filter(tab=>tab!==id));
    const panel=page.locator('#'+id.replace(/Tab$/,'View'));
    assert.equal(await panel.getAttribute('aria-label'),name);
    assert.equal(await panel.isVisible(),true);
    assert.equal(await page.locator('#toolCatalogStats').textContent(),'共 5 个工具 · 已固定 4/6');
    const pin=catalog.getByRole('button',{name:'固定到左侧栏 · '+name});
    assert.equal(await pin.getAttribute('aria-pressed'),'false');
    await pin.click();
    assert.deepEqual(await order(),[...before.filter(tab=>tab!==id),id]);
    assert.equal(await unpin.getAttribute('aria-pressed'),'true');
  }
  await search.fill('无匹配的测试工具');
  await catalog.getByText('没有匹配的工具').waitFor();
  await search.press('Enter');
  assert.equal(await catalog.isVisible(),true);
  await search.clear();
  const focusedTool=catalog.locator('.focused .catalog-name > span').first();
  await search.press('ArrowUp');
  assert.equal(await focusedTool.textContent(),'校验与编码');
  await search.press('ArrowDown');
  assert.equal(await focusedTool.textContent(),'命令定向');
  await search.press('Enter');
  await catalog.waitFor({state:'hidden'});
  await editor.waitFor({state:'visible'});
  assert.deepEqual(await editor.evaluate(el=>[el.selectionStart,el.selectionEnd]),selected);
  await page.locator('#toolCatalogButton').click();
  await search.fill('log collector');
  await search.press('Enter');
  assert.equal(await collector.getAttribute('aria-selected'),'true');
  await command.focus();
  await page.keyboard.press('ArrowDown');
  assert.equal(await collector.getAttribute('aria-selected'),'true');

  await resize(560,640);
  for(const theme of ['light','dark']){
    if(await page.locator('html').getAttribute('data-theme')!==theme)await page.locator('#themeButton').click();
    await page.locator('#helpButton').click();
    await assertFlatDialog(page.locator('#logHelpDialog'),'.help-content');
    await page.keyboard.press('Escape');
    await command.click();
    await page.locator('#helpButton').click();
    await assertFlatDialog(page.locator('#helpDialog'),'.help-content');
    await page.keyboard.press('Escape');
    await rail.getByRole('button',{name:'偏好设置'}).click();
    await assertFlatDialog(settingsDialog,'.settings-body');
    assert.equal(await page.locator('#settingsTitle').evaluate(el=>el===document.activeElement),true);
    assert.equal(await page.locator(`#settingsDialog button[data-theme="${theme}"]`).getAttribute('aria-pressed'),'true');
    await settingsDialog.getByRole('button',{name:'取消',exact:true}).click();
    await collector.click();
  }
  await command.click();
  for(const [tool,title,content] of [
    [timestamp,'时间换算使用说明','ISO 8601'],
    [radix,'进制与 ASCII 转换说明','align_down(x, 4K)'],
    [checksum,'校验与编码使用说明','SHA-256'],
  ]){
    await tool.click();
    await page.locator('#helpButton').press('Enter');
    const help=page.getByRole('dialog',{name:title});
    await help.getByText(content,{exact:false}).first().waitFor();
    assert.equal(await page.locator('#utilityHelpTitle').evaluate(el=>el===document.activeElement),true);
    await page.keyboard.press('Escape');
    await help.waitFor({state:'hidden'});
  }
  await command.click();
  const pin=page.locator('#pinButton');
  const nativePin=()=>desktop.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].isAlwaysOnTop());
  await at560InBothThemes(async theme=>{
    for(const pinned of [false,true]){
      if(await nativePin()!==pinned)await pin.click();
      await page.waitForFunction(value=>document.querySelector('#pinButton').getAttribute('aria-pressed')===String(value),pinned);
      assert.equal(await nativePin(),pinned);
      const label=pinned?'取消窗口置顶':'窗口置顶';
      assert.equal(await pin.getAttribute('aria-label'),label);
      assert.equal(await pin.getAttribute('title'),label);
      const glyph=await pin.evaluate(el=>({
        angle:getComputedStyle(el.querySelector('svg')).transform,
        fill:getComputedStyle(el.querySelector('.pin-head')).fill,
      }));
      assert.equal(glyph.angle==='none',pinned);
      assert.equal(glyph.fill==='none',!pinned);
      if(!pinned)assert.match(glyph.angle,/^matrix\(0\.866025, 0\.5,/);
      await page.mouse.move(0,0);
      await page.locator('#toast').waitFor({state:'hidden'});
      await screenshot('pin-'+theme+'-'+(pinned?'on':'off'));
    }
  });
  await pin.click();
  await page.waitForFunction(()=>document.querySelector('#pinButton').getAttribute('aria-pressed')==='false');
  await page.locator('#toast').waitFor({state:'hidden'});

  const availableVersion='9999.6.0';
  const releaseNotes=[
    '### 更新摘要',
    '',
    '- **修复** 下载状态显示',
    '',
    '<p class="fixture" onclick="void 0"><a href="https://example.invalid">发布说明</a><script>fixture-only</script></p>',
    '',
    '```text',
    'long_release_line_'.repeat(30),
    '```',
  ].join('\n');
  // Exercise actual scheduling, IPC, rendering and close negotiation. Replace
  // only GitHub and the Windows installer while the window stays offscreen.
  const driveUpdate=(action,value)=>desktop.evaluate(({BrowserWindow},[action,value])=>{
    const window=BrowserWindow.getAllWindows()[0],fixture=window.suiteUpdates;
    if(action==='page')return window.lastUpdatePage;
    if(action==='installCount')return fixture.installs.length;
    if(typeof fixture[action]==='function')return fixture[action](value);
    return fixture[action];
  },[action,value]);
  const update=page.getByRole('dialog',{name:'版本与更新'});
  const card=page.locator('#updateCard');
  const updateTitleButton=page.locator('#updateButton');
  const updateProgress=update.getByRole('progressbar');
  const updateDetail=update.locator('#updateDetail');
  const recheck=update.locator('#checkUpdate');
  const primaryUpdate=update.locator('#installUpdate');
  const closeUpdate=update.locator('#closeUpdate');
  const unsaved=page.locator('#quitDialog');
  const version=await updateTitleButton.textContent();
  const original=await editor.inputValue();
  const edited=original+'\necho Batch6-save-before-update';
  await editor.fill(edited);
  await editor.focus();
  await desktop.evaluate(async({BrowserWindow,powerMonitor},{availableVersion,releaseNotes})=>{
    const window=BrowserWindow.getAllWindows()[0];
    const {EventEmitter}=process.getBuiltinModule('node:events');
    const {join}=process.getBuiltinModule('node:path');
    const updater=new EventEmitter();
    const file=join(process.cwd(),'verified.exe'),sha512='test installer hash';
    let reply,download,install;
    const fixture={
      checks:0,downloads:0,installs:[],
      checkResult(result){reply(result);},
      activity(){window.emit('focus');powerMonitor.emit('resume');},
      progress({transferred,total}){updater.emit('download-progress',{transferred,total,percent:total?transferred/total*100:0});},
      downloadResult(result){download(result);},
      installResult(result){install(result);},
    };
    updater.checkForUpdates=async()=>{
      fixture.checks++;
      const result=await new Promise(resolve=>{reply=resolve;});
      if(result==='error')throw new Error('fixture check failed');
      if(result==='current')return {isUpdateAvailable:false};
      return {isUpdateAvailable:true,updateInfo:{version:result==='newer'?'9999.6.1':availableVersion,releaseNotes,
        files:[{url:'verified.exe',sha512,size:10485760}]}};
    };
    updater.downloadUpdate=async token=>{
      fixture.downloads++;
      const result=await new Promise(resolve=>{download=resolve;});
      if(token.cancelled){
        fixture.progress({transferred:10485760,total:10485760});
        updater.emit('update-downloaded',{version:availableVersion});
      }
      if(result==='error')throw new Error('fixture download failed');
      return [file];
    };
    window.suiteUpdates=fixture;
    fixture.restart=()=>window.startUpdateFixture({platform:'win32',packaged:true,updater,startupDelay:25,launchInstaller:async cache=>{
      fixture.installs.push(cache);
      if(await new Promise(resolve=>{install=resolve;})==='error')throw new Error('fixture installer failed');
    }});
    await fixture.restart();
  },{availableVersion,releaseNotes});
  const waitForCount=async(key,count)=>{
    const stop=Date.now()+5000;
    while(await driveUpdate(key)!==count){
      assert.ok(Date.now()<stop,`等待更新夹具 ${key} = ${count}`);
      await new Promise(resolve=>setTimeout(resolve,25));
    }
  };
  const waitForUpdateStatus=status=>page.waitForFunction(expected=>document.querySelector('#updateStatus').textContent===expected,status);
  const waitForBadge=status=>page.waitForFunction(expected=>document.querySelector('#updateButton').dataset.status===expected,status);
  const openDetails=()=>updateTitleButton.click();
  const releaseUrl='https://github.com/tangyuanx/Tools/releases/tag/v'+availableVersion;
  await waitForCount('checks',1);
  await driveUpdate('checkResult','available');
  await card.getByRole('heading',{name:'发现新版本 v'+availableVersion}).waitFor();
  assert.equal(await editor.evaluate(el=>el===document.activeElement),true);
  assert.deepEqual(await desktop.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()
    .map(window=>[window.isVisible(),window.isFocused(),window.webContents.isOffscreen()])),[[false,false,true]]);
  assert.match(await card.locator('#updateSummary').textContent(),/修复/);
  await driveUpdate('activity');
  assert.equal(await driveUpdate('checks'),1);
  for(const tool of [collector,timestamp,radix,checksum,command]){
    await tool.click();
    await card.waitFor();
    await waitForBadge('有更新');
    assert.equal(await update.isHidden(),true);
  }
  if(await page.locator('html').getAttribute('data-theme')!=='light')await page.locator('#themeButton').click();
  await resize(560,440);
  assert.equal(await card.evaluate(el=>{
    const box=el.getBoundingClientRect();
    return box.top>=40&&box.right<=innerWidth&&box.bottom<innerHeight&&el.scrollWidth<=el.clientWidth;
  }),true);
  await screenshot('update-reminder-light-narrow');
  await card.getByRole('button',{name:'稍后',exact:true}).click();
  await card.waitFor({state:'hidden'});
  await waitForBadge('');
  await openDetails();
  assert.match(await update.locator('#updateReminder').textContent(),/24 小时/);
  await assertFlatDialog(update,'#updateBody');
  assert.deepEqual(await update.evaluate(el=>{
    const [title,body,button]=['#updateTitle','#updateBody','#closeUpdate'].map(id=>el.querySelector(id));
    return [getComputedStyle(title).fontSize,getComputedStyle(body).fontSize,button.offsetHeight,getComputedStyle(button).fontSize];
  }),['16px','13.5px',32,'13px']);
  assert.equal(await update.locator('#updateCurrent').textContent(),'当前版本 '+version);
  assert.equal(await primaryUpdate.isEnabled(),true);
  await recheck.click();
  await waitForUpdateStatus('正在检查新版本…');
  assert.equal(await closeUpdate.isEnabled(),true);
  await driveUpdate('checkResult','error');
  await waitForUpdateStatus('检查失败：请检查 GitHub 网络连接后重试');
  assert.equal(await recheck.textContent(),'重试检查');
  await update.locator('#updateReleasePage').click();
  assert.equal(await driveUpdate('page'),releaseUrl);
  await screenshot('update-check-error-light');
  await recheck.click();
  await waitForCount('checks',3);
  await driveUpdate('checkResult','current');
  await waitForUpdateStatus('当前已是最新版本。');
  assert.equal(await primaryUpdate.isHidden(),true);
  assert.equal(await updateProgress.isHidden(),true);
  await screenshot('update-current-light');

  await recheck.click();
  await waitForCount('checks',4);
  await driveUpdate('checkResult','available');
  await waitForUpdateStatus('发现新版本 v'+availableVersion);
  const notes=update.locator('#updateNotes');
  assert.equal(await notes.locator('h3').textContent(),'更新摘要');
  assert.equal(await notes.locator('li strong').textContent(),'修复');
  assert.equal(await notes.getByText('发布说明').isVisible(),true);
  assert.equal(await notes.locator('script,a,[onclick],.fixture').count(),0);
  assert.equal(await notes.getByText('fixture-only').count(),0);
  await assertDialogLayout(update);
  await closeUpdate.click();
  // A fresh scheduled discovery of a different version ignores the old snooze.
  await desktop.evaluate(async({BrowserWindow})=>{
    const window=BrowserWindow.getAllWindows()[0];
    // Simulate a new release independently of the snoozed version.
    const {EventEmitter}=process.getBuiltinModule('node:events');
    const updater=new EventEmitter();
    updater.checkForUpdates=async()=>({isUpdateAvailable:true,updateInfo:{version:'9999.6.1',releaseNotes:'新版本摘要'}});
    await window.startUpdateFixture({platform:'win32',packaged:true,updater,startupDelay:25});
  });
  await card.getByRole('heading',{name:'发现新版本 v9999.6.1'}).waitFor();
  await card.getByRole('button',{name:'跳过此版本'}).click();
  await card.waitFor({state:'hidden'});
  await openDetails();
  assert.match(await update.locator('#updateReminder').textContent(),/已跳过/);
  assert.equal(await primaryUpdate.isEnabled(),true);
  await closeUpdate.click();

  // Restore the controllable provider for download and install scenarios.
  await driveUpdate('restart');
  await waitForCount('checks',5);
  await driveUpdate('checkResult','newer');
  await waitForUpdateStatus('发现新版本 v9999.6.1');
  await openDetails();
  await primaryUpdate.click();
  await waitForCount('downloads',1);
  await update.getByText('已下载 0.0 MB',{exact:true}).waitFor();
  assert.equal(await updateProgress.evaluate(el=>el.matches(':indeterminate')),true);
  await driveUpdate('progress',{transferred:4194304,total:10485760});
  await waitForUpdateStatus('正在下载 v9999.6.1 · 40%');
  assert.equal(await updateDetail.textContent(),'4.0 / 10.0 MB');
  await page.keyboard.press('Escape');
  await update.waitFor({state:'hidden'});
  await waitForBadge('下载中');
  await openDetails();
  await update.locator('#cancelUpdateDownload').click();
  await waitForUpdateStatus('正在取消下载…');
  await driveUpdate('downloadResult','success');
  await waitForUpdateStatus('发现新版本 v9999.6.1');
  assert.equal(await updateProgress.isHidden(),true);
  assert.deepEqual(await driveUpdate('installs'),[]);

  if(await page.locator('html').getAttribute('data-theme')!=='dark'){
    await closeUpdate.click();
    await page.locator('#themeButton').click();
    await openDetails();
  }
  await resize(1080,720);
  await primaryUpdate.click();
  await waitForCount('downloads',2);
  await update.getByText('已下载 0.0 MB',{exact:true}).waitFor();
  await driveUpdate('progress',{transferred:2097152,total:10485760});
  await screenshot('update-downloading-dark');
  await driveUpdate('downloadResult','error');
  await waitForUpdateStatus('下载失败：请检查 GitHub 网络连接后重试');
  assert.equal(await primaryUpdate.textContent(),'重试下载');
  await update.locator('#updateReleasePage').click();
  assert.equal(await driveUpdate('page'),'https://github.com/tangyuanx/Tools/releases/tag/v9999.6.1');
  await primaryUpdate.click();
  await waitForCount('downloads',3);
  await update.getByText('已下载 0.0 MB',{exact:true}).waitFor();
  await driveUpdate('downloadResult','success');
  await waitForUpdateStatus('v9999.6.1 已下载并通过校验。');
  assert.equal(await unsaved.isHidden(),true);
  assert.equal(await primaryUpdate.textContent(),'重启安装');
  await waitForBadge('待安装');
  await screenshot('update-downloaded-dark');

  await desktop.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].suiteUpdateCapture());
  await primaryUpdate.click();
  await unsaved.getByText('保存修改后升级并重启？',{exact:true}).waitFor();
  await assertFlatDialog(unsaved,'#quitDescription');
  await waitForUpdateStatus('正在准备安装…');
  assert.match(await unsaved.locator('#quitDescription').textContent(),/^1 个文件.*停止采集并保存日志/);
  assert.equal(await page.evaluate(async()=>(await window.desktop.logState()).active),true);
  assert.deepEqual(await driveUpdate('installs'),[]);
  await screenshot('update-unsaved-dark');
  await unsaved.getByRole('button',{name:'暂不升级'}).click();
  await unsaved.waitFor({state:'hidden'});
  await waitForUpdateStatus('v9999.6.1 已下载并通过校验。');
  assert.equal(await editor.inputValue(),edited);
  assert.equal(await page.evaluate(async()=>(await window.desktop.logState()).active),true);
  assert.equal((await readFile(source,'utf8')).replaceAll('\r\n','\n').trimEnd(),original.trimEnd());

  await primaryUpdate.click();
  await unsaved.getByRole('button',{name:'保存并升级',exact:true}).click();
  await page.waitForFunction(async()=>!(await window.desktop.logState()).active);
  await waitForCount('installCount',1);
  await driveUpdate('installResult','error');
  await unsaved.waitFor({state:'hidden'});
  await waitForUpdateStatus('安装失败：无法准备或启动安装程序，请重试或前往发布页面');
  assert.equal((await readFile(source,'utf8')).replaceAll('\r\n','\n'),edited);
  assert.equal(await primaryUpdate.textContent(),'重试安装');
  await update.locator('#updateReleasePage').click();
  assert.equal(await driveUpdate('page'),'https://github.com/tangyuanx/Tools/releases/tag/v9999.6.1');
  await desktop.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].suiteUpdateCapture());
  await primaryUpdate.click();
  await unsaved.getByRole('heading',{name:'重启并安装更新？'}).waitFor();
  assert.equal(await unsaved.getByRole('button',{name:'重启安装',exact:true}).getAttribute('class'),'primary-button');
  await screenshot('update-confirm-clean-dark');
  await unsaved.getByRole('button',{name:'重启安装',exact:true}).click();
  await waitForUpdateStatus('正在准备安装…');
  await waitForCount('installCount',2);
  await driveUpdate('installResult','success');
  await waitForUpdateStatus('正在重启以安装更新…');
  assert.equal(await updateProgress.evaluate(el=>el.value),100);
  assert.equal(await driveUpdate('downloads'),3);
  const installs=await driveUpdate('installs');
  assert.equal(installs.length,2);
  assert.deepEqual(installs[0],installs[1]);
  await screenshot('update-installing-dark');
  await closeUpdate.click();

  await editor.fill(edited+'\n# 普通退出焦点检查');
  await page.locator('#closeWindow').click();
  await unsaved.getByRole('heading',{name:'保存修改后退出？'}).waitFor();
  assert.equal(await unsaved.getByRole('button',{name:'不保存退出',exact:true}).getAttribute('class'),'secondary-button');
  assert.equal(await unsaved.getByRole('button',{name:'保存并退出',exact:true}).getAttribute('class'),'primary-button');
  await unsaved.getByRole('button',{name:'取消退出',exact:true}).click();
  await unsaved.waitFor({state:'hidden'});
  await editor.fill(edited);

  await dragTab(checksum,command);
  const savedOrder=await order();
  assert.equal(savedOrder[0],'checksumTab');
  await page.evaluate(()=>{
    const key='tools-workbench.radix.expression-history';
    const entries=JSON.parse(localStorage.getItem(key));
    entries.push({expression:'10 + 10',hex:'0x14',ans:'0'});
    localStorage.setItem(key,JSON.stringify(entries));
  });
  await closeApp(page);
  const reopened=await launch();
  await reopened.locator('#commandTab').waitFor();
  assert.deepEqual(await reopened.locator('.suite-rail [role=tab]').evaluateAll(tabs=>tabs.map(tab=>tab.id)),savedOrder);
  assert.equal(await reopened.locator('html').getAttribute('data-theme'),'dark');
  await reopened.waitForFunction(text=>document.querySelector('#editor').value===text,edited);
  await reopened.locator('#radixTab').click();
  const reopenedExpr=reopened.locator('#calcExprInput');
  const reopenedToggle=reopened.locator('#calcHistBtn:visible, #calcHistBtnInline:visible');
  await reopenedToggle.click();
  const reopenedHistory=reopened.locator('#calcHistList button');
  assert.equal(await reopenedHistory.count(),12);
  await reopenedHistory.filter({hasText:'10 + 10'}).click();
  assert.equal(await reopenedExpr.inputValue(),'10 + 10');
  assert.equal(await reopened.locator('#rxDec').inputValue(),'20');
  await reopenedToggle.click();
  await reopenedHistory.filter({hasText:bareHex}).click();
  assert.equal(await reopenedExpr.inputValue(),bareHex);
  assert.equal(await reopened.locator('#rxHex').inputValue(),'0x0119');
  await reopenedToggle.click();
  await reopenedHistory.filter({hasText:'ans + 1'}).click();
  assert.equal(await reopenedExpr.inputValue(),'ans + 1');
  assert.equal(await reopened.locator('#rxHex').inputValue(),'0x81000001');
  for(let value=1;value<=13;value++){
    await reopenedExpr.fill(String(value));
    await reopenedExpr.press('Enter');
  }
  for(let value=13;value>=2;value--){
    await reopenedExpr.press('ArrowUp');
    assert.equal(await reopenedExpr.inputValue(),String(value));
  }
  await reopenedExpr.press('ArrowUp');
  assert.equal(await reopenedExpr.inputValue(),'2');
  await reopenedToggle.click();
  assert.equal(await reopenedHistory.count(),12);
  assert.equal(await reopened.locator('#calcHistPop').evaluate(pop=>{
    const {top,bottom}=pop.getBoundingClientRect();
    const body=pop.closest('.util-body').getBoundingClientRect();
    return top>=body.top&&bottom<=body.bottom;
  }),true);
  await reopened.locator('#calcHistClear').click();
  assert.equal(await reopenedHistory.count(),0);
  assert.equal(await reopened.locator('#calcHistList').textContent(),'暂无计算记录');
  assert.equal(await reopened.evaluate(()=>localStorage.getItem('tools-workbench.radix.expression-history')),'[]');
  await reopenedExpr.press('ArrowUp');
  assert.equal(await reopenedExpr.inputValue(),'2');
  await desktop.evaluate(async({BrowserWindow})=>{
    const window=BrowserWindow.getAllWindows()[0];
    const {EventEmitter}=process.getBuiltinModule('node:events');
    const updater=new EventEmitter();
    updater.checkForUpdates=()=>{
      window.backgroundCheckPending=true;
      return new Promise(()=>{});
    };
    await window.startUpdateFixture({platform:'win32',packaged:true,updater,startupDelay:10});
  });
  const closeDeadline=Date.now()+5000;
  while(!await desktop.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].backgroundCheckPending)){
    assert.ok(Date.now()<closeDeadline);
    await new Promise(resolve=>setTimeout(resolve,25));
  }
  await closeApp(reopened);
  assert.deepEqual(errors,[]);
  console.log('Ctrl+K catalog: all five tools, pin/unpin, keyboard navigation and both themes passed.');
  console.log('Version and update: automatic non-focus reminder, five tools, reminders, cancellation, stage retries, safe close and install confirmation passed.');
  console.log('Cmd Send anchors, document IPC, search, scenes, settings, drag, queue controls, persistent delivery status, and five viewport widths in both themes passed.');
  console.log('Schedules cards, group IPC and task moves, both command pickers, draft restoration, and five viewport widths in both themes passed.');
  console.log('Log Collector anchors, metrics, background activity, saved-log rename, directory actions, and four viewport widths in both themes passed.');
  console.log('Target buttons at 560 px:',JSON.stringify(targetMeasurements));
  console.log('Timestamp, Radix & ASCII calculator, and Checksum & Codec interactions, clipboard, and four viewport widths in both themes passed.');
  console.log('Title bar, drawer, rail reorder, theme, tool switching, editor selection, log engine startup, pin and app exit passed.');
}catch(error){
  console.error(error);
  process.exitCode=1;
}finally{
  if(child&&child.exitCode===null&&child.signalCode===null){
    const exited=once(child,'exit');
    if(process.platform==='win32'){
      // Playwright launches Electron through cmd.exe on Windows.
      execFileSync('taskkill.exe',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,timeout:10000});
    }else{
      child.kill('SIGKILL');
    }
    await exited;
  }
  await rm(temp,{recursive:true,force:true,maxRetries:8,retryDelay:250});
}
