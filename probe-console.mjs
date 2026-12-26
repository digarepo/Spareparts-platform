import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
const entries = Object.fromEntries(
  readFileSync('/tmp/wt-design/e2e/.env.local','utf8').split('\n')
    .filter(l=>l.includes('=')&&!l.startsWith('#'))
    .map(l=>{const i=l.indexOf('=');return [l.slice(0,i),l.slice(i+1)]})
);
const login = await fetch('http://localhost:3400/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:entries.E2E_MERCHANT_EMAIL,password:entries.E2E_PASSWORD,scopeCode:'tenant'})});
const tokens = await login.json();
const browser = await chromium.launch();
const page = await browser.newPage({ viewport:{width:390,height:844}, hasTouch:true, isMobile:true });
const errors = [];
page.on('console', m => { if (m.type() === 'error') errors.push(m.text().slice(0,300)); });
page.on('pageerror', e => errors.push('PAGEERROR: ' + (e.message||'').slice(0,300)));
await page.goto('http://localhost:3401/sign-in');
await page.evaluate((t)=>{sessionStorage.setItem('pa.accessToken',t.accessToken);if(t.refreshToken)sessionStorage.setItem('pa.refreshToken',t.refreshToken)},tokens);
for (const path of ['/dashboard','/sell','/inventory','/orders','/fulfillment','/more','/notifications']) {
  errors.length = 0;
  await page.goto('http://localhost:3401'+path, {waitUntil:'load'});
  await page.waitForTimeout(1800);
  const blank = await page.evaluate(() => document.body.innerText.trim().length < 20);
  console.log(path, blank ? 'BLANK' : 'ok', errors.length ? '| errors: '+errors.slice(0,2).join(' ;; ') : '');
}
await browser.close();
