// 只有这座隔离桥接能在测试里代替尚未设计的开窗入口。生产包不挂全局句柄。
const { createServer } = require("node:net");
const { bundleScript } = require("../../server/build.js");
const script = bundleScript();
script.text = script.text.replace(/\}\)\(\);\s*$/, "window.testOpenShare = openRemoteShare;\n})();\n");
// 浏览器的 Host 必须与桥接配置的端口相同，不能像单测客户端一样请求 0 端口。
const probe = createServer().listen(0, "127.0.0.1", () => {
  process.env.YAN_PORT = String(probe.address().port);
  probe.close(() => require("./listening-bridge.cjs"));
});
