import type { DbPort } from "./db/port.js";

/** The name each person chose when they joined, by user id. */
export async function memberNames(db: DbPort): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  for (const { data_json } of await db.all<{ data_json: string }>("SELECT data_json FROM members")) {
    const m = JSON.parse(data_json) as { userId?: string; name?: string; displayName?: string };
    const name = m.name ?? m.displayName;
    if (m.userId && name) names.set(m.userId, name);
  }
  return names;
}
