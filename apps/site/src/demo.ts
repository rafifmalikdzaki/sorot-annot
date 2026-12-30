import { segmentSpans } from "../../../packages/core/src/segmentation.ts";

const isEn = document.documentElement.lang === "en";
const WORDS = isEn
  ? ["The", "lecturer", "is", "patient", "but", "wifi", "in", "building", "F", "drops", "often."]
  : ["Dosennya", "sabar", "banget", "tapi", "wifi", "di", "gedung", "F", "sering", "putus."];

const text = WORDS.join(" ");
const wordRanges: Array<{ word: string; start: number; end: number }> = [];
let cursor = 0;
for (const w of WORDS) {
  wordRanges.push({ word: w, start: cursor, end: cursor + w.length });
  cursor += w.length + 1;
}

let activeLabel = "Negatif";
let showBima = false;
const mySpans: Array<{ annotatorId: string; label: string; start: number; end: number }> = [
  { annotatorId: "you", label: "Negatif", start: wordRanges[4]!.start, end: wordRanges[wordRanges.length - 1]!.end }
];
const bimaSpans = [
  { annotatorId: "bima", label: "Netral", start: wordRanges[4]!.start, end: wordRanges[4]!.end },
  { annotatorId: "bima", label: "Negatif", start: wordRanges[wordRanges.length - 2]!.start, end: wordRanges[wordRanges.length - 1]!.end }
];

const colorFor = (label: string) =>
  label === "Positif" ? "#b8f28a" : label === "Negatif" ? "#ff9db8" : "#7fd0ff";

const sentenceEl = document.getElementById("demo-sentence");
const penBtns = Array.from(document.querySelectorAll<HTMLButtonElement>("[data-pen]"));
const bimaBtn = document.getElementById("toggle-bima") as HTMLButtonElement | null;
const copyBtn = document.getElementById("copy-kappa") as HTMLButtonElement | null;
const kappaEl = document.getElementById("kappa-text");

function render() {
  if (!sentenceEl) return;
  sentenceEl.textContent = "";

  if (showBima) {
    const segs = segmentSpans(text, [...mySpans, ...bimaSpans], ["you", "bima"]);
    for (const seg of segs) {
      const span = document.createElement("span");
      span.textContent = seg.text;
      if (seg.kind === "agree") span.className = "seg-agree";
      else if (seg.kind === "label") span.className = "seg-label";
      else if (seg.kind === "boundary") span.className = "seg-boundary";
      else if (seg.kind === "partial") span.className = "seg-partial";
      sentenceEl.appendChild(span);
    }
    return;
  }

  WORDS.forEach((word, idx) => {
    const wr = wordRanges[idx]!;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "word-btn";
    btn.textContent = word;
    const hit = mySpans.find((s) => s.start <= wr.start && s.end >= wr.end);
    if (hit) {
      btn.style.background = colorFor(hit.label);
    }
    btn.addEventListener("click", () => {
      const existingIdx = mySpans.findIndex((s) => s.start <= wr.start && s.end >= wr.end);
      if (existingIdx >= 0) {
        mySpans.splice(existingIdx, 1);
      } else {
        mySpans.push({ annotatorId: "you", label: activeLabel, start: wr.start, end: wr.end });
      }
      render();
    });
    sentenceEl.appendChild(btn);
  });
}

for (const btn of penBtns) {
  btn.addEventListener("click", () => {
    activeLabel = btn.dataset.pen || "Negatif";
    for (const b of penBtns) b.setAttribute("aria-pressed", String(b === btn));
  });
}

bimaBtn?.addEventListener("click", () => {
  showBima = !showBima;
  bimaBtn.setAttribute("aria-pressed", String(showBima));
  bimaBtn.textContent = showBima
    ? isEn ? "Hide Bima's answer" : "Sembunyikan jawaban Bima"
    : isEn ? "See Bima's answer" : "Lihat jawaban Bima";
  render();
});

copyBtn?.addEventListener("click", () => {
  const txt = kappaEl?.textContent?.trim() ?? "";
  if (navigator.clipboard) void navigator.clipboard.writeText(txt).catch(() => undefined);
  copyBtn.textContent = isEn ? "Copied" : "Tersalin";
});

const installTabs = Array.from(document.querySelectorAll<HTMLButtonElement>("[data-install-tab]"));
const installCodeEl = document.getElementById("install-code");
const copyInstallBtn = document.getElementById("copy-install") as HTMLButtonElement | null;

const INSTALL_SNIPPETS: Record<string, string> = {
  browser: isEn
    ? "# No installation required — opens offline in your browser (IndexedDB):\n# Click \"Try without an account\" above, or run locally:\npnpm --filter @sorot/web preview"
    : "# Tanpa instalasi — jalan penuh di browser (IndexedDB):\n# Klik \"Coba tanpa akun\" di atas, atau jalankan lokal:\npnpm --filter @sorot/web preview",
  cli: "git clone https://github.com/rafifmalikdzaki/sorot-annot.git\ncd sorot-annot\n./scripts/install.sh\nsorot start",
  vercel: [
    isEn ? "# 1. Import the repository in Vercel, then set these variables there:" : "# 1. Impor repositori ini di Vercel, lalu isi variabel berikut di sana:",
    "#    DATABASE_URL, SOROT_URL, SOROT_SECRET",
    isEn ? "# 2. Deploy, then create the first admin link from your laptop:" : "# 2. Deploy, lalu buat link admin pertama dari laptopmu:",
    "pnpm sorot admin"
  ].join("\n"),
  docker: "docker build -f deploy/Dockerfile -t sorot .\ndocker run -p 3000:3000 -v sorot-data:/data sorot",
  python: "pip install -e clients/python\nexport SOROT_TOKEN=\"sorot_...\"\npython -c \"import sorot; print(sorot.Client('http://127.0.0.1:3000'))\""
};

for (const tab of installTabs) {
  tab.addEventListener("click", () => {
    const key = tab.dataset.installTab || "cli";
    for (const tBtn of installTabs) {
      tBtn.setAttribute("aria-selected", String(tBtn === tab));
    }
    if (installCodeEl && INSTALL_SNIPPETS[key]) {
      installCodeEl.textContent = INSTALL_SNIPPETS[key];
    }
    if (copyInstallBtn) {
      copyInstallBtn.textContent = isEn ? "Copy command" : "Salin perintah";
    }
  });
}

copyInstallBtn?.addEventListener("click", () => {
  const txt = installCodeEl?.textContent?.trim() ?? "";
  if (navigator.clipboard) void navigator.clipboard.writeText(txt).catch(() => undefined);
  copyInstallBtn.textContent = isEn ? "Copied" : "Tersalin";
});

render();
