// Cloudflare "Forgot email?" tool probe (domain -> account email hint / email sent)
// env: CF_FORGOT_EMAILS = JSON ["p2pb2b.com","partida.io"]   HEADFUL=1 optional
const puppeteer = require('puppeteer-core');
const DOMAINS = JSON.parse(process.env.CF_FORGOT_EMAILS || '[]');
const HEADFUL = process.env.HEADFUL === '1';
const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function log(...a) { console.log(...a); }

(async () => {
  const browser = await puppeteer.launch({
    executablePath: CHROME, headless: HEADFUL ? false : 'new',
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-blink-features=AutomationControlled', '--window-size=1366,900', '--lang=en-US',
      '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'],
  });
  log('BROWSER ' + await browser.version());
  const bver = (await browser.version().catch(() => 'Chrome/159.0.0.0')).match(/(\d+)\.(\d+)\.(\d+)\.(\d+)/) || ['159', '159', '0', '0', '0'];
  for (const dom of DOMAINS) {
    log('\n===== FORGOT_EMAIL domain=' + dom);
    const newCtx = browser.createBrowserContext ? browser.createBrowserContext.bind(browser) : browser.createIncognitoBrowserContext.bind(browser);
    const ctx = await newCtx();
    const page = await ctx.newPage();
    await page.setViewport({ width: 1366, height: 900 });
    if (!HEADFUL) {
      const ua = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/' + bver[1] + '.0.0.0 Safari/537.36';
      await page.setUserAgent(ua, { brands: [{ brand: 'Google Chrome', version: bver[1] }, { brand: 'Chromium', version: bver[1] }, { brand: 'Not?A_Brand', version: '24' }], fullVersionList: [{ brand: 'Google Chrome', version: bver[1] + '.' + bver[2] + '.' + bver[3] + '.' + bver[4] }, { brand: 'Chromium', version: bver[1] + '.' + bver[2] + '.' + bver[3] + '.' + bver[4] }, { brand: 'Not?A_Brand', version: '24.0.0.0' }], platform: 'Linux', platformVersion: '6.8.0', architecture: 'x86', model: '', mobile: false }).catch(() => {});
    }
    await page.setExtraHTTPHeaders({ 'Accept-Language': 'en-US,en;q=0.9' });
    const resp = [];
    const cons = [];
    page.on('console', (m) => { const t = m.text(); if (/turnstile|challenge|error/i.test(t)) cons.push(t.slice(0, 200)); });
    page.on('response', async (r) => {
      const u = r.url();
      try {
        if (/dash\.cloudflare\.com\/api\/v4\//.test(u)) {
          let b = ''; try { b = (await r.text()).slice(0, 2000); } catch (e) {}
          resp.push({ s: r.status(), u: u.slice(0, 220), b: b.replace(/\s+/g, ' ') });
        }
      } catch (e) {}
    });
    let ok = false;
    for (let i = 0; i < 4 && !ok; i++) {
      try { await page.goto('https://dash.cloudflare.com/forgot-email', { waitUntil: 'domcontentloaded', timeout: 60000 }); ok = true; }
      catch (e) { log('GOTO_RETRY ' + i + ' ' + String(e.message).split('\n')[0]); await sleep(2500); }
    }
    await sleep(4000);
    await page.evaluate(() => { const b = document.querySelector('#onetrust-accept-btn-handler'); if (b) b.click(); const sdk = document.querySelector('#onetrust-consent-sdk'); if (sdk) sdk.remove(); }).catch(() => {});
    try { await page.waitForSelector('#zone_name', { timeout: 25000 }); } catch (e) { log('NO_ZONE_FIELD'); }
    await page.click('#zone_name', { clickCount: 3 }).catch(() => {});
    await page.type('#zone_name', dom, { delay: 35 }).catch(() => {});
    await sleep(400);
    // wait briefly for any turnstile token
    let tok = '';
    for (let i = 0; i < 20; i++) {
      await sleep(1000);
      tok = await page.evaluate(() => { const e = document.querySelector('input[name=cf_challenge_response]'); return e ? e.value : ''; }).catch(() => '');
      if (tok) break;
    }
    log('TS ' + dom + ' toklen=' + tok.length);
    const n0 = resp.length;
    const clicked = await page.evaluate(() => {
      const bs = [...document.querySelectorAll('button')];
      const b = bs.find((x) => /^\s*(send|submit|continue)\s*$/i.test((x.innerText || '').trim()));
      if (b) { b.click(); return 'click:' + (b.innerText || '').trim(); }
      const f = document.querySelector('form'); if (f) { try { f.requestSubmit(); } catch (e) { f.submit(); } return 'formsubmit'; }
      return 'none';
    }).catch((e) => 'EVALERR ' + e.message);
    log('SUBMIT ' + clicked);
    await sleep(9000);
    const url = await page.url();
    const text = await page.evaluate(() => (document.body ? document.body.innerText : '').slice(0, 2500)).catch(() => '');
    log('AFTER ' + dom + ' URL=' + url);
    log('TEXT ' + dom + ' ' + JSON.stringify(text.replace(/\n+/g, ' | ').slice(0, 1800)));
    for (const x of resp.slice(Math.max(0, n0 - 3))) log('API ' + dom + ' ' + x.s + ' ' + x.u + ' :: ' + x.b.slice(0, 900));
    if (cons.length) log('CONSOLE ' + dom + ' ' + cons.slice(-6).join(' || ').slice(0, 1200));
    try { await ctx.close(); } catch (e) {}
  }
  await browser.close().catch(() => {});
  log('DONE');
})();
