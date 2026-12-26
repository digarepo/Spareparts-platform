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
const page = await browser.newPage({ viewport:{width:390,height:844}, hasTouch:true, isMobile:true, deviceScaleFactor:2 });
await page.goto('http://localhost:3401/sign-in');
await page.evaluate((t)=>{sessionStorage.setItem('pa.accessToken',t.accessToken);if(t.refreshToken)sessionStorage.setItem('pa.refreshToken',t.refreshToken)},tokens);
await page.goto('http://localhost:3401/orders',{waitUntil:'networkidle'});
await page.waitForTimeout(1000);
// tap first order card
await page.locator('a[href^="/orders/"]').first().click();
await page.waitForTimeout(1500);
await page.screenshot({path:'/tmp/ev-order-detail-baseline.png', fullPage: false});
const overflow = await page.evaluate(() => {
  const vw = document.documentElement.clientWidth;
  const bad = [];
  document.querySelectorAll('*').forEach(el => {
    const r = el.getBoundingClientRect();
    if (r.width > vw + 1 && r.right > vw) bad.push(`${el.tagName} w=${Math.round(r.width)} cls=${(el.className+'').slice(0,60)}`);
  });
  return { vw, count: bad.length, sample: bad.slice(0,3) };
});
console.log('detail overflow:', JSON.stringify(overflow));
console.log('url:', page.url());
await browser.close();
