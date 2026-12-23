// 从真实页面取得投影，由独立 Web Crypto 测试端还原。页面与模型、总线、寄出全部走生产入口。
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { fork } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { connect, check, TMP } from "./lib.mjs";
import { station } from "./unit/remote-peer.mjs";

import { testAssets, checkReader } from "./helpers/reader.mjs";
const site = await station(testAssets());
const server = fork(new URL("./helpers/remote-page.cjs", import.meta.url), [], {
  env: {
    ...process.env,
    YAN_RELAY_PORT: new URL(site.origin).port,
    YAN_HOME: mkdtempSync(TMP + "/window-") + "/.yan",
    YAN_NO_EXTERNAL: "1",
    YAN_BUILTIN_SKILLS: ""
  },
  stdio: ["ignore", "ignore", "inherit", "ipc"]
});
const exit = once(server, "exit");
let browser;
try {
  const [port] = await once(server, "message", { signal: AbortSignal.timeout(10000) });
  const base = `http://127.0.0.1:${port}/`;
  browser = await connect();
  const { send, evalJs: js, waitFor } = browser;
  const now = new Date().toISOString();
  const conversation = {
    id: "river",
    title: "河",
    createdAt: now,
    updatedAt: now,
    profileId: "p1",
    forks: [],
    threads: [],
    messages: [
      { id: "question", role: "user", content: "沿河走", timestamp: now },
      {
        id: "answer",
        role: "assistant",
        status: "complete",
        modelName: "假模型",
        timestamp: now,
        reasoning: "岸上私语",
        content:
          "## 桥南\n\n> **月色**\n\n|渡口|时间|\n|---|---|\n|桥头|夜|\n\n```js\nconst tide = 1;\n```\n\n[河边](https://example.org/private-path)"
      }
    ]
  };
  const save = await fetch(base + "api/chats/save", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ root: "", savedAt: Date.now(), conversation })
  });
  assert.ok(save.ok, await save.text());
  await send("Page.navigate", { url: base + "preview.html" });
  await waitFor(`location.href === '${base}preview.html' && document.readyState==='complete'`);
  await js(
    `localStorage.setItem('yan-chat-v1', JSON.stringify({version:5,settings:{name:'测',theme:'light',activeProfileId:'p1',autoTitle:false},profiles:[{id:'p1',source:'custom',name:'假模型',model:'fake',baseUrl:'http://127.0.0.1:8798/v1',apiKey:'k',tools:false}],conversations:[],library:[],drafts:{}}))`
  );
  await send("Page.navigate", { url: base });
  await waitFor(
    `typeof document.querySelector('#openLibrary')?.onclick==='function' && !!document.querySelector('#history [data-conversation="river"]')`
  );
  await js(`document.querySelector('#history [data-conversation="river"]').click()`);
  await waitFor(`!!document.querySelector('#messages table')`);
  async function open() {
    assert.ok(await js(`(()=>{ window.events=[]; window.sharing=testOpenShare(e=>events.push(e)); return !!sharing })()`));
    await waitFor("events.length>0");
    assert.equal(await js("events[0].t + (events[0].reason||'')"), "invite");
    return js("events[0]");
  }
  const invite = await open();
  assert.equal(invite.session, undefined);
  let peer = await site.join(invite),
    text = "",
    n = 0;
  async function until(match) {
    for (let i = 0; i < 100; i++) {
      const event = await peer.read();
      if (event.t === "view") {
        assert.equal(event.base, n);
        n = event.n;
        text = text.slice(0, event.start) + event.insert + text.slice(event.start + event.remove);
        JSON.parse(text);
        assert.doesNotMatch(text, /private-path|岸上私语|行思绪|行迹私语|留在电脑/);
        await peer.send({ t: "drawn", n });
      }
      if (match(event)) return event;
    }
    assert.fail("未等到看台回话");
  }
  await until(q => q.t === "view");
  for (const word of ["沿河走", "桥南", "月色", "桥头", "const tide", "河边", '"blockquote"', '"strong"', '"table"', '"pre"'])
    assert.ok(text.includes(word), word + " 未见：" + text.slice(0, 900));
  assert.equal(JSON.parse(text).width, await js(`document.querySelector('#messages').clientWidth`));
  // 只动 DOM，不动模型里的原文；伪装成正文的行迹不能被一起捞走。
  await js(
    `(()=>{const m=document.querySelector('#messages .assistant-block');const d=document.createElement('details');d.className='tool-stack'; d.innerHTML='<div class="markdown"><p>行迹私语</p></div>';m.append(d);const h=m.querySelector('h2'); const alt=document.createElement('h3');alt.textContent=h.textContent;h.replaceWith(alt)})()`
  );
  await until(q => q.t === "view" && text.includes('["h3","桥南"]'));
  check("原页正文保留表格、代码与引用；只改标题层级也转发，不带思绪、行迹和链接地址", true);
  const post = value => ({ t: "post", id: randomBytes(32).toString("hex"), text: value });
  async function expect(msg, status) {
    await peer.send(msg);
    const ack = await until(q => q.t === "ack");
    assert.deepEqual(ack, { t: "ack", id: msg.id, status });
  }
  // 超出的是原页上行的预算，不是桥接下行的预算。只改页面，末块不能留半张表或退回旧答。
  await js(`(()=>{
    const m=document.querySelector('#messages .assistant-block > .markdown');
    const table=document.createElement('table');table.id='hugeTable';
    table.insertRow().insertCell().textContent='潮'.repeat(320000);
    m.append(table);
  })()`);
  await until(q => q.t === "view" && JSON.parse(text).cut === "block");
  assert.deepEqual(JSON.parse(text).tree, ["messages"]);
  await expect(post("末块超限时不寄"), "busy");
  await js(`document.querySelector('#hugeTable').insertAdjacentHTML('afterend','<p id="shore">潮退</p>')`);
  await until(q => q.t === "view" && JSON.parse(text).cut === "head");
  assert.ok(text.includes("潮退") && !text.includes("桥南"));
  await js(`document.querySelector('#hugeTable').remove();document.querySelector('#shore').remove()`);
  await until(q => q.t === "view" && !JSON.parse(text).cut && text.includes("桥南"));
  await waitFor(`events.filter(e=>e.t==='cut').length>=3`);
  assert.deepEqual(await js(`events.filter(e=>e.t==='cut').map(e=>e.cut||'full')`), ["block", "head", "full"]);
  check("超大末表清屏拒信；有新段时只交新段，恢复后原页和看台都退出截断状态", true);
  const input = value =>
    js(
      `(()=>{const el=document.querySelector('#chatInput');el.value=${JSON.stringify(value)};el.dispatchEvent(new Event('input',{bubbles:true}));return el.value})()`
    );
  await input("留在电脑");
  await expect(post("不能收走草稿"), "draft");
  assert.equal(await js(`document.querySelector('#chatInput').value`), "留在电脑");
  await input("");
  const letter = post("LONGTHINK 河畔");
  await expect(letter, "ok");
  await expect(post("不应叫停或补言"), "busy");
  peer.drop();
  await waitFor(`__yanState().conversations.find(c=>c.id==='river').messages.at(-1).status==='complete'`);
  assert.deepEqual(await js(`__yanState().conversations.find(c=>c.id==='river').messages.map(m=>m.content).slice(2)`), [
    letter.text,
    "LONGTHINK done"
  ]);
  peer = await site.join(invite);
  assert.ok(peer.resumed);
  text = "";
  n = 0;
  await until(q => q.t === "view" && text.includes("LONGTHINK done"));
  await expect(letter, "ok");
  assert.equal(await js(`document.querySelectorAll('#messages > .message.user').length`), 2);
  check("真实备寄拒绝覆盖草稿和打断作答；断线原页继续作答，续接整帧与同号回执无重寄", true);
  // 只卡住本封认领的上行请求。总线的回话另走 SSE，等 fetch 回来了才拦已经迟了。
  await js(`(()=>{
    const original=window.fetch;
    window.fetch=async (url,opt)=>{
      if(url==='/api/bus/send'){
        const job=JSON.parse(opt.body);
        if(job.path==='/api/chats/lease' && JSON.parse(job.body).claim==='river'){
          window.fetch=original;
          await new Promise(resolve=>window.releaseClaim=resolve);
        }
      }
      return original(url,opt);
    };
  })()`);
  await peer.send(post("翻页时尚未寄出"));
  await waitFor(`typeof releaseClaim==='function'`);
  await js(`document.querySelector('#newChat').click()`);
  await until(q => q.t === "stop");
  await waitFor(`events.at(-1).t==='end'`);
  assert.equal(await js(`events.at(-1).reason`), "changed");
  assert.equal(await js(`testOpenShare(()=>{})`), null);
  await js(`releaseClaim()`);
  await waitFor(`document.querySelector('#chatSend').getAttribute('aria-busy')==='false'`);
  assert.equal(await js(`__yanState().conversations.find(c=>c.id==='river').messages.length`), 4);
  check("认领中翻页即撤销，迟到的认领不落信，欢迎页不能开窗", true);
  await checkReader(site, browser, open);
} finally {
  if (browser) {
    await browser.send("Page.navigate", { url: "about:blank" }).catch(() => {});
    browser.close();
  }
  site.close();
  server.kill();
  await exit;
}
