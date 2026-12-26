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
await page.locator('a[href^="/orders/"]').first().click();
await page.waitForTimeout(1500);

// 1. Confirm order via contextual action bar
await page.locator('button:has-text("Confirm order")').last().click();
await page.waitForTimeout(800);
await page.screenshot({path:'/tmp/ev-confirm-dialog.png'});
// fill reason (governed dialog)
const reasonField = page.locator('textarea').first();
await reasonField.fill('Confirmed by phone verification with the customer.');
await page.waitForTimeout(300);
// confirm button in dialog
const confirmBtn = page.locator('[role="dialog"] button:has-text("Confirm order"), [role="alertdialog"] button:has-text("Confirm order")').first();
await confirmBtn.click();
await page.waitForTimeout(2000);
await page.screenshot({path:'/tmp/ev-after-confirm.png'});
const bodyAfter = await page.textContent('body');
console.log('confirmed visible:', /confirmed/i.test(bodyAfter||''));
await browser.close();
console.log('chain step 1 done');
