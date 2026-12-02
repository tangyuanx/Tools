import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,mkdir,rm} from 'node:fs/promises';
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
const second=path.join(temp,'专项夹具','校验清单.txt');
let desktop, child;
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
  page.on('console',message=>{
    if(/Content Security Policy/i.test(message.text()))errors.push(message.text());
  });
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

  assert.equal(await view.locator('.action-sidebar').count(),0);
  assert.equal(await header.evaluate(el=>el.getBoundingClientRect().height),48);
  assert.equal(await footer.evaluate(el=>el.getBoundingClientRect().height),44);
  assert.equal(await sceneToggle.getAttribute('aria-expanded'),'true');
  assert.equal(await sceneToggle.evaluate(el=>getComputedStyle(el).backgroundColor),'rgba(0, 0, 0, 0)');
  const paletteColor=async(el,token)=>{
    const probe=document.createElement('span');
    probe.style.color=`var(${token})`;
    el.append(probe);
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
  await closeFile.waitFor();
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
  await tempGroup.getByRole('button',{name:'临时分组：更多操作'}).click();
  await tempGroup.getByRole('button',{name:'重命名分组 临时分组'}).click();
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

  assert.equal(await target.locator('#targetLabel').textContent(),'拖到目标窗口');
  await target.getByRole('button',{name:'编辑目标备注或查看帮助'}).click();
  await page.locator('#targetDialog').waitFor();
  await page.keyboard.press('Escape');
  const sendSettings=footer.getByRole('button',{name:'发送设置',exact:true});
  await sendSettings.click();
  await settingsDialog.waitFor();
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
    let firstPick, pickCount=0, queued;
    function handle(channel,fn){
      const key='desktop:'+channel;
      ipcMain.removeHandler(key);
      ipcMain.handle(key,async(event,...args)=>({ok:true,value:await fn(...args)}));
    }
    function send(type,paused=false){
      window.webContents.send('desktop:queue',{
        type,paused,id:'suite-run',total:0,index:0,round:1,
        commandCount:queued.commands.length,rounds:queued.rounds==='loop'?null:queued.rounds,
      });
    }
    handle('pick',()=>{
      if(++pickCount===1)return new Promise(resolve=>{firstPick=resolve;});
      return {id:'suite-target',name:'测试终端',sessionName:'用于验证长窗口名称截断的测试会话'};
    });
    handle('cancel-pick',()=>firstPick({cancelled:true}));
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
  async function dragTarget(){
    const {x,y,width,height}=await target.locator('#targetButton').boundingBox();
    await page.mouse.move(x+width/2,y+height/2);
    await page.mouse.down();
    await page.mouse.move(x+width/2+10,y+height/2-12,{steps:3});
  }
  await dragTarget();
  await footer.locator('.target-anchor.picking').waitFor();
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await footer.locator('.target-anchor.picking').waitFor({state:'detached'});
  assert.equal(await target.locator('#targetLabel').textContent(),'拖到目标窗口');
  await dragTarget();
  await page.mouse.up();
  await target.getByText('测试终端 · 用于验证长窗口名称截断的测试会话').waitFor();
  await editor.evaluate(el=>el.setSelectionRange(0,el.value.length));
  const send=header.getByRole('button',{name:'发送',exact:true});
  await send.click();
  const progress=header.locator('#sendProgress');
  await progress.waitFor();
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

  for(const width of [560,600,640,740,1080]){
    await desktop.evaluate(({BrowserWindow},width)=>{
      BrowserWindow.getAllWindows()[0].setContentSize(width,640);
    },width);
    await page.waitForFunction(width=>innerWidth===width,width);
    if(width===560){
      assert.equal(await page.locator('#scenePane').isHidden(),true);
      await sceneToggle.click();
      await page.locator('#scenePane').getByRole('button',{name:/接口/}).click();
      assert.equal(await page.locator('#scenePane [aria-current=location]').getAttribute('title'),'接口');
      assert.ok((await page.locator('#editorArea').boundingBox()).width>=300);
      await sceneToggle.click();
    }
    for(const theme of ['light','dark']){
      if(await page.locator('html').getAttribute('data-theme')!==theme)await page.locator('#themeButton').click();
      await page.mouse.move(0,0);
      assert.equal(await page.locator('html').getAttribute('data-theme'),theme);
      assert.equal(await page.locator('.encoding-meta').isVisible(),width>660);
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
            for(const el of region.querySelectorAll('button,.doc-trigger,[data-icon],.editor-metadata,.encoding-meta')){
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
      if([600,740,1080].includes(width))await page.screenshot({path:path.join(evidence,`command-${width}-${theme}.png`)});
      await findToggle.click();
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
      if([560,740,1080].includes(width))await page.screenshot({path:path.join(evidence,`schedules-${width}-${theme}.png`)});
      assert.ok(scheduleLayout.editorShare>=.60&&scheduleLayout.textareaShare>=.50,`Schedules editor layout at ${width}px ${theme}: ${JSON.stringify(scheduleLayout)}`);
      if(width===560){
        await chooseFromFile.click();
        await checklist.getByRole('checkbox',{name:/设备信息/}).check();
        await page.screenshot({path:path.join(evidence,`schedules-picker-${theme}.png`),animations:'disabled'});
        await page.keyboard.press('Escape');
        await checklist.waitFor({state:'hidden'});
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
  console.log('Cmd Send anchors, document IPC, search, scenes, settings, drag and queue controls, and five viewport widths in both themes passed.');
  console.log('Schedules cards, group IPC and task moves, both command pickers, draft restoration, and five viewport widths in both themes passed.');
  console.log('Title bar, drawer, rail reorder, theme, tool switching, editor selection, log engine startup, pin and app exit passed.');
}finally{
  if(child&&child.exitCode===null)await desktop.close().catch(()=>child.kill());
  await rm(temp,{recursive:true,force:true,maxRetries:4,retryDelay:200});
}
