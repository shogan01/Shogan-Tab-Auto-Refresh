const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
(async () => {
  const browser = await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHANNEL ? {channel:process.env.PLAYWRIGHT_CHANNEL} : {})});
  const page = await browser.newPage({viewport:{width:380,height:700},colorScheme:'light'});
  const errors=[]; page.on('pageerror',e=>errors.push(e.message));
  const base=pathToFileURL(path.resolve('.')+path.sep).href;
  await page.addInitScript(({base})=>{
    let state=null;
    let history=[{url:'https://example.com/live',intervalSeconds:30,autoStart:false}];
    window.reloadCalls=0;window.sent=[];
    window.asked=[];window.allow=true;window.chrome={permissions:{request:async o=>{window.asked.push(o.origins[0]);return window.allow;}},tabs:{query:async()=>[{id:1,url:'https://example.com/live',title:'Live page'}]},runtime:{reload:()=>{window.reloadCalls++;},getURL:p=>base+p,getManifest:()=>({version:'9.9.9'}),sendMessage:async m=>{window.sent.push(m);
      if(m.type==='GET_STATE')return {state,running:state?.enabled?[{tabId:1,url:state.targetUrl,title:'Live page',nextRefreshAt:state.nextRefreshAt}]:[]};
      if(m.type==='GET_HISTORY')return {history,drafts:[]};
      if(m.type==='START'){state={enabled:true,intervalSeconds:m.intervalSeconds,targetUrl:m.targetUrl,nextRefreshAt:Date.now()+m.intervalSeconds*1000};history=[{url:m.targetUrl,intervalSeconds:m.intervalSeconds,autoStart:m.autoStart!==false}];return {ok:true};}
      if(m.type==='SET_INTERVAL'){state={...state,intervalSeconds:m.intervalSeconds,nextRefreshAt:Date.now()+m.intervalSeconds*1000};return {ok:true};}
      if(m.type==='STOP'){state=null;return {ok:true};}
      if(m.type==='SET_HISTORY_AUTOSTART'){history.forEach(x=>{if(x.url===m.targetUrl)x.autoStart=m.autoStart;});return {ok:true};}
      if(m.type==='SET_OPEN_ON_CHANGE')return {ok:true};
      if(m.type==='REMOVE_HISTORY'){history=history.filter(x=>x.url!==m.targetUrl);return {ok:true};}
      if(m.type==='PUT_BACK'){history=[...history,...m.items];return {ok:true};}
      if(m.type==='CLEAR_HISTORY'){history=[];return {ok:true};}
    }}};
  },{base});
  await page.goto(base+'editorial.html');
  await page.waitForFunction(()=>document.querySelector('#pageName').textContent==='Live page');
  await page.evaluate(()=>document.fonts.ready);
  assert.equal(await page.locator('#pageAddress').textContent(),'example.com/live');
  assert.equal(await page.locator('#version').textContent(),'9.9.9');
  await page.locator('#themesButton').click();
  assert.equal(await page.locator('#autoStart').isChecked(),false);
  assert.equal(await page.locator('#openOnChange').isChecked(),false);
  await page.getByRole('button',{name:'Reload extension',exact:true}).click();
  assert.equal(await page.evaluate(()=>window.reloadCalls),1);
  await page.locator('[data-interval="30"]').click();
  assert.equal(await page.locator('#countdown').textContent(),'00:30');
  await page.locator('#start').click();
  await page.waitForFunction(()=>!document.querySelector('#stop').classList.contains('hidden'));
  assert.equal(await page.locator('#start').isVisible(),false);
  await page.locator('#stop').click();
  await page.locator('[data-interval="custom"]').click();
  await page.locator('#customValue').fill('7');
  await page.locator('#customUnit').selectOption('60');
  assert.equal(await page.locator('#countdown').textContent(),'07:00');
  await page.locator('[data-interval="60"]').click();
  await page.mouse.move(0,0);
  await page.waitForTimeout(200);
  await page.screenshot({path:'dist/editorial-light.png',fullPage:true});
  // Every look: remembered, one Start button in view, nothing sticking out, and short enough for a popup
  const looks=await page.locator('#looks button').evaluateAll(all=>all.map(b=>b.dataset.pick));
  assert.equal(looks.length,4);
  assert.equal(await page.evaluate(()=>document.documentElement.dataset.look),'blades','the first theme');
  assert.match(await page.locator('#themesButton').textContent(),/Themes/);
  await page.keyboard.press('Escape');
  assert(await page.locator('#themes').isHidden());
  const openThemes=async()=>{if(await page.locator('#themes').isHidden())await page.locator('#themesButton').click();};
  for (const look of looks) {
    await openThemes();
    await page.locator('[data-pick="'+look+'"]').click();
    await page.reload();
    await page.waitForFunction(()=>document.querySelector('#pageName').textContent==='Live page');
    await page.evaluate(()=>document.fonts.ready);
    assert.equal(await page.evaluate(()=>document.documentElement.dataset.look),look);
    assert.equal(await page.locator('.buttons button:visible').count(),1,look);
    assert(await page.evaluate(()=>document.body.scrollWidth<=320&&document.body.offsetHeight<=600),look+' size');
  }
  await page.emulateMedia({colorScheme:'dark'});
  await page.waitForTimeout(200);
  await page.screenshot({path:'dist/editorial-dark.png',fullPage:true});
  await page.locator('#recent summary').click();
  await page.locator('#running summary').click();
  // Check text-only enlargement and WCAG text-spacing overrides together.
  await page.addStyleTag({content:'html{font-size:200%} *{line-height:1.5!important;letter-spacing:.12em!important;word-spacing:.16em!important} p{margin-bottom:2em!important}'});
  for (const look of looks) {
  await openThemes();
  await page.locator('[data-pick="'+look+'"]').click();
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=380),look+': enlarged text must reflow');
  const clipped=await page.locator('button,a,label').evaluateAll(nodes=>nodes.filter(n=>n.getClientRects().length && n.scrollWidth>n.clientWidth+2).map(n=>n.textContent));
  assert.deepEqual(clipped,[],look+': enlarged controls must not clip their text');
  }
  await page.screenshot({path:'dist/typography-enlarged.png',fullPage:true});
  await page.keyboard.press('Escape');
  await page.locator('head style').last().evaluate(n=>n.remove());
  await page.getByRole('button',{name:'Use example.com/live'}).click();
  assert.equal(await page.locator('[data-interval="30"]').getAttribute('aria-pressed'),'true');
  await page.locator('#start').click();
  await page.waitForFunction(()=>document.querySelector('#runningCount').textContent==='1');
  assert.match(await page.locator('#runningList .item-time').textContent(),/^0:\d\d$/);
  await page.locator('#stop').click();
  // What the popup shows is what is running
  await page.locator('[data-interval="30"]').click();
  await page.locator('#start').click();
  await page.locator('#stop').waitFor();
  assert.equal(await page.locator('body').getAttribute('data-state'),'running');
  await page.locator('[data-interval="300"]').click();
  await page.waitForFunction(()=>/^0[45]:/.test(document.querySelector('#countdown').textContent));
  assert.equal(await page.evaluate(()=>window.sent.findLast(m=>m.type==='SET_INTERVAL').intervalSeconds),300);
  await page.locator('#stop').click();
  assert.equal(await page.locator('#timerCaption').textContent(),'Stopped');
  // Bad entries stay put with a reason, and never start
  await page.locator('[data-interval="custom"]').click();
  await page.locator('#customUnit').selectOption('1');
  for (const bad of ['','-3','2','7.5','90000']) {
    await page.locator('#customValue').fill(bad);
    await page.locator('#start').click();
    assert.notEqual(await page.locator('#customError').textContent(),'',bad);
    assert(await page.locator('#start').isVisible(),bad);
  }
  await page.locator('[data-interval="60"]').click();
  await page.locator('#editPage').click();
  for (const bad of ['','not a url at all','nonsense','javascript:alert(1)','ftp://example.com','https://me:pass@example.com']) {
    await page.locator('#targetUrl').fill(bad);
    await page.locator('#start').click();
    assert.notEqual(await page.locator('#urlError').textContent(),'',bad);
    assert(await page.locator('#start').isVisible(),bad);
  }
  await page.locator('#editPage').click();
  assert.equal(await page.locator('#pageName').textContent(),'Live page','Cancel keeps the page');
  await page.locator('#editPage').click();
  await page.locator('#targetUrl').fill('example.com/news');
  await page.locator('#usePage').click();
  assert.equal(await page.locator('#pageName').textContent(),'example.com/news');
  // Undo, after removing one page and after clearing them all
  for (const name of ['Remove example.com/live from recent pages','Clear all']) {
    await page.getByRole('button',{name}).click();
    await page.waitForFunction(()=>document.querySelector('#historyCount').textContent==='0');
    await page.locator('#undo').click();
    await page.waitForFunction(()=>document.querySelector('#historyCount').textContent==='1');
    assert(await page.locator('#undoRow').isHidden());
  }
  // The change option asks to read that one site, and switches itself off again if refused
  await page.evaluate(()=>window.allow=false);
  await page.locator('#openOnChange').click();
  await page.waitForFunction(()=>/permission/.test(document.querySelector('#message').textContent));
  assert.equal(await page.locator('#openOnChange').isChecked(),false);
  await page.evaluate(()=>window.allow=true);
  await page.locator('#openOnChange').click();
  await page.waitForTimeout(100);
  assert.equal(await page.locator('#openOnChange').isChecked(),true);
  assert.deepEqual(await page.evaluate(()=>window.asked),['https://example.com/*','https://example.com/*']);
  // What follows "?" is never shown
  await page.locator('#editPage').click();
  await page.locator('#targetUrl').fill('example.com/a?token=hush');
  await page.locator('#usePage').click();
  assert.equal(await page.locator('#pageName').textContent(),'example.com/a?…');
  assert.equal(await page.locator('#pageName').getAttribute('title'),'example.com/a?…');
  assert.equal(await page.evaluate(()=>pageTitle('Results https://a.example/x?token=hush now','https://b.example/')),'Results https://a.example/x?… now');
  assert.equal(await page.evaluate(()=>pageTitle('Ready? Set. Go?','https://b.example/')),'Ready? Set. Go?');
  assert.deepEqual(errors,[]);
  console.log('Passed: presets, timer start/stop, custom minutes, history selection, fonts/layout, live interval, rejected entries, undo.');
  await browser.close();
})().catch(e=>{console.error(e);process.exit(1);});
