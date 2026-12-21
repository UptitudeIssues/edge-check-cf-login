// Cloudflare sign-up email-existence oracle probe (1079 = email already registered)
// env: CF_SIGNUP = JSON [{"email":"...","pass":"...","tag":"...","inspectOnly":true}]
const puppeteer = require('puppeteer-core');
const ITEMS = JSON.parse(process.env.CF_SIGNUP || '[]');
const HEADFUL = process.env.HEADFUL === '1';
const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function log(...a) { console.log(...a); }

async function snap(page) {
  return await page.evaluate(() => ({
    url: location.href,
    text: (document.body ? document.body.innerText : '').slice(0, 900),
    inputs: [...document.querySelectorAll('input,button,select,[role=checkbox]')].map((i) => ({ tag: i.tagName, id: i.id, name: i.name, type: i.type, ph: i.placeholder, txt: (i.innerText || '').trim().slice(0, 40), vis: !!(i.offsetWidth || i.offsetHeight) })).filter((x) => x.vis),
  })).catch((e) => ({ err: e.message }));
}

(async () => {
  const browser = await puppeteer.launch({
    executablePath: CHROME, headless: HEADFUL ? false : 'new',
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-blink-features=AutomationControlled', '--window-size=1366,900', '--lang=en-US',
      '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'],
  });
  log('BROWSER ' + await browser.version());
  const bver = (await browser.version().catch(() => 'Chrome/159.0.0.0')).match(/(\d+)\.(\d+)\.(\d+)\.(\d+)/) || ['159', '159', '0', '0', '0'];
  for (const it of ITEMS) {
    const tag = it.tag || it.email;
    log('\n===== SIGNUP ' + tag + ' email=' + it.email);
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
      try { await page.goto('https://dash.cloudflare.com/sign-up', { waitUntil: 'domcontentloaded', timeout: 60000 }); ok = true; }
      catch (e) { log('GOTO_RETRY ' + i + ' ' + String(e.message).split('\n')[0]); await sleep(2500); }
    }
    await sleep(4000);
    await page.evaluate(() => { const b = document.querySelector('#onetrust-accept-btn-handler'); if (b) b.click(); const sdk = document.querySelector('#onetrust-consent-sdk'); if (sdk) sdk.remove(); }).catch(() => {});
    // wait until the form is present (challenge cleared); reload if the edge interstitial sticks
    const formReady = () => page.evaluate(() => !!(document.querySelector('input[type=email],input[name=email],#email') && document.body && !/Performing security verification/.test(document.body.innerText))).catch(() => false);
    let form = false;
    for (let i = 0; i < 14 && !form; i++) { await sleep(1000); form = await formReady(); }
    for (let r = 0; r < 2 && !form; r++) {
      log('CHALLENGE_STUCK reload ' + tag + ' #' + (r + 1));
      try {
        await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
        await sleep(3500);
        await page.evaluate(() => { const b = document.querySelector('#onetrust-accept-btn-handler'); if (b) b.click(); const sdk = document.querySelector('#onetrust-consent-sdk'); if (sdk) sdk.remove(); }).catch(() => {});
        for (let i = 0; i < 22 && !form; i++) { await sleep(1000); form = await formReady(); }
      } catch (e) { log('RELOAD_CH_ERR ' + String(e.message).slice(0, 120)); }
    }
    const s0 = await snap(page);
    log('SNAP0 ' + tag + ' ' + JSON.stringify(s0).slice(0, 1800));
    if (it.inspectOnly) { try { await ctx.close(); } catch (e) {} continue; }

    // fill email
    const emailSel = await page.evaluate(() => { const e = document.querySelector('#email') || document.querySelector('input[type=email]') || document.querySelector('input[name=email]'); if (e) { e.setAttribute('data-r31', 'email'); return '[data-r31=email]'; } return ''; });
    if (!emailSel) { log('NO_EMAIL_INPUT ' + tag); try { await ctx.close(); } catch (e) {} continue; }
    await page.click(emailSel, { clickCount: 3 }).catch(() => {});
    await page.type(emailSel, it.email, { delay: 30 }).catch(() => {});
    await sleep(500);
    // if password field not visible, click continue-type button
    const hasPw = async () => await page.evaluate(() => { const p = document.querySelector('input[type=password]'); return !!(p && p.offsetWidth); });
    if (!(await hasPw())) {
      const c = await page.evaluate(() => {
        const bs = [...document.querySelectorAll('button')].filter((x) => x.offsetWidth && !x.disabled);
        const b = bs.find((x) => /^\s*(continue|sign up|next|get started|create account)\s*$/i.test((x.innerText || '').trim()));
        if (b) { b.click(); return 'click:' + (b.innerText || '').trim(); }
        return 'none';
      });
      log('STEP1 ' + tag + ' ' + c);
      for (let i = 0; i < 12 && !(await hasPw()); i++) await sleep(1000);
    }
    const pwSel = await page.evaluate(() => { const p = document.querySelector('input[type=password]'); if (p) { p.setAttribute('data-r31', 'pw'); return '[data-r31=pw]'; } return ''; });
    if (pwSel) { await page.click(pwSel, { clickCount: 3 }).catch(() => {}); await page.type(pwSel, it.pass || 'Qq1!probe-Pass9', { delay: 30 }).catch(() => {}); }
    else log('NO_PW_INPUT ' + tag);
    await sleep(400);
    // terms checkbox
    const chk = await page.evaluate(() => { const c = [...document.querySelectorAll('input[type=checkbox]')].filter((x) => x.offsetWidth); if (c.length) { c.forEach((x) => { if (!x.checked) x.click(); }); return c.length; } return 0; });
    if (chk) log('CHECKBOX ' + tag + ' ' + chk);
    // wait turnstile token (reload retry once)
    let tok = '';
    for (let i = 0; i < 30; i++) {
      await sleep(1000);
      tok = await page.evaluate(() => { const e = document.querySelector('input[name=cf_challenge_response]') || document.querySelector('input[name="cf-turnstile-response"]') || document.querySelector('textarea[name="cf-turnstile-response"]'); return e ? e.value : ''; }).catch(() => '');
      if (!tok && i === 10) {
        const box = await page.evaluate(() => { const f = [...document.querySelectorAll('iframe')].find((x) => /challenges\.cloudflare\.com/.test(x.src || '') && x.offsetWidth); if (!f) return null; const r = f.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; }).catch(() => null);
        if (box) { await page.mouse.click(box.x + Math.min(30, box.w / 2), box.y + box.h / 2).catch(() => {}); log('CLICK_TS ' + tag + ' ' + JSON.stringify(box)); }
        else log('NO_TS_IFRAME ' + tag);
      }
      if (tok) break;
    }
    log('TS ' + tag + ' toklen=' + tok.length);
    if (!tok) {
      log('TS_EMPTY_RELOAD ' + tag);
      try {
        await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
        await sleep(4000);
        await page.evaluate(() => { const b = document.querySelector('#onetrust-accept-btn-handler'); if (b) b.click(); }).catch(() => {});
        const es = await page.evaluate(() => { const e = document.querySelector('#email') || document.querySelector('input[type=email]') || document.querySelector('input[name=email]'); if (e) { e.setAttribute('data-r31', 'email'); return '[data-r31=email]'; } return ''; });
        if (es) { await page.click(es, { clickCount: 3 }).catch(() => {}); await page.type(es, it.email, { delay: 30 }).catch(() => {}); }
        await sleep(400);
        if (!(await hasPw())) {
          await page.evaluate(() => { const bs = [...document.querySelectorAll('button')].filter((x) => x.offsetWidth && !x.disabled); const b = bs.find((x) => /^\s*(continue|sign up|next|get started|create account)\s*$/i.test((x.innerText || '').trim())); if (b) b.click(); });
          for (let i = 0; i < 12 && !(await hasPw()); i++) await sleep(1000);
        }
        const ps = await page.evaluate(() => { const p = document.querySelector('input[type=password]'); if (p) { p.setAttribute('data-r31', 'pw'); return '[data-r31=pw]'; } return ''; });
        if (ps) { await page.click(ps, { clickCount: 3 }).catch(() => {}); await page.type(ps, it.pass || 'Qq1!probe-Pass9', { delay: 30 }).catch(() => {}); }
        await page.evaluate(() => { [...document.querySelectorAll('input[type=checkbox]')].filter((x) => x.offsetWidth).forEach((x) => { if (!x.checked) x.click(); }); }).catch(() => {});
        for (let i = 0; i < 30; i++) {
          await sleep(1000);
          tok = await page.evaluate(() => { const e = document.querySelector('input[name=cf_challenge_response]') || document.querySelector('input[name="cf-turnstile-response"]'); return e ? e.value : ''; }).catch(() => '');
          if (!tok && i === 8) {
            const box = await page.evaluate(() => { const f = [...document.querySelectorAll('iframe')].find((x) => /challenges\.cloudflare\.com/.test(x.src || '') && x.offsetWidth); if (!f) return null; const r = f.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; }).catch(() => null);
            if (box) { await page.mouse.click(box.x + Math.min(30, box.w / 2), box.y + box.h / 2).catch(() => {}); log('CLICK_TS2 ' + tag); }
          }
          if (tok) break;
        }
        log('TS2 ' + tag + ' toklen=' + tok.length);
      } catch (e) { log('RELOAD_ERR ' + String(e.message).slice(0, 160)); }
    }
    if (it.typeOnly) {
      await sleep(5000);
      const sT = await snap(page);
      log('TYPEONLY_TEXT ' + tag + ' ' + JSON.stringify((sT.text || '').replace(/\n+/g, ' | ').slice(0, 900)));
      for (const x of resp.slice(-8)) log('API_T ' + tag + ' ' + x.s + ' ' + x.u + ' :: ' + x.b.slice(0, 500));
      try { await ctx.close(); } catch (e) {}
      continue;
    }
    const n0 = resp.length;
    const clicked = await page.evaluate(() => {
      const bs = [...document.querySelectorAll('button')].filter((x) => x.offsetWidth && !x.disabled);
      const b = bs.find((x) => /^\s*(sign up|create account|submit|get started)\s*$/i.test((x.innerText || '').trim()));
      if (b) { b.click(); return 'click:' + (b.innerText || '').trim(); }
      const f = document.querySelector('form'); if (f) { try { f.requestSubmit(); } catch (e) { f.submit(); } return 'formsubmit'; }
      return 'none';
    }).catch((e) => 'EVALERR ' + e.message);
    log('SUBMIT ' + tag + ' ' + clicked);
    await sleep(10000);
    const s1 = await snap(page);
    log('AFTER ' + tag + ' URL=' + s1.url);
    log('TEXT ' + tag + ' ' + JSON.stringify((s1.text || '').replace(/\n+/g, ' | ').slice(0, 1500)));
    for (const x of resp.slice(Math.max(0, n0 - 4))) log('API ' + tag + ' ' + x.s + ' ' + x.u + ' :: ' + x.b.slice(0, 900));
    try { await ctx.close(); } catch (e) {}
  }
  await browser.close().catch(() => {});
  log('DONE');
})();
