# Performance log

Read this before trying a speed change, and add a row for every attempt, including the ones that were reverted.

Page load: median of 5 on a throttled phone (1.6 Mbps, 150 ms latency, 4x slower CPU). API: 36,105 invented rows, 12,000 answered, one database connection, 1 ms added per query.

| Idea | Before → after | Verdict | Why |
|---|---|---|---|
| Load import, export, offline and lesson screens only when opened | Largest paint 3.04 → 1.99 s; download 338 → 159 KB | kept | Reviewers never open them |
| Ask for server health and sign-in state together | Largest paint 2.20 → 1.94 s with a 250 ms API | kept | Saves one round trip from Indonesia to London |
| Load a batch in two queries instead of two per row | Reload 93 → 47 ms; 50 → 12 queries | kept | N+1 |
| Assign a batch with one insert | Claim 182 → 120 ms; 34 → 15 queries | kept | Held a lock that every other writer waits for |
| Store the train/test split in its own column | Not tried | open | The dashboard takes about 280 ms, about 120 ms of it reading the split. Needs a migration of every row; do it if the dashboard feels slow |
| Dashboard: work out splits once per import, read answers in one pass, share simultaneous requests | Dashboard 407 → about 270 ms; ten at once 2,776 → 454 ms | kept | Read every row's text on each visit |
| Rows page: numbered pages, status only for the rows shown | 87 → 39 ms | kept | Worked out the status of all rows to show 50 |
| Keep the last answer of each screen in memory and refresh behind it | Returning to a page shows at once | kept | Each visit waited for a round trip to London |
| Trigram index for the row search | Not tried | open | Search takes about 400 ms, organizers only; the index would slow every write to rows |

Guards: `scripts/build-vercel.mjs` fails above 200 KB of first-load JavaScript, and `apps/server/test/verify.test.ts` checks that batch size does not change the query count.
