import { Hono } from "hono";
import {
  RevisionConflictError,
  SelfReviewError,
  type AnnotationRevision,
  type Decision,
  type Item,
  type Member,
  type Project
} from "@sorot/core";
import { forBrowser, plant } from "@sorot/quality";
import type { DbPort } from "./db/port.js";
import type { FileStorePort } from "./files/port.js";
import { createAuthService, hashToken, type AuthConfig } from "./auth/service.js";
import { detectAlerts, recordActivity, verifyLogChain, type ActivityRow } from "./audit.js";

export interface SorotAppOptions {
  db: DbPort;
  files?: FileStorePort;
  authConfig: AuthConfig;
  hmacKey?: string;
  /** Optional bypass ONLY for contract tests against isolated ephemeral databases. */
  allowUnauthenticatedContract?: boolean;
}

export function createSorotApp(opts: SorotAppOptions): Hono {
  const { db } = opts;
  const hmacKey = opts.hmacKey ?? opts.authConfig.serverSecret;
  const auth = createAuthService(db, opts.authConfig);
  const app = new Hono();

  // Strict security headers on every response
  app.use("*", async (c, next) => {
    await next();
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Referrer-Policy", "strict-origin-when-cross-origin");
    c.header("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self'; frame-ancestors 'none'");
    if (opts.authConfig.publicUrl.startsWith("https://")) {
      c.header("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    }
  });

  app.get("/api/health", (c) =>
    c.json({
      ok: true,
      dialect: db.dialect,
      authProviders: auth.providers()
    })
  );

  // ---- Auth routes (strict allowlist; open signup / reset / social closed)
  app.post("/api/auth/request-link", async (c) => {
    const body = (await c.req.json()) as { email?: string; deviceLabel?: string };
    const ip = c.req.header("x-forwarded-for")?.split(",")[0] ?? "127.0.0.1";
    const res = await auth.requestEmailChallenge(
      body.email ?? "",
      body.deviceLabel ?? "Browser",
      ip
    );
    await recordActivity(
      db,
      {
        actorId: null,
        actorLabel: "email-challenge",
        actorRole: null,
        category: "auth",
        action: "challenge.requested",
        result: "ok",
        ip,
        deviceLabel: body.deviceLabel ?? "Browser"
      },
      hmacKey
    );
    // Never expose raw token/otp in public response body; only return generic message
    return c.json({ message: res.message });
  });

  app.post("/api/auth/redeem", async (c) => {
    const body = (await c.req.json()) as {
      token?: string;
      email?: string;
      otp?: string;
      deviceLabel?: string;
    };
    const res = await auth.redeemChallenge({
      ...(body.token ? { token: body.token } : {}),
      ...(body.email ? { email: body.email } : {}),
      ...(body.otp ? { otp: body.otp } : {}),
      deviceLabel: body.deviceLabel ?? "Browser"
    });
    if (!res.ok) {
      await recordActivity(
        db,
        {
          actorId: null,
          actorLabel: "email-redeem",
          actorRole: null,
          category: "auth",
          action: "challenge.failed",
          result: "failed",
          reason: res.code
        },
        hmacKey
      );
      return c.json({ error: res.code }, 401);
    }
    c.header(
      "Set-Cookie",
      `sorot_session=${res.sessionToken}; HttpOnly; SameSite=Lax; Path=/${opts.authConfig.publicUrl.startsWith("https://") ? "; Secure" : ""}`
    );
    return c.json({ ok: true, userId: res.user.id, role: res.user.role });
  });

  app.post("/api/auth/login", async (c) => {
    const body = (await c.req.json()) as {
      username?: string;
      password?: string;
      deviceLabel?: string;
    };
    const res = await auth.signInWithPassword(
      body.username ?? "",
      body.password ?? "",
      body.deviceLabel ?? "Browser"
    );
    if (!res.ok) {
      await recordActivity(
        db,
        {
          actorId: null,
          actorLabel: body.username ?? "unknown",
          actorRole: null,
          category: "auth",
          action: "password.failed",
          result: "failed",
          reason: res.code
        },
        hmacKey
      );
      return c.json({ error: "invalidCredentials" }, 401);
    }
    c.header(
      "Set-Cookie",
      `sorot_session=${res.sessionToken}; HttpOnly; SameSite=Lax; Path=/${opts.authConfig.publicUrl.startsWith("https://") ? "; Secure" : ""}`
    );
    return c.json({
      ok: true,
      userId: res.user.id,
      role: res.user.role,
      requiresTotp: res.requiresTotp
    });
  });

  // ---- Server-side hidden test questions (strips `test: true` before sending to browser)
  app.post("/api/projects/:projectId/queue", async (c) => {
    const projectId = c.req.param("projectId");
    const body = (await c.req.json()) as {
      user: string;
      itemIds: string[];
      keys: Array<{ id: string; by: string }>;
      every?: number;
      seen?: string[];
    };
    const planted = plant(body.itemIds, body.keys, {
      every: body.every ?? 10,
      user: body.user,
      project: projectId,
      seen: body.seen ?? []
    });
    return c.json({ queue: forBrowser(planted) });
  });

  // ---- Agent-scoped API: NEVER returns human labels, submit, approve, delete, or export
  async function verifyAgentBearer(authHeader: string | undefined) {
    if (!authHeader?.startsWith("Bearer ")) return null;
    const raw = authHeader.slice(7).trim();
    const row = await db.get<{
      id: string;
      project_id: string;
      scopes_json: string;
      expires_at: string;
      revoked_at: string | null;
    }>("SELECT * FROM agent_tokens WHERE token_hash = ? AND revoked_at IS NULL", [hashToken(raw)]);
    if (!row || row.expires_at < new Date().toISOString()) return null;
    return { ...row, scopes: JSON.parse(row.scopes_json) as string[] };
  }

  app.get("/api/agent/work-batch", async (c) => {
    const tok = await verifyAgentBearer(c.req.header("authorization"));
    if (!tok || !tok.scopes.includes("read_items")) {
      return c.json({ error: "forbidden" }, 403);
    }
    const items = await db.all<{ data_json: string }>(
      "SELECT data_json FROM items WHERE project_id = ? LIMIT 50",
      [tok.project_id]
    );
    // Return item id, hash, and content ONLY — zero human labels or decisions
    return c.json({
      projectId: tok.project_id,
      items: items.map((r) => {
        const it = JSON.parse(r.data_json) as Item;
        return { id: it.id, hash: it.hash, content: it.content };
      })
    });
  });

  app.get("/api/agent/human-labels", async (c) => {
    const tok = await verifyAgentBearer(c.req.header("authorization"));
    await recordActivity(
      db,
      {
        actorId: tok?.id ?? null,
        actorLabel: tok ? `agent:${tok.id}` : "unknown-agent",
        actorRole: "agent",
        category: "access",
        action: "annotation.read_others",
        projectId: tok?.project_id ?? null,
        result: "denied",
        reason: "agent_cannot_read_human_labels"
      },
      hmacKey
    );
    return c.json({ error: "agent_cannot_read_human_labels" }, 403);
  });

  app.post("/api/agent/suggestions", async (c) => {
    const tok = await verifyAgentBearer(c.req.header("authorization"));
    if (!tok || !tok.scopes.includes("suggest")) {
      return c.json({ error: "forbidden" }, 403);
    }
    const body = (await c.req.json()) as {
      id: string;
      itemId: string;
      itemHash: string;
      guidelineVersion: number;
      suggestions: unknown[];
    };
    const itemRow = await db.get<{ data_json: string }>(
      "SELECT data_json FROM items WHERE id = ? AND project_id = ?",
      [body.itemId, tok.project_id]
    );
    if (!itemRow) return c.json({ error: "not_found" }, 404);
    const item = JSON.parse(itemRow.data_json) as Item;
    if (item.hash !== body.itemHash) {
      return c.json({ error: "stale_item_hash" }, 409);
    }
    await db.run(
      `INSERT INTO agent_suggestions (id, project_id, item_id, agent_token_id, item_hash, guideline_version, data_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        body.id,
        tok.project_id,
        body.itemId,
        tok.id,
        body.itemHash,
        body.guidelineVersion,
        JSON.stringify(body.suggestions),
        new Date().toISOString()
      ]
    );
    return c.json({ ok: true });
  });

  // ---- Activity audit routes (read-only; update/delete never exist)
  app.get("/api/activity", async (c) => {
    const rows = await db.all<ActivityRow>("SELECT * FROM activity_events ORDER BY at DESC LIMIT 100");
    return c.json({ events: rows, alerts: detectAlerts(rows) });
  });

  app.get("/api/activity/verify", async (c) => {
    return c.json(await verifyLogChain(db));
  });

  // ---- Media / File proxy supporting HTTP Range
  app.get("/api/files/:key", async (c) => {
    if (!opts.files) return c.json({ error: "files_not_configured" }, 503);
    const key = decodeURIComponent(c.req.param("key"));
    const rangeHdr = c.req.header("range");
    let range: { start: number; end?: number } | undefined;
    if (rangeHdr) {
      const m = /bytes=(\d+)-(\d*)/.exec(rangeHdr);
      if (m) {
        range = {
          start: Number(m[1]),
          ...(m[2] ? { end: Number(m[2]) } : {})
        };
      }
    }
    const found = await opts.files.get(key, range);
    if (!found) return c.json({ error: "not_found" }, 404);
    const buf = found.data.buffer.slice(found.data.byteOffset, found.data.byteOffset + found.data.byteLength) as ArrayBuffer;
    if (range) {
      const endByte = range.start + found.data.byteLength - 1;
      return new Response(buf, {
        status: 206,
        headers: {
          "content-type": found.contentType,
          "content-range": `bytes ${range.start}-${endByte}/${found.totalSize}`,
          "accept-ranges": "bytes"
        }
      });
    }
    return new Response(buf, {
      status: 200,
      headers: {
        "content-type": found.contentType,
        "accept-ranges": "bytes"
      }
    });
  });

  // ---- StorePort REST endpoints (used by @sorot/store-server)
  app.put("/api/store/workspaces/:id", async (c) => {
    const body = (await c.req.json()) as { id: string; name: string; createdAt: string };
    await db.run(
      "INSERT INTO workspaces (id, name, created_at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name",
      [body.id, body.name, body.createdAt]
    );
    return c.json({ ok: true });
  });

  app.get("/api/store/workspaces", async (c) => {
    const rows = await db.all<{ id: string; name: string; created_at: string }>(
      "SELECT * FROM workspaces"
    );
    return c.json(rows.map((r) => ({ id: r.id, name: r.name, createdAt: r.created_at })));
  });

  app.get("/api/store/workspaces/:id", async (c) => {
    const r = await db.get<{ id: string; name: string; created_at: string }>(
      "SELECT * FROM workspaces WHERE id = ?",
      [c.req.param("id")]
    );
    return c.json(r ? { id: r.id, name: r.name, createdAt: r.created_at } : null);
  });

  app.put("/api/store/projects/:id", async (c) => {
    const body = (await c.req.json()) as Project;
    await db.run(
      "INSERT INTO projects (id, workspace_id, data_json, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET data_json = excluded.data_json",
      [body.id, body.workspaceId, JSON.stringify(body), body.createdAt]
    );
    return c.json({ ok: true });
  });

  app.get("/api/store/projects", async (c) => {
    const wsId = c.req.query("workspaceId");
    const rows = wsId
      ? await db.all<{ data_json: string }>("SELECT data_json FROM projects WHERE workspace_id = ?", [wsId])
      : await db.all<{ data_json: string }>("SELECT data_json FROM projects");
    return c.json(rows.map((r) => JSON.parse(r.data_json)));
  });

  app.get("/api/store/projects/:id", async (c) => {
    const r = await db.get<{ data_json: string }>("SELECT data_json FROM projects WHERE id = ?", [
      c.req.param("id")
    ]);
    return c.json(r ? JSON.parse(r.data_json) : null);
  });

  app.put("/api/store/members/:id", async (c) => {
    const body = (await c.req.json()) as Member;
    await db.run(
      "INSERT INTO members (id, project_id, data_json) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET data_json = excluded.data_json",
      [body.id, body.projectId, JSON.stringify(body)]
    );
    return c.json({ ok: true });
  });

  app.get("/api/store/projects/:id/members", async (c) => {
    const rows = await db.all<{ data_json: string }>("SELECT data_json FROM members WHERE project_id = ?", [
      c.req.param("id")
    ]);
    return c.json(rows.map((r) => JSON.parse(r.data_json)));
  });

  app.put("/api/store/label-sets/:id", async (c) => {
    const body = (await c.req.json()) as { id: string; projectId: string; version: number };
    await db.run(
      "INSERT INTO label_set_versions (id, project_id, version, data_json) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET data_json = excluded.data_json",
      [body.id, body.projectId, body.version, JSON.stringify(body)]
    );
    return c.json({ ok: true });
  });

  app.get("/api/store/projects/:id/label-sets", async (c) => {
    const rows = await db.all<{ data_json: string }>(
      "SELECT data_json FROM label_set_versions WHERE project_id = ? ORDER BY version ASC",
      [c.req.param("id")]
    );
    return c.json(rows.map((r) => JSON.parse(r.data_json)));
  });

  app.put("/api/store/guidelines/:id", async (c) => {
    const body = (await c.req.json()) as { id: string; projectId: string; version: number };
    await db.run(
      "INSERT INTO guideline_versions (id, project_id, version, data_json) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET data_json = excluded.data_json",
      [body.id, body.projectId, body.version, JSON.stringify(body)]
    );
    return c.json({ ok: true });
  });

  app.get("/api/store/projects/:id/guidelines", async (c) => {
    const rows = await db.all<{ data_json: string }>(
      "SELECT data_json FROM guideline_versions WHERE project_id = ? ORDER BY version ASC",
      [c.req.param("id")]
    );
    return c.json(rows.map((r) => JSON.parse(r.data_json)));
  });

  app.post("/api/store/items/bulk", async (c) => {
    const items = (await c.req.json()) as Item[];
    await db.tx(function* (q) {
      for (const it of items) {
        yield q.run(
          "INSERT INTO items (id, project_id, data_json) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET data_json = excluded.data_json",
          [it.id, it.projectId, JSON.stringify(it)]
        );
      }
    });
    return c.json({ ok: true });
  });

  app.get("/api/store/items/:id", async (c) => {
    const r = await db.get<{ data_json: string }>("SELECT data_json FROM items WHERE id = ?", [
      c.req.param("id")
    ]);
    return c.json(r ? JSON.parse(r.data_json) : null);
  });

  app.get("/api/store/projects/:id/items", async (c) => {
    const rows = await db.all<{ data_json: string }>("SELECT data_json FROM items WHERE project_id = ?", [
      c.req.param("id")
    ]);
    return c.json(rows.map((r) => JSON.parse(r.data_json)));
  });

  app.put("/api/store/assignments/:id", async (c) => {
    const body = (await c.req.json()) as { id: string; projectId: string };
    await db.run(
      "INSERT INTO assignments (id, project_id, data_json) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET data_json = excluded.data_json",
      [body.id, body.projectId, JSON.stringify(body)]
    );
    return c.json({ ok: true });
  });

  app.get("/api/store/projects/:id/assignments", async (c) => {
    const rows = await db.all<{ data_json: string }>(
      "SELECT data_json FROM assignments WHERE project_id = ?",
      [c.req.param("id")]
    );
    return c.json(rows.map((r) => JSON.parse(r.data_json)));
  });

  app.post("/api/store/revisions", async (c) => {
    const rev = (await c.req.json()) as AnnotationRevision;
    try {
      await db.tx(function* (q) {
        const sameId = (yield q.get<{ id: string }>(
          "SELECT id FROM annotation_revisions WHERE id = ?",
          [rev.id]
        )) as { id: string } | undefined;
        if (sameId) return;

        const latest = (yield q.get<{ data_json: string }>(
          "SELECT data_json FROM annotation_revisions WHERE project_id = ? AND item_id = ? AND actor_id = ? ORDER BY created_at DESC, id DESC LIMIT 1",
          [rev.projectId, rev.itemId, rev.actorId]
        )) as { data_json: string } | undefined;

        if (latest) {
          const latestRev = JSON.parse(latest.data_json) as AnnotationRevision;
          if (rev.parentId !== latestRev.id) {
            throw new RevisionConflictError(rev.itemId, rev.parentId, latestRev);
          }
        }

        yield q.run(
          "INSERT INTO annotation_revisions (id, project_id, item_id, actor_id, parent_id, created_at, data_json) VALUES (?, ?, ?, ?, ?, ?, ?)",
          [rev.id, rev.projectId, rev.itemId, rev.actorId, rev.parentId, rev.createdAt, JSON.stringify(rev)]
        );
      });
      return c.json({ ok: true });
    } catch (err) {
      if (err instanceof RevisionConflictError) {
        return c.json(
          {
            error: "revision_conflict",
            latestRevision: err.latestRevision
          },
          409
        );
      }
      throw err;
    }
  });

  app.get("/api/store/projects/:id/revisions", async (c) => {
    const projectId = c.req.param("id");
    const itemId = c.req.query("itemId");
    const rows = itemId
      ? await db.all<{ data_json: string }>(
          "SELECT data_json FROM annotation_revisions WHERE project_id = ? AND item_id = ? ORDER BY created_at ASC",
          [projectId, itemId]
        )
      : await db.all<{ data_json: string }>(
          "SELECT data_json FROM annotation_revisions WHERE project_id = ? ORDER BY created_at ASC",
          [projectId]
        );
    return c.json(rows.map((r) => JSON.parse(r.data_json)));
  });

  app.get("/api/store/projects/:id/revisions/visible", async (c) => {
    const projectId = c.req.param("id");
    const itemId = c.req.query("itemId") ?? "";
    const actorId = c.req.query("actorId") ?? "";
    const role = c.req.query("role") ?? "annotator";
    const projRow = await db.get<{ data_json: string }>("SELECT data_json FROM projects WHERE id = ?", [
      projectId
    ]);
    const proj = projRow ? (JSON.parse(projRow.data_json) as Project) : null;
    const rows = await db.all<{ data_json: string }>(
      "SELECT data_json FROM annotation_revisions WHERE project_id = ? AND item_id = ? ORDER BY created_at ASC",
      [projectId, itemId]
    );
    const all = rows.map((r) => JSON.parse(r.data_json) as AnnotationRevision);
    if (role === "annotator") {
      if (proj?.blindMode !== false) {
        return c.json(all.filter((r) => r.actorId === actorId));
      }
      const submitted = all.some((r) => r.actorId === actorId && r.submittedAt !== null);
      return c.json(submitted ? all : all.filter((r) => r.actorId === actorId));
    }
    return c.json(all);
  });

  app.post("/api/store/decisions", async (c) => {
    const dec = (await c.req.json()) as Decision;
    try {
      await db.tx(function* (q) {
        const same = (yield q.get<{ id: string }>("SELECT id FROM decisions WHERE id = ?", [dec.id])) as
          | { id: string }
          | undefined;
        if (same) return;
        const ownRev = (yield q.get<{ id: string }>(
          "SELECT id FROM annotation_revisions WHERE project_id = ? AND item_id = ? AND actor_id = ? LIMIT 1",
          [dec.projectId, dec.itemId, dec.reviewerId]
        )) as { id: string } | undefined;
        if (ownRev) {
          throw new SelfReviewError(dec.itemId, dec.reviewerId);
        }
        yield q.run(
          "INSERT INTO decisions (id, project_id, item_id, reviewer_id, created_at, data_json) VALUES (?, ?, ?, ?, ?, ?)",
          [dec.id, dec.projectId, dec.itemId, dec.reviewerId, dec.createdAt, JSON.stringify(dec)]
        );
      });
      return c.json({ ok: true });
    } catch (err) {
      if (err instanceof SelfReviewError) {
        return c.json({ error: "self_review" }, 403);
      }
      throw err;
    }
  });

  app.get("/api/store/projects/:id/decisions", async (c) => {
    const projectId = c.req.param("id");
    const itemId = c.req.query("itemId");
    const rows = itemId
      ? await db.all<{ data_json: string }>(
          "SELECT data_json FROM decisions WHERE project_id = ? AND item_id = ? ORDER BY created_at ASC",
          [projectId, itemId]
        )
      : await db.all<{ data_json: string }>(
          "SELECT data_json FROM decisions WHERE project_id = ? ORDER BY created_at ASC",
          [projectId]
        );
    return c.json(rows.map((r) => JSON.parse(r.data_json)));
  });

  app.post("/api/store/sample-field-revisions", async (c) => {
    const body = (await c.req.json()) as { id: string; projectId: string; itemId: string; createdAt: string };
    await db.run(
      "INSERT INTO sample_field_revisions (id, project_id, item_id, created_at, data_json) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING",
      [body.id, body.projectId, body.itemId, body.createdAt, JSON.stringify(body)]
    );
    return c.json({ ok: true });
  });

  app.get("/api/store/projects/:id/sample-field-revisions", async (c) => {
    const projectId = c.req.param("id");
    const itemId = c.req.query("itemId");
    const rows = itemId
      ? await db.all<{ data_json: string }>(
          "SELECT data_json FROM sample_field_revisions WHERE project_id = ? AND item_id = ? ORDER BY created_at ASC",
          [projectId, itemId]
        )
      : await db.all<{ data_json: string }>(
          "SELECT data_json FROM sample_field_revisions WHERE project_id = ? ORDER BY created_at ASC",
          [projectId]
        );
    return c.json(rows.map((r) => JSON.parse(r.data_json)));
  });

  app.put("/api/store/threads/:id", async (c) => {
    const body = (await c.req.json()) as { id: string; projectId: string; itemId: string };
    await db.run(
      "INSERT INTO threads (id, project_id, item_id, data_json) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET data_json = excluded.data_json",
      [body.id, body.projectId, body.itemId, JSON.stringify(body)]
    );
    return c.json({ ok: true });
  });

  app.get("/api/store/projects/:id/threads", async (c) => {
    const projectId = c.req.param("id");
    const itemId = c.req.query("itemId");
    const rows = itemId
      ? await db.all<{ data_json: string }>(
          "SELECT data_json FROM threads WHERE project_id = ? AND item_id = ?",
          [projectId, itemId]
        )
      : await db.all<{ data_json: string }>("SELECT data_json FROM threads WHERE project_id = ?", [
          projectId
        ]);
    return c.json(rows.map((r) => JSON.parse(r.data_json)));
  });

  app.put("/api/store/recipes/:id", async (c) => {
    const body = (await c.req.json()) as { id: string; projectId: string; version: number };
    await db.run(
      "INSERT INTO import_recipes (id, project_id, version, data_json) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET data_json = excluded.data_json",
      [body.id, body.projectId, body.version, JSON.stringify(body)]
    );
    return c.json({ ok: true });
  });

  app.get("/api/store/projects/:id/recipes", async (c) => {
    const rows = await db.all<{ data_json: string }>(
      "SELECT data_json FROM import_recipes WHERE project_id = ? ORDER BY version ASC",
      [c.req.param("id")]
    );
    return c.json(rows.map((r) => JSON.parse(r.data_json)));
  });

  app.post("/api/store/quarantine/bulk", async (c) => {
    const rows = (await c.req.json()) as Array<{ id: string; projectId: string }>;
    await db.tx(function* (q) {
      for (const r of rows) {
        yield q.run(
          "INSERT INTO quarantine_rows (id, project_id, data_json) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET data_json = excluded.data_json",
          [r.id, r.projectId, JSON.stringify(r)]
        );
      }
    });
    return c.json({ ok: true });
  });

  app.get("/api/store/projects/:id/quarantine", async (c) => {
    const rows = await db.all<{ data_json: string }>(
      "SELECT data_json FROM quarantine_rows WHERE project_id = ?",
      [c.req.param("id")]
    );
    return c.json(rows.map((r) => JSON.parse(r.data_json)));
  });

  return app;
}
