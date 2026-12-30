import type { DbPort } from "./db/port.js";

/** The name each person chose when they joined, by user id. Without one, the part of their email before the @. */
export async function memberNames(db: DbPort): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  for (const u of await db.all<{ id: string; username: string | null }>("SELECT id, username FROM users")) {
    if (u.username) names.set(u.id, u.username.split("@")[0]!);
  }
  for (const { data_json } of await db.all<{ data_json: string }>("SELECT data_json FROM members")) {
    const m = JSON.parse(data_json) as { userId?: string; name?: string; displayName?: string };
    const name = m.name ?? m.displayName;
    if (m.userId && name) names.set(m.userId, name);
  }
  return names;
}
