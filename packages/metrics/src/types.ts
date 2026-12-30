export type MetricValue =
  | { defined: true; value: number; n: number; model?: string }
  | { defined: false; reason: string; n: number; model?: string };

export interface MetricWithCI {
  metric: MetricValue;
  ci: [number, number] | null;
}

export const ENGINE_VERSION = "0.1.0";
