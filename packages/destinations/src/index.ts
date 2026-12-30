export interface DeliveryFile {
  path: string;
  content: string | Uint8Array;
  contentType: string;
}

export interface DeliveryPlan {
  projectId: string;
  projectVersion: number;
  ref: string;
  private: boolean;
  license?: string | null;
  confirmPublic?: boolean;
  includesRealNames: boolean;
  files: DeliveryFile[];
}

export interface DeliveryState {
  destination: string;
  ref: string;
  uploadedPaths: string[];
  commit: string | null;
  sessionUri?: string;
  status: "pending" | "uploading" | "completed" | "failed";
}

export interface DestinationCheck {
  ok: boolean;
  warnings: string[];
  errors: string[];
  totalBytes: number;
}

export interface Destination {
  readonly kind: "huggingface" | "google_drive" | "s3" | "r2" | "server_folder" | "zenodo";
  connect(tokenInMemory?: string): Promise<void>;
  check(plan: DeliveryPlan): Promise<DestinationCheck>;
  send(plan: DeliveryPlan, onProgress?: (done: number, total: number) => void): Promise<DeliveryState>;
  resume(delivery: DeliveryState, plan: DeliveryPlan, onProgress?: (done: number, total: number) => void): Promise<DeliveryState>;
}

/** Generates build-time JSON for `/.well-known/oauth-cimd`. */
export function buildOAuthCimd(siteUrl: string) {
  const base = siteUrl.replace(/\/$/, "");
  return {
    client_id: `${base}/.well-known/oauth-cimd`,
    client_name: "Sorot",
    client_uri: base,
    redirect_uris: [`${base}/oauth/callback`],
    grant_types: ["authorization_code"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
    scope: "contribute-repos"
  };
}

export function createHuggingFaceDestination(options: {
  fetchImpl?: typeof fetch;
  apiBase?: string;
} = {}): Destination {
  const f = options.fetchImpl ?? fetch;
  const apiBase = (options.apiBase ?? "https://huggingface.co").replace(/\/$/, "");
  // Token kept strictly in memory — never written to localStorage, logs, or URLs
  let token: string | null = null;

  async function uploadRemaining(
    plan: DeliveryPlan,
    alreadyUploaded: Set<string>,
    onProgress?: (done: number, total: number) => void
  ): Promise<DeliveryState> {
    if (!token) throw new Error("Not connected to Hugging Face");
    const uploaded = [...alreadyUploaded];

    // Ensure repo exists (private by default)
    await f(`${apiBase}/api/repos/create`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json"
      },
      body: JSON.stringify({
        type: "dataset",
        name: plan.ref,
        private: plan.private !== false
      })
    });

    for (let i = 0; i < plan.files.length; i += 1) {
      const file = plan.files[i]!;
      if (alreadyUploaded.has(file.path)) continue;
      const body =
        typeof file.content === "string"
          ? file.content
          : (file.content.buffer.slice(file.content.byteOffset, file.content.byteOffset + file.content.byteLength) as ArrayBuffer);
      const res = await f(`${apiBase}/api/datasets/${encodeURIComponent(plan.ref)}/upload/${encodeURIComponent(file.path)}`, {
        method: "PUT",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": file.contentType
        },
        body
      });
      if (!res.ok) {
        return {
          destination: "huggingface",
          ref: plan.ref,
          uploadedPaths: uploaded,
          commit: null,
          status: "failed"
        };
      }
      uploaded.push(file.path);
      onProgress?.(uploaded.length, plan.files.length);
    }

    const commitRes = await f(`${apiBase}/api/datasets/${encodeURIComponent(plan.ref)}/commit`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json"
      },
      body: JSON.stringify({
        tag: `v${plan.projectVersion}`,
        files: uploaded
      })
    });
    const commitData = (await commitRes.json().catch(() => ({}))) as { commit?: string };
    return {
      destination: "huggingface",
      ref: plan.ref,
      uploadedPaths: uploaded,
      commit: commitData.commit ?? `v${plan.projectVersion}`,
      status: "completed"
    };
  }

  return {
    kind: "huggingface",
    async connect(tok) {
      token = tok ?? null;
    },
    async check(plan) {
      const errors: string[] = [];
      const warnings: string[] = [];
      if (!plan.private) {
        if (!plan.license) errors.push("Public repositories require an explicit license.");
        if (!plan.confirmPublic) errors.push("Public repositories require a second confirmation.");
        warnings.push("Deleted files remain in repository git history.");
      }
      if (plan.includesRealNames) {
        warnings.push("Real annotator names are included in this delivery.");
      }
      const totalBytes = plan.files.reduce(
        (sum, file) => sum + (typeof file.content === "string" ? file.content.length : file.content.byteLength),
        0
      );
      return { ok: errors.length === 0, warnings, errors, totalBytes };
    },
    async send(plan, onProgress) {
      const chk = await this.check(plan);
      if (!chk.ok) throw new Error(chk.errors.join(" "));
      return uploadRemaining(plan, new Set(), onProgress);
    },
    async resume(delivery, plan, onProgress) {
      return uploadRemaining(plan, new Set(delivery.uploadedPaths), onProgress);
    }
  };
}

export function createZenodoDraftDestination(serverBaseUrl: string): Destination {
  const base = serverBaseUrl.replace(/\/$/, "");
  return {
    kind: "zenodo",
    async connect() {
      // Keys remain strictly server-side
    },
    async check(plan) {
      const totalBytes = plan.files.reduce(
        (sum, file) => sum + (typeof file.content === "string" ? file.content.length : file.content.byteLength),
        0
      );
      return {
        ok: true,
        warnings: ["Sorot only creates a Zenodo draft and never publishes automatically."],
        errors: [],
        totalBytes
      };
    },
    async send(plan) {
      const res = await fetch(`${base}/api/destinations/zenodo/draft`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ projectId: plan.projectId, ref: plan.ref, publish: false })
      });
      if (!res.ok) throw new Error(`Zenodo draft request failed: ${res.status}`);
      return {
        destination: "zenodo",
        ref: plan.ref,
        uploadedPaths: plan.files.map((f) => f.path),
        commit: "draft",
        status: "completed"
      };
    },
    async resume(delivery, plan) {
      return this.send(plan, undefined).catch(() => delivery);
    }
  };
}
