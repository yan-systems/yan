// 言 · 桥接 · Windows 路径与文件名的纯规则：扩展前缀、尾点/尾空格、非法字符、保留设备名
// 零依赖、不碰文件系统，供 sandbox.js / server.js / http.js / chats.js / skills.js / work/* 共用
"use strict";

// Windows 文件名不许出现的字符（含 ASCII 控制字符）
const ILLEGAL_NAME_CHARS = /[<>:"/\\|?*\u0000-\u001f]/g;
const ILLEGAL_NAME_TEST = /[<>:"/\\|?*\u0000-\u001f]/;
// Windows 保留设备名（含上标 ¹²³ 变体 COM¹..COM³ / LPT¹..LPT³；带扩展名如 CON.txt 同样命中）
const RESERVED_WIN_NAME = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i;

// Windows 的扩展长度与设备写法：\\?\C:\x、\\.\C:\x 与 \\.\UNC\\srv\sh\x 指的仍是同一个文件。
function withoutExtendedPrefix(value) {
  const text = String(value || ""),
    lead = /^[\\/]{2}[?.][\\/](?:UNC[\\/])?/i.exec(text);
  if (!lead) return text;
  return (/unc/i.test(lead[0]) ? "\\\\" : "") + text.slice(lead[0].length);
}

// 剥离 Windows NTFS 会忽略的尾点与尾空格；eachSegment 为真时逐段剥离（保留 . / .. / 分隔符 / 盘符）
function stripTrailingWin(value, { win = process.platform === "win32", eachSegment = false } = {}) {
  const text = String(value || "");
  if (!win) return text;
  if (!eachSegment) return text.replace(/[. ]+$/, "");
  return text
    .split(/([\\/])/)
    .map(part =>
      part === "." || part === ".." || part === "\\" || part === "/" || /^[a-z]:$/i.test(part) ? part : part.replace(/[. ]+$/, "")
    )
    .join("");
}

function stripIllegalNameChars(value, replacement = "") {
  return String(value || "").replace(ILLEGAL_NAME_CHARS, replacement);
}

function hasIllegalNameChars(value) {
  return ILLEGAL_NAME_TEST.test(String(value || ""));
}

function isReservedWinName(name) {
  return RESERVED_WIN_NAME.test(String(name || ""));
}

module.exports = {
  withoutExtendedPrefix,
  stripTrailingWin,
  stripIllegalNameChars,
  hasIllegalNameChars,
  isReservedWinName
};
