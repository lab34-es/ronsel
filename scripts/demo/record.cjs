// From the repository root, with Chromium, ffmpeg and img2webp installed:
// VITE_API_URL= npm run build:frontend && npm run build && node scripts/demo/record.cjs
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { chromium } = require('playwright');
const api = require('../../dist/api');
const output = path.resolve(__dirname, '../../.github/videos');
const source = fs.readFileSync(path.join(output, 'coffee-checkout.md'), 'utf8');
const temp = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'ronsel-film-'));
const context = path.join(temp, 'Studio');
const file = path.join(context, 'flows/Coffee checkout.md');
const draft = process.argv.includes('--draft');
const prompt =
  'Create an E2E test in @"flows/Coffee checkout.md" for our coffee shop. Look up product 42 in the database, then order two bags for Ada using the browser. Verify that the €4 pickup discount is applied. Include a Mermaid diagram, documentation, screenshots and a video recording.';
const plan = "I'll check the available applications and build the checkout flow.";
const done =
  'Created the Coffee checkout flow with two executable steps, a Mermaid diagram and checkout recording. The flow is validated and ready to run.';

function setup() {
  const apps = path.join(context, 'applications');
  for (const dir of ['applications', 'flows'])
    fs.cpSync(path.join(__dirname, '../../dist/defaults', dir), path.join(context, dir), { recursive: true });
  for (const app of ['database', 'shop']) {
    const dest = path.join(apps, app);
    fs.cpSync(path.join(__dirname, app), dest, { recursive: true });
    fs.mkdirSync(path.join(dest, 'env'));
    fs.writeFileSync(path.join(dest, 'env/local.env'), '');
  }
  const db = new DatabaseSync(path.join(apps, 'database/catalog.sqlite'));
  db.exec(
    "CREATE TABLE products(id INTEGER PRIMARY KEY, name TEXT); INSERT INTO products VALUES(42,'Sierra Blend')",
  );
  db.close();
}

async function record(p, url) {
  p.setDefaultTimeout(6000);
  const request = Promise.withResolvers();
  await p.route('**/api/agents', (route) => {
    if (route.request().method() === 'POST') request.resolve(route);
    else return route.fulfill({ json: { installed: ['codex'], sessions: [] } });
  });
  await p.route('**/api/agents/models/codex', (route) =>
    route.fulfill({ json: [{ id: 'gpt-5.5', label: 'GPT-5.5', efforts: ['medium', 'high'] }] }),
  );
  p.setDefaultNavigationTimeout(15000);
  await p.goto(url);
  await p.getByText('Studio', { exact: true }).first().waitFor();
  const add = p.getByTitle('Add flow, folder or upload');
  await add.waitFor();
  await p.waitForTimeout(800);
  await p.evaluate(() => {
    const cur = document.createElement('div');
    cur.innerHTML =
      '<svg width="26" height="31" viewBox="0 0 26 31"><path d="M3 2 L4 25 L10 19 L15 29 L20 26 L15 17 L24 17 Z" fill="#121726" stroke="white" stroke-width="2" stroke-linejoin="round"/></svg>';
    cur.style =
      'position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;filter:drop-shadow(0 1px 2px #0005);transform:translate(-50px,-50px)';
    document.body.appendChild(cur);
    addEventListener(
      'mousemove',
      (e) => (cur.style.transform = 'translate(' + (e.clientX - 3) + 'px,' + (e.clientY - 3) + 'px)'),
      true,
    );
    addEventListener(
      'mousedown',
      (e) => {
        let ring = document.createElement('div');
        ring.style =
          'position:fixed;z-index:2147483646;pointer-events:none;border-radius:100%;border:3px solid #7341f0;background:#7341f033;width:42px;height:42px;left:' +
          (e.clientX - 21) +
          'px;top:' +
          (e.clientY - 21) +
          'px';
        document.body.appendChild(ring);
        ring
          .animate(
            [
              { transform: 'scale(.25)', opacity: 1 },
              { transform: 'scale(1.3)', opacity: 0 },
            ],
            { duration: 420 },
          )
          .finished.then(() => ring.remove());
      },
      true,
    );
  });
  await p.mouse.move(380, 310);
  let mx = 380,
    my = 310;
  const wait = (ms) => p.waitForTimeout(draft ? Math.min(ms, 90) : ms);
  const k = p.keyboard;
  async function move(x, y) {
    const dx = x - mx,
      dy = y - my;
    const duration = draft ? 1 : Math.min(960, 240 + Math.hypot(dx, dy) * 0.64);
    const start = performance.now();
    while (performance.now() - start < duration) {
      const t = (performance.now() - start) / duration;
      const u = t * t * (3 - 2 * t);
      // Quadratic Bezier with control point displaced along the normal.
      const bend = 0.26 * u * (1 - u);
      await p.mouse.move(mx + dx * u - dy * bend, my + dy * u + dx * bend);
    }
    await p.mouse.move(x, y);
    mx = x;
    my = y;
  }
  async function click(el, offset = 0) {
    await el.waitFor();
    const box = await el.boundingBox();
    await move(box.x + box.width / 2 + offset, box.y + box.height / 2);
    await wait(145);
    await p.mouse.click(mx, my);
    await wait(210);
  }
  async function type(text, delay) {
    if (draft) return k.insertText(text);
    const start = performance.now();
    let time = 0;
    for (const letter of text) {
      await k.insertText(letter);
      time += delay * (0.92 + 0.19 * Math.sin(time * 0.07) + (/[.,]/.test(letter) ? 1.7 : 0));
      await wait(Math.max(0, time + start - performance.now()));
    }
  }
  async function scroll(el, top, ms = 850) {
    await el.evaluate(
      async (node, [target, duration]) => {
        let sc = node.parentElement;
        while (
          sc &&
          !(sc.scrollHeight > sc.clientHeight && /auto|scroll/.test(getComputedStyle(sc).overflowY))
        )
          sc = sc.parentElement;
        if (!sc) return;
        const y = sc.scrollTop,
          delta = Math.min(
            sc.scrollHeight - sc.clientHeight - y,
            Math.max(-y, node.getBoundingClientRect().top - target),
          );
        if (Math.abs(delta) < 4) return;
        const t0 = performance.now();
        await new Promise((resolve) => {
          function tick(now) {
            const t = Math.max(0, Math.min(1, (now - t0) / duration));
            sc.scrollTop = y + delta * t * t * (3 - 2 * t);
            if (t < 1) requestAnimationFrame(tick);
            else resolve();
          }
          requestAnimationFrame(tick);
        });
      },
      [top, draft ? 50 : ms],
    );
  }
  const stop = draft ? null : await require('./capture.cjs').capture(p, temp);
  const start = performance.now();
  const elapsed = () => Math.round(performance.now() - start);
  async function cue(key, seconds) {
    if (!draft && seconds * 1000 > elapsed()) await wait(seconds * 1000 - elapsed());
    console.log(key, elapsed());
    if (draft) await p.screenshot({ path: path.join(temp, key + '.png') });
  }
  const button = (name) => p.getByRole('button', { name, exact: true });
  const menu = (name) => p.getByRole('menuitem', { name });
  await wait(350);
  await click(add);
  await click(menu('New flow'));
  await p.locator('#flow-name').focus();
  await type('Coffee checkout.md', 102);
  await wait(350);
  await click(button('Create flow'));
  await p.locator('.flow-block-tail').waitFor();
  await cue('blank', 6);
  await click(p.getByTitle('AI agents', { exact: true }));
  await click(p.getByLabel('New session'));
  await click(menu('Codex'));
  await p.waitForTimeout(200);
  await p.getByLabel('Message', { exact: true }).focus();
  await type('Create an E2E test in @Coff', 42);
  await p.getByTitle('flows/Coffee checkout.md', { exact: true }).waitFor();
  await cue('mention');
  await wait(350);
  await click(p.getByTitle('flows/Coffee checkout.md', { exact: true }));
  await wait(270);
  await type(prompt.split('.md" ')[1], 25);
  await cue('send', 17);
  await click(button('Send'));
  const route = await Promise.race([request.promise, p.waitForTimeout(5000)]);
  if (!route) throw Error('Agent request was not sent');
  if (route.request().postDataJSON().message !== prompt) throw Error('Incorrect prompt');
  await move(320, 640);
  await cue('working', 19);
  // The endpoint delivers one complete transcript. Preview its first reply
  // alongside the real pending indicator until the request resolves.
  const log = p.getByRole('log');
  await log.evaluate((node, text) => {
    const preview = document.createElement('div');
    preview.id = 'agent-preview';
    preview.className = 'markdown-body text-sm';
    preview.textContent = text;
    node.lastElementChild.before(preview);
  }, plan);
  async function write(until, extra = '') {
    const end = until ? source.indexOf(until) : source.length;
    if (end < 0) throw Error('Missing document boundary ' + until);
    fs.writeFileSync(file, source.slice(0, end) + extra);
    await p.waitForTimeout(540);
  }
  const steps = p.locator('.step-cell');
  await cue('plan', 20.6);
  await write('[Pickup pricing');
  await cue('title', 23.1);
  await write('```mermaid');
  await cue('links', 24.7);
  await write('## 1.');
  await p.locator('img[alt^="Mermaid"]').waitFor();
  await cue('diagram', 27);
  await write('memory:\n', '```\n');
  await scroll(steps.first(), 475, 1100);
  await cue('catalog', 29.6);
  await write('## 2.');
  await cue('memory', 31.4);
  await write('```step\napplication: shop');
  await scroll(p.locator('table').last(), 450, 1100);
  await cue('price', 34.8);
  await write('## Investigating');
  await scroll(steps.last(), 364, 1060);
  await cue('checkout', 37.9);
  await write();
  await scroll(steps.last(), 240, 800);
  if (fs.readFileSync(file, 'utf8') !== source) throw Error('Flow differs from demo source');
  await cue('complete', 40);
  await p.locator('#agent-preview').evaluate((el) => el.remove());
  await route.fulfill({
    json: {
      id: 'coffee',
      provider: 'codex',
      messages: [
        { role: 'user', text: prompt },
        { role: 'assistant', text: plan },
        { role: 'assistant', text: done },
      ],
    },
  });
  await log.getByText(done).waitFor();
  await cue('response', 43);
  await click(p.getByTitle('Flows, test runs and applications'));
  await click(p.getByRole('button', { name: /^Run/ }).first());
  const video = p.locator('[data-kind="video"] video');
  const result = p.locator('.step-result').last();
  const lookup = p.locator('.step-result').first();
  await lookup.locator('summary.result-summary').waitFor();
  await scroll(lookup, 398, 1150);
  await click(lookup.locator('summary.result-summary'), 150);
  await click(lookup.getByText('Response body', { exact: true }));
  await move(1145, 440);
  await lookup
    .getByText(/Sierra Blend/)
    .first()
    .waitFor();
  await cue('lookup');
  await wait(1250);
  await scroll(steps.last(), 255, 1180);
  await cue('running');
  await video.waitFor({ timeout: 16000 });
  await p.getByText('1 failed assertion', { exact: false }).first().waitFor();
  // Skip the browser's blank initial frame before the local shop paints.
  await video.evaluate((el) => {
    el.currentTime = 0.33;
  });
  await cue('failed');
  await wait(550);
  await scroll(result, 206, 1250);
  const evidence = await result.innerText();
  if (!/expected:\s*32/i.test(evidence) || !/actual:\s*36/i.test(evidence)) throw Error(evidence);
  await cue('mismatch');
  await wait(3550);
  await click(p.getByTitle('Open at its real size'));
  await p.getByRole('dialog').waitFor();
  await move(90, 686);
  await cue('photo');
  await wait(2950);
  await k.press('Escape');
  await wait(500);
  await scroll(video, 522, 1050);
  await cue('player');
  const r = await video.boundingBox();
  await move(r.x + 32, r.y + r.height - 31);
  await wait(260);
  await p.mouse.click(mx, my);
  await video.evaluate((el) => {
    if (el.paused) throw Error('Play did not start');
  });
  await move(1030, 593);
  await p.waitForFunction(() => document.querySelector('video').currentTime > 5, null, { timeout: 10000 });
  await cue('play');
  await p.waitForFunction(
    () => {
      const v = document.querySelector('video');
      return v.currentTime >= 8.1 || v.ended;
    },
    null,
    { timeout: 8000 },
  );
  await cue('end');
  if (stop) await stop();
}

async function main() {
  console.log(temp);
  setup();
  const paths = require('../../dist/helpers/paths');
  paths.useContext(context);
  if ((await paths.contextRoot()) !== context) throw Error('Expected temporary context');
  const url = await api.start({ context, host: '127.0.0.1', port: 3982 });
  const browser = await chromium.launch();
  const p = await browser.newPage({ viewport: { width: 1200, height: 840 }, colorScheme: 'dark' });
  try {
    await record(p, url);
  } catch (e) {
    console.log((await p.locator('body').innerText()).slice(-1100));
    await p.screenshot({ path: path.join(temp, 'error.png') });
    throw e;
  } finally {
    await browser.close();
    await api.stop();
  }
  if (!draft) {
    require('./capture.cjs').encode(temp, output);
    fs.rmSync(temp, { recursive: true, force: true });
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
