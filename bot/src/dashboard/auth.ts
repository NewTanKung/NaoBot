import type { Client, Guild } from "discord.js";
import { z } from "zod";
import { config } from "../config.js";
import { isAdmin, isGuildAllowed } from "../discord/guards.js";
import { DashboardStore, type Session } from "./store.js";
import { SharedRead } from "./shared-read.js";

export class HttpError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message);
  }
}
export const snowflake = z.string().regex(/^\d{17,20}$/);
export class DashboardAuth {
  private statusGuilds = new SharedRead<string, Array<{ id: string; name: string; icon: string | null }>>(2000);
  guildsForStatus(session: Session) {
    // For status only. Mutation routes still use guild()/guilds() fresh.
    return this.statusGuilds.get(session.id, () => this.guilds(session));
  }
  private refreshing = new Map<string, Promise<void>>();
  constructor(
    readonly store: DashboardStore,
    readonly client: () => Client | undefined,
    readonly fetcher: typeof fetch = fetch,
  ) {}
  owner(session: Session) {
    return config.DASHBOARD_OWNER_IDS.split(",")
      .map((id) => id.trim())
      .includes(session.user.id);
  }
  async token(form: Record<string, string>) {
    const response = await this.fetcher(
      "https://discord.com/api/oauth2/token",
      {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        signal: AbortSignal.timeout(10_000),
        body: new URLSearchParams({
          client_id: config.DISCORD_CLIENT_ID,
          client_secret: config.DISCORD_CLIENT_SECRET,
          ...form,
        }),
      },
    );
    if (!response.ok)
      throw new HttpError(401, "Discord ไม่อนุญาตการเข้าสู่ระบบ กรุณาลองใหม่");
    const token = z
      .object({
        access_token: z.string().min(1),
        refresh_token: z.string().min(1),
        expires_in: z.number().positive(),
      })
      .parse(await response.json());
    return {
      access: token.access_token,
      refresh: token.refresh_token,
      expires: Date.now() + token.expires_in * 1000,
    };
  }
  async api(session: Session, path: string): Promise<any> {
    if (session.tokens.expires < Date.now() + 30_000) {
      let pending = this.refreshing.get(session.id);
      if (!pending) {
        pending = (async () => {
          session.tokens = await this.token({
            grant_type: "refresh_token",
            refresh_token: session.tokens.refresh,
          });
          if (!this.store.session(session.id))
            throw new HttpError(401, "Session หมดอายุแล้ว");
          this.store.save(session);
        })();
        this.refreshing.set(session.id, pending);
      }
      try {
        await pending;
        session.tokens = this.store.session(session.id)!.tokens;
      } catch {
        this.store.logout(session.id);
        throw new HttpError(401, "กรุณาเข้าสู่ระบบใหม่");
      } finally {
        this.refreshing.delete(session.id);
      }
    }
    const response = await this.fetcher(`https://discord.com/api/v10${path}`, {
      headers: { authorization: `Bearer ${session.tokens.access}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (response.status === 401) {
      this.store.logout(session.id);
      throw new HttpError(401, "กรุณาเข้าสู่ระบบใหม่");
    }
    if (!response.ok)
      throw new HttpError(503, "ติดต่อ Discord ไม่สำเร็จ กรุณาลองใหม่");
    return response.json();
  }
  async guild(session: Session, id: string): Promise<Guild> {
    snowflake.parse(id);
    const client = this.client();
    if (!client?.isReady())
      throw new HttpError(503, "บอทยังไม่เชื่อมต่อ Discord");
    const guild = client.guilds.cache.get(id);
    if (!guild || !isGuildAllowed(guild))
      throw new HttpError(403, "ไม่มีสิทธิ์ในเซิร์ฟเวอร์นี้");
    if (!this.owner(session)) {
      try {
        await guild.roles.fetch();
        const member = await guild.members.fetch({
          user: session.user.id,
          force: true,
        });
        if (!isAdmin(member)) throw new Error("denied");
      } catch {
        throw new HttpError(403, "ไม่มีสิทธิ์แอดมินในเซิร์ฟเวอร์นี้");
      }
    }
    return guild;
  }
  async guilds(session: Session): Promise<Array<{ id: string; name: string; icon: string | null }>> {
    const client = this.client();
    if (!client?.isReady()) return [];
    let memberIds: Set<string> | undefined;
    if (!this.owner(session)) {
      memberIds = new Set();
      let after = "0";
      for (let page = 0; page < 50; page++) {
        const rows = z
          .array(z.object({ id: snowflake }))
          .parse(
            await this.api(
              session,
              `/users/@me/guilds?limit=200&after=${after}`,
            ),
          );
        rows.forEach((row) => memberIds!.add(row.id));
        if (rows.length < 200) break;
        after = rows.at(-1)!.id;
      }
    }
    const result = [];
    for (const guild of client.guilds.cache.values()) {
      if (!isGuildAllowed(guild) || (memberIds && !memberIds.has(guild.id)))
        continue;
      try {
        await this.guild(session, guild.id);
        result.push({ id: guild.id, name: guild.name, icon: guild.icon ?? null });
      } catch (error) {
        if (!(error instanceof HttpError && error.statusCode === 403))
          throw error;
      }
    }
    return result;
  }
}
