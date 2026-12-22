import { describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import { mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { INIT_SCHEMA_SQL } from "../src/memory/schema.js";
import { migrateMemory } from "../src/memory/migration.js";
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");

describe("Additive memory migration and restart", () => {
  it("preserves unscoped facts without activating them and retains scoped records after reopening", () => {
    const tempRoot = path.resolve(tmpdir());
    const directory = mkdtempSync(path.join(tempRoot, "naobot-memory-"));
    const filename = path.join(directory, "test.db");
    let database = new DatabaseSync(filename);
    try {
      database.exec(INIT_SCHEMA_SQL);
      database.prepare("INSERT INTO user_facts(user_id,fact,created_at,updated_at) VALUES('legacy-owner','legacy fact',1,1)").run();
      migrateMemory(database);
      expect(database.prepare("SELECT COUNT(*) AS n FROM user_facts").get()!.n).toBe(1);
      expect(database.prepare("SELECT COUNT(*) AS n FROM memory_entries").get()!.n).toBe(0);
      database.prepare("INSERT INTO memory_profiles(scope,user_id,display_name,auto_enabled,generation,updated_at) VALUES('guild:g','u','Name',0,3,1)").run();
      database.prepare("INSERT INTO turn_preferences(scope,user_id,think_enabled,updated_at) VALUES('guild:g','u',1,1)").run();
      database.prepare("INSERT INTO memory_entries(scope,user_id,category,memory_key,value,source_id,source_text,model,created_at,updated_at) VALUES('guild:g','u','profile','preferred_name','Boss','source:1','เรียกผมว่า Boss','model',1,1)").run();
      database.close(); database = new DatabaseSync(filename);
      migrateMemory(database);
      expect(database.prepare("SELECT value FROM memory_entries").get()!.value).toBe("Boss");
      expect(database.prepare("SELECT auto_enabled,generation FROM memory_profiles").get()).toMatchObject({ auto_enabled: 0, generation: 3 });
      expect(database.prepare("SELECT think_enabled FROM turn_preferences WHERE scope='guild:g' AND user_id='u'").get()!.think_enabled).toBe(1);
      expect(database.prepare("SELECT fact FROM user_facts").get()!.fact).toBe("legacy fact");
      expect(database.prepare("PRAGMA table_info(messages)").all().some((c) => c.name === "reply_to_user_id")).toBe(true);
    } finally {
      database.close();
      if (!path.resolve(directory).startsWith(tempRoot + path.sep)) throw new Error("Unexpected temporary directory");
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
