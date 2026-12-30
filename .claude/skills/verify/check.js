// Runs the project's tests, then loads a copy of Shogan Auto Refresh in a hidden browser, refreshes a real local page and takes pictures.
//   node check.js [--do "javascript to run in the popup"]
const fs = require('fs'), path = require('path'), http = require('http');
const { args, sleep, test, check } = require('./extension-browser.js');
const root = path.resolve(__dirname, '../../..');
// The tests save pictures and the release zips live in dist, so everything runs on a copy without them
const SKIP = ['.git', '.claude', 'dist', 'previews', 'SL Friend Lister'];

check('Shogan Auto Refresh', async ({ work, pics, problems, start }) => {
  const ext = path.join(work, 'extension');
  fs.cpSync(root, ext, { recursive: true, filter: f => !SKIP.includes(path.relative(root, f)) });
  fs.mkdirSync(path.join(ext, 'dist'));
  const own = Promise.all(['change-detection', 'popup-smoke'].map(t => test(`Test ${t}`, [path.join('tests', t + '.cjs')], ext, problems)));

  let visits = 0;
  const site = http.createServer((q, r) => { if (q.url === '/page') visits++; r.setHeader('Content-Type', 'text/html'); r.end('<title>Test page</title><p>Hello</p>'); });
  await new Promise(r => site.listen(0, '127.0.0.1', r)); site.unref();
  const url = `http://127.0.0.1:${site.address().port}/page`;
  const b = await start(ext);
  await (await b.context.newPage()).goto(url);

  const p = await b.open('editorial.html');
  if (args.do) { console.log('Popup:', await p.evaluate(args.do)); await sleep(800); }
  await p.screenshot({ path: path.join(pics, 'Popup.png'), fullPage: true });
  if (!args.do) {
    const tabId = await b.worker.evaluate(async u => (await chrome.tabs.query({})).find(t => t.url === u).id, url);
    const badge = () => b.worker.evaluate(id => chrome.action.getBadgeText({ tabId: id }), tabId);
    const first = visits;
    await p.evaluate(m => chrome.runtime.sendMessage(m), { type: 'START', tabId, targetUrl: url, intervalSeconds: 5 });
    await sleep(1500);
    if (!/^\d+$/.test(await badge())) problems.push('No countdown on the toolbar icon');
    for (let i = 0; i < 60 && visits < first + 2; i++) await sleep(250);
    if (visits < first + 2) problems.push(`A 5 second timer refreshed the page ${visits - first} times in about 15 seconds, not 2`);
    else console.log('Refreshed the test page twice on a 5 second timer');
    await p.evaluate(id => chrome.runtime.sendMessage({ type: 'STOP', tabId: id }), tabId);
    await sleep(1000);
    const stopped = visits; await sleep(6500);
    if (visits !== stopped) problems.push('It kept refreshing after Stop');
    if (await badge()) problems.push('The countdown stayed on the icon after Stop');

    for (const look of await p.locator('#looks button').evaluateAll(all => all.map(b => b.dataset.pick))) {
      await p.evaluate(name => localStorage.setItem('look', name), look); await p.reload(); await sleep(500);
      await p.screenshot({ path: path.join(pics, `Popup, ${look}.png`), fullPage: true });
    }
    await p.evaluate(async id => { await chrome.tabs.reload(id); }, tabId); await sleep(6500);
    if (visits !== stopped + 1 || await badge()) problems.push('Reloading the page by hand undid Stop');
  }
  await own;
});
