// 无头抓取浏览器的本机代理：在实际建连接时使用已校验的 IP，HTTPS 保持端到端 TLS。
"use strict";
const http = require("node:http");
const net = require("node:net");

module.exports = async function createPublicProxy(resolve = url => require("./web.js").assertPublicUrl(url)) {
  const sockets = new Set(),
    track = socket => {
      sockets.add(socket);
      socket.on("error", () => {});
      socket.once("close", () => sockets.delete(socket));
      return socket;
    };
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url);
      if (url.protocol !== "http:" || url.username || url.password) throw Error("无效的代理地址");
      const addresses = await resolve(url);
      if (req.destroyed || res.destroyed) return;
      const headers = { ...req.headers };
      delete headers["proxy-authorization"];
      delete headers["proxy-connection"];
      headers[require("./web.js").OUTBOUND_MARK] = "1";
      const upstream = http.request(
        url,
        {
          method: req.method,
          headers,
          agent: false,
          lookup: require("./web.js").pinnedLookup(addresses)
        },
        response => {
          res.writeHead(response.statusCode, response.headers);
          response.on("error", () => res.destroy());
          response.pipe(res);
        }
      );
      upstream.on("socket", track);
      upstream.on("error", () => res.destroy());
      req.on("error", () => upstream.destroy());
      res.once("close", () => upstream.destroy());
      req.pipe(upstream);
    } catch {
      if (!res.destroyed) {
        res.writeHead(403);
        res.end();
      }
    }
  });
  server.on("connection", track);
  server.on("connect", async (req, client, head) => {
    try {
      const url = new URL(`https://${req.url}`);
      const port = Number(url.port) || 443;
      if (url.username || url.password || url.pathname !== "/" || url.search || url.hash || ![80, 443].includes(port))
        throw Error("无效的代理地址");
      const addresses = await resolve(url);
      if (client.destroyed) return;
      const remote = track(
        net.connect({
          host: url.hostname.replace(/^\[|\]$/g, ""),
          port,
          lookup: require("./web.js").pinnedLookup(addresses)
        })
      );
      const connectTimer = setTimeout(() => remote.destroy(Error("连接超时")), 15000);
      connectTimer.unref?.();
      remote.once("connect", () => {
        clearTimeout(connectTimer);
        client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (head.length) remote.write(head);
        client.pipe(remote).pipe(client);
      });
      remote.on("error", () => {
        clearTimeout(connectTimer);
        client.destroy();
      });
      client.on("error", () => {
        clearTimeout(connectTimer);
        remote.destroy();
      });
      client.once("close", () => {
        clearTimeout(connectTimer);
        remote.destroy();
      });
      remote.once("close", () => {
        clearTimeout(connectTimer);
        client.destroy();
      });
    } catch {
      client.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
    }
  });
  await new Promise((ok, fail) => {
    server.once("error", fail);
    server.listen(0, "127.0.0.1", () => ok());
  });
  let closed = false;
  return {
    url: `http://127.0.0.1:${/** @type {import("node:net").AddressInfo} */ (server.address()).port}`,
    close() {
      if (closed) return;
      closed = true;
      for (const socket of sockets) socket.destroy();
      server.close();
    }
  };
};
