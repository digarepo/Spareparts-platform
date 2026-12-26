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
await page.goto('http://localhost:3401/orders/01MAPEJ17X11R0PP5B9Z5R6F8Y',{waitUntil:'load'});
await page.waitForTimeout(1500);
// open prepare fulfillment dialog from More actions
await page.locator("css=button:visible").filter({hasText:"Prepare fulfillment"}).first().click();
await page.waitForTimeout(900);
await page.screenshot({path:'/tmp/ev-fulfillment-dialog.png'});
// choose in-store pickup if selector exists, then submit
const submitBtn = page.locator('button:visible').filter({hasText:'Create fulfillment'}).first();
const btnText = await submitBtn.textContent().catch(()=>'none');
console.log('dialog submit label:', btnText);
await submitBtn.click();
await page.waitForTimeout(2000);
await page.screenshot({path:'/tmp/ev-fulfillment-created.png'});
// navigate to fulfillment list then detail
await page.goto('http://localhost:3401/fulfillment',{waitUntil:'load'});
await page.waitForTimeout(1200);
await page.screenshot({path:'/tmp/ev-fulfillment-list.png'});
const link = page.locator('a[href^="/fulfillment/"]').first();
if (await link.count()) {
  await link.click();
  await page.waitForTimeout(1500);
  await page.screenshot({path:'/tmp/ev-fulfillment-detail.png'});
  const overflow = await page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    let count = 0; const sample=[];
    document.querySelectorAll('*').forEach(el => {
      const r = el.getBoundingClientRect();
      if (r.width > vw + 1 && r.right > vw) { count++; if(sample.length<3) sample.push(el.tagName+' w='+Math.round(r.width)); }
    });
    return { count, sample };
  });
  console.log('fulfillment detail overflow:', JSON.stringify(overflow));
  console.log('url:', page.url());
} else {
  console.log('no fulfillment link found');
}
await browser.close();
