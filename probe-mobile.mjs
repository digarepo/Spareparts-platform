import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';

const entries = Object.fromEntries(
  readFileSync('/tmp/wt-design/e2e/.env.local','utf8').split('\n')
    .filter(l=>l.includes('=')&&!l.startsWith('#'))
    .map(l=>{const i=l.indexOf('=');return [l.slice(0,i),l.slice(i+1)]})
);
const API='http://localhost:3400';
const login = await fetch(`${API}/auth/login`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:entries.E2E_MERCHANT_EMAIL,password:entries.E2E_PASSWORD,scopeCode:'tenant'})});
const tokens = await login.json();
if(!tokens.accessToken){console.error('login failed',login.status);process.exit(1)}

const browser = await chromium.launch();
const page = await browser.newPage({ viewport:{width:390,height:844}, hasTouch:true, isMobile:true, deviceScaleFactor:2 });
page.on('console',m=>{if(m.type()==='error')console.log('CONSOLE ERR:',m.text().slice(0,200))});
await page.goto('http://localhost:3401/sign-in');
await page.evaluate((t)=>{
  sessionStorage.setItem('pa.accessToken',t.accessToken);
  if(t.refreshToken)sessionStorage.setItem('pa.refreshToken',t.refreshToken);
},tokens);
await page.goto('http://localhost:3401/dashboard',{waitUntil:'networkidle'});
await page.waitForTimeout(1500);
await page.screenshot({path:'/tmp/evidence-dashboard-mobile.png'});
console.log('dashboard captured');
// check bottom nav presence
const nav = await page.locator('nav[aria-label="Primary"]').count();
console.log('bottom nav count:', nav);
const navText = await page.locator('nav[aria-label="Primary"]').textContent().catch(()=>'none');
console.log('nav content:', navText);
// sell flow
await page.goto('http://localhost:3401/sell',{waitUntil:'networkidle'});
await page.waitForTimeout(1200);
await page.screenshot({path:'/tmp/evidence-sell-mobile.png'});
console.log('sell captured');
// more page
await page.goto('http://localhost:3401/more',{waitUntil:'networkidle'});
await page.waitForTimeout(800);
await page.screenshot({path:'/tmp/evidence-more-mobile.png'});
console.log('more captured');
await browser.close();
