// 言 · 桥接 · 零依赖 SSE 帧解析器：按空行（\n\n）切帧、跨块保留孤立 \r、并对完整帧与未完余段各自限量
// 供 server/model/sse.js 与 server/mcp/transports.js 共用
"use strict";

/**
 * 创建一个推入式 SSE 解析器：每次收到解码后的字符串片段调 push(text)，流结束时调 flush()。
 * 仅在遇到空行帧边界后才回调 onEvent(event, data)；超限时调用 onError(message) 并停止。
 * @param {{ limit: number, onEvent: (event: string, data: string) => void, onError: (message: string) => void, defaultEvent?: string, flushTrailing?: boolean }} options
 */
function createSseParser({ limit, onEvent, onError, defaultEvent = "", flushTrailing = true }) {
  let buffer = "",
    carry = "",
    scanFrom = 0,
    stopped = false;
  const fail = message => {
    stopped = true;
    buffer = "";
    carry = "";
    scanFrom = 0;
    onError(message);
  };
  const drain = () => {
    let start = 0,
      search = scanFrom,
      index;
    while (!stopped && (index = buffer.indexOf("\n\n", search)) >= 0) {
      if (index - start > limit) {
        fail(`单个事件超过大小限制（${limit / 1024 / 1024} MB）`);
        return;
      }
      const block = buffer.slice(start, index);
      start = index + 2;
      search = start;
      let event = defaultEvent;
      const dataLines = [];
      for (const line of block.split("\n")) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) dataLines.push(line.slice(5).replace(/^ /, ""));
      }
      if (dataLines.length) onEvent(event, dataLines.join("\n"));
    }
    if (stopped) return;
    buffer = buffer.slice(start);
    // 下一块只可能与当前末尾的 1 个字符拼成新的 \n\n；记住游标避免超大事件分块推入时平方级重扫
    scanFrom = Math.max(0, buffer.length - 1);
    // 末尾单个换行可能是分隔空行的开头；若下块没接上换行，下一次会把它算进事件。
    if (buffer.length - (buffer.endsWith("\n") ? 1 : 0) > limit) fail(`单个事件超过大小限制（${limit / 1024 / 1024} MB）`);
  };
  return {
    push(chunkText) {
      if (stopped || !chunkText) return;
      // 块尾的 \r 留到下一块再认：它若与下一块开头的 \n 是同一个换行，分开换就成了两个，事件被拦腰切开
      const text = carry + chunkText;
      carry = text.endsWith("\r") ? "\r" : "";
      buffer += (carry ? text.slice(0, -1) : text).replace(/\r\n?/g, "\n");
      drain();
    },
    flush(tail = "") {
      if (stopped) return;
      const rest = carry + tail;
      carry = "";
      if (rest) buffer += rest.replace(/\r\n?/g, "\n");
      if (flushTrailing && buffer && !buffer.endsWith("\n\n")) buffer += buffer.endsWith("\n") ? "\n" : "\n\n";
      drain();
    },
    stop() {
      stopped = true;
      buffer = "";
      carry = "";
      scanFrom = 0;
    }
  };
}

module.exports = { createSseParser };
