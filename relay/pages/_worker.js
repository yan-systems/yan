// Pages 高级模式：只认指定站址，不给预览域名开入口。
export default {
  fetch(request, env) {
    if (!env.SITE || !env.STATION?.fetch) return new Response(null, { status: 503 });
    const url = new URL(request.url);
    if (url.origin !== env.SITE || !/^\/(?:rooms|[hv]\/[0-9a-f]{32})$/.test(url.pathname)) return new Response(null, { status: 404 });
    return env.STATION.fetch(request);
  }
};
