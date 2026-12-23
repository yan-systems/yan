// 两个真实浏览器页，独立来源。只有测试壳挂句柄；邀请通过测试通道传，地址里没有口令。
import assert from "node:assert/strict";
import { check, closePage, connect, DEBUG } from "../lib.mjs";
import { readerAssets } from "../../relay/reader-assets.mjs";

export function testAssets() {
  const files = readerAssets();
  files.set(
    "/",
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/reader/paper.css"><link rel="stylesheet" href="/test.css"><main></main><script type="module" src="/test.mjs"></script>`
  );
  files.set("/test.css", "main{height:100%;}");
  files.set(
    "/test.mjs",
    `import {openReader} from './reader/index.mjs';
    window.port=document.querySelector('main');window.log=[];
    window.actions=[];
    const seal=crypto.subtle.encrypt.bind(crypto.subtle);
    crypto.subtle.encrypt=(alg,key,data)=>{
      const {t}=JSON.parse(new TextDecoder().decode(data));
      if(t==='query'||t==='post') actions.push(t);
      return seal(alg,key,data);
    };
    window.start=invite=>{window.reader=openReader(port,invite,e=>log.push(e))}`
  );
  return files;
}

export async function checkReader(site, desk, open) {
  const pc = desk.evalJs;
  await pc(`document.querySelector('#history [data-conversation="river"]').click()`);
  await desk.waitFor(`document.querySelector('#messages table') !== null && !document.querySelector('#chat.hidden')`);
  const invite = await open();
  const target = await (await fetch(DEBUG + "/json/new?" + encodeURIComponent(site.origin + "/"), { method: "PUT" })).json();
  let mobile;
  try {
    mobile = await connect(target.id);
    const { evalJs: js, send, waitFor } = mobile;
    await waitFor(`location.origin===${JSON.stringify(site.origin)} && typeof start==='function'`);
    await send("Emulation.setDeviceMetricsOverride", { width: 844, height: 390, deviceScaleFactor: 2, mobile: true });
    await js(`start(${JSON.stringify(invite)})`);
    await waitFor(`port.querySelector('table') && port.textContent.includes('LONGTHINK done')`);
    const look = `['.assistant-block','blockquote','table','th','pre','.user-bubble'].map(s=>{
      const css=getComputedStyle(document.querySelector('#messages '+s));return [css.fontSize,css.fontFamily,css.lineHeight,css.borderTopStyle,css.color,css.backgroundColor];
    })`;
    assert.deepEqual(await js(look), await pc(look));
    assert.equal(await js(`port.querySelector('a,img,script,iframe,button')===null && !port.textContent.includes('岸上私语')`), true);
    await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await pc(`(()=>{document.documentElement.dataset.theme='dark'; const row=document.querySelector('#messages table tbody tr');
      for(let i=0;i<36;i++) row.insertCell().textContent='渡口'+i;})()`);
    await waitFor(`port.querySelector('table').scrollWidth>500 && document.documentElement.dataset.theme==='dark'`);
    assert.ok(await js(`port.scrollWidth<=port.clientWidth && port.clientWidth===390`));
    await js(`window.wide=port.querySelector('table');wide.scrollLeft=90`);
    await pc(`document.documentElement.dataset.theme='light'`);
    await waitFor(`document.documentElement.dataset.theme==='light'`);
    assert.ok(await js(`wide.isConnected && wide.scrollLeft===90`));
    await send("Emulation.setDeviceMetricsOverride", { width: 844, height: 390, deviceScaleFactor: 2, mobile: true });
    check("竖屏宽表只在表内滚，明暗切换后保留原表横向位置", true);
    check("原页直达独立看台，核对正文、三线表、代码、引用和气泡计算样式", true);
    await pc(`(()=>{const m=document.querySelector('#messages .message.assistant:last-child .markdown');
      for(let i=0;i<100;i++){const p=document.createElement('p');p.textContent='小舟 '+i;m.append(p)}
      m.lastChild.textContent+='<img src="/test.png">';})()`);
    await waitFor(`port.textContent.includes('小舟 99') && port.scrollHeight>2000`);
    assert.ok(
      await js(`port.scrollHeight-port.clientHeight-port.scrollTop<2 && port.textContent.includes('<img') && !port.querySelector('img')`)
    );
    await send("Input.dispatchMouseEvent", { type: "mouseWheel", x: 170, y: 155, deltaX: 0, deltaY: -1200 });
    await waitFor(`port.scrollHeight-port.clientHeight-port.scrollTop>1000`);
    await js(
      `(()=>{window.line=[...port.querySelectorAll('p')].find(p=>p.getBoundingClientRect().top>10);window.y=line.getBoundingClientRect().top;})()`
    );
    await pc(`(()=>{const m=document.querySelector('#messages .message.assistant:last-child .markdown');
      const h=document.createElement('h2');h.textContent='潮水';m.prepend(h);m.lastChild.textContent+='晚渡';})()`);
    await waitFor(`port.textContent.includes('晚渡')`);
    const held = `line.isConnected && Math.abs(line.getBoundingClientRect().top-y)<1`;
    assert.ok(await js(held));
    site.disconnect(invite.room);
    await waitFor(`log.some(e=>e.t==='offline') && log.at(-1).t==='view' && log.at(-1).n===1`);
    assert.ok(await js(held));
    check("追到文末；手动上翻后前插标题、末段追加、断线补帧均保留原段和行位", true);
    // 首次截去旧问，最后一答也正好长了一段。它没有完整子树可匹配，但正在读的段落仍在。
    await pc(`(()=>{const m=document.querySelector('#messages .message.assistant:last-child .markdown');
      const p=document.createElement('p');p.id='lead';p.textContent='前'.repeat(60000);m.prepend(p)})()`);
    await waitFor(`port.textContent.includes('前前前')`);
    assert.ok(await js(held));
    await pc(`(()=>{const p=document.createElement('p');p.id='more';p.textContent='后'.repeat(30000);
      document.querySelector('#lead').parentNode.append(p)})()`);
    await waitFor(`log.at(-1).cut==='head' && port.textContent.includes('后后后')`);
    assert.ok(await js(`port.textContent.includes(line.textContent) && !port.textContent.includes('前前前')`));
    assert.ok(await js(held), "缩窗后仍应在原段原位");
    await pc(`document.querySelector('#lead').remove();document.querySelector('#more').remove()`);
    await waitFor(`!log.at(-1).cut && !port.textContent.includes('后后后')`);
    check("长答缩窗后仍在读的原段不跳动", true);
    await pc(
      `(()=>{const p=document.createElement('p');p.id='tooLarge';p.textContent='舟'.repeat(100000);document.querySelector('#messages .message.assistant:last-child .markdown').append(p)})()`
    );
    await waitFor(`log.at(-1).cut==='block' && !port.textContent`);
    assert.equal(await js(`reader.post('大段期间拒收')`), null);
    await pc(`document.querySelector('#tooLarge').remove()`);
    await waitFor(`port.textContent.includes('晚渡')`);
    assert.equal(await js(`reader.post('舟'.repeat(1366))`), null);
    // 只扣住原页的回执。看台在封包前记下动作种类，区分「只查」与「重寄但桥接去重」。
    await pc(`(()=>{const original=window.fetch;
      window.fetch=async(url,opt)=>{
        if(url==='/api/bus/send' && JSON.parse(opt.body).path==='/api/remote/receipt'){
          window.fetch=original;
          await new Promise(resolve=>window.releaseReceipt=resolve);
        }
        return original(url,opt);
      };
    })()`);
    async function reload() {
      await js(`window.leaving=true`);
      await send("Page.reload");
      await waitFor(`!window.leaving && typeof start==='function'`);
      assert.equal(await js(`start();reader.post('尚未接回')`), null);
      await waitFor(`log.some(e=>e.t==='view'||e.t==='end')`);
      assert.equal(await js(`log.find(e=>e.t==='view'||e.t==='end').n`), 1);
    }
    const [id, second] = await js(`[reader.post('LONGTHINK 舟中'),reader.post('同一时刻第二次寄')]`);
    assert.match(id, /^[a-f0-9]{64}$/);
    assert.equal(second, null);
    await desk.waitFor(`typeof releaseReceipt==='function'`);
    site.disconnect(invite.room);
    await waitFor(`log.some(e=>e.id==='${id}' && e.status==='pending')`);
    assert.deepEqual(await js(`actions`), ["post", "query"]);
    // 模拟系统回收：不让旧页面收到 pagehide，不能靠最后一刻存票。
    await js(`addEventListener('pagehide',e=>e.stopImmediatePropagation(),true)`);
    await reload();
    await waitFor(`log.some(e=>e.id==='${id}' && e.status==='pending')`);
    assert.deepEqual(await js(`actions`), ["query"]);
    assert.equal(await js(`reader.post('旧信还在路上')`), null);
    await pc(`releaseReceipt()`);
    await waitFor(`log.some(e=>e.id==='${id}'&&e.status==='ok') && port.textContent.includes('舟中')`);
    await desk.waitFor(`__yanState().conversations.find(c=>c.id==='river').messages.at(-1).status==='complete'`);
    await waitFor(`port.querySelector('.assistant:last-child').textContent.includes('LONGTHINK done')`);
    assert.equal(await pc(`document.querySelectorAll('#messages > .message.user').length`), 3);
    await reload();
    assert.ok(await js(`port.textContent.includes('舟中') && !actions.length`));
    check("不派离页事件也能接回并只查旧信；结清后正常刷新不再查", true);
    // 排队成功，尚未写线：刷新后应查无此号，不能拿 missing 作补寄许可。
    const lost = await js(`(()=>{
      crypto.subtle.encrypt=()=>new Promise(()=>{});
      return reader.post('未上路的私信');
    })()`);
    assert.match(lost, /^[a-f0-9]{64}$/);
    assert.ok(
      await js(`(()=>{
      const data=JSON.stringify(sessionStorage);
      return data.includes('${lost}') && !data.includes('私信') && !data.includes('舟中') && !localStorage.length;
    })()`)
    );
    await reload();
    await waitFor(`log.some(e=>e.id==='${lost}' && e.status==='missing')`);
    assert.deepEqual(await js(`actions`), ["query"]);
    assert.equal(await pc(`document.querySelectorAll('#messages > .message.user').length`), 3);
    check("尚未写线就刷新，只查不补寄，存储不含信文和正文", true);
    await pc(`sharing.close()`);
    await waitFor(`log.at(-1).t==='end' && !port.childNodes.length`);
    assert.equal(await js(`reader.post('撤销后不寄')`), null);
    assert.ok(await js(`!sessionStorage.length`));
    await js(`start()`);
    await waitFor(`log.at(-1).reason==='invite'`);
    check("超限清屏拒寄，恢复后寄回原页；回执在途断线只查不重寄，撤销拆掉正文", true);
  } finally {
    mobile?.close();
    assert.ok(await closePage(target.id), "看台页没有关掉");
  }
}
