# Large datasets stay in Parquet

Status: proposed, not built.

## Problem

Every row is copied into Postgres today. In one project, about 36,000 rows take 64 MB in the `items` table, about 1.8 KB each. At the same size, 1.5 million rows would take about 2.7 GB, and searching or counting them would load the database that also stores people's answers.

## Proposal

Rows stay in Parquet files on Hugging Face or in object storage. The database keeps only what people add: answers, decisions, assignments, and a reference (file, row number, record ID, content hash) for each row someone has been given.

1. **Import** reads each file's index and pins the dataset revision. It stores the row-group positions and the row count, not the rows.
2. **Browse** reads only the row group that holds the page, using an HTTP range request, and caches it.
3. **Assign** picks row numbers. A row gets a database record when it is handed out.
4. **Search and label counts** come from an index built once per revision and stored next to the Parquet files.
5. **Private datasets** are read through the Sorot server, so the access token never reaches a browser.

## Measured

Read with `hyparquet` from a laptop in Indonesia, on the public dataset `fancyzhx/amazon_polarity`: 3.6 million rows, 1,028 MB, 4 files, 3,600 row groups. One run on 2026-12-30.

| Step | Time | Downloaded |
|---|---|---|
| Read the index of all 4 files (once per revision) | 2.7 s | 4.1 MB |
| Read 50 rows at three positions | 0.15 to 0.41 s | 272 to 295 KB each |

## Limits

- Page speed depends on row-group size. That dataset has 1,000 rows per group; files with very large groups need rewriting once at import.
- Search is the hard part and has not been measured.
- If the source is deleted, rows that nobody was given are lost. Rows that were handed out keep their content hash, and should keep their text too.
