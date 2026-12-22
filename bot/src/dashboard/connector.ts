import WebSocket from "ws";
import { config } from "../config.js";

/** Outbound only; the public Worker never needs direct access to a local TCP port. */
export function startDashboardConnector() {
  let socket: WebSocket | undefined,
    retry: NodeJS.Timeout | undefined,
    ping: NodeJS.Timeout | undefined,
    stopped = false,
    failures = 0;
  const pending = new Map<string, AbortController>();
  const connect = () => {
    if (stopped) return;
    const url = config.DASHBOARD_CONNECTOR_URL
      ? new URL(config.DASHBOARD_CONNECTOR_URL)
      : new URL("/_connector", config.DASHBOARD_PUBLIC_URL);
    if (!config.DASHBOARD_CONNECTOR_URL) url.protocol = "wss:";
    if (
      url.username ||
      url.password ||
      url.pathname !== "/_connector" ||
      (url.protocol !== "wss:" &&
        !(
          url.protocol === "ws:" &&
          ["127.0.0.1", "localhost"].includes(url.hostname)
        ))
    )
      throw new Error("Invalid Dashboard connector URL");
    socket = new WebSocket(url, {
      headers: { authorization: `Bearer ${config.DASHBOARD_BRIDGE_KEY}` },
      maxPayload: 256000,
      handshakeTimeout: 10000,
    });
    const current = socket;
    const send = (value: unknown) => {
      if (current.readyState === WebSocket.OPEN)
        current.send(JSON.stringify(value));
    };
    let alive = true;
    current.on("pong", () => {
      alive = true;
    });
    current.on("open", () => {
      failures = 0;
      console.log("[Dashboard] Cloudflare connector connected");
      ping = setInterval(() => {
        if (!alive) return current.terminate();
        alive = false;
        current.ping();
      }, 15000);
      ping.unref();
    });
    current.on("message", async (raw) => {
      let message: any;
      try {
        message = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (message.type === "cancel") {
        pending.get(message.id)?.abort();
        return;
      }
      if (
        message.type !== "request" ||
        typeof message.id !== "string" ||
        pending.has(message.id)
      )
        return;
      const controller = new AbortController();
      try {
        const origin = `http://127.0.0.1:${config.DASHBOARD_PORT}`;
        if (
          typeof message.path !== "string" ||
          !/^\/(api|auth)\//.test(message.path) ||
          typeof message.body !== "string" ||
          message.body.length > 140000 ||
          pending.size >= 100
        )
          throw new Error("Invalid relay request");
        const url = new URL(message.path, origin);
        if (url.origin !== origin) throw new Error("Invalid relay origin");
        pending.set(message.id, controller);
        const headers = new Headers();
        const allowed = new Set([
          "cookie",
          "origin",
          "x-csrf-token",
          "content-type",
          "accept",
          "user-agent",
          "x-forwarded-for",
        ]);
        for (const [name, value] of message.headers ?? [])
          if (allowed.has(name) && typeof value === "string")
            headers.set(name, value);
        headers.set("x-nao-bridge-key", config.DASHBOARD_BRIDGE_KEY);
        const method = String(message.method);
        if (!["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"].includes(method))
          throw new Error("Invalid method");
        const response = await fetch(url, {
          method,
          headers,
          body: ["GET", "HEAD"].includes(method)
            ? undefined
            : Buffer.from(message.body, "base64"),
          signal: controller.signal,
          redirect: "manual",
        });
        const responseHeaders = [...response.headers.entries()].filter(
          ([name]) =>
            name !== "set-cookie" &&
            name !== "transfer-encoding" &&
            name !== "content-encoding" &&
            name !== "content-length",
        );
        for (const cookie of response.headers.getSetCookie())
          responseHeaders.push(["set-cookie", cookie]);
        send({
          type: "headers",
          id: message.id,
          status: response.status,
          headers: responseHeaders,
        });
        if (response.body) {
          const reader = response.body.getReader();
          try {
            for (;;) {
              const chunk = await reader.read();
              if (chunk.done) break;
              for (let i = 0; i < chunk.value.length; i += 32000) {
                if (current.bufferedAmount > 2_000_000)
                  throw new Error("Slow relay consumer");
                send({
                  type: "chunk",
                  id: message.id,
                  body: Buffer.from(
                    chunk.value.subarray(i, i + 32000),
                  ).toString("base64"),
                });
              }
            }
          } finally {
            reader.releaseLock();
          }
        }
        send({ type: "end", id: message.id });
      } catch {
        send({ type: "error", id: message.id });
      } finally {
        controller.abort();
        pending.delete(message.id);
      }
    });
    current.on("error", () => {}); // Never log credential-bearing handshake details.
    current.on("close", () => {
      if (ping) clearInterval(ping);
      for (const request of pending.values()) request.abort();
      pending.clear();
      if (!stopped) {
        const delay = Math.min(30000, 1000 * 2 ** Math.min(failures++, 5));
        retry = setTimeout(connect, delay);
        retry.unref();
      }
    });
  };
  connect();
  return () => {
    stopped = true;
    if (retry) clearTimeout(retry);
    if (ping) clearInterval(ping);
    for (const request of pending.values()) request.abort();
    socket?.terminate();
  };
}
