import { createHash, createHmac } from "node:crypto";

const EMPTY_HASH = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

export interface SignInput {
  method: string;
  url: URL;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  headers?: Record<string, string>;
  body?: Uint8Array | null;
  /** When set, the signature goes in the query string and expires after this many seconds. */
  expiresSeconds?: number;
  now?: Date;
}

function hmac(key: Buffer | string, data: string): Buffer {
  return createHmac("sha256", key).update(data, "utf8").digest();
}

function sha256Hex(data: Uint8Array | string): string {
  return createHash("sha256").update(data).digest("hex");
}

function amzDate(now: Date): { stamp: string; day: string } {
  const stamp = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  return { stamp, day: stamp.slice(0, 8) };
}

/** AWS SigV4 encoding: every byte except unreserved characters. */
export function awsEncode(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`);
}

function canonicalQuery(url: URL, extra: Array<[string, string]>): string {
  const pairs: Array<[string, string]> = [];
  url.searchParams.forEach((value, key) => pairs.push([key, value]));
  pairs.push(...extra);
  pairs.sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : 1) : a[0] < b[0] ? -1 : 1));
  return pairs.map(([key, value]) => `${awsEncode(key)}=${awsEncode(value)}`).join("&");
}

function signingKey(secret: string, day: string, region: string): Buffer {
  const dateKey = hmac(`AWS4${secret}`, day);
  const regionKey = hmac(dateKey, region);
  const serviceKey = hmac(regionKey, "s3");
  return hmac(serviceKey, "aws4_request");
}

/**
 * Signs an S3 request. Header signing is used for server calls.
 * Query signing produces a short-lived URL a browser can open without the secret.
 */
export function signS3(input: SignInput): { url: string; headers: Record<string, string> } {
  const now = input.now ?? new Date();
  const { stamp, day } = amzDate(now);
  const region = input.region || "us-east-1";
  const scope = `${day}/${region}/s3/aws4_request`;
  const payloadHash = input.expiresSeconds ? "UNSIGNED-PAYLOAD" : input.body ? sha256Hex(input.body) : EMPTY_HASH;
  const headers: Record<string, string> = { host: input.url.host, ...(input.headers ?? {}) };
  if (!input.expiresSeconds) headers["x-amz-content-sha256"] = payloadHash;
  headers["x-amz-date"] = stamp;

  const signedNames = Object.keys(headers)
    .map((name) => name.toLowerCase())
    .sort();
  const canonicalHeaders = signedNames
    .map((name) => {
      const value = Object.entries(headers).find(([key]) => key.toLowerCase() === name)?.[1] ?? "";
      return `${name}:${value.trim().replace(/\s+/g, " ")}\n`;
    })
    .join("");
  const signedHeaders = signedNames.join(";");

  const queryExtra: Array<[string, string]> = [];
  if (input.expiresSeconds) {
    queryExtra.push(
      ["X-Amz-Algorithm", "AWS4-HMAC-SHA256"],
      ["X-Amz-Credential", `${input.accessKeyId}/${scope}`],
      ["X-Amz-Date", stamp],
      ["X-Amz-Expires", String(input.expiresSeconds)],
      ["X-Amz-SignedHeaders", "host"]
    );
  }

  const canonical = [
    input.method,
    input.url.pathname || "/",
    canonicalQuery(input.url, queryExtra),
    input.expiresSeconds ? `host:${input.url.host}\n` : canonicalHeaders,
    input.expiresSeconds ? "host" : signedHeaders,
    payloadHash
  ].join("\n");

  const stringToSign = ["AWS4-HMAC-SHA256", stamp, scope, sha256Hex(canonical)].join("\n");
  const signature = createHmac("sha256", signingKey(input.secretAccessKey, day, region)).update(stringToSign, "utf8").digest("hex");

  if (input.expiresSeconds) {
    const signed = new URL(input.url.toString());
    for (const [key, value] of queryExtra) signed.searchParams.set(key, value);
    signed.searchParams.set("X-Amz-Signature", signature);
    return { url: signed.toString(), headers: {} };
  }

  return {
    url: input.url.toString(),
    headers: {
      ...headers,
      authorization: `AWS4-HMAC-SHA256 Credential=${input.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`
    }
  };
}
