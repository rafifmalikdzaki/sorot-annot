import { useCallback, useEffect, useRef, useState } from "react";
import { useAppStore } from "../../app/store";
import { verifyCall, verifyUrl } from "./api";

/** The last answer per address and person, so going back to a page shows it at once while it refreshes. Memory only. */
const seen = new Map<string, unknown>();
const MAX_SEEN = 60;

export function useLoaded<T>(path: string, everyMs?: number) {
  const actorId = useAppStore((s) => s.actorId);
  const key = `${actorId}:${verifyUrl(path)}`;
  const [result, setResult] = useState<{ key: string; data: T } | null>(null);
  const [failed, setFailed] = useState(false);
  const wanted = useRef(key);
  wanted.current = key;

  const reload = useCallback(async () => {
    setFailed(false);
    try {
      const data = await verifyCall<T>(path);
      seen.delete(key);
      seen.set(key, data);
      if (seen.size > MAX_SEEN) seen.delete(seen.keys().next().value!);
      if (wanted.current === key) setResult({ key, data });
    } catch {
      if (wanted.current === key) setFailed(true);
    }
  }, [path, key]);

  useEffect(() => {
    void reload();
    if (!everyMs) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void reload();
    }, everyMs);
    return () => clearInterval(timer);
  }, [reload, everyMs]);

  const data = result?.key === key ? result.data : ((seen.get(key) as T | undefined) ?? null);
  // `previous` keeps the old page on screen while another one loads.
  return { data, previous: data ?? result?.data ?? null, failed, reload };
}
