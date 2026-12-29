// 言 · 内置提示词 · MCP
// hint：用户在设置 → MCP 里为服务填的「给模型的话」（note）；服务端握手返回的 instructions 是不可信外部数据，不进入系统提示（见 src/15-tools/60-mcp.js）。
// 有该服务的工具交给模型时接在系统提示里、排在技能与画图行文几句之前，一服务一行（{{servers}}）。
// 其余是工具结果里回给模型的话，不是系统提示。mcp_describe / mcp_call 两件的说明在 tools.js。
(window.YAN_PROMPTS ||= {}).mcp = {
  // 不写「照办」：保持轻提示语气，避免把简短约定抬成命令
  hint: "已接入的 MCP 服务附有用法：\n{{servers}}",

  unknown: "没有这件工具：{{server}} / {{tool}}。{{known}}",

  badArgs: "调用 {{server}} / {{tool}} 的参数不合要求：{{problems}}。它收的参数：{{hint}}",

  // 浏览器的视口一经设定就钉死，不再随用户看的那一栏变：测完要回原样只能换一页
  stagePinned:
    "（视口已定死，此后不随用户那边的浏览器栏变。测完要回到原样，用 browser_tabs 新开一页接着做，别再设一个桌面尺寸来「还原」。）"
};
