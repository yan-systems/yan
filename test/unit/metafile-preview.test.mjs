// 图元解码、文件头识别与 OOXML / ODF 备选图挑拣（src/13-files/31-metafile.js 与 30-extract.js）
import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./harness.mjs";

const f = load(["sniffImageMime", "metafileToDataUrl", "ooxmlImage", "odfMarkdown"]);

function wmfRecord(func, payload) {
  const bytes = payload instanceof Uint8Array ? payload : Buffer.from(payload);
  const pad = bytes.length & 1;
  const total = 6 + bytes.length + pad;
  const buf = Buffer.alloc(total);
  buf.writeUInt32LE(total / 2, 0);
  buf.writeUInt16LE(func, 4);
  buf.set(bytes, 6);
  return buf;
}

function buildWmf(records, { placeable = true, bbox = [0, 0, 200, 100] } = {}) {
  const body = Buffer.concat([...records, wmfRecord(0x0000, [])]);
  const std = Buffer.alloc(18);
  std.writeUInt16LE(1, 0); // memory metafile
  std.writeUInt16LE(9, 2); // header size in words
  std.writeUInt16LE(0x0300, 4); // version
  std.writeUInt32LE((18 + body.length) / 2, 6);
  if (!placeable) return new Uint8Array(Buffer.concat([std, body]));
  const aldus = Buffer.alloc(22);
  aldus.writeUInt32LE(0x9ac6cdd7, 0);
  aldus.writeInt16LE(bbox[0], 6);
  aldus.writeInt16LE(bbox[1], 8);
  aldus.writeInt16LE(bbox[2], 10);
  aldus.writeInt16LE(bbox[3], 12);
  aldus.writeUInt16LE(96, 14);
  return new Uint8Array(Buffer.concat([aldus, std, body]));
}

function makeDib2x2() {
  // 2×2 24-bit BI_RGB DIB（每行 6 字节 + 2 字节补齐 = 8 字节）
  const dib = Buffer.alloc(40 + 16);
  dib.writeUInt32LE(40, 0);
  dib.writeInt32LE(2, 4);
  dib.writeInt32LE(2, 8);
  dib.writeUInt16LE(1, 12);
  dib.writeUInt16LE(24, 14);
  dib.writeUInt32LE(0, 16);
  dib.writeUInt32LE(16, 20);
  // 红、绿、蓝、白
  dib.set([0, 0, 255, 0, 255, 0, 0, 0], 40);
  dib.set([255, 0, 0, 255, 255, 255, 0, 0], 48);
  return dib;
}

function emfRecord(type, payload) {
  const bytes = payload instanceof Uint8Array ? payload : Buffer.from(payload);
  const pad = (4 - (bytes.length % 4)) % 4;
  const total = 8 + bytes.length + pad;
  const buf = Buffer.alloc(total);
  buf.writeUInt32LE(type, 0);
  buf.writeUInt32LE(total, 4);
  buf.set(bytes, 8);
  return buf;
}

function buildEmf(records, bounds = [0, 0, 200, 100]) {
  const header = Buffer.alloc(88);
  header.writeUInt32LE(1, 0);
  header.writeUInt32LE(88, 4);
  header.writeInt32LE(bounds[0], 8);
  header.writeInt32LE(bounds[1], 12);
  header.writeInt32LE(bounds[2], 16);
  header.writeInt32LE(bounds[3], 20);
  header.writeUInt32LE(0x464d4520, 40);
  const eof = Buffer.alloc(20);
  eof.writeUInt32LE(14, 0);
  eof.writeUInt32LE(20, 4);
  eof.writeUInt32LE(20, 16);
  return new Uint8Array(Buffer.concat([header, ...records, eof]));
}

const decodeSvg = url => {
  assert.ok(url && url.startsWith("data:image/svg+xml;base64,"), `expected svg data url, got ${url?.slice(0, 40)}`);
  return Buffer.from(url.slice("data:image/svg+xml;base64,".length), "base64").toString("utf8");
};

test("sniffImageMime 按文件头认格式，兜住扩展名写错的插图", () => {
  assert.equal(f.sniffImageMime(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), "image/png");
  assert.equal(f.sniffImageMime(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), "image/jpeg");
  assert.equal(f.sniffImageMime(new Uint8Array(Buffer.from("GIF89a"))), "image/gif");
  assert.equal(f.sniffImageMime(new Uint8Array(Buffer.from("RIFF\x00\x00\x00\x00WEBP"))), "image/webp");
  const bmp = Buffer.alloc(54);
  bmp.write("BM", 0, "ascii");
  bmp.writeUInt32LE(54, 2);
  bmp.writeUInt32LE(54, 10);
  bmp.writeUInt32LE(40, 14);
  bmp.writeInt32LE(1, 18);
  bmp.writeInt32LE(1, 22);
  bmp.writeUInt16LE(1, 26);
  bmp.writeUInt16LE(24, 28);
  assert.equal(f.sniffImageMime(new Uint8Array(bmp)), "image/bmp");
  // 光以「BM」开头的文字不是位图（DIB 头与像素偏移对不上）
  assert.equal(f.sniffImageMime(new Uint8Array(Buffer.from("BM this is only text, not a bitmap"))), "");
  assert.equal(f.sniffImageMime(new Uint8Array([0, 0, 1, 0])), "image/x-icon");
  assert.equal(f.sniffImageMime(new Uint8Array(Buffer.from("\x00\x00\x00\x1cftypavif"))), "image/avif");
  assert.equal(
    f.sniffImageMime(new Uint8Array(Buffer.from('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"/>'))),
    "image/svg+xml"
  );
  assert.equal(f.sniffImageMime(new Uint8Array([1, 0, 0, 0])), "");
  // WMF / EMF 按文件头认出来（扩展名写错也照样走本地解码）
  assert.equal(f.sniffImageMime(buildWmf([])), "image/x-wmf");
  assert.equal(f.sniffImageMime(buildWmf([], { placeable: false })), "image/x-wmf");
  assert.equal(f.sniffImageMime(buildEmf([])), "image/x-emf");
});

test("WMF 单幅内嵌 DIB 直出合法 BMP data: 地址", () => {
  const dib = makeDib2x2();
  const params = Buffer.alloc(22 + dib.length);
  params.writeUInt32LE(0x00cc0020, 0); // SRCCOPY
  params.writeUInt16LE(0, 4); // DIB_RGB_COLORS
  params.writeInt16LE(2, 6); // srcH
  params.writeInt16LE(2, 8); // srcW
  params.writeInt16LE(0, 10); // srcY
  params.writeInt16LE(0, 12); // srcX
  params.writeInt16LE(100, 14); // dstH
  params.writeInt16LE(200, 16); // dstW
  params.writeInt16LE(0, 18); // dstY
  params.writeInt16LE(0, 20); // dstX
  dib.copy(params, 22);
  const url = f.metafileToDataUrl(buildWmf([wmfRecord(0x0f43, params)]), "wmf");
  assert.ok(url && url.startsWith("data:image/bmp;base64,"));
  const bmp = Buffer.from(url.slice("data:image/bmp;base64,".length), "base64");
  assert.equal(bmp.toString("ascii", 0, 2), "BM");
  assert.equal(bmp.readUInt32LE(2), 14 + dib.length);
  assert.equal(bmp.readUInt32LE(10), 54);
});

test("WMF 矢量、对象槽复用、Symbol 与中文文本转成 SVG", () => {
  // 槽 0 建画笔、槽 1 建字体、删槽 0 后再建画刷应复用槽 0；验证不会错位
  const pen = Buffer.alloc(10);
  pen.writeUInt16LE(0, 0); // PS_SOLID
  pen.writeInt16LE(2, 2);
  pen.writeUInt32LE(0x000000ff, 6); // red
  const font = Buffer.alloc(50);
  font.writeInt16LE(-18, 0);
  font.writeInt16LE(700, 8); // bold
  font.writeUInt8(2, 13); // lfCharSet = SYMBOL_CHARSET (LOGFONT16 offset 13)
  Buffer.from("Symbol").copy(font, 18);
  const brush = Buffer.alloc(8);
  brush.writeUInt16LE(0, 0);
  brush.writeUInt32LE(0x00ffff00, 2); // cyan
  const symText = Buffer.from([0x53, 0xa3, 0xd8]); // Σ ≤ ¬
  const extText = Buffer.alloc(8 + 4 + 6);
  extText.writeInt16LE(40, 0); // y
  extText.writeInt16LE(10, 2); // x
  extText.writeInt16LE(symText.length, 4);
  extText.writeUInt16LE(0, 6);
  symText.copy(extText, 8);
  extText.writeInt16LE(12, 12);
  extText.writeInt16LE(14, 14);
  extText.writeInt16LE(12, 16);
  const rect = Buffer.alloc(8);
  rect.writeInt16LE(80, 0); // bottom
  rect.writeInt16LE(160, 2); // right
  rect.writeInt16LE(10, 4); // top
  rect.writeInt16LE(10, 6); // left
  const move = Buffer.from([20, 0, 10, 0]);
  const line = Buffer.from([20, 0, 150, 0]);
  const sel = i => Buffer.from([i, 0]);
  const htmlText = Buffer.from("<A&B>");
  const txtOut = Buffer.alloc(2 + 6 + 4);
  txtOut.writeInt16LE(htmlText.length, 0);
  htmlText.copy(txtOut, 2);
  txtOut.writeInt16LE(65, 8);
  txtOut.writeInt16LE(10, 10);
  const plainFont = Buffer.alloc(50);
  plainFont.writeInt16LE(-14, 0);
  plainFont.writeUInt8(0, 13);
  Buffer.from("Arial").copy(plainFont, 18);
  // 模拟中文字体：lfCharSet=134 (GB18030) 在偏移 13，PitchAndFamily=2 在偏移 17，确认不会误认成 Symbol 字体
  const cjkFont = Buffer.alloc(50);
  cjkFont.writeInt16LE(-14, 0);
  cjkFont.writeUInt8(134, 13);
  cjkFont.writeUInt8(2, 17);
  Buffer.from("SimSun").copy(cjkFont, 18);
  const gbkText = Buffer.from([0xca, 0xfd, 0xb5, 0xe7]); // 「数电」的 GBK 字节
  const gbkOut = Buffer.alloc(2 + 4 + 4);
  gbkOut.writeInt16LE(gbkText.length, 0);
  gbkText.copy(gbkOut, 2);
  gbkOut.writeInt16LE(85, 6);
  gbkOut.writeInt16LE(10, 8);

  const wmf = buildWmf([
    wmfRecord(0x02fa, pen), // slot 0
    wmfRecord(0x02fb, font), // slot 1
    wmfRecord(0x01f0, sel(0)), // free slot 0
    wmfRecord(0x02fc, brush), // reuse slot 0
    wmfRecord(0x012d, sel(0)), // select brush
    wmfRecord(0x012d, sel(1)), // select Symbol font
    wmfRecord(0x041b, rect),
    wmfRecord(0x0214, move),
    wmfRecord(0x0213, line),
    wmfRecord(0x0a32, extText),
    wmfRecord(0x02fb, plainFont), // slot 2
    wmfRecord(0x012d, sel(2)),
    wmfRecord(0x0521, txtOut),
    wmfRecord(0x02fb, cjkFont), // slot 3
    wmfRecord(0x012d, sel(3)),
    wmfRecord(0x0521, gbkOut)
  ]);
  const svg = decodeSvg(f.metafileToDataUrl(wmf, "wmf"));
  assert.match(svg, /<svg[^>]+viewBox="0 0 200 100"/);
  assert.match(svg, /fill="#00ffff"/);
  assert.match(svg, /<line /);
  assert.match(svg, /font-weight="bold"/);
  assert.ok(svg.includes("Σ≤¬"), svg);
  assert.ok(svg.includes('x="10 22 36"'), svg);
  assert.ok(svg.includes("&lt;A&amp;B&gt;"), svg);
  assert.ok(svg.includes("数电"), svg);
});

test("标准无 Aldus 头 WMF 按 SetWindowExt 与图形边界生成 SVG", () => {
  const wOrg = Buffer.from([0, 0, 0, 0]);
  const wExt = Buffer.from([80, 0, 160, 0]);
  const rect = Buffer.alloc(8);
  rect.writeInt16LE(60, 0);
  rect.writeInt16LE(140, 2);
  rect.writeInt16LE(10, 4);
  rect.writeInt16LE(10, 6);
  const svg = decodeSvg(
    f.metafileToDataUrl(buildWmf([wmfRecord(0x020b, wOrg), wmfRecord(0x020c, wExt), wmfRecord(0x041b, rect)], { placeable: false }), "wmf")
  );
  assert.match(svg, /viewBox="0 0 160 80"/);
  assert.match(svg, /<rect /);
});

test("Aldus DPI 与宽幅图元按比例定宽高，不把公式纵向拉变形", () => {
  const rec = (func, payload) => {
    const b = Buffer.from(payload),
      total = 6 + b.length + (b.length & 1),
      out = Buffer.alloc(total);
    out.writeUInt32LE(total / 2, 0);
    out.writeUInt16LE(func, 4);
    b.copy(out, 6);
    return out;
  };
  const body = Buffer.concat([rec(0x041b, [400, 1, 200, 48, 20, 0, 20, 0]), rec(0x0000, [])]);
  const aldus = Buffer.alloc(22);
  aldus.writeUInt32LE(0x9ac6cdd7, 0);
  aldus.writeInt16LE(12960, 10);
  aldus.writeInt16LE(448, 12);
  aldus.writeUInt16LE(2304, 14);
  const std = Buffer.alloc(18);
  std.writeUInt16LE(1, 0);
  std.writeUInt16LE(9, 2);
  std.writeUInt16LE(0x0300, 4);
  std.writeUInt32LE((18 + body.length) / 2, 6);
  const svg = decodeSvg(f.metafileToDataUrl(new Uint8Array(Buffer.concat([aldus, std, body])), "wmf"));
  assert.match(svg, /viewBox="0 0 12960 448" width="540" height="18\.67"/);
});

test("EMF 只设 WindowOrg/WindowExt 未设 ViewportExt 时仍减去 WindowOrg 对齐 rclBounds", () => {
  const wExt = Buffer.alloc(8);
  wExt.writeInt32LE(179, 0);
  wExt.writeInt32LE(-102, 4);
  const wOrg = Buffer.alloc(8);
  wOrg.writeInt32LE(295, 0);
  wOrg.writeInt32LE(133, 4);
  const rect = Buffer.alloc(16);
  rect.writeInt32LE(297, 0);
  rect.writeInt32LE(153, 4);
  rect.writeInt32LE(404, 8);
  rect.writeInt32LE(215, 12);
  const svg = decodeSvg(
    f.metafileToDataUrl(buildEmf([emfRecord(9, wExt), emfRecord(10, wOrg), emfRecord(43, rect)], [2, 2, 172, 101]), "emf")
  );
  assert.match(svg, /viewBox="2 2 170 99" width="170" height="99"/);
  assert.match(svg, /<rect x="2" y="20" width="107" height="62"/);
});

test("混合 WMF（DIB + 矢量线）输出内嵌 BMP 的 SVG", () => {
  const dib = makeDib2x2();
  const params = Buffer.alloc(22 + dib.length);
  params.writeUInt32LE(0x00cc0020, 0);
  params.writeInt16LE(2, 6);
  params.writeInt16LE(2, 8);
  params.writeInt16LE(80, 14);
  params.writeInt16LE(160, 16);
  dib.copy(params, 22);
  const svg = decodeSvg(
    f.metafileToDataUrl(buildWmf([wmfRecord(0x0f43, params), wmfRecord(0x0214, [10, 0, 10, 0]), wmfRecord(0x0213, [10, 0, 150, 0])]), "wmf")
  );
  assert.ok(svg.includes('href="data:image/bmp;base64,'), svg);
  assert.match(svg, /<line /);
});

test("EMF 核心矢量、路径、UTF-16 文本与无效桩行为", () => {
  const font = Buffer.alloc(96);
  font.writeUInt32LE(1, 0); // ihFont = 1
  font.writeInt32LE(-16, 4); // lfHeight
  Buffer.from("Microsoft YaHei", "utf16le").copy(font, 32);
  const sel = Buffer.alloc(4);
  sel.writeUInt32LE(1, 0);
  const textBuf = Buffer.from("逻辑表达式", "utf16le");
  const eto = Buffer.alloc(68 + textBuf.length);
  eto.writeInt32LE(10, 28); // x (offset 36 in record)
  eto.writeInt32LE(50, 32); // y (offset 40 in record)
  eto.writeUInt32LE(5, 36); // nChars
  eto.writeUInt32LE(76, 40); // offString relative to record start
  textBuf.copy(eto, 68);
  const rect = Buffer.alloc(16);
  rect.writeInt32LE(5, 0);
  rect.writeInt32LE(5, 4);
  rect.writeInt32LE(190, 8);
  rect.writeInt32LE(90, 12);
  const move = Buffer.alloc(8);
  move.writeInt32LE(10, 0);
  move.writeInt32LE(20, 4);
  const line = Buffer.alloc(8);
  line.writeInt32LE(180, 0);
  line.writeInt32LE(20, 4);

  const emf = buildEmf([
    emfRecord(82, font),
    emfRecord(37, sel),
    emfRecord(43, rect),
    emfRecord(59, []), // BeginPath
    emfRecord(27, move),
    emfRecord(54, line),
    emfRecord(60, []), // EndPath
    emfRecord(64, []), // StrokePath
    emfRecord(84, eto)
  ]);
  const svg = decodeSvg(f.metafileToDataUrl(emf, "emf"));
  assert.match(svg, /<rect /);
  assert.match(svg, /<path d="M10 20L180 20"/);
  assert.ok(svg.includes("逻辑表达式"), svg);

  // 4 字节假 EMF（E2E 测例）与空/坏图元一律返回 null，照旧退回「预览不了」
  assert.equal(f.metafileToDataUrl(new Uint8Array([1, 0, 0, 0]), "emf"), null);
  assert.equal(f.metafileToDataUrl(new Uint8Array(40), "wmf"), null);
  assert.equal(f.metafileToDataUrl(buildWmf([]), "wmf"), null);
});

test("ooxmlImage 在并列候选中优先选浏览器可直画格式，否则仍落到 WMF", () => {
  const makeNode = (blips, imagedatas, descr = "") => ({
    getElementsByTagNameNS(_ns, name) {
      if (name === "blip") return blips;
      if (name === "imagedata") return imagedatas;
      if (name === "docPr" && descr) return [{ getAttribute: attr => (attr === "descr" ? descr : null) }];
      return [];
    }
  });
  const ref = (attrs, nsAttrs = {}) => ({
    getAttribute: k => attrs[k] ?? null,
    getAttributeNS: (ns, k) => nsAttrs[`${ns}|${k}`] ?? null
  });
  const images = new Map([
    ["rId1", "word/media/image1.wmf"],
    ["rId2", "word/media/image2.png"]
  ]);
  assert.equal(
    f.ooxmlImage(makeNode([ref({ "r:embed": "rId1" }), ref({ "r:embed": "rId2" })], [], "示意"), images),
    "![示意](word/media/image2.png)"
  );
  assert.equal(f.ooxmlImage(makeNode([], [ref({ "r:id": "rId1", "o:title": "公式" })]), images), "![公式](word/media/image1.wmf)");
  assert.equal(
    f.ooxmlImage(makeNode([ref({}, { "http://purl.oclc.org/ooxml/officeDocument/relationships|embed": "rId2" })], [], "严格"), images),
    "![严格](word/media/image2.png)"
  );
});

test("大量 WMF 对象依次建出来是线性的，不会每件都从头找空槽", () => {
  const pen = Buffer.alloc(10);
  pen.writeUInt16LE(1, 0); // PS_SOLID
  pen.writeInt16LE(1, 2); // width
  pen.writeUInt32LE(0, 6); // color
  const n = 160000; // 旧写法从零找空槽是平方级，16 万件约三秒；线性后几十毫秒
  const records = [];
  for (let i = 0; i < n; i++) records.push(wmfRecord(0x02fa, pen));
  const rect = Buffer.alloc(8);
  rect.writeInt16LE(100, 0);
  rect.writeInt16LE(200, 2);
  rect.writeInt16LE(10, 4);
  rect.writeInt16LE(10, 6);
  records.push(wmfRecord(0x041b, rect));
  const wmf = buildWmf(records),
    started = Date.now(),
    url = f.metafileToDataUrl(wmf, "wmf"),
    took = Date.now() - started;
  assert.ok(url && url.startsWith("data:image/svg+xml;base64,"));
  assert.ok(took < 1500, `WMF 对象分配耗时 ${took}ms（疑似平方级）`);
});
