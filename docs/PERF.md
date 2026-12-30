# Performance log

Read this before trying a speed change, and add a row for every attempt, including the ones that were reverted.

Page load: median of 5 on a throttled phone (1.6 Mbps, 150 ms latency, 4x slower CPU).

| Idea | Before → after | Verdict | Why |
|---|---|---|---|
| Load import, export, offline and lesson screens only when opened | Largest paint 3.04 → 1.99 s; download 338 → 159 KB | kept | Reviewers never open them |
| Ask for server health and sign-in state together | Largest paint 2.20 → 1.94 s with a 250 ms API | kept | Saves one round trip from Indonesia to London |

Guards: `scripts/build-vercel.mjs` fails above 200 KB of first-load JavaScript.
