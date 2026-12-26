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
await page.waitForTimeout(1200);
const report = await page.evaluate(()=>{
  const vw = document.documentElement.clientWidth;
  const offenders = [];
  for(const el of document.querySelectorAll('*')){
    const r = el.getBoundingClientRect();
    if(r.width > vw + 1 || r.right > vw + 1){
      const cls = (el.className||'').toString().slice(0,80);
      offenders.push(`${el.tagName} w=${Math.round(r.width)} right=${Math.round(r.right)} cls=${cls}`);
      if(offenders.length>8)break;
    }
  }
  return {vw, bodyW: document.body.scrollWidth, offenders};
});
console.log(JSON.stringify(report,null,1).slice(0,1800));
await browser.close();
