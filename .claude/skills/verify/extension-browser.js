// Loads a copy of a browser extension in a hidden, silent test browser with a blank profile and no internet. Used by check.js.
const fs = require('fs'), os = require('os'), path = require('path');
const { execSync, spawn } = require('child_process');
const sleep = ms => new Promise(r => setTimeout(r, ms));

const args = {};
for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^--/, '')] = process.argv[i + 1];

// Playwright is installed once for the whole PC, not in each project
let playwright;
try { playwright = require('playwright'); } catch {
  const shared = execSync('npm root -g', { encoding: 'utf8', windowsHide: true }).trim();
  process.env.NODE_PATH = shared;  // so tests started from here find it too
  try { playwright = require(path.join(shared, 'playwright')); } catch {
    console.log('Playwright is missing. Run: npm install -g playwright, then: playwright install chromium');
    process.exit(1);
  }
}

// Runs one of the project's own test commands. Gives back its output, and notes it as a problem if it fails.
function test(name, a, cwd, problems) {
  return new Promise(done => {
    const p = spawn(process.execPath, a, { cwd, windowsHide: true, timeout: 90000 });
    let out = ''; p.stdout.on('data', d => out += d); p.stderr.on('data', d => out += d);
    p.on('close', code => { if (code !== 0) problems.push(`${name} failed:\n${out.trim().slice(-1500)}`); else console.log(`${name}: passed`); done(out); });
  });
}

async function load(ext, work, problems) {
  const context = await playwright.chromium.launchPersistentContext(path.join(work, 'profile'), {
    channel: 'chromium', headless: true, viewport: { width: 400, height: 700 },
    args: ['--mute-audio', '--disable-extensions-except=' + ext, '--load-extension=' + ext, '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  });
  context.setDefaultTimeout(8000);  // a missing button is a fault, so don't wait long for it
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker', { timeout: 15000 });
  const base = `chrome-extension://${new URL(worker.url()).host}/`;
  const open = async page => {
    const p = await context.newPage();
    p.on('pageerror', e => problems.push(`${page}: ${e.message}`));
    p.on('console', m => { if (m.type() === 'error') problems.push(`${page}: ${m.text()}`); });
    await p.goto(base + page); await p.evaluate(() => document.fonts.ready); await sleep(800);
    return p;
  };
  return { context, worker, open };
}

// Runs the whole check, then closes the browser and deletes the copy. Only the pictures are kept.
async function check(name, run) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-'));
  const pics = path.join(os.tmpdir(), 'verify pictures', name);
  fs.rmSync(pics, { recursive: true, force: true }); fs.mkdirSync(pics, { recursive: true });
  const problems = [], opened = [];
  let late;
  const limit = new Promise((_, no) => { late = setTimeout(() => no(new Error('Stopped after 2 minutes')), 120000); });
  const start = async ext => { const b = await load(ext, work, problems); opened.push(b.context); return b; };
  try { await Promise.race([run({ work, pics, problems, start }), limit]); } catch (e) { problems.push(e.message); }
  clearTimeout(late);
  for (const c of opened) await c.close().catch(() => {});
  try { fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch { console.log('Could not delete ' + work); }
  console.log('Pictures: ' + pics);
  for (const f of fs.readdirSync(pics)) console.log('  ' + f);
  console.log(problems.length ? 'PROBLEMS:\n  ' + [...new Set(problems)].join('\n  ') : 'No errors. Now look at the pictures.');
  process.exit(problems.length ? 1 : 0);
}
module.exports = { args, sleep, test, check };
