/** Simple is the friendly step-by-step screen; Advanced is the dense three-pane workspace. Both save the same answers. */
export type LabelMode = "simple" | "advanced";

const MODE_KEY = "sorot-label-mode";

export function readLabelMode(): LabelMode {
  try {
    return localStorage.getItem(MODE_KEY) === "advanced" ? "advanced" : "simple";
  } catch {
    return "simple";
  }
}

export function saveLabelMode(mode: LabelMode): void {
  try {
    localStorage.setItem(MODE_KEY, mode);
  } catch {
    /* private mode */
  }
}
