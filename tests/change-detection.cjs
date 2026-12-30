// Runs background.js against a pretend browser: change reports, and every way a timer used to be lost or misreported.
const vm=require('node:vm'),fs=require('node:fs'),assert=require('node:assert/strict');
const A='https://example.com/',B='https://example.com/login';
const data={},jumps=[],listeners={},alarms={},badges={},reloads=[],went=[];
let hash='a',fail=false,focused=false,clock=1e12;
const tabs={1:{id:1,url:A,windowId:2,status:'complete',active:false}};
const event=key=>({addListener:fn=>listeners[key]=fn});
const chrome={storage:{local:{get:async k=>structuredClone(k?{[k]:data[k]}:data),set:async v=>{await 0;Object.assign(data,structuredClone(v));},remove:async k=>delete data[k]}},
 runtime:{onMessage:event('message'),onStartup:event('startup')},
 tabs:{get:async id=>{if(!tabs[id])throw Error('no tab');return {...tabs[id]};},query:async()=>Object.values(tabs).filter(t=>t.active),
  update:async(id,o)=>{if(o.active)jumps.push(id);if(o.url){went.push(o.url);tabs[id].status='loading';}return tabs[id];},reload:async id=>{reloads.push(id);tabs[id].status='loading';},
  onUpdated:event('updated'),onRemoved:event('removed'),onActivated:event('activated')},
 windows:{WINDOW_ID_NONE:-1,get:async()=>({focused}),update:async()=>{},onFocusChanged:event('focus')},
 scripting:{executeScript:async()=>{if(fail)throw Error();return [{result:{url:A,hash}}];}},
 alarms:{create:async(n,o)=>alarms[n]=o,clear:async n=>delete alarms[n],get:async n=>alarms[n],onAlarm:event('alarm')},
 action:{setBadgeText:async({tabId,text})=>badges[tabId??'all']=text,setTitle:async()=>{},setBadgeBackgroundColor:async()=>{},setBadgeTextColor:async()=>{}}};
class Clock extends Date{static now(){return clock;}}
const wake=()=>{const ctx=vm.createContext({chrome,crypto:require('node:crypto').webcrypto,URL,console,Set,Date:Clock});vm.runInContext(fs.readFileSync('background.js','utf8'),ctx);return s=>vm.runInContext(s,ctx);};
let run=wake();
const settle=()=>new Promise(r=>setTimeout(r,20));
const send=m=>new Promise(r=>listeners.message({tabId:1,...m},{},r));
const start=(o={})=>send({type:'START',intervalSeconds:30,targetUrl:A,...o});
const loaded=async url=>{tabs[1].url=url;tabs[1].status='complete';await listeners.updated(1,{status:'complete'},tabs[1]);await settle();};
const check=async h=>{if(h)hash=h;await run('checkPageChange(1)');};
const reset=async()=>{await run('inOrder(()=>forgetTab(1))');data.siteHistory=[];tabs[1].url=A;tabs[1].status='complete';jumps.length=0;hash='a';};
(async()=>{
 await settle();
 // Change reports
 await start();await settle();assert.equal(data.tab_1.pageHash,undefined,'off by default');
 await send({type:'SET_OPEN_ON_CHANGE',targetUrl:A,openOnChange:true});await settle();
 assert.equal(data.tab_1.pageHash,'a');assert.equal(badges.all,'');
 await check();assert.equal(badges.all,'');
 await check('b');assert.equal(badges.all,'NEW');assert.equal(badges[1],'NEW');assert.equal(jumps.length,0,'telling must not jump');
 await listeners.activated({tabId:1});assert.equal(badges.all,'');assert.equal(badges[1],'30');
 tabs[1].active=focused=true;await check('c');assert.equal(badges.all,'','no report for the page being looked at');tabs[1].active=focused=false;
 await check();await send({type:'SET_OPEN_ON_CHANGE',targetUrl:A,openOnChange:true,jumpOnChange:true});await settle();
 await check('d');assert.equal(jumps.length,1);
 await check('e');await check('f');assert.equal(jumps.length,1,'a page that always changes jumps once');assert.equal(badges.all,'NEW');
 await listeners.activated({tabId:1});await check();await check('g');assert.equal(jumps.length,2,'jumps again after a steady refresh');
 fail=true;await check();assert.match(data.tab_1.changeCheckError,/unavailable/);fail=false;
 const real=chrome.scripting.executeScript;let release;chrome.scripting.executeScript=()=>new Promise(r=>release=r);
 const pending=run('checkPageChange(1)');await settle();await send({type:'STOP'});release([{result:{url:A,hash:'z'}}]);await pending;
 assert.equal(data.tab_1.enabled,false);assert.equal(jumps.length,2);chrome.scripting.executeScript=real;

 // Stop lasts through a reload in the same tab, and through a reload that was already under way
 await reset();await start({autoStart:true});await send({type:'STOP'});assert.equal(badges[1],undefined);await loaded(A);
 assert.equal(data.tab_1.enabled,false,'Stop must last');assert.equal(alarms.refresh_1,undefined);
 await start({autoStart:true});const late=listeners.updated(1,{status:'complete'},tabs[1]);await send({type:'STOP'});await late;
 assert.equal(data.tab_1.enabled,false);assert.equal(alarms.refresh_1,undefined);
 // Auto-start still works in another tab
 tabs[5]={id:5,url:A,windowId:2,status:'complete'};await listeners.updated(5,{status:'complete'},tabs[5]);assert.equal(data.tab_5.enabled,true);
 // but a second tab of a page that is already running doesn't start by itself
 tabs[6]={id:6,url:A,windowId:2,status:'complete'};await listeners.updated(6,{status:'complete'},tabs[6]);assert.equal(data.tab_6,undefined);
 delete tabs[6];delete tabs[5];await listeners.removed(5);assert.equal(data.tab_5,undefined);

 // The badge keeps its number through a normal reload. A page that never finishes gets a time limit.
 await reset();await start();clock+=30000;await listeners.alarm({name:'refresh_1'});
 assert.equal(reloads.length,1);assert.equal(badges[1],'0');clock+=1000;
 await listeners.updated(1,{status:'loading'},tabs[1]);assert.equal(badges[1],'0');
 await loaded(A);assert.equal(badges[1],'30');
 clock+=30000;await listeners.alarm({name:'refresh_1'});assert.equal(alarms.refresh_1.when,clock+30000);
 clock+=6000;await listeners.alarm({name:'badge_1'});assert.equal(badges[1],'…');
 clock+=24000;await listeners.alarm({name:'refresh_1'});assert.equal(data.tab_1.slow,true);assert.equal(alarms.refresh_1.when,clock+30000);
 clock+=30000;await listeners.alarm({name:'refresh_1'});assert.equal(reloads.length,3,'a stuck page is tried again');

 // Leaving or being redirected says so, until the popup has shown it
 await loaded(B);assert.equal(data.tab_1.enabled,false);assert.equal(data.tab_1.ended.url,B);assert.equal(badges[1],'!');assert.equal(alarms.refresh_1,undefined);
 await send({type:'SAW_ENDED'});assert.equal(badges[1],undefined);
 // A page opened by Start isn't mistaken for leaving while it is still on its way
 await reset();tabs[1].url=B;await start();assert.equal(went.at(-1),A);
 await listeners.updated(1,{status:'complete'},tabs[1]);assert.equal(data.tab_1.enabled,true);
 await loaded(A);assert.equal(data.tab_1.nextRefreshAt,clock+30000);

 // A new interval applies straight away, and is remembered
 await send({type:'SET_INTERVAL',intervalSeconds:300});assert.equal(alarms.refresh_1.when,clock+300000);assert.equal(data.siteHistory[0].intervalSeconds,300);
 for(const bad of [4,-3,7.5,NaN,86401])assert.equal((await send({type:'SET_INTERVAL',intervalSeconds:bad})).ok,false);
 assert.equal(data.tab_1.intervalSeconds,300);
 // Waking the script keeps the time that was left
 const due=data.tab_1.nextRefreshAt;clock+=100000;run=wake();await settle();assert.equal(data.tab_1.nextRefreshAt,due);
 delete alarms.refresh_1;run=wake();await settle();assert.equal(alarms.refresh_1.when,due,'a lost alarm comes back with the time that was left');
 // Saves made together all survive
 data.siteHistory=[];await Promise.all([1,2,3].map(n=>start({targetUrl:A+n})));assert.equal(data.siteHistory.length,3);
 // Switches set before the first Start are kept, then belong to the saved page
 await reset();await send({type:'SET_OPEN_ON_CHANGE',targetUrl:A,openOnChange:true});await send({type:'SET_HISTORY_AUTOSTART',targetUrl:A,autoStart:true});
 let kept=await send({type:'GET_HISTORY'});assert.equal(kept.history.length,0);assert.equal(kept.drafts[0].openOnChange&&kept.drafts[0].autoStart,true);
 await start();kept=await send({type:'GET_HISTORY'});assert.equal(kept.drafts.length,0);assert.equal(kept.history[0].autoStart,false,'auto-start is off unless asked for');
 // Undo puts pages back in order, without touching newer ones
 data.siteHistory=[{url:A+1,lastUsedAt:3,intervalSeconds:5},{url:A+2,lastUsedAt:2},{url:A+3,lastUsedAt:1}];const old=structuredClone(data.siteHistory);
 await send({type:'CLEAR_HISTORY'});data.siteHistory=[{url:A+2,lastUsedAt:9,intervalSeconds:77}];await send({type:'PUT_BACK',items:old});
 assert.equal(data.siteHistory.map(x=>x.url.at(-1)).join(''),'213');assert.equal(data.siteHistory[0].intervalSeconds,77);
 // Undo also brings back switches set on a page that was never started
 data.siteHistory=[];await send({type:'SET_OPEN_ON_CHANGE',targetUrl:A+8,openOnChange:true});const waiting=(await send({type:'GET_HISTORY'})).drafts;assert.equal(waiting.length,1);
 await send({type:'CLEAR_HISTORY'});assert.equal((await send({type:'GET_HISTORY'})).drafts.length,0);await send({type:'PUT_BACK',items:[],drafts:waiting});assert.equal((await send({type:'GET_HISTORY'})).drafts[0].openOnChange,true);
 // Switches changed after Clear all win over the ones Undo brings back
 data.siteHistory=[{url:A+9,lastUsedAt:1,intervalSeconds:300,autoStart:true}];const gone=structuredClone(data.siteHistory);await send({type:'CLEAR_HISTORY'});
 await send({type:'SET_HISTORY_AUTOSTART',targetUrl:A+9,autoStart:false});await send({type:'PUT_BACK',items:gone});
 assert.equal(data.siteHistory[0].autoStart,false);assert.equal(data.siteHistory[0].intervalSeconds,300);assert.equal((await send({type:'GET_HISTORY'})).drafts.length,0);
 // "#/two" is its own page; "#two" is a place on one
 assert.equal(run(`sameTarget('${A}#/one','${A}#/two')`),false);assert.equal(run(`sameTarget('${A}#one','${A}')`),true);
 await reset();await start({targetUrl:A+'#/two'});assert.equal(data.tab_1.targetUrl,A+'#/two');assert.equal(went.at(-1),A+'#/two');assert.equal(data.tab_1.loadingSince,null);
 console.log('Passed: change reports, lasting Stop, stuck pages, redirects, live intervals, kept countdown, saves made together, kept switches, undo, page parts.');
})().catch(e=>{console.error(e);process.exitCode=1;});
