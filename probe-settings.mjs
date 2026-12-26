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
const page = await browser.newPage({ viewport:{width:390,height:844} });
const apiResponses = [];
page.on('response', async r => {
  if (r.url().includes('/tenant/settings')) {
    apiResponses.push(`${r.url()} -> ${r.status()}`);
  }
});
const errors = [];
page.on('pageerror', e => errors.push((e.message||'').slice(0,200)));
page.on('console', m => { if (m.type()==='error') errors.push('console: '+m.text().slice(0,200)); });
await page.goto('http://localhost:3401/sign-in');
await page.evaluate((t)=>{sessionStorage.setItem('pa.accessToken',t.accessToken);if(t.refreshToken)sessionStorage.setItem('pa.refreshToken',t.refreshToken)},tokens);
await page.goto('http://localhost:3401/settings',{waitUntil:'load'});
await page.waitForTimeout(2500);
console.log('api calls:', apiResponses.join(' | ') || 'none');
console.log('errors:', errors.slice(0,3).join(' ;; ') || 'none');
const bodyStart = (await page.textContent('body')||'').slice(0,300);
console.log('body:', bodyStart.replace(/\s+/g,' '));
await browser.close();
