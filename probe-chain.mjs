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
await page.goto('http://localhost:3401/sign-in');
await page.evaluate((t)=>{sessionStorage.setItem('pa.accessToken',t.accessToken);if(t.refreshToken)sessionStorage.setItem('pa.refreshToken',t.refreshToken)},tokens);
await page.goto('http://localhost:3401/dashboard',{waitUntil:'networkidle'});
await page.waitForTimeout(1000);
const chain = await page.evaluate(()=>{
  const target = document.querySelector('section.overflow-hidden.rounded-2xl');
  const out = [];
  let el = target;
  while(el && out.length < 12){
    const r = el.getBoundingClientRect();
    out.push(`${el.tagName}#${el.id||'-'} w=${Math.round(r.width)} x=${Math.round(r.x)} cls=${(el.className||'').toString().slice(0,60)}`);
    el = el.parentElement;
  }
  return out;
});
console.log(chain.join('\n'));
await browser.close();
