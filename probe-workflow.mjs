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

// Sell workflow end-to-end
await page.goto('http://localhost:3401/sell',{waitUntil:'networkidle'});
await page.waitForTimeout(1000);
await page.screenshot({path:'/tmp/ev-sell-1-select.png'});
// pick first product
const first = page.locator('button:has-text("available")').first();
await first.click();
await page.waitForTimeout(500);
await page.screenshot({path:'/tmp/ev-sell-2-quantity.png'});
// enter quantity 2
await page.fill('#sell-quantity','2');
await page.waitForTimeout(300);
await page.screenshot({path:'/tmp/ev-sell-3-quantity-filled.png'});
// review
await page.click('button:has-text("Review")');
await page.waitForTimeout(500);
await page.screenshot({path:'/tmp/ev-sell-4-review.png'});
// commit
await page.click('button:has-text("Record sale")');
await page.waitForTimeout(2500);
await page.screenshot({path:'/tmp/ev-sell-5-done.png'});
const bodyText = await page.textContent('body');
console.log('done screen visible:', /sale recorded|already recorded/i.test(bodyText||''));
// dashboard refreshed
await page.goto('http://localhost:3401/dashboard',{waitUntil:'networkidle'});
await page.waitForTimeout(1200);
await page.screenshot({path:'/tmp/ev-dashboard-final.png'});
await browser.close();
console.log('workflow probe complete');
