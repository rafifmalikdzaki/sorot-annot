import type { Context } from "hono";
import type { Actor, PolicyAction, Project } from "@sorot/core";
import type { UserRecord } from "../auth/service.js";
import type { AsyncTxQuery, DbPort } from "../db/port.js";

export class ApiError extends Error {
  readonly status: 400 | 403 | 404 | 409;
  constructor(status: 400 | 403 | 404 | 409, code: string) {
    super(code);
    this.status = status;
  }
}

export type Row = { data_json: string };
export const parse = <T>(row: Row): T => JSON.parse(row.data_json) as T;

/** A signed-in person inside one verification project. */
export interface Entered {
  projectId: string;
  project: Project;
  minReviewers: number;
  actor: Actor;
  user: UserRecord;
}

/** What the route files share. */
export interface VerifyApi {
  db: DbPort;
  route: (method: "get" | "post", path: string, action: PolicyAction, run: (c: Context, ctx: Entered) => Promise<Response>) => void;
  audit: (q: AsyncTxQuery, ctx: Entered, action: string, itemId: string | null) => Generator<Promise<unknown>, void, unknown>;
  canManage: (ctx: Entered) => boolean;
  /** Rows this person was given and has not answered yet. */
  stillBlind: (ctx: Entered, itemIds: string[]) => Promise<Set<string>>;
}
