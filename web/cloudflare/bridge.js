const authorized = (request, env) => {
  const value =
    request.headers.get("x-nao-bridge-key") ||
    request.headers.get("authorization")?.replace(/^Bearer /, "");
  if (!env.DASHBOARD_BRIDGE_KEY || !value) return false;
  const a = new TextEncoder().encode(value),
    b = new TextEncoder().encode(env.DASHBOARD_BRIDGE_KEY);
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) mismatch |= a[i] ^ b[i];
  return mismatch === 0;
};
const bytes = (value) =>
  Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
const encode = (value) => {
  let result = "";
  for (let i = 0; i < value.length; i += 8192)
    result += String.fromCharCode(...value.subarray(i, i + 8192));
  return btoa(result);
};
const offline = () =>
  Response.json(
    { error: "บอทบนเครื่องยังไม่เชื่อมต่อ Gateway" },
    { status: 503, headers: { "cache-control": "no-store" } },
  );

/** A single authenticated outbound bot socket, multiplexing HTTP and streaming SSE. */
export class NaoBridge {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.pending = new Map();
  }
  async fetch(request) {
    if (!authorized(request, this.env))
      return new Response("Unauthorized", { status: 401 });
    if (request.headers.get("upgrade")?.toLowerCase() === "websocket") {
      const pair = new WebSocketPair();
      for (const previous of this.state.getWebSockets("bot"))
        previous.close(1012, "Replaced by a new connector");
      this.state.acceptWebSocket(pair[1], ["bot"]);
      return new Response(null, { status: 101, webSocket: pair[0] });
    }
    const socket = this.state.getWebSockets("bot")[0];
    if (!socket || this.pending.size >= 100) return offline();
    const url = new URL(request.url);
    if (!(
      url.pathname.startsWith("/api/") || url.pathname.startsWith("/auth/")
    ))
      return new Response("Not found", { status: 404 });
    if (Number(request.headers.get("content-length")) > 100000)
      return new Response("Too large", { status: 413 });
    const body = new Uint8Array(await request.arrayBuffer());
    if (body.length > 100000) return new Response("Too large", { status: 413 });
    const headers = [];
    for (const name of [
      "cookie",
      "origin",
      "x-csrf-token",
      "content-type",
      "accept",
      "user-agent",
      "x-forwarded-for",
    ]) {
      const value = request.headers.get(name);
      if (value) headers.push([name, value]);
    }
    const id = crypto.randomUUID();
    return new Promise((resolve) => {
      const entry = { resolve, controller: null, timer: null, socket };
      entry.timer = setTimeout(() => this.fail(id), 30000);
      this.pending.set(id, entry);
      try {
        socket.send(
          JSON.stringify({
            type: "request",
            id,
            method: request.method,
            path: url.pathname + url.search,
            headers,
            body: encode(body),
          }),
        );
      } catch {
        this.fail(id);
      }
    });
  }
  fail(id) {
    const entry = this.pending.get(id);
    if (!entry) return;
    clearTimeout(entry.timer);
    this.pending.delete(id);
    if (entry.controller) {
      try {
        entry.controller.error(new Error("Connector disconnected"));
      } catch {}
    } else entry.resolve(offline());
    try {
      this.state
        .getWebSockets("bot")[0]
        ?.send(JSON.stringify({ type: "cancel", id }));
    } catch {}
  }
  webSocketMessage(socket, data) {
    if (
      !this.state.getWebSockets("bot").includes(socket) ||
      typeof data !== "string" ||
      data.length > 256000
    )
      return;
    let message;
    try {
      message = JSON.parse(data);
    } catch {
      return;
    }
    const entry = this.pending.get(message.id);
    if (!entry) return;
    clearTimeout(entry.timer);
    entry.timer = setTimeout(() => this.fail(message.id), 30000);
    try {
      if (message.type === "headers" && !entry.controller) {
        if (
          !Number.isInteger(message.status) ||
          message.status < 200 ||
          message.status > 599 ||
          !Array.isArray(message.headers)
        )
          return this.fail(message.id);
        const headers = new Headers(message.headers);
        headers.delete("x-nao-bridge-key");
        headers.set("cache-control", "no-store");
        const stream = new ReadableStream(
          {
            start: (controller) => {
              entry.controller = controller;
            },
            cancel: () => this.fail(message.id),
          },
          { highWaterMark: 65536, size: (chunk) => chunk.byteLength },
        );
        entry.resolve(
          new Response(
            [204, 205, 304].includes(message.status) ? null : stream,
            { status: message.status, headers },
          ),
        );
      } else if (
        message.type === "chunk" &&
        entry.controller &&
        typeof message.body === "string"
      ) {
        if (entry.controller.desiredSize < -1000000)
          return this.fail(message.id);
        entry.controller.enqueue(bytes(message.body));
      } else if (message.type === "end") {
        clearTimeout(entry.timer);
        this.pending.delete(message.id);
        if (entry.controller) entry.controller.close();
        else entry.resolve(offline());
      } else if (message.type === "error") this.fail(message.id);
    } catch {
      this.fail(message.id);
    }
  }
  webSocketClose(socket) {
    for (const [id, entry] of this.pending)
      if (entry.socket === socket) this.fail(id);
    try {
      socket.close(1000, "Connector closed");
    } catch {}
  }
  webSocketError(socket) {
    this.webSocketClose(socket);
  }
}
