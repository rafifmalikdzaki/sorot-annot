// Training, hidden test questions, sample order and lessons. Pure functions: no clock, no network, no database.
export const rng = (seed) => { let h = 2166136261; for (const c of String(seed)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return () => { h = (h + 0x6d2b79f5) | 0; let t = Math.imul(h ^ (h >>> 15), 1 | h); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
export const shuffle = (list, seed) => { const r = rng(seed), a = [...list]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

// ---- comparing one answer with the key
export const iou = (a, b) => { const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y), i = w > 0 && h > 0 ? w * h : 0, u = a.w * a.h + b.w * b.h - i; return u > 0 ? i / u : 0; };
export const spanF1 = (A, B) => { const cells = (l) => new Set(l.flatMap((s) => Array.from({ length: Math.max(0, s.end - s.start) }, (_, i) => s.label + '\u0000' + (s.start + i)))), a = cells(A), b = cells(B); if (!a.size && !b.size) return 1; let n = 0; for (const x of a) if (b.has(x)) n++; return (2 * n) / (a.size + b.size); };
// each key box pairs with at most one answer box of the same label; extra and missing boxes both lower the score
export const boxScore = (A, B) => { if (!A.length && !B.length) return 1; const pairs = A.flatMap((a, i) => B.map((b, j) => ({ i, j, v: a.label === b.label ? iou(a, b) : 0 }))).sort((p, q) => q.v - p.v), I = new Set(), J = new Set(); let sum = 0; for (const p of pairs) if (p.v > 0 && !I.has(p.i) && !J.has(p.j)) { I.add(p.i); J.add(p.j); sum += p.v; } return sum / Math.max(A.length, B.length); };
const one = (type, key, ans) => { if (ans === null || ans === undefined) return 0; if (type === 'choice') { const s = (v) => JSON.stringify([].concat(v).sort()); return s(key) === s(ans) ? 1 : 0; } if (type === 'scale') return Number(ans) === Number(key) ? 1 : 0; if (type === 'highlight') return spanF1(key, ans); if (type === 'box') return boxScore(key, ans); throw new Error('Jenis jawaban ini belum bisa dinilai otomatis: ' + type); };
const NEED = { choice: 1, scale: 1, highlight: 0.8, box: 0.75 };
export function grade({ type, answer, accept = [], need = NEED[type] }, given) { const score = Math.max(...[answer, ...accept].map((k) => one(type, k, given))); return { score, ok: score >= need - 1e-9 }; }

// ---- training round
export function trainResult(marks, { pass = 0.8, min = 5 } = {}) { const n = marks.length, right = marks.filter((m) => m.ok).length; if (n < min) return { state: 'going', right, n, left: min - n }; return { state: right / n >= pass - 1e-9 ? 'passed' : 'again', right, n, wrong: marks.filter((m) => !m.ok).map((m) => m.id) }; }

// ---- hidden test questions
// One lands in every block of `every` samples, at a place that cannot be guessed. Nobody gets the same one twice, or one they wrote.
export function plant(queue, keys, { every = 10, user, project, seen = [] }) {
  if (!every) return queue.map((id) => ({ id })); if (every < 5) throw new Error('Paling sering satu soal uji tiap 5 sampel.');
  const pool = shuffle(keys.filter((k) => !seen.includes(k.id) && k.by !== user), project + '|' + user), r = rng(project + '|' + user + '|tempat'), out = [], ids = new Set(pool.map((k) => k.id)), real = queue.filter((id) => !ids.has(id)); let next = 0;
  for (let i = 0; i < real.length; i += every - 1) { const block = real.slice(i, i + every - 1).map((id) => ({ id })); if (block.length === every - 1 && next < pool.length) block.splice(Math.floor(r() * every), 0, { id: pool[next++].id, test: true }); out.push(...block); } return out; }
// What the browser may receive: never the mark that says "this is a test".
export const forBrowser = (q) => q.map(({ id }) => ({ id }));
export const wilson = (k, n, z = 1.96) => { if (!n) return [0, 1]; const p = k / n, d = 1 + z * z / n, c = p + z * z / (2 * n), s = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)); return [Math.max(0, (c - s) / d), Math.min(1, (c + s) / d)]; };
// Only raise a flag when the whole likely range sits under the pass mark. The app never blocks anyone by itself.
export function watch(right, n, { pass = 0.8, min = 5 } = {}) { const [lo, hi] = wilson(right, n); return { right, n, lo, hi, state: n < min ? 'early' : hi < pass ? 'talk' : lo >= pass ? 'good' : 'unsure' }; }

// ---- order: samples the small model is least sure about come first
export const words = (t) => String(t).toLowerCase().normalize('NFKC').match(/[\p{L}\p{N}]+/gu) || [];
export function bayes(rows, labels) { const n = Object.fromEntries(labels.map((l) => [l, 0])), c = Object.fromEntries(labels.map((l) => [l, new Map()])), tot = { ...n }, V = new Set(); for (const { text, label } of rows) { n[label]++; for (const w of words(text)) { V.add(w); c[label].set(w, (c[label].get(w) || 0) + 1); tot[label]++; } }
  return (text) => { const L = labels.map((l) => Math.log((n[l] + 1) / (rows.length + labels.length)) + words(text).filter((w) => V.has(w)).reduce((a, w) => a + Math.log(((c[l].get(w) || 0) + 1) / (tot[l] + V.size)), 0)), m = Math.max(...L), e = L.map((x) => Math.exp(x - m)), s = e.reduce((a, b) => a + b); return Object.fromEntries(labels.map((l, i) => [l, e[i] / s])); }; }
export const doubt = (p) => { const v = Object.values(p); return v.length < 2 ? 0 : Math.max(0, -v.reduce((a, x) => a + (x > 0 ? x * Math.log(x) : 0), 0) / Math.log(v.length)); };
// The agreement set is drawn at random BEFORE anyone starts and never changes. Kappa uses only this set, because samples picked for being hard would pull it down.
export const agreementSet = (ids, { size, project }) => new Set(shuffle([...ids].sort(), project + '|kesepakatan').slice(0, Math.min(size, ids.length)));
export function order(items, { fixed, scoreOf, each = 4 }) { const rnd = items.filter((i) => fixed.has(i.id)), hard = items.filter((i) => !fixed.has(i.id)).map((i) => ({ ...i, doubt: scoreOf ? scoreOf(i) : 0 })).sort((a, b) => b.doubt - a.doubt), out = []; let a = 0, b = 0; while (a < rnd.length || b < hard.length) { if (a < rnd.length && (out.length % each === 0 || b >= hard.length)) out.push({ ...rnd[a++], why: 'acak' }); else out.push({ ...hard[b++], why: 'ragu' }); } return out; }
export const readyToOrder = (rows, labels, { per = 3 } = {}) => { const n = Object.fromEntries(labels.map((l) => [l, rows.filter((r) => r.label === l).length])); return { ok: labels.every((l) => n[l] >= per), n }; };

// ---- lessons are data, so anyone can write one without touching the app
const ID = /^[a-z0-9-]{2,40}$/, ROLES = ['annotator', 'reviewer', 'organizer', 'admin'];
export const EVENTS = ['pen.pick', 'span.make', 'shape.make', 'choice.pick', 'unsure.toggle', 'note.write', 'answer.send', 'decision.make', 'metric.copy', 'export.make', 'seen'];
export function readLesson(l, targets) { const e = [], no = (m) => e.push(m); if (!l || typeof l !== 'object') return ['Isi pelajaran harus satu objek.']; if (l.lesson !== 1) no('lesson: harus 1'); if (!ID.test(l.id || '')) no('id: huruf kecil, angka, dan tanda hubung'); if (!ROLES.includes(l.role)) no('role: tidak dikenal'); if (!l.title) no('title: isi judulnya'); if (!(l.minutes > 0 && l.minutes <= 10)) no('minutes: 1 sampai 10'); if (!Array.isArray(l.steps) || !l.steps.length || l.steps.length > 8) return [...e, 'steps: 1 sampai 8 langkah'];
  l.steps.forEach((s, i) => { const at = `langkah ${i + 1}: `; if (!s.say || s.say.length > 160) no(at + 'say wajib, maksimal 160 huruf'); if (!EVENTS.includes(s.wait?.event)) no(at + 'wait.event tidak dikenal'); if (targets && !targets.includes(s.target)) no(at + `target "${s.target}" tidak ada di layar`); if (s.wait?.event !== 'seen' && !s.show) no(at + 'show wajib, dipakai tombol Tunjukkan'); }); return e; }
export const startLesson = (l) => ({ id: l.id, at: 0, tries: 0, shown: [], done: false });
const fits = (want = {}, got = {}) => Object.entries(want).every(([k, v]) => (Array.isArray(v) ? v.includes(got[k]) : got[k] === v));
export function advance(l, s, ev) { if (s.done) return s; const step = l.steps[s.at]; if (ev.event === 'show') return { ...s, shown: [...new Set([...s.shown, s.at])] }; if (ev.event !== step.wait.event) return s; if (!fits(step.wait.is, ev.data)) { const h = (step.hints || []).find((x) => fits(x.when, ev.data)); return { ...s, tries: s.tries + 1, hint: h?.say || step.say }; } const at = s.at + 1; return { ...s, at, tries: 0, hint: null, done: at === l.steps.length }; }
