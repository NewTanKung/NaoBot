import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";
import { db } from "../memory/db.js";

export interface DashboardUser {
  id: string;
  name: string;
  avatar: string | null;
}
export interface Session {
  id: string;
  user: DashboardUser;
  csrf: string;
  expires: number;
  tokens: { access: string; refresh: string; expires: number };
}
export const opaque = () => randomBytes(32).toString("base64url");
export const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");

export class DashboardStore {
  private key: Buffer;
  constructor(secret: string) {
    this.key = createHash("sha256").update(secret).digest();
    db.exec(`CREATE TABLE IF NOT EXISTS dashboard_sessions(id TEXT PRIMARY KEY,payload TEXT NOT NULL,expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS dashboard_oauth_states(id TEXT PRIMARY KEY,binding TEXT NOT NULL,payload TEXT NOT NULL,expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS dashboard_audit(id INTEGER PRIMARY KEY,actor TEXT NOT NULL,guild_id TEXT,action TEXT NOT NULL,created_at INTEGER NOT NULL);`);
    this.cleanup();
  }
  private encrypt(value: unknown): string {
    const iv = randomBytes(12),
      cipher = createCipheriv("aes-256-gcm", this.key, iv);
    const data = Buffer.concat([
      cipher.update(JSON.stringify(value), "utf8"),
      cipher.final(),
    ]);
    return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64url");
  }
  private decrypt<T>(value: string): T {
    const data = Buffer.from(value, "base64url");
    const cipher = createDecipheriv(
      "aes-256-gcm",
      this.key,
      data.subarray(0, 12),
    );
    cipher.setAuthTag(data.subarray(12, 28));
    return JSON.parse(
      Buffer.concat([
        cipher.update(data.subarray(28)),
        cipher.final(),
      ]).toString("utf8"),
    );
  }
  createState(binding: string) {
    this.cleanup();
    const state = opaque(),
      verifier = opaque();
    db.prepare("INSERT INTO dashboard_oauth_states VALUES(?,?,?,?)").run(
      hash(state),
      hash(binding),
      this.encrypt({ verifier }),
      Date.now() + 600_000,
    );
    return { state, verifier };
  }
  consumeState(
    state: string,
    binding: string,
  ): { verifier: string } | undefined {
    // Delete atomically even on a binding mismatch; a state is always single-use.
    const row = db
      .prepare("DELETE FROM dashboard_oauth_states WHERE id=? RETURNING *")
      .get(hash(state)) as any;
    if (!row || row.expires <= Date.now() || row.binding !== hash(binding))
      return;
    return this.decrypt(row.payload);
  }
  createSession(user: DashboardUser, tokens: Session["tokens"]): Session {
    const session = {
      id: opaque(),
      user,
      tokens,
      csrf: opaque(),
      expires: Date.now() + 8 * 3600_000,
    };
    this.save(session);
    return session;
  }
  save(session: Session) {
    db.prepare(
      "INSERT INTO dashboard_sessions VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload,expires=excluded.expires",
    ).run(
      hash(session.id),
      this.encrypt({
        user: session.user,
        tokens: session.tokens,
        csrf: session.csrf,
      }),
      session.expires,
    );
  }
  session(id?: string): Session | undefined {
    if (!id) return;
    const row = db
      .prepare("SELECT * FROM dashboard_sessions WHERE id=? AND expires>?")
      .get(hash(id), Date.now()) as any;
    if (!row) return;
    try {
      return {
        id,
        expires: row.expires,
        ...this.decrypt<Omit<Session, "id" | "expires">>(row.payload),
      };
    } catch {
      this.logout(id);
    }
  }
  logout(id: string) {
    db.prepare("DELETE FROM dashboard_sessions WHERE id=?").run(hash(id));
  }
  audit(actor: string, action: string, guildId?: string) {
    db.prepare(
      "INSERT INTO dashboard_audit(actor,guild_id,action,created_at) VALUES(?,?,?,?)",
    ).run(actor, guildId ?? null, action, Date.now());
  }
  audits(guildIds: string[], owner: boolean, userId: string) {
    const rows = db
      .prepare(
        "SELECT id,actor,guild_id AS guildId,action,created_at AS createdAt FROM dashboard_audit ORDER BY id DESC LIMIT 1000",
      )
      .all() as any[];
    return rows
      .filter((row) =>
        !row.guildId && /^(memory\.|preferences\.)/.test(row.action)
          ? row.actor === userId
          : owner || guildIds.includes(row.guildId),
      )
      .slice(0, 100);
  }
  cleanup() {
    db.prepare("DELETE FROM dashboard_sessions WHERE expires<=?").run(
      Date.now(),
    );
    db.prepare("DELETE FROM dashboard_oauth_states WHERE expires<=?").run(
      Date.now(),
    );
    db.prepare("DELETE FROM dashboard_audit WHERE created_at<?").run(
      Date.now() - 30 * 86400_000,
    );
  }
}
