/** Cloudflare Pages advanced mode and Workers Static Assets share this gateway. */
export { NaoBridge } from "./bridge.js";
function unavailable(path, reason = "unconfigured") {
  return Response.json(
    path === "/api/public"
      ? { loginReady: false, name: "นาโอะ", backendOnline: false }
      : { error: "ยังติดต่อบอทไม่ได้ กรุณาลองใหม่อีกครั้ง" },
    {
      status: path === "/api/public" ? 200 : 503,
      headers: { "cache-control": "no-store", "x-nao-relay-status": reason },
    },
  );
}
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/_connector") {
      if (
        !env.NAO_BRIDGE ||
        request.headers.get("upgrade")?.toLowerCase() !== "websocket"
      )
        return new Response("Not found", { status: 404 });
      const stub = env.NAO_BRIDGE.get(env.NAO_BRIDGE.idFromName("naobot"));
      return stub.fetch(request);
    }
    if (url.pathname === "/_worker.js" || url.pathname === "/_routes.json")
      return new Response("Not found", { status: 404 });
    const isApi =
      url.pathname.startsWith("/api/") || url.pathname.startsWith("/auth/");
    if (!isApi) {
      const result = await env.ASSETS.fetch(request);
      const response = new Response(result.body, result);
      response.headers.set(
        "content-security-policy",
        "default-src 'self'; img-src 'self' https://cdn.discordapp.com data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
      );
      response.headers.set("x-content-type-options", "nosniff");
      response.headers.set("referrer-policy", "no-referrer");
      return response;
    }
    if (env.NAO_BRIDGE) {
      const headers = new Headers(request.headers);
      headers.set("x-nao-bridge-key", env.DASHBOARD_BRIDGE_KEY || "");
      headers.set(
        "x-forwarded-for",
        request.headers.get("cf-connecting-ip") || "0.0.0.0",
      );
      const stub = env.NAO_BRIDGE.get(env.NAO_BRIDGE.idFromName("naobot"));
      try {
        const response = await stub.fetch(new Request(request, { headers }));
        return response.status >= 500 ? unavailable(url.pathname, `backend-${response.status}`) : response;
      } catch {
        return unavailable(url.pathname, "relay-error");
      }
    }
    if (!env.BACKEND_ORIGIN || !env.DASHBOARD_BRIDGE_KEY)
      return unavailable(url.pathname);
    let origin;
    try {
      origin = new URL(env.BACKEND_ORIGIN);
    } catch {
      return unavailable(url.pathname);
    }
    if (
      origin.protocol !== "https:" ||
      origin.origin === url.origin ||
      origin.username ||
      origin.password ||
      origin.pathname !== "/"
    )
      return unavailable(url.pathname);
    const target = new URL(url.pathname + url.search, origin);
    const headers = new Headers(request.headers);
    headers.delete("host");
    headers.set("x-nao-bridge-key", env.DASHBOARD_BRIDGE_KEY);
    headers.set(
      "x-forwarded-for",
      request.headers.get("cf-connecting-ip") || "0.0.0.0",
    );
    headers.set("x-forwarded-proto", "https");
    headers.set("x-forwarded-host", url.host);
    try {
      const upstream = await fetch(target, {
        method: request.method,
        headers,
        body: ["GET", "HEAD"].includes(request.method)
          ? undefined
          : request.body,
        duplex: "half",
        redirect: "manual",
        signal: AbortSignal.timeout(30_000),
      });
      // Preserve cookies and streaming SSE; never follow redirects with the bridge credential.
      if (upstream.status >= 500) return unavailable(url.pathname);
      const response = new Response(upstream.body, upstream);
      response.headers.set("cache-control", "no-store");
      response.headers.delete("x-nao-bridge-key");
      return response;
    } catch {
      return unavailable(url.pathname);
    }
  },
};
