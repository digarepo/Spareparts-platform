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
await page.goto('http://localhost:3401/inventory',{waitUntil:'networkidle'});
await page.waitForTimeout(1200);
// Receive flow
await page.locator('button:has-text("Receive")').first().click();
await page.waitForTimeout(700);
await page.screenshot({path:'/tmp/ev-receive-dialog.png'});
const overflow1 = await page.evaluate(() => {
  const vw = document.documentElement.clientWidth;
  let count = 0;
  document.querySelectorAll('[role="dialog"] *').forEach(el => {
    const r = el.getBoundingClientRect();
    if (r.width > vw + 1) count++;
  });
  return count;
});
console.log('receive dialog overflow elements:', overflow1);
await page.keyboard.press('Escape');
await page.waitForTimeout(400);
// Count flow
await page.locator('button:has-text("Count")').first().click();
await page.waitForTimeout(700);
await page.screenshot({path:'/tmp/ev-count-dialog.png'});
await browser.close();
console.log('done');
