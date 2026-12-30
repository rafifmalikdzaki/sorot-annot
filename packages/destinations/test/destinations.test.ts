import { describe, expect, it, vi } from "vitest";
import { buildOAuthCimd, createHuggingFaceDestination } from "../src/index.js";

describe("@sorot/destinations", () => {
  it("generates OAuth CIMD metadata with contribute-repos scope only and enforces private-by-default rules", async () => {
    const cimd = buildOAuthCimd("https://sorot.edu");
    expect(cimd.scope).toBe("contribute-repos");
    expect(cimd.token_endpoint_auth_method).toBe("none");

    const hf = createHuggingFaceDestination();
    const badPublic = await hf.check({
      projectId: "p1",
      projectVersion: 1,
      ref: "org/ds",
      private: false,
      includesRealNames: true,
      files: []
    });
    expect(badPublic.ok).toBe(false);
    expect(badPublic.errors).toHaveLength(2);
    expect(badPublic.warnings.some((w) => w.includes("history"))).toBe(true);
  });

  it("resumes mid-upload interruption without re-uploading completed files", async () => {
    const uploaded: string[] = [];
    let failOnce = true;

    const mockFetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("/repos/create")) {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      if (url.includes("/upload/")) {
        const name = decodeURIComponent(url.split("/upload/")[1]!);
        if (name === "b.parquet" && failOnce) {
          failOnce = false;
          return new Response("dropped", { status: 503 });
        }
        uploaded.push(name);
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return new Response(JSON.stringify({ commit: "abc123" }), { status: 200 });
    });

    const hf = createHuggingFaceDestination({ fetchImpl: mockFetch as typeof fetch });
    await hf.connect("hf_mem_token");

    const plan = {
      projectId: "p1",
      projectVersion: 1,
      ref: "lab/ds",
      private: true,
      includesRealNames: false,
      files: [
        { path: "a.parquet", content: "111", contentType: "application/octet-stream" },
        { path: "b.parquet", content: "222", contentType: "application/octet-stream" }
      ]
    };

    const partial = await hf.send(plan);
    expect(partial.status).toBe("failed");
    expect(partial.uploadedPaths).toEqual(["a.parquet"]);

    const completed = await hf.resume(partial, plan);
    expect(completed.status).toBe("completed");
    expect(completed.commit).toBe("abc123");
    // "a.parquet" must NOT be uploaded twice!
    expect(uploaded).toEqual(["a.parquet", "b.parquet"]);
  });
});
