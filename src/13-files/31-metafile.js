// 言 · 文件 · 图元解码：从文件头认图片类型，并把 Office / ODF 里的 WMF、EMF 矢量/位图元文件转成浏览器能画的 BMP 或 SVG data: 地址
// 本文件是 support.js 的一段，由桥接按文件名顺序拼进同一个闭包；无需模块系统
// 零依赖、离线可跑（img-src data: 放行），在预览浮层、工作区与游目独立文档页里共用同一条路。
// 认不出、损坏或超预算时返回 null，由调用方照旧退回「[图片 xxx 预览不了]」。
const META_MAX_RECORDS = 200000,
  META_MAX_SVG_CHARS = 4 * 1024 * 1024,
  META_MAX_DIB_BYTES = 8 * 1024 * 1024,
  META_MAX_DIM = 16384;
// Symbol 字体（lfCharSet === 2 或字体名 Symbol）常见 Greek / 数学符号映射：公式图元（如 MathType）常靠它画希腊字母与运算符
const META_SYMBOL_MAP = {
  0x22: "∀",
  0x24: "∃",
  0x27: "∋",
  0x2a: "∗",
  0x2d: "−",
  0x40: "≅",
  0x41: "Α",
  0x42: "Β",
  0x43: "Χ",
  0x44: "Δ",
  0x45: "Ε",
  0x46: "Φ",
  0x47: "Γ",
  0x48: "Η",
  0x49: "Ι",
  0x4a: "ϑ",
  0x4b: "Κ",
  0x4c: "Λ",
  0x4d: "Μ",
  0x4e: "Ν",
  0x4f: "Ο",
  0x50: "Π",
  0x51: "Θ",
  0x52: "Ρ",
  0x53: "Σ",
  0x54: "Τ",
  0x55: "Υ",
  0x56: "ς",
  0x57: "Ω",
  0x58: "Ξ",
  0x59: "Ψ",
  0x5a: "Ζ",
  0x5c: "∴",
  0x5e: "⊥",
  0x60: "‾",
  0x61: "α",
  0x62: "β",
  0x63: "χ",
  0x64: "δ",
  0x65: "ε",
  0x66: "φ",
  0x67: "γ",
  0x68: "η",
  0x69: "ι",
  0x6a: "ϕ",
  0x6b: "κ",
  0x6c: "λ",
  0x6d: "μ",
  0x6e: "ν",
  0x6f: "ο",
  0x70: "π",
  0x71: "θ",
  0x72: "ρ",
  0x73: "σ",
  0x74: "τ",
  0x75: "υ",
  0x76: "ϖ",
  0x77: "ω",
  0x78: "ξ",
  0x79: "ψ",
  0x7a: "ζ",
  0x7e: "∼",
  0xa0: "€",
  0xa1: "ϒ",
  0xa2: "′",
  0xa3: "≤",
  0xa4: "⁄",
  0xa5: "∞",
  0xa6: "ƒ",
  0xab: "↔",
  0xac: "←",
  0xad: "↑",
  0xae: "→",
  0xaf: "↓",
  0xb0: "°",
  0xb1: "±",
  0xb2: "″",
  0xb3: "≥",
  0xb4: "×",
  0xb5: "∝",
  0xb6: "∂",
  0xb7: "•",
  0xb8: "÷",
  0xb9: "≠",
  0xba: "≡",
  0xbb: "≈",
  0xbc: "…",
  0xbe: "―",
  0xc0: "ℵ",
  0xc4: "⊗",
  0xc5: "⊕",
  0xc6: "∅",
  0xc7: "∩",
  0xc8: "∪",
  0xc9: "⊃",
  0xca: "⊇",
  0xcb: "⊄",
  0xcc: "⊂",
  0xcd: "⊆",
  0xce: "∈",
  0xcf: "∉",
  0xd0: "∠",
  0xd1: "∇",
  0xd5: "∏",
  0xd6: "√",
  0xd7: "⋅",
  0xd8: "¬",
  0xd9: "∧",
  0xda: "∨",
  0xdb: "⇔",
  0xdc: "⇐",
  0xdd: "⇑",
  0xde: "⇒",
  0xdf: "⇓",
  0xe1: "⟨",
  0xe5: "∑",
  0xf1: "⟩",
  0xf2: "∫"
};
const META_CHARSETS = {
  128: "shift_jis",
  129: "euc-kr",
  134: "gb18030",
  136: "big5",
  161: "windows-1253",
  162: "windows-1254",
  177: "windows-1255",
  178: "windows-1256",
  186: "windows-1257",
  204: "windows-1251",
  238: "windows-1250"
};
/** @param {Uint8Array} bytes */
function metaBytesToBase64(bytes) {
  let binary = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) binary += String.fromCharCode(...bytes.subarray(i, i + step));
  return btoa(binary);
}
/** @param {string} text */
const metaXmlEscape = text =>
  String(text || "")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
/** @param {number} value */
const metaFmt = value => {
  if (!Number.isFinite(value)) return "0";
  const rounded = Math.round(value * 100) / 100;
  return Object.is(rounded, -0) ? "0" : String(rounded);
};
/** @param {number} colorRef */
const metaColor = colorRef =>
  `#${(colorRef & 0xff).toString(16).padStart(2, "0")}${((colorRef >> 8) & 0xff).toString(16).padStart(2, "0")}${((colorRef >> 16) & 0xff).toString(16).padStart(2, "0")}`;

/** 按文件头认常见浏览器直画图片格式，兜住扩展名与内容不符的文档插图 @param {Uint8Array} bytes */
function sniffImageMime(bytes) {
  if (!bytes || bytes.length < 4) return "";
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  )
    return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) return "image/gif";
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  )
    return "image/webp";
  if (bytes[0] === 0x42 && bytes[1] === 0x4d) {
    // 真 BMP 还要看 DIB 头与像素数据偏移：光凭「BM」开头的文字会被当成位图画成破图（长度不足 18 的更不用说）
    const dib = bytes.length >= 18 ? bytes[14] | (bytes[15] << 8) | (bytes[16] << 16) | (bytes[17] << 24) : 0,
      off = bytes.length >= 14 ? bytes[10] | (bytes[11] << 8) | (bytes[12] << 16) | (bytes[13] << 24) : 0;
    if ([12, 40, 52, 56, 108, 124].includes(dib) && 14 + dib <= bytes.length && off >= 14 + dib && off <= bytes.length) return "image/bmp";
  }
  if (bytes[0] === 0x00 && bytes[1] === 0x00 && bytes[2] === 0x01 && bytes[3] === 0x00) return "image/x-icon";
  if (bytes.length >= 12 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) {
    const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
    if (brand === "avif" || brand === "avis") return "image/avif";
  }
  // WMF / EMF 元文件浏览器画不了，认出来交给 metafileToDataUrl 解码（见 30-extract.js 的 withZipImages）；扩展名写错也走同一路
  if (bytes.length >= 40 && bytes[0] === 0xd7 && bytes[1] === 0xcd && bytes[2] === 0xc6 && bytes[3] === 0x9a) return "image/x-wmf";
  if (
    bytes.length >= 88 &&
    bytes[0] === 1 &&
    bytes[1] === 0 &&
    bytes[2] === 0 &&
    bytes[3] === 0 &&
    bytes[40] === 0x20 &&
    bytes[41] === 0x45 &&
    bytes[42] === 0x4d &&
    bytes[43] === 0x46
  )
    return "image/x-emf";
  if (bytes.length >= 18 && (bytes[0] === 1 || bytes[0] === 2) && bytes[1] === 0 && bytes[2] === 9 && bytes[3] === 0) {
    // 不带 Aldus 头的标准 WMF：类型 1/2、头长 9 字、版本 0x0100 或 0x0300
    if (bytes[4] === 0 && (bytes[5] === 1 || bytes[5] === 3)) return "image/x-wmf";
  }
  const head = new TextDecoder("utf-8", { fatal: false }).decode(bytes.subarray(0, Math.min(bytes.length, 512))).trimStart();
  if (/^(?:<\?xml[^>]*\?>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(head)) return "image/svg+xml";
  return "";
}
/** @param {Uint8Array} bytes @param {number} charset @param {string} [faceName] */
function metaDecodeText(bytes, charset, faceName = "") {
  const end = bytes.indexOf(0),
    slice = end >= 0 ? bytes.subarray(0, end) : bytes;
  if (!slice.length) return "";
  if (charset === 2 || /^symbol$/i.test(faceName.trim())) {
    let out = "";
    for (let i = 0; i < slice.length; i++) out += META_SYMBOL_MAP[slice[i]] ?? String.fromCharCode(slice[i]);
    return out;
  }
  const encoding = META_CHARSETS[charset];
  if (encoding)
    try {
      return new TextDecoder(encoding).decode(slice);
    } catch {}
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(slice);
  } catch {}
  try {
    return new TextDecoder("windows-1252").decode(slice);
  } catch {
    return Array.from(slice, byte => String.fromCharCode(byte)).join("");
  }
}
/** @param {Uint8Array} bytes */
function metaDecodeUtf16(bytes) {
  if (bytes.length < 2) return "";
  const usable = bytes.length & ~1,
    view = new DataView(bytes.buffer, bytes.byteOffset, usable);
  let end = usable;
  for (let i = 0; i < usable; i += 2)
    if (view.getUint16(i, true) === 0) {
      end = i;
      break;
    }
  return new TextDecoder("utf-16le").decode(bytes.subarray(0, end));
}
/** 把 DIB（无 14 字节文件头的位图）补齐成 BMP data: 地址；只认 DIB_RGB_COLORS @param {Uint8Array} dib @param {number} [colorUsage] */
function metaDibToBmp(dib, colorUsage = 0) {
  if (colorUsage !== 0 || !dib || dib.length < 16 || dib.length > META_MAX_DIB_BYTES) return null;
  const view = new DataView(dib.buffer, dib.byteOffset, dib.byteLength),
    biSize = view.getUint32(0, true);
  let width = 0,
    height = 0,
    bpp = 0,
    paletteBytes = 0;
  if (biSize === 12) {
    width = view.getUint16(4, true);
    height = view.getUint16(6, true);
    bpp = view.getUint16(10, true);
    if (bpp <= 8) paletteBytes = (1 << bpp) * 3;
  } else if (biSize >= 40 && biSize <= dib.length) {
    width = view.getInt32(4, true);
    height = view.getInt32(8, true);
    bpp = view.getUint16(14, true);
    const compression = view.getUint32(16, true),
      clrUsed = view.getUint32(32, true);
    if (bpp <= 8) paletteBytes = (clrUsed || 1 << bpp) * 4;
    else if (compression === 3 && biSize === 40) paletteBytes = 12;
    else if (clrUsed > 0 && biSize === 40) paletteBytes = clrUsed * 4;
  } else return null;
  const absH = Math.abs(height);
  if (width <= 0 || absH <= 0 || width > META_MAX_DIM || absH > META_MAX_DIM || ![1, 4, 8, 16, 24, 32].includes(bpp)) return null;
  const pixelOffset = 14 + biSize + paletteBytes;
  if (biSize + paletteBytes > dib.length || 14 + dib.length > META_MAX_DIB_BYTES + 14) return null;
  const bmp = new Uint8Array(14 + dib.length),
    out = new DataView(bmp.buffer);
  bmp[0] = 0x42;
  bmp[1] = 0x4d;
  out.setUint32(2, bmp.length, true);
  out.setUint32(10, pixelOffset, true);
  bmp.set(dib, 14);
  return { url: `data:image/bmp;base64,${metaBytesToBase64(bmp)}`, width, height: absH, topDown: height < 0 };
}

/** @param {number} left @param {number} top @param {number} right @param {number} bottom */
function metaBoxValid(left, top, right, bottom) {
  const w = right - left,
    h = bottom - top;
  return Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0 && w <= 1e7 && h <= 1e7;
}
/** 统一的 GDI -> SVG 上下文：WMF 与 EMF 共用坐标系、对象状态、文本、位图、路径与裁剪
 * @param {{ left: number, top: number, right: number, bottom: number } | null} initialBox
 * @param {{ deviceBox?: boolean, dpi?: number }} [options] */
function createMetaSvgContext(initialBox, { deviceBox = false, dpi = 0 } = {}) {
  const makeState = () => ({
    winOrgX: 0,
    winOrgY: 0,
    winExtX: 0,
    winExtY: 0,
    vpOrgX: 0,
    vpOrgY: 0,
    vpExtX: 0,
    vpExtY: 0,
    xform: null,
    bkMode: 1,
    bkColor: 0xffffff,
    textColor: 0x000000,
    textAlign: 0,
    polyFillMode: 1,
    posX: 0,
    posY: 0,
    pen: { style: 0, width: 1, color: 0x000000 },
    brush: { style: 0, color: 0xffffff, hatch: 0 },
    font: { height: 0, escapement: 0, weight: 400, italic: false, underline: false, strikeout: false, charset: 0, name: "" },
    clipId: ""
  });
  let state = makeState(),
    svgChars = 0,
    overflow = false,
    drawnCount = 0,
    seq = 0,
    minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  /** @type {ReturnType<typeof makeState>[]} */
  const stack = [],
    /** @type {string[]} */
    defs = [],
    /** @type {string[]} */
    parts = [],
    /** @type {{ current: { kind: "bitmap", url: string, x: number, y: number, w: number, h: number, cropped: boolean } | null }} */
    singleBitmap = { current: null },
    /** @type {Set<string>} */
    hatchDefs = new Set(),
    /** @type {(any | null)[]} */
    objects = [];
  // 下一个可能空着的槽（只往前扫；删掉更小的槽时退回来）。WMF 的建对象是顺序来的，不能每建一件都从 0 找空位
  let firstFree = 0;
  const cloneState = s => ({
    ...s,
    xform: s.xform ? { ...s.xform } : null,
    pen: { ...s.pen },
    brush: { ...s.brush },
    font: { ...s.font }
  });
  const push = (str, isDef = false) => {
    svgChars += str.length;
    if (svgChars > META_MAX_SVG_CHARS) {
      overflow = true;
      return;
    }
    if (isDef) defs.push(str);
    else parts.push(str);
  };
  const notePoint = (x, y) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };
  const mapPoint = (x, y) => {
    let lx = x,
      ly = y;
    if (state.xform) {
      const m = state.xform;
      lx = m.eM11 * x + m.eM21 * y + m.eDx;
      ly = m.eM12 * x + m.eM22 * y + m.eDy;
    }
    if (state.winExtX && state.vpExtX) lx = ((lx - state.winOrgX) * state.vpExtX) / state.winExtX + state.vpOrgX;
    else lx = lx - state.winOrgX + state.vpOrgX;
    if (state.winExtY && state.vpExtY) ly = ((ly - state.winOrgY) * state.vpExtY) / state.winExtY + state.vpOrgY;
    else ly = ly - state.winOrgY + state.vpOrgY;
    return [lx, ly];
  };
  const scaleX = () => {
    let s = state.winExtX && state.vpExtX ? state.vpExtX / state.winExtX : 1;
    if (state.xform) s *= Math.hypot(state.xform.eM11, state.xform.eM12) || 1;
    return s;
  };
  const scaleY = () => {
    let s = state.winExtY && state.vpExtY ? state.vpExtY / state.winExtY : 1;
    if (state.xform) s *= Math.hypot(state.xform.eM21, state.xform.eM22) || 1;
    return s;
  };
  const avgScale = () => (Math.abs(scaleX()) + Math.abs(scaleY())) / 2 || 1;
  const handednessFlip = () => {
    let det = 1;
    if (state.xform) det *= state.xform.eM11 * state.xform.eM22 - state.xform.eM12 * state.xform.eM21;
    if (state.winExtX && state.vpExtX) det *= Math.sign(state.vpExtX / state.winExtX);
    if (state.winExtY && state.vpExtY) det *= Math.sign(state.vpExtY / state.winExtY);
    return det < 0;
  };
  const clipAttr = () => (state.clipId ? ` clip-path="url(#${state.clipId})"` : "");
  const emitShape = (tag, geom, useStroke = true, useFill = true) => {
    const attrs = [geom];
    let hasVisible = false;
    if (useFill) {
      if (state.brush.style === 1) attrs.push('fill="none"');
      else if (state.brush.style === 2) {
        const col = metaColor(state.brush.color),
          id = `mh${state.brush.hatch}-${col.slice(1)}`;
        if (!hatchDefs.has(id)) {
          hatchDefs.add(id);
          const bg = state.bkMode === 2 ? `<rect width="8" height="8" fill="${metaColor(state.bkColor)}"/>` : "",
            lines =
              state.brush.hatch === 0
                ? `<path d="M0 4H8" stroke="${col}" stroke-width="1"/>`
                : state.brush.hatch === 1
                  ? `<path d="M4 0V8" stroke="${col}" stroke-width="1"/>`
                  : state.brush.hatch === 2
                    ? `<path d="M0 0L8 8" stroke="${col}" stroke-width="1"/>`
                    : state.brush.hatch === 3
                      ? `<path d="M0 8L8 0" stroke="${col}" stroke-width="1"/>`
                      : state.brush.hatch === 4
                        ? `<path d="M0 4H8M4 0V8" stroke="${col}" stroke-width="1"/>`
                        : `<path d="M0 0L8 8M0 8L8 0" stroke="${col}" stroke-width="1"/>`;
          push(`<pattern id="${id}" width="8" height="8" patternUnits="userSpaceOnUse">${bg}${lines}</pattern>`, true);
        }
        attrs.push(`fill="url(#${id})"`);
        hasVisible = true;
      } else {
        attrs.push(`fill="${metaColor(state.brush.color)}"`);
        hasVisible = true;
      }
    } else attrs.push('fill="none"');
    if (useStroke && state.pen.style !== 5) {
      const w = Math.max(0.5, Math.abs(state.pen.width || 1) * avgScale());
      attrs.push(
        `stroke="${metaColor(state.pen.color)}"`,
        `stroke-width="${metaFmt(w)}"`,
        'stroke-linecap="round"',
        'stroke-linejoin="round"'
      );
      const dash =
        state.pen.style === 1
          ? `${metaFmt(w * 4)} ${metaFmt(w * 2)}`
          : state.pen.style === 2
            ? `${metaFmt(w)} ${metaFmt(w * 2)}`
            : state.pen.style === 3
              ? `${metaFmt(w * 4)} ${metaFmt(w * 2)} ${metaFmt(w)} ${metaFmt(w * 2)}`
              : state.pen.style === 4
                ? `${metaFmt(w * 4)} ${metaFmt(w * 2)} ${metaFmt(w)} ${metaFmt(w * 2)} ${metaFmt(w)} ${metaFmt(w * 2)}`
                : "";
      if (dash) attrs.push(`stroke-dasharray="${dash}"`);
      hasVisible = true;
    } else attrs.push('stroke="none"');
    if (!hasVisible) return;
    drawnCount++;
    singleBitmap.current = null;
    push(`<${tag} ${attrs.join(" ")}${clipAttr()}/>`);
  };
  const rectPoints = (l, t, r, b) => {
    const [x1, y1] = mapPoint(l, t),
      [x2, y2] = mapPoint(r, b);
    notePoint(x1, y1);
    notePoint(x2, y2);
    return [Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1)];
  };
  const arcPath = (l, t, r, b, sx, sy, ex, ey, mode) => {
    const [x, y, w, h] = rectPoints(l, t, r, b);
    if (!(w > 0 && h > 0)) return;
    const [psx, psy] = mapPoint(sx, sy),
      [pex, pey] = mapPoint(ex, ey),
      cx = x + w / 2,
      cy = y + h / 2,
      rx = w / 2,
      ry = h / 2,
      a1 = Math.atan2((psy - cy) / ry, (psx - cx) / rx),
      a2 = Math.atan2((pey - cy) / ry, (pex - cx) / rx),
      px1 = cx + rx * Math.cos(a1),
      py1 = cy + ry * Math.sin(a1),
      px2 = cx + rx * Math.cos(a2),
      py2 = cy + ry * Math.sin(a2),
      flip = handednessFlip(),
      sweep = flip ? 1 : 0,
      ccwDelta = ((flip ? a2 - a1 : a1 - a2) + Math.PI * 20) % (Math.PI * 2),
      large = ccwDelta > Math.PI ? 1 : 0;
    if (Math.hypot(px2 - px1, py2 - py1) < 0.01 && ccwDelta < 0.01)
      return emitShape("ellipse", `cx="${metaFmt(cx)}" cy="${metaFmt(cy)}" rx="${metaFmt(rx)}" ry="${metaFmt(ry)}"`, true, mode !== "arc");
    let d = `M${metaFmt(px1)} ${metaFmt(py1)}A${metaFmt(rx)} ${metaFmt(ry)} 0 ${large} ${sweep} ${metaFmt(px2)} ${metaFmt(py2)}`;
    if (mode === "pie") d += `L${metaFmt(cx)} ${metaFmt(cy)}Z`;
    else if (mode === "chord") d += "Z";
    emitShape("path", `d="${d}"`, true, mode !== "arc");
  };
  return {
    get state() {
      return state;
    },
    get overflow() {
      return overflow;
    },
    objects,
    mapPoint,
    notePoint,
    allocObject(obj) {
      while (firstFree < objects.length && objects[firstFree] != null) firstFree++;
      const slot = firstFree;
      objects[slot] = obj;
      firstFree += 1;
      return slot;
    },
    selectObject(index, obj = objects[index]) {
      if (!obj) return;
      if (obj.kind === "pen") state.pen = { ...obj };
      else if (obj.kind === "brush") state.brush = { ...obj };
      else if (obj.kind === "font") state.font = { ...obj };
    },
    deleteObject(index) {
      if (index >= 0 && index < objects.length) {
        objects[index] = null;
        if (index < firstFree) firstFree = index;
      }
    },
    saveDC() {
      if (stack.length < 64) stack.push(cloneState(state));
    },
    restoreDC(n) {
      if (!stack.length) return;
      if (n < 0) {
        const count = Math.min(stack.length, -n);
        for (let i = 0; i < count; i++) state = stack.pop();
      } else if (n > 0 && n <= stack.length) {
        state = stack[n - 1];
        stack.length = n - 1;
      } else state = stack.pop();
    },
    intersectClip(l, t, r, b) {
      const [x, y, w, h] = rectPoints(l, t, r, b),
        id = `mc${++seq}`,
        parent = state.clipId ? ` clip-path="url(#${state.clipId})"` : "";
      push(
        `<clipPath id="${id}"${parent}><rect x="${metaFmt(x)}" y="${metaFmt(y)}" width="${metaFmt(w)}" height="${metaFmt(h)}"/></clipPath>`,
        true
      );
      state.clipId = id;
    },
    lineTo(x, y) {
      const [x1, y1] = mapPoint(state.posX, state.posY),
        [x2, y2] = mapPoint(x, y);
      notePoint(x1, y1);
      notePoint(x2, y2);
      state.posX = x;
      state.posY = y;
      emitShape("line", `x1="${metaFmt(x1)}" y1="${metaFmt(y1)}" x2="${metaFmt(x2)}" y2="${metaFmt(y2)}"`, true, false);
    },
    rect(l, t, r, b) {
      const [x, y, w, h] = rectPoints(l, t, r, b);
      emitShape("rect", `x="${metaFmt(x)}" y="${metaFmt(y)}" width="${metaFmt(w)}" height="${metaFmt(h)}"`);
    },
    roundRect(l, t, r, b, ew, eh) {
      const [x, y, w, h] = rectPoints(l, t, r, b),
        rx = Math.min(w / 2, Math.abs(ew * scaleX()) / 2),
        ry = Math.min(h / 2, Math.abs(eh * scaleY()) / 2);
      emitShape(
        "rect",
        `x="${metaFmt(x)}" y="${metaFmt(y)}" width="${metaFmt(w)}" height="${metaFmt(h)}" rx="${metaFmt(rx)}" ry="${metaFmt(ry)}"`
      );
    },
    ellipse(l, t, r, b) {
      const [x, y, w, h] = rectPoints(l, t, r, b);
      emitShape("ellipse", `cx="${metaFmt(x + w / 2)}" cy="${metaFmt(y + h / 2)}" rx="${metaFmt(w / 2)}" ry="${metaFmt(h / 2)}"`);
    },
    arc: arcPath,
    polygon(pts, closed = true) {
      if (pts.length < 2) return;
      const mapped = pts.map(([px, py]) => {
        const [x, y] = mapPoint(px, py);
        notePoint(x, y);
        return `${metaFmt(x)},${metaFmt(y)}`;
      });
      if (closed)
        emitShape("polygon", `points="${mapped.join(" ")}" fill-rule="${state.polyFillMode === 2 ? "nonzero" : "evenodd"}"`, true, true);
      else emitShape("polyline", `points="${mapped.join(" ")}"`, true, false);
    },
    polyPolygon(polys, closed = true) {
      const d = [];
      for (const pts of polys) {
        if (pts.length < 2) continue;
        const cmd = pts.map(([px, py], i) => {
          const [x, y] = mapPoint(px, py);
          notePoint(x, y);
          return `${i ? "L" : "M"}${metaFmt(x)} ${metaFmt(y)}`;
        });
        if (closed) cmd.push("Z");
        d.push(cmd.join(""));
      }
      if (!d.length) return;
      emitShape(
        "path",
        `d="${d.join("")}"${closed ? ` fill-rule="${state.polyFillMode === 2 ? "nonzero" : "evenodd"}"` : ""}`,
        true,
        closed
      );
    },
    path(d, fill, stroke) {
      if (!d) return;
      emitShape("path", `d="${d}"${fill ? ` fill-rule="${state.polyFillMode === 2 ? "nonzero" : "evenodd"}"` : ""}`, stroke, fill);
    },
    pixel(x, y, color) {
      const [px, py] = mapPoint(x, y);
      notePoint(px, py);
      drawnCount++;
      singleBitmap.current = null;
      push(`<rect x="${metaFmt(px)}" y="${metaFmt(py)}" width="1" height="1" fill="${metaColor(color)}"${clipAttr()}/>`);
    },
    ropRect(dx, dy, dw, dh, rop) {
      const fill = rop === 0x00ff0062 ? "#ffffff" : rop === 0x00000042 ? "#000000" : rop === 0x00f00021 ? null : undefined;
      if (fill === undefined) return;
      const [x, y, w, h] = rectPoints(dx, dy, dx + dw, dy + dh);
      if (fill === null) emitShape("rect", `x="${metaFmt(x)}" y="${metaFmt(y)}" width="${metaFmt(w)}" height="${metaFmt(h)}"`, false, true);
      else {
        drawnCount++;
        singleBitmap.current = null;
        push(`<rect x="${metaFmt(x)}" y="${metaFmt(y)}" width="${metaFmt(w)}" height="${metaFmt(h)}" fill="${fill}"${clipAttr()}/>`);
      }
    },
    drawBitmap(dib, colorUsage, sx, sy, sw, sh, dx, dy, dw, dh) {
      const bmp = metaDibToBmp(dib, colorUsage);
      if (!bmp) return;
      const [x1, y1] = mapPoint(dx, dy),
        [x2, y2] = mapPoint(dx + dw, dy + dh);
      notePoint(x1, y1);
      notePoint(x2, y2);
      const x = Math.min(x1, x2),
        y = Math.min(y1, y2),
        w = Math.abs(x2 - x1),
        h = Math.abs(y2 - y1);
      if (!(w > 0 && h > 0)) return;
      const flips = [];
      if (x2 < x1) flips.push(`translate(${metaFmt(x * 2 + w)} 0) scale(-1 1)`);
      if (y2 < y1) flips.push(`translate(0 ${metaFmt(y * 2 + h)}) scale(1 -1)`);
      const transform = flips.length ? ` transform="${flips.join(" ")}"` : "",
        cropW = sw > 0 ? sw : bmp.width,
        cropH = sh > 0 ? sh : bmp.height,
        full = sx === 0 && sy === 0 && cropW === bmp.width && cropH === bmp.height;
      if (drawnCount === 0 && !flips.length && !state.clipId)
        singleBitmap.current = { kind: "bitmap", url: bmp.url, x, y, w, h, cropped: !full };
      else singleBitmap.current = null;
      drawnCount++;
      if (full)
        push(
          `<image x="${metaFmt(x)}" y="${metaFmt(y)}" width="${metaFmt(w)}" height="${metaFmt(h)}" preserveAspectRatio="none" href="${bmp.url}"${transform}${clipAttr()}/>`
        );
      else {
        const vy = bmp.topDown ? sy : bmp.height - sy - cropH,
          inner = `<svg x="${metaFmt(x)}" y="${metaFmt(y)}" width="${metaFmt(w)}" height="${metaFmt(h)}" viewBox="${metaFmt(sx)} ${metaFmt(vy)} ${metaFmt(cropW)} ${metaFmt(cropH)}" preserveAspectRatio="none"${clipAttr()}><image x="0" y="0" width="${bmp.width}" height="${bmp.height}" href="${bmp.url}"/></svg>`;
        push(transform ? `<g${transform}>${inner}</g>` : inner);
      }
    },
    text(x, y, str, dx = null, options = 0, clipRect = null) {
      if (!str && !(options & 2)) return;
      const useCp = (state.textAlign & 1) === 1,
        baseX = useCp ? state.posX : x,
        baseY = useCp ? state.posY : y,
        [px, py] = mapPoint(baseX, baseY),
        sy = Math.abs(scaleY()) || 1,
        sx = Math.abs(scaleX()) || 1,
        rawH = state.font.height,
        size = Math.max(1, rawH < 0 ? -rawH * sy : rawH > 0 ? rawH * 0.85 * sy : 12 * sy);
      let clip = clipAttr();
      if (clipRect) {
        const [rx, ry, rw, rh] = rectPoints(...clipRect);
        if (options & 2) {
          drawnCount++;
          singleBitmap.current = null;
          push(
            `<rect x="${metaFmt(rx)}" y="${metaFmt(ry)}" width="${metaFmt(rw)}" height="${metaFmt(rh)}" fill="${metaColor(state.bkColor)}"${clip}/>`
          );
        }
        if (options & 4) {
          const id = `mc${++seq}`;
          push(
            `<clipPath id="${id}"${state.clipId ? ` clip-path="url(#${state.clipId})"` : ""}><rect x="${metaFmt(rx)}" y="${metaFmt(ry)}" width="${metaFmt(rw)}" height="${metaFmt(rh)}"/></clipPath>`,
            true
          );
          clip = ` clip-path="url(#${id})"`;
        }
      }
      if (!str) return;
      notePoint(px, py - size);
      notePoint(px + str.length * size * 0.6, py + size * 0.25);
      const hAlign = state.textAlign & 6,
        vAlign = state.textAlign & 24,
        anchor = hAlign === 6 ? "middle" : hAlign === 2 ? "end" : "start",
        baseline = vAlign === 24 ? "alphabetic" : vAlign === 8 ? "text-after-edge" : "text-before-edge",
        angle = -(state.font.escapement || 0) / 10,
        attrs = [
          `x="${metaFmt(px)}"`,
          `y="${metaFmt(py)}"`,
          `fill="${metaColor(state.textColor)}"`,
          `font-size="${metaFmt(size)}"`,
          `text-anchor="${anchor}"`,
          `dominant-baseline="${baseline}"`,
          'xml:space="preserve"'
        ];
      const family = state.font.name && !/^(symbol|ms sans serif|system)$/i.test(state.font.name) ? state.font.name : "";
      if (family) attrs.push(`font-family="${metaXmlEscape(family)}, sans-serif"`);
      else attrs.push('font-family="serif, sans-serif"');
      if (state.font.weight >= 600) attrs.push('font-weight="bold"');
      if (state.font.italic) attrs.push('font-style="italic"');
      const deco = [state.font.underline ? "underline" : "", state.font.strikeout ? "line-through" : ""].filter(Boolean).join(" ");
      if (deco) attrs.push(`text-decoration="${deco}"`);
      if (angle) attrs.push(`transform="rotate(${metaFmt(angle)} ${metaFmt(px)} ${metaFmt(py)})"`);
      drawnCount++;
      singleBitmap.current = null;
      if (dx && dx.length && str.length > 1) {
        const glyphs = Array.from(str);
        if (dx.length === glyphs.length) {
          const xs = [metaFmt(px)];
          let cursor = px;
          for (let i = 0; i < glyphs.length - 1; i++) {
            cursor += (dx[i] || 0) * sx;
            xs.push(metaFmt(cursor));
          }
          notePoint(cursor + size, py);
          attrs[0] = `x="${xs.join(" ")}"`;
          attrs[4] = 'text-anchor="start"';
        }
      }
      if (state.bkMode === 2 && !(options & 2) && !angle) {
        const estW = dx
            ? dx.reduce((sum, v) => sum + v, 0) * sx
            : Array.from(str).reduce((sum, ch) => sum + (/[\u2e80-\uffff]/.test(ch) ? 1 : 0.56), 0) * size,
          bx = anchor === "middle" ? px - estW / 2 : anchor === "end" ? px - estW : px,
          by = baseline === "alphabetic" ? py - size * 0.85 : baseline === "text-after-edge" ? py - size : py;
        push(
          `<rect x="${metaFmt(bx)}" y="${metaFmt(by)}" width="${metaFmt(estW)}" height="${metaFmt(size * 1.15)}" fill="${metaColor(state.bkColor)}"${clip}/>`
        );
      }
      push(`<text ${attrs.join(" ")}${clip}>${metaXmlEscape(str)}</text>`);
    },
    finish(headerBox) {
      if (overflow || !drawnCount) return null;
      // 整张元文件只包了一幅无裁切无遮罩的 DIB：直接交出 BMP，清晰且省一层 SVG
      if (drawnCount === 1 && singleBitmap.current && !singleBitmap.current.cropped) return singleBitmap.current.url;
      let box = initialBox && metaBoxValid(initialBox.left, initialBox.top, initialBox.right, initialBox.bottom) ? initialBox : null;
      if (box && !deviceBox && !(state.winExtX && state.vpExtX)) {
        const bw = box.right - box.left,
          bh = box.bottom - box.top;
        box = { left: state.vpOrgX, top: state.vpOrgY, right: state.vpOrgX + bw, bottom: state.vpOrgY + bh };
      }
      if (!box && headerBox && metaBoxValid(headerBox.left, headerBox.top, headerBox.right, headerBox.bottom)) box = headerBox;
      if (!box && Number.isFinite(minX) && maxX > minX && maxY > minY) {
        const pad = Math.max(1, Math.max(maxX - minX, maxY - minY) * 0.02);
        box = { left: minX - pad, top: minY - pad, right: maxX + pad, bottom: maxY + pad };
      }
      if (!box) return null;
      const w = box.right - box.left,
        h = box.bottom - box.top,
        useDpi = dpi > 0 && (w / dpi) * 96 >= 1 && (h / dpi) * 96 >= 1,
        rawW = useDpi ? (w / dpi) * 96 : w,
        rawH = useDpi ? (h / dpi) * 96 : h,
        fit = Math.min(1, 2048 / Math.max(rawW, rawH)),
        svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${metaFmt(box.left)} ${metaFmt(box.top)} ${metaFmt(w)} ${metaFmt(h)}" width="${metaFmt(rawW * fit)}" height="${metaFmt(rawH * fit)}">${defs.length ? `<defs>${defs.join("")}</defs>` : ""}${parts.join("")}</svg>`;
      return `data:image/svg+xml;base64,${metaBytesToBase64(new TextEncoder().encode(svg))}`;
    }
  };
}

/** 解码 WMF（含 Aldus Placeable 头与标准 WMF 头） @param {Uint8Array} bytes */
function wmfToDataUrl(bytes) {
  if (!bytes || bytes.length < 18) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 0,
    initialBox = null,
    dpi = 0;
  if (bytes.length >= 40 && view.getUint32(0, true) === 0x9ac6cdd7) {
    const l = view.getInt16(6, true),
      t = view.getInt16(8, true),
      r = view.getInt16(10, true),
      b = view.getInt16(12, true);
    if (metaBoxValid(l, t, r, b)) {
      initialBox = { left: l, top: t, right: r, bottom: b };
      dpi = view.getUint16(14, true);
    }
    offset = 22;
  }
  const type = view.getUint16(offset, true),
    headerSize = view.getUint16(offset + 2, true),
    version = view.getUint16(offset + 4, true);
  if ((type !== 1 && type !== 2) || headerSize < 9 || (version !== 0x0100 && version !== 0x0300)) return null;
  offset += headerSize * 2;
  const ctx = createMetaSvgContext(initialBox, { dpi });
  let headerBox = null,
    count = 0;
  const readPoints = (at, n, end) => {
    const pts = [];
    for (let i = 0; i < n && at + 4 <= end; i++, at += 4) pts.push([view.getInt16(at, true), view.getInt16(at + 2, true)]);
    return pts;
  };
  while (offset + 6 <= bytes.length && count++ < META_MAX_RECORDS) {
    const sizeWords = view.getUint32(offset, true),
      func = view.getUint16(offset + 4, true),
      byteLen = sizeWords * 2,
      p = offset + 6,
      end = offset + byteLen;
    if (func === 0x0000 || sizeWords < 3 || end > bytes.length) break;
    const has = need => p + need <= end;
    switch (func) {
      case 0x001e:
        ctx.saveDC();
        break;
      case 0x0127:
        if (has(2)) ctx.restoreDC(view.getInt16(p, true));
        break;
      case 0x0102:
        if (has(2)) ctx.state.bkMode = view.getUint16(p, true);
        break;
      case 0x0201:
        if (has(4)) ctx.state.bkColor = view.getUint32(p, true);
        break;
      case 0x0209:
        if (has(4)) ctx.state.textColor = view.getUint32(p, true);
        break;
      case 0x012e:
        if (has(2)) ctx.state.textAlign = view.getUint16(p, true);
        break;
      case 0x0106:
        if (has(2)) ctx.state.polyFillMode = view.getUint16(p, true);
        break;
      case 0x020b:
        if (has(4)) {
          ctx.state.winOrgY = view.getInt16(p, true);
          ctx.state.winOrgX = view.getInt16(p + 2, true);
        }
        break;
      case 0x020c:
        if (has(4)) {
          ctx.state.winExtY = view.getInt16(p, true);
          ctx.state.winExtX = view.getInt16(p + 2, true);
          if (!headerBox && !initialBox && ctx.state.winExtX > 0 && ctx.state.winExtY > 0)
            headerBox = {
              left: ctx.state.vpOrgX,
              top: ctx.state.vpOrgY,
              right: ctx.state.vpOrgX + ctx.state.winExtX,
              bottom: ctx.state.vpOrgY + ctx.state.winExtY
            };
        }
        break;
      case 0x020d:
        if (has(4)) {
          ctx.state.vpOrgY = view.getInt16(p, true);
          ctx.state.vpOrgX = view.getInt16(p + 2, true);
        }
        break;
      case 0x020e:
        if (has(4)) {
          ctx.state.vpExtY = view.getInt16(p, true);
          ctx.state.vpExtX = view.getInt16(p + 2, true);
        }
        break;
      case 0x020f:
        if (has(4)) {
          ctx.state.winOrgY += view.getInt16(p, true);
          ctx.state.winOrgX += view.getInt16(p + 2, true);
        }
        break;
      case 0x0211:
        if (has(4)) {
          ctx.state.vpOrgY += view.getInt16(p, true);
          ctx.state.vpOrgX += view.getInt16(p + 2, true);
        }
        break;
      case 0x0410:
        if (has(8)) {
          const yd = view.getInt16(p, true),
            yn = view.getInt16(p + 2, true),
            xd = view.getInt16(p + 4, true),
            xn = view.getInt16(p + 6, true);
          if (yd) ctx.state.winExtY = (ctx.state.winExtY * yn) / yd;
          if (xd) ctx.state.winExtX = (ctx.state.winExtX * xn) / xd;
        }
        break;
      case 0x0412:
        if (has(8)) {
          const yd = view.getInt16(p, true),
            yn = view.getInt16(p + 2, true),
            xd = view.getInt16(p + 4, true),
            xn = view.getInt16(p + 6, true);
          if (yd) ctx.state.vpExtY = (ctx.state.vpExtY * yn) / yd;
          if (xd) ctx.state.vpExtX = (ctx.state.vpExtX * xn) / xd;
        }
        break;
      case 0x0416:
        if (has(8))
          ctx.intersectClip(view.getInt16(p + 6, true), view.getInt16(p + 4, true), view.getInt16(p + 2, true), view.getInt16(p, true));
        break;
      case 0x02fa:
        if (has(10))
          ctx.allocObject({
            kind: "pen",
            style: view.getUint16(p, true) & 0x0f,
            width: Math.abs(view.getInt16(p + 2, true)),
            color: view.getUint32(p + 6, true)
          });
        break;
      case 0x02fc:
        if (has(8))
          ctx.allocObject({
            kind: "brush",
            style: view.getUint16(p, true),
            color: view.getUint32(p + 2, true),
            hatch: view.getUint16(p + 6, true)
          });
        break;
      case 0x02fb:
        if (has(18)) {
          const charset = view.getUint8(p + 13),
            nameBytes = bytes.subarray(p + 18, Math.min(end, p + 50));
          ctx.allocObject({
            kind: "font",
            height: view.getInt16(p, true),
            escapement: view.getInt16(p + 4, true),
            weight: view.getInt16(p + 8, true),
            italic: !!view.getUint8(p + 10),
            underline: !!view.getUint8(p + 11),
            strikeout: !!view.getUint8(p + 12),
            charset,
            name: metaDecodeText(nameBytes, charset)
          });
        }
        break;
      case 0x00f7:
      case 0x0142:
      case 0x01f9:
      case 0x06ff:
        // 占位保留对象槽位，免得后续 SelectObject 编号错位
        ctx.allocObject({ kind: "other" });
        break;
      case 0x012d:
        if (has(2)) ctx.selectObject(view.getUint16(p, true));
        break;
      case 0x01f0:
        if (has(2)) ctx.deleteObject(view.getUint16(p, true));
        break;
      case 0x0214:
        if (has(4)) {
          ctx.state.posY = view.getInt16(p, true);
          ctx.state.posX = view.getInt16(p + 2, true);
        }
        break;
      case 0x0213:
        if (has(4)) ctx.lineTo(view.getInt16(p + 2, true), view.getInt16(p, true));
        break;
      case 0x041b:
        if (has(8)) ctx.rect(view.getInt16(p + 6, true), view.getInt16(p + 4, true), view.getInt16(p + 2, true), view.getInt16(p, true));
        break;
      case 0x061c:
        if (has(12))
          ctx.roundRect(
            view.getInt16(p + 10, true),
            view.getInt16(p + 8, true),
            view.getInt16(p + 6, true),
            view.getInt16(p + 4, true),
            view.getInt16(p + 2, true),
            view.getInt16(p, true)
          );
        break;
      case 0x0418:
        if (has(8)) ctx.ellipse(view.getInt16(p + 6, true), view.getInt16(p + 4, true), view.getInt16(p + 2, true), view.getInt16(p, true));
        break;
      case 0x0817:
      case 0x081a:
      case 0x0830:
        if (has(16))
          ctx.arc(
            view.getInt16(p + 14, true),
            view.getInt16(p + 12, true),
            view.getInt16(p + 10, true),
            view.getInt16(p + 8, true),
            view.getInt16(p + 6, true),
            view.getInt16(p + 4, true),
            view.getInt16(p + 2, true),
            view.getInt16(p, true),
            func === 0x081a ? "pie" : func === 0x0830 ? "chord" : "arc"
          );
        break;
      case 0x041f:
        if (has(8)) ctx.pixel(view.getInt16(p + 6, true), view.getInt16(p + 4, true), view.getUint32(p, true));
        break;
      case 0x0324:
      case 0x0325:
        if (has(2)) ctx.polygon(readPoints(p + 2, Math.max(0, view.getInt16(p, true)), end), func === 0x0324);
        break;
      case 0x0538:
        if (has(2)) {
          const numPolys = view.getUint16(p, true);
          if (has(2 + numPolys * 2)) {
            let at = p + 2 + numPolys * 2;
            const polys = [];
            for (let i = 0; i < numPolys; i++) {
              const n = view.getUint16(p + 2 + i * 2, true);
              polys.push(readPoints(at, n, end));
              at += n * 4;
            }
            ctx.polyPolygon(polys, true);
          }
        }
        break;
      case 0x0521:
        if (has(2)) {
          const len = Math.max(0, view.getInt16(p, true)),
            padded = len + (len & 1);
          if (has(2 + padded + 4)) {
            const text = metaDecodeText(bytes.subarray(p + 2, p + 2 + len), ctx.state.font.charset, ctx.state.font.name),
              y = view.getInt16(p + 2 + padded, true),
              x = view.getInt16(p + 2 + padded + 2, true);
            ctx.text(x, y, text);
          }
        }
        break;
      case 0x0a32:
        if (has(8)) {
          const y = view.getInt16(p, true),
            x = view.getInt16(p + 2, true),
            len = Math.max(0, view.getInt16(p + 4, true)),
            opts = view.getUint16(p + 6, true);
          let at = p + 8,
            clipRect = null;
          if (opts & 0x0006) {
            if (at + 8 > end) break;
            clipRect = [view.getInt16(at, true), view.getInt16(at + 2, true), view.getInt16(at + 4, true), view.getInt16(at + 6, true)];
            at += 8;
          }
          const padded = len + (len & 1);
          if (at + padded <= end) {
            const text = metaDecodeText(bytes.subarray(at, at + len), ctx.state.font.charset, ctx.state.font.name);
            at += padded;
            let dx = null;
            if (at + len * 2 <= end) {
              dx = [];
              for (let i = 0; i < len; i++) dx.push(view.getInt16(at + i * 2, true));
            }
            ctx.text(x, y, text, dx, opts, clipRect);
          }
        }
        break;
      case 0x0f43:
        if (has(22)) {
          const usage = view.getUint16(p + 4, true),
            sh = view.getInt16(p + 6, true),
            sw = view.getInt16(p + 8, true),
            sy = view.getInt16(p + 10, true),
            sx = view.getInt16(p + 12, true),
            dh = view.getInt16(p + 14, true),
            dw = view.getInt16(p + 16, true),
            dy = view.getInt16(p + 18, true),
            dx = view.getInt16(p + 20, true);
          if (end > p + 22) ctx.drawBitmap(bytes.subarray(p + 22, end), usage, sx, sy, sw, sh, dx, dy, dw, dh);
          else ctx.ropRect(dx, dy, dw, dh, view.getUint32(p, true));
        }
        break;
      case 0x0b41:
        if (sizeWords === 14 && has(22))
          ctx.ropRect(
            view.getInt16(p + 20, true),
            view.getInt16(p + 18, true),
            view.getInt16(p + 16, true),
            view.getInt16(p + 14, true),
            view.getUint32(p, true)
          );
        else if (has(20)) {
          const rop = view.getUint32(p, true),
            sh = view.getInt16(p + 4, true),
            sw = view.getInt16(p + 6, true),
            sy = view.getInt16(p + 8, true),
            sx = view.getInt16(p + 10, true),
            dh = view.getInt16(p + 12, true),
            dw = view.getInt16(p + 14, true),
            dy = view.getInt16(p + 16, true),
            dx = view.getInt16(p + 18, true);
          if (sizeWords > 14 && end > p + 20) ctx.drawBitmap(bytes.subarray(p + 20, end), 0, sx, sy, sw, sh, dx, dy, dw, dh);
          else ctx.ropRect(dx, dy, dw, dh, rop);
        }
        break;
      case 0x0940:
        if (sizeWords === 12 && has(18))
          ctx.ropRect(
            view.getInt16(p + 16, true),
            view.getInt16(p + 14, true),
            view.getInt16(p + 12, true),
            view.getInt16(p + 10, true),
            view.getUint32(p, true)
          );
        else if (has(16) && end > p + 16) {
          const sy = view.getInt16(p + 4, true),
            sx = view.getInt16(p + 6, true),
            dh = view.getInt16(p + 8, true),
            dw = view.getInt16(p + 10, true),
            dy = view.getInt16(p + 12, true),
            dx = view.getInt16(p + 14, true);
          ctx.drawBitmap(bytes.subarray(p + 16, end), 0, sx, sy, dw, dh, dx, dy, dw, dh);
        }
        break;
    }
    offset = end;
  }
  return ctx.finish(headerBox);
}

const EMF_STOCK_OBJECTS = {
  0: { kind: "brush", style: 0, color: 0xffffff, hatch: 0 },
  1: { kind: "brush", style: 0, color: 0xc0c0c0, hatch: 0 },
  2: { kind: "brush", style: 0, color: 0x808080, hatch: 0 },
  3: { kind: "brush", style: 0, color: 0x404040, hatch: 0 },
  4: { kind: "brush", style: 0, color: 0x000000, hatch: 0 },
  5: { kind: "brush", style: 1, color: 0x000000, hatch: 0 },
  6: { kind: "pen", style: 0, width: 1, color: 0xffffff },
  7: { kind: "pen", style: 0, width: 1, color: 0x000000 },
  8: { kind: "pen", style: 5, width: 0, color: 0x000000 }
};
/** 解码 EMF（Enhanced Metafile）核心 GDI 记录与内嵌位图 @param {Uint8Array} bytes */
function emfToDataUrl(bytes) {
  if (!bytes || bytes.length < 88) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== 1 || view.getUint32(4, true) < 88 || view.getUint32(40, true) !== 0x464d4520) return null;
  const bounds = {
      left: view.getInt32(8, true),
      top: view.getInt32(12, true),
      right: view.getInt32(16, true),
      bottom: view.getInt32(20, true)
    },
    ctx = createMetaSvgContext(metaBoxValid(bounds.left, bounds.top, bounds.right, bounds.bottom) ? bounds : null, { deviceBox: true });
  let offset = 0,
    count = 0,
    inPath = false,
    pathD = "",
    pathX = 0,
    pathY = 0;
  const mulXform = (a, b) => ({
    eM11: a.eM11 * b.eM11 + a.eM12 * b.eM21,
    eM12: a.eM11 * b.eM12 + a.eM12 * b.eM22,
    eM21: a.eM21 * b.eM11 + a.eM22 * b.eM21,
    eM22: a.eM21 * b.eM12 + a.eM22 * b.eM22,
    eDx: a.eDx * b.eM11 + a.eDy * b.eM21 + b.eDx,
    eDy: a.eDx * b.eM12 + a.eDy * b.eM22 + b.eDy
  });
  const readXform = at => ({
    eM11: view.getFloat32(at, true),
    eM12: view.getFloat32(at + 4, true),
    eM21: view.getFloat32(at + 8, true),
    eM22: view.getFloat32(at + 12, true),
    eDx: view.getFloat32(at + 16, true),
    eDy: view.getFloat32(at + 20, true)
  });
  const readPts = (at, n, is16, end) => {
    const step = is16 ? 4 : 8,
      pts = [];
    for (let i = 0; i < n && at + step <= end; i++, at += step)
      pts.push(is16 ? [view.getInt16(at, true), view.getInt16(at + 2, true)] : [view.getInt32(at, true), view.getInt32(at + 4, true)]);
    return pts;
  };
  const assembleDib = (base, offBmi, cbBmi, offBits, cbBits, end) => {
    if (!cbBmi || base + offBmi + cbBmi > end) return null;
    if (!cbBits) return bytes.subarray(base + offBmi, base + offBmi + cbBmi);
    if (base + offBits + cbBits > end || cbBmi + cbBits > META_MAX_DIB_BYTES) return null;
    const out = new Uint8Array(cbBmi + cbBits);
    out.set(bytes.subarray(base + offBmi, base + offBmi + cbBmi), 0);
    out.set(bytes.subarray(base + offBits, base + offBits + cbBits), cbBmi);
    return out;
  };
  const mapped = (px, py) => {
    const [x, y] = ctx.mapPoint(px, py);
    ctx.notePoint(x, y);
    return [x, y];
  };
  const bezier = (pts, moveFirst) => {
    if (pts.length < (moveFirst ? 4 : 3)) return;
    if (inPath) {
      let i = 0;
      if (moveFirst) {
        const [x0, y0] = mapped(pts[0][0], pts[0][1]);
        pathD += `M${metaFmt(x0)} ${metaFmt(y0)}`;
        i = 1;
      }
      for (; i + 2 < pts.length; i += 3) {
        const [x1, y1] = mapped(pts[i][0], pts[i][1]),
          [x2, y2] = mapped(pts[i + 1][0], pts[i + 1][1]),
          [x3, y3] = mapped(pts[i + 2][0], pts[i + 2][1]);
        pathD += `C${metaFmt(x1)} ${metaFmt(y1)} ${metaFmt(x2)} ${metaFmt(y2)} ${metaFmt(x3)} ${metaFmt(y3)}`;
        [pathX, pathY] = pts[i + 2];
      }
      return;
    }
    const start = moveFirst ? pts[0] : [ctx.state.posX, ctx.state.posY],
      [sx, sy] = mapped(start[0], start[1]);
    let i = moveFirst ? 1 : 0,
      d = `M${metaFmt(sx)} ${metaFmt(sy)}`;
    for (; i + 2 < pts.length; i += 3) {
      const [x1, y1] = mapped(pts[i][0], pts[i][1]),
        [x2, y2] = mapped(pts[i + 1][0], pts[i + 1][1]),
        [x3, y3] = mapped(pts[i + 2][0], pts[i + 2][1]);
      d += `C${metaFmt(x1)} ${metaFmt(y1)} ${metaFmt(x2)} ${metaFmt(y2)} ${metaFmt(x3)} ${metaFmt(y3)}`;
      if (!moveFirst) [ctx.state.posX, ctx.state.posY] = pts[i + 2];
    }
    ctx.path(d, false, true);
  };
  while (offset + 8 <= bytes.length && count++ < META_MAX_RECORDS) {
    const type = view.getUint32(offset, true),
      size = view.getUint32(offset + 4, true),
      end = offset + size;
    if (size < 8 || (size & 3) !== 0 || end > bytes.length) break;
    const has = need => offset + need <= end;
    switch (type) {
      case 14:
        return ctx.finish(bounds);
      case 33:
        ctx.saveDC();
        break;
      case 34:
        if (has(12)) ctx.restoreDC(view.getInt32(offset + 8, true));
        break;
      case 18:
        if (has(12)) ctx.state.bkMode = view.getUint32(offset + 8, true);
        break;
      case 19:
        if (has(12)) ctx.state.polyFillMode = view.getUint32(offset + 8, true);
        break;
      case 22:
        if (has(12)) ctx.state.textAlign = view.getUint32(offset + 8, true);
        break;
      case 24:
        if (has(12)) ctx.state.textColor = view.getUint32(offset + 8, true);
        break;
      case 25:
        if (has(12)) ctx.state.bkColor = view.getUint32(offset + 8, true);
        break;
      case 9:
        if (has(16)) {
          ctx.state.winExtX = view.getInt32(offset + 8, true);
          ctx.state.winExtY = view.getInt32(offset + 12, true);
        }
        break;
      case 10:
        if (has(16)) {
          ctx.state.winOrgX = view.getInt32(offset + 8, true);
          ctx.state.winOrgY = view.getInt32(offset + 12, true);
        }
        break;
      case 11:
        if (has(16)) {
          ctx.state.vpExtX = view.getInt32(offset + 8, true);
          ctx.state.vpExtY = view.getInt32(offset + 12, true);
        }
        break;
      case 12:
        if (has(16)) {
          ctx.state.vpOrgX = view.getInt32(offset + 8, true);
          ctx.state.vpOrgY = view.getInt32(offset + 12, true);
        }
        break;
      case 35:
        if (has(32)) ctx.state.xform = readXform(offset + 8);
        break;
      case 36:
        if (has(36)) {
          const xf = readXform(offset + 8),
            mode = view.getUint32(offset + 32, true);
          if (mode === 1) ctx.state.xform = null;
          else if (mode === 2) ctx.state.xform = ctx.state.xform ? mulXform(xf, ctx.state.xform) : xf;
          else if (mode === 3) ctx.state.xform = ctx.state.xform ? mulXform(ctx.state.xform, xf) : xf;
          else if (mode === 4) ctx.state.xform = xf;
        }
        break;
      case 30:
        if (has(24))
          ctx.intersectClip(
            view.getInt32(offset + 8, true),
            view.getInt32(offset + 12, true),
            view.getInt32(offset + 16, true),
            view.getInt32(offset + 20, true)
          );
        break;
      case 38:
        if (has(28))
          ctx.objects[view.getUint32(offset + 8, true)] = {
            kind: "pen",
            style: view.getUint32(offset + 12, true) & 0x0f,
            width: Math.abs(view.getInt32(offset + 16, true)),
            color: view.getUint32(offset + 24, true)
          };
        break;
      case 95:
        if (has(44))
          ctx.objects[view.getUint32(offset + 8, true)] = {
            kind: "pen",
            style: view.getUint32(offset + 28, true) & 0x0f,
            width: Math.abs(view.getUint32(offset + 32, true)),
            color: view.getUint32(offset + 40, true)
          };
        break;
      case 39:
        if (has(24))
          ctx.objects[view.getUint32(offset + 8, true)] = {
            kind: "brush",
            style: view.getUint32(offset + 12, true),
            color: view.getUint32(offset + 16, true),
            hatch: view.getUint32(offset + 20, true)
          };
        break;
      case 82:
        if (has(104))
          ctx.objects[view.getUint32(offset + 8, true)] = {
            kind: "font",
            height: view.getInt32(offset + 12, true),
            escapement: view.getInt32(offset + 20, true),
            weight: view.getInt32(offset + 28, true),
            italic: !!view.getUint8(offset + 32),
            underline: !!view.getUint8(offset + 33),
            strikeout: !!view.getUint8(offset + 34),
            charset: view.getUint8(offset + 35),
            name: metaDecodeUtf16(bytes.subarray(offset + 40, offset + 104))
          };
        break;
      case 37:
        if (has(12)) {
          const id = view.getUint32(offset + 8, true);
          if (id & 0x80000000) ctx.selectObject(-1, EMF_STOCK_OBJECTS[id & 0x7fffffff]);
          else ctx.selectObject(id);
        }
        break;
      case 40:
        if (has(12)) ctx.deleteObject(view.getUint32(offset + 8, true));
        break;
      case 27:
        if (has(16)) {
          const x = view.getInt32(offset + 8, true),
            y = view.getInt32(offset + 12, true);
          if (inPath) {
            const [mx, my] = mapped(x, y);
            pathD += `M${metaFmt(mx)} ${metaFmt(my)}`;
            pathX = x;
            pathY = y;
          } else {
            ctx.state.posX = x;
            ctx.state.posY = y;
          }
        }
        break;
      case 54:
        if (has(16)) {
          const x = view.getInt32(offset + 8, true),
            y = view.getInt32(offset + 12, true);
          if (inPath) {
            const [sx, sy] = mapped(pathX, pathY),
              [mx, my] = mapped(x, y);
            pathD += `${pathD ? "" : `M${metaFmt(sx)} ${metaFmt(sy)}`}L${metaFmt(mx)} ${metaFmt(my)}`;
            pathX = x;
            pathY = y;
          } else ctx.lineTo(x, y);
        }
        break;
      case 43:
        if (has(24))
          ctx.rect(
            view.getInt32(offset + 8, true),
            view.getInt32(offset + 12, true),
            view.getInt32(offset + 16, true),
            view.getInt32(offset + 20, true)
          );
        break;
      case 44:
        if (has(32))
          ctx.roundRect(
            view.getInt32(offset + 8, true),
            view.getInt32(offset + 12, true),
            view.getInt32(offset + 16, true),
            view.getInt32(offset + 20, true),
            view.getInt32(offset + 24, true),
            view.getInt32(offset + 28, true)
          );
        break;
      case 42:
        if (has(24))
          ctx.ellipse(
            view.getInt32(offset + 8, true),
            view.getInt32(offset + 12, true),
            view.getInt32(offset + 16, true),
            view.getInt32(offset + 20, true)
          );
        break;
      case 45:
      case 46:
      case 47:
        if (has(40))
          ctx.arc(
            view.getInt32(offset + 8, true),
            view.getInt32(offset + 12, true),
            view.getInt32(offset + 16, true),
            view.getInt32(offset + 20, true),
            view.getInt32(offset + 24, true),
            view.getInt32(offset + 28, true),
            view.getInt32(offset + 32, true),
            view.getInt32(offset + 36, true),
            type === 47 ? "pie" : type === 46 ? "chord" : "arc"
          );
        break;
      case 3:
      case 4:
      case 86:
      case 87:
        if (has(28)) {
          const pts = readPts(offset + 28, view.getUint32(offset + 24, true), type >= 80, end),
            closed = type === 3 || type === 86;
          if (inPath && pts.length) {
            pathD +=
              pts
                .map(([x, y], i) => {
                  const [mx, my] = mapped(x, y);
                  return `${i ? "L" : "M"}${metaFmt(mx)} ${metaFmt(my)}`;
                })
                .join("") + (closed ? "Z" : "");
            [pathX, pathY] = pts.at(-1);
          } else ctx.polygon(pts, closed);
        }
        break;
      case 7:
      case 8:
      case 90:
      case 91:
        if (has(32)) {
          const nPolys = view.getUint32(offset + 24, true);
          if (has(32 + nPolys * 4)) {
            let at = offset + 32 + nPolys * 4;
            const is16 = type >= 80,
              step = is16 ? 4 : 8,
              polys = [];
            for (let i = 0; i < nPolys; i++) {
              const n = view.getUint32(offset + 32 + i * 4, true);
              polys.push(readPts(at, n, is16, end));
              at += n * step;
            }
            ctx.polyPolygon(polys, type === 8 || type === 91);
          }
        }
        break;
      case 2:
      case 5:
      case 85:
      case 88:
        if (has(28)) bezier(readPts(offset + 28, view.getUint32(offset + 24, true), type >= 80, end), type === 2 || type === 85);
        break;
      case 59:
        inPath = true;
        pathD = "";
        pathX = ctx.state.posX;
        pathY = ctx.state.posY;
        break;
      case 60:
        inPath = false;
        break;
      case 61:
        if (inPath && pathD) pathD += "Z";
        break;
      case 62:
        ctx.path(pathD, true, false);
        pathD = "";
        break;
      case 63:
        ctx.path(pathD, true, true);
        pathD = "";
        break;
      case 64:
        ctx.path(pathD, false, true);
        pathD = "";
        break;
      case 81:
        if (has(80)) {
          const dx = view.getInt32(offset + 24, true),
            dy = view.getInt32(offset + 28, true),
            sx = view.getInt32(offset + 32, true),
            sy = view.getInt32(offset + 36, true),
            sw = view.getInt32(offset + 40, true),
            sh = view.getInt32(offset + 44, true),
            dib = assembleDib(
              offset,
              view.getUint32(offset + 48, true),
              view.getUint32(offset + 52, true),
              view.getUint32(offset + 56, true),
              view.getUint32(offset + 60, true),
              end
            ),
            usage = view.getUint32(offset + 64, true),
            rop = view.getUint32(offset + 68, true),
            dw = view.getInt32(offset + 72, true),
            dh = view.getInt32(offset + 76, true);
          if (dib) ctx.drawBitmap(dib, usage, sx, sy, sw, sh, dx, dy, dw, dh);
          else ctx.ropRect(dx, dy, dw, dh, rop);
        }
        break;
      case 76:
      case 77:
        if (has(type === 77 ? 108 : 100)) {
          const dx = view.getInt32(offset + 24, true),
            dy = view.getInt32(offset + 28, true),
            dw = view.getInt32(offset + 32, true),
            dh = view.getInt32(offset + 36, true),
            rop = view.getUint32(offset + 40, true),
            sx = view.getInt32(offset + 44, true),
            sy = view.getInt32(offset + 48, true),
            usage = view.getUint32(offset + 80, true),
            dib = assembleDib(
              offset,
              view.getUint32(offset + 84, true),
              view.getUint32(offset + 88, true),
              view.getUint32(offset + 92, true),
              view.getUint32(offset + 96, true),
              end
            ),
            sw = type === 77 ? view.getInt32(offset + 100, true) : dw,
            sh = type === 77 ? view.getInt32(offset + 104, true) : dh;
          if (dib) ctx.drawBitmap(dib, usage, sx, sy, sw, sh, dx, dy, dw, dh);
          else ctx.ropRect(dx, dy, dw, dh, rop);
        }
        break;
      case 83:
      case 84:
        if (has(76)) {
          const x = view.getInt32(offset + 36, true),
            y = view.getInt32(offset + 40, true),
            nChars = view.getUint32(offset + 44, true),
            offStr = view.getUint32(offset + 48, true),
            opts = view.getUint32(offset + 52, true),
            clipRect =
              opts & 0x0006
                ? [
                    view.getInt32(offset + 56, true),
                    view.getInt32(offset + 60, true),
                    view.getInt32(offset + 64, true),
                    view.getInt32(offset + 68, true)
                  ]
                : null,
            offDx = view.getUint32(offset + 72, true),
            charBytes = type === 84 ? nChars * 2 : nChars;
          if (nChars > 65536 || offset + offStr + charBytes > end) break;
          const raw = bytes.subarray(offset + offStr, offset + offStr + charBytes),
            text = type === 84 ? new TextDecoder("utf-16le").decode(raw) : metaDecodeText(raw, ctx.state.font.charset, ctx.state.font.name);
          let dx = null;
          if (offDx && offset + offDx + nChars * 4 <= end) {
            dx = [];
            for (let i = 0; i < nChars; i++) dx.push(view.getInt32(offset + offDx + i * 4, true));
          }
          ctx.text(x, y, text, dx, opts, clipRect);
        }
        break;
    }
    offset = end;
  }
  return ctx.finish(bounds);
}

/** 把 WMF / EMF 字节转为 BMP 或 SVG data: 地址；认不出或损坏返回 null @param {Uint8Array} bytes @param {string} [ext] */
function metafileToDataUrl(bytes, ext = "") {
  if (!bytes || bytes.length < 18) return null;
  try {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (bytes.length >= 88 && view.getUint32(0, true) === 1 && view.getUint32(40, true) === 0x464d4520) return emfToDataUrl(bytes);
    if (bytes.length >= 40 && view.getUint32(0, true) === 0x9ac6cdd7) return wmfToDataUrl(bytes);
    if (ext === "wmf") return wmfToDataUrl(bytes);
    if (ext === "emf") return emfToDataUrl(bytes);
    return null;
  } catch {
    return null;
  }
}
