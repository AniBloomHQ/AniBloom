#!/usr/bin/env node
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { createPreviewServer } from "./dev-server.js";
import { BASE_URL } from "../api/config.js";

// Browser evaluation is injected only into a local, temporary HTTP proxy.
// No testing script is added to the real homepage or production routes.
function browserAssertions() {
  return `<script>
const catalogRequests=[];
const retryAfterSeconds=1;
let scenario="success";
const originalFetch=window.fetch.bind(window);
window.fetch=async(input,options)=>{
  const url=String(input);
  if(!url.includes("/api/catalog-preview"))return originalFetch(input,options);
  catalogRequests.push({url,signal:options?.signal});
  if(scenario==="pending")return new Promise((resolve,reject)=>options.signal.addEventListener("abort",()=>reject(new DOMException("Aborted","AbortError")),{once:true}));
  if(scenario==="error")return new Response("Unavailable",{status:503});
  if(scenario==="limited"){
    await new Promise(resolve=>setTimeout(resolve,5));
    return new Response("Wait",{status:429,headers:{"Retry-After":String(retryAfterSeconds)}});
  }
  const metas=scenario==="empty"?[]:Array.from({length:15},(_,i)=>({id:"anilist:"+(i+1),name:i===0?"<img src=x onerror=alert(1)>":"Preview anime "+i,releaseInfo:"2026",poster:"javascript:alert(1)"}));
  return Response.json(scenario==="invalid"?{error:"Invalid"}:{metas});
};
window.addEventListener("load",async()=>{
  const errors=[], notes={};
  function check(value,message){if(!value)errors.push(message);}
  async function until(predicate){for(let i=0;i<100;i++){if(predicate())return;await new Promise(resolve=>setTimeout(resolve,10));}throw new Error("Timed out in "+scenario+" waiting for "+predicate.toString());}
  try {
    const cards=Array.from(document.querySelectorAll("a.catalog-card"));
    check(cards.length===9,"Expected 9 homepage catalog cards");
    for(const card of cards){
      const icon=card.querySelector(".catalog-icon");
      const svg=icon?.querySelector("svg");
      const rect=svg?.getBoundingClientRect();
      check(!!svg && !!svg.querySelector("path,rect,circle,polygon,polyline"),"Card has no drawn icon: "+card.getAttribute("aria-label"));
      check(!!rect && rect.width>0 && rect.height>0,"Card SVG has no visible dimensions");
      check(!svg?.innerHTML.includes("undefined"),"Card contains undefined icon");
    }
    const top=cards.find(card=>card.getAttribute("href")?.includes("/top_season.json"));
    check(!!top,"Missing Top Anime card");
    check(top?.querySelector('.catalog-icon[data-icon="trophy"]') !== null,"Top Anime trophy missing");
    const setupButton=document.getElementById("start-setup");
    const setupDialog=document.getElementById("setup-dialog");
    const setupChoices=[...setupDialog.querySelectorAll(".setup-choice")];
    const expected=${JSON.stringify(BASE_URL)}+"/manifest.json";
    const installUrl=expected.startsWith("https://") ? expected.replace(/^https:/,"nuvio:") : "nuvio://anibloom.vercel.app/manifest.json";
    check(!setupButton.hidden && document.querySelector(".setup-fallback").hidden,"Setup enhancement was not applied");
    check(setupChoices.length===2,"Expected two setup options");
    check(setupChoices[0]?.href===installUrl,"Default install URL incorrect");
    check(setupChoices[0]?.querySelector(".setup-choice-title")?.textContent==="Install default manifest","Default install label incorrect");
    check(document.querySelector('.setup-fallback a[href^="nuvio:"]')?.href===installUrl,"Install should work without JavaScript");
    check(document.querySelector(".setup-manual a")?.href===expected,"Manual manifest URL incorrect");
    check(setupDialog.querySelectorAll("a").length===2,"Unexpected additional setup option");
    check(setupChoices[1]?.getAttribute("href")==="/login","Sign-in URL incorrect");
    check(document.querySelector('.setup-sign-in a[href="/login"]'),"Missing sign-in shortcut");
    const grid=document.querySelector(".catalog-grid");
    const columns=getComputedStyle(grid).gridTemplateColumns.trim().split(/\\s+/).filter(Boolean);
    const mobile=window.innerWidth<=700;
    check(mobile ? columns.length===1 : columns.length>=2,"Unexpected responsive column count");
    notes.viewport=window.innerWidth;notes.mobile=mobile;notes.columns=columns.length;notes.cards=cards.length;
    const mobileMenu=document.querySelector(".mobile-menu");
    if(mobile)mobileMenu.open=true;
    const headerInstall=document.querySelector(mobile ? '.mobile-menu a[href="#install"]' : ".header-install");
    check(headerInstall?.getAttribute("href")==="#install","Header install link must target Get started");
    headerInstall.click();
    check(location.hash==="#install","Header install did not navigate to Get started");
    if(mobile)check(!mobileMenu.open,"Mobile menu must close after navigating");
    const heroInstall=document.querySelector(".hero-actions .install-button");
    check(heroInstall?.getAttribute("href")==="#install","Hero install link must target Get started");
    setupButton.focus();
    setupButton.click();
    check(setupDialog.open&&setupDialog.matches(":modal"),"Start setup must open a modal");
    check(document.body.classList.contains("preview-open"),"Setup must lock background scrolling");
    for(const choice of setupChoices){
      const title=choice.querySelector(".setup-choice-title").getBoundingClientRect();
      const description=choice.querySelector(".setup-choice-description").getBoundingClientRect();
      check(description.top>=title.bottom+3,"Setup description must be on its own line below the title");
    }
    setupDialog.querySelector(".preview-close").click();
    await until(()=>!document.body.classList.contains("preview-open"));
    check(!setupDialog.open&&document.activeElement===setupButton,"Closing setup must restore focus");
    check(catalogRequests.length===0,"Homepage and setup must not prefetch catalogs");
    const dialog=document.getElementById("catalog-preview");
    const status=document.getElementById("preview-status");
    const retry=document.getElementById("preview-retry");
    const items=()=>document.querySelectorAll("#preview-titles>li");
    const close=async()=>{dialog.querySelector(".preview-close").click();await new Promise(resolve=>setTimeout(resolve,0));};
    cards[0].click();
    await until(()=>items().length>0);
    check(dialog.open&&items().length===12,"Preview must show at most 12 titles in a modal");
    check(!document.querySelector("#preview-titles img"),"Unsafe poster URLs must not render");
    check(items()[0].textContent.includes("<img src=x"),"Upstream title must render as text");
    check(catalogRequests.length===1,"Opening a catalog must fetch only its first page");
    await close();
    check(document.activeElement===cards[0],"Closing a preview must restore focus");
    cards[0].click();await until(()=>items().length>0);
    check(catalogRequests.length===1,"Reopening a fresh preview must reuse its response");
    await close();
    check(!new URL(catalogRequests.at(-1).url,location.href).searchParams.has("titleMode"),"Homepage preview must use the default title style");
    scenario="empty";cards[1].click();await until(()=>status.textContent.startsWith("No titles"));
    check(items().length===0,"Empty catalog must clear old titles");await close();
    scenario="error";cards[2].click();await until(()=>!retry.hidden);
    check(status.textContent.includes("temporarily unavailable"),"Failed catalog must show a recoverable error");
    scenario="success";retry.click();await until(()=>items().length>0);await close();
    scenario="invalid";cards[3].click();await until(()=>!retry.hidden);await close();
    scenario="limited";cards[4].click();await until(()=>!retry.hidden);
    check(retry.disabled,"Retry-After must prevent immediate retry");
    await new Promise(resolve=>setTimeout(resolve,retryAfterSeconds*1000));
    check(!retry.disabled,"Retry must be available after Retry-After expires");
    await close();
    scenario="pending";cards[5].click();await close();
    check(catalogRequests.at(-1).signal.aborted,"Closing must cancel an unfinished request");
    check(document.documentElement.scrollWidth<=window.innerWidth,"Homepage must not overflow horizontally");
    notes.interactions="get-started,setup-modal,preview,cache,empty,error,retry,cancel";
  } catch(error) { errors.push("Browser evaluation failed: "+String(error?.message||error)); }
  const output=document.createElement("output");
  output.id="browser-smoke-result";
  output.setAttribute("data-report",btoa(JSON.stringify({ok:errors.length===0,errors,notes})));
  document.body.appendChild(output);
});</script>`;
}

function findChrome() {
  const binaries=[process.env.CHROME_BIN,"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome","/usr/bin/google-chrome","/usr/bin/google-chrome-stable",
    "/usr/bin/chromium","/usr/bin/chromium-browser","/opt/google/chrome/chrome"].filter(Boolean);
  const binary=binaries.find(candidate=>existsSync(candidate));
  if(!binary)throw new Error("No local Chrome/Chromium executable; install a runner browser before running the smoke test");
  return binary;
}

async function runChrome(binary, url, size) {
  const args=["--headless=new","--no-sandbox","--disable-gpu","--disable-background-networking",
    "--no-first-run","--no-default-browser-check","--hide-scrollbars",
    "--virtual-time-budget=10000",`--window-size=${size}`,"--dump-dom",url];
  const child=spawn(binary,args,{stdio:["ignore","pipe","pipe"]});
  let stdout="",stderr="";
  child.stdout.on("data",chunk=>{stdout+=chunk.toString();});
  child.stderr.on("data",chunk=>{stderr+=chunk.toString().slice(0,2000);});
  const status=await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{child.kill("SIGKILL");reject(new Error("Chrome smoke timeout"));},35000);
    child.on("error",err=>{clearTimeout(timer);reject(err);});
    child.on("close",code=>{clearTimeout(timer);resolve(code);});
  });
  if(status!==0)throw new Error("Chrome exited with code "+status+": "+stderr.slice(-800));
  const match=stdout.match(/id="browser-smoke-result"[^>]*data-report="([^"]+)"/)
    || stdout.match(/data-report="([^"]+)"[^>]*id="browser-smoke-result"/);
  if(!match)throw new Error("Browser verification script did not execute");
  const report=JSON.parse(Buffer.from(match[1],"base64").toString("utf8"));
  if(!report.ok)throw new Error("Browser "+size+" failed: "+report.errors.join("; "));
  return report.notes;
}

export async function runHomepageBrowserSmoke() {
  const binary=findChrome();
  const app=createPreviewServer();
  await new Promise(resolve=>app.listen(0,"127.0.0.1",resolve));
  const appOrigin="http://127.0.0.1:"+app.address().port;
  const proxy=createServer(async(req,res)=>{
    try {
      const pathname=new URL(req.url,"http://localhost").pathname;
      const upstream=await fetch(appOrigin+(pathname==="/__browser_smoke__"?"/":req.url));
      let body=Buffer.from(await upstream.arrayBuffer());
      if(pathname==="/__browser_smoke__"){
        const html=body.toString("utf8");
        if(!html.includes("</body>"))throw new Error("Homepage body marker missing");
        body=Buffer.from(html.replace("</body>",browserAssertions()+"</body>"));
      }
      res.writeHead(upstream.status,{"content-type":upstream.headers.get("content-type")||"application/octet-stream",
        "cache-control":"no-store"});
      res.end(body);
    } catch {res.writeHead(500).end("Local browser smoke proxy failed");}
  });
  await new Promise(resolve=>proxy.listen(0,"127.0.0.1",resolve));
  const url="http://127.0.0.1:"+proxy.address().port+"/__browser_smoke__";
  try {
    const desktop=await runChrome(binary,url,"1280,900");
    const mobile=await runChrome(binary,url,"390,844");
    return {desktop,mobile};
  } finally {
    await new Promise(resolve=>proxy.close(resolve));
    await new Promise(resolve=>app.close(resolve));
  }
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const report=await runHomepageBrowserSmoke();
  console.log("Offline browser homepage smoke passed: "+JSON.stringify(report));
}
