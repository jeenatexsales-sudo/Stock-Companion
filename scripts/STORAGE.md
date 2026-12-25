# Storage and data checks

## Daily use

Upload the original Meesho filenames in Returns or Demand. You can upload just the recent weeks again to capture status changes. Both screens use the same saved orders. An import only affects the analysis tables. It never adjusts the quantity of stock.

The date and time in the original filename identify the start of the export window in IST. They are better evidence than a file's download time. For old rows with no recorded export window the importer compares the file with the last recorded update. A conflicting earlier order date, a backwards status or a completed return reverting to in-transit is skipped. For a renamed file with no reliable time, the importer accepts new rows and forward status changes, and skips ambiguous edits. Keep the original exports if a correction needs review. A skipped row will show in the import message.

For each sub-order the app stores one order and one return at most. Multiple monthly sheets may overlap. Within a file the last occurrence wins, as before. In a multi-file preview the newest named export wins, and a later order date wins when two exports have the same timestamp. Batches contain up to 500 distinct sub-orders. If an upload is interrupted, uploading the same files again skips identical rows.

## Monthly check

Run `scripts/storage-report.sql` in the Supabase SQL editor. This is an on-demand report for the project administrator. It has no write statements and does not add a dashboard or background jobs. The report covers this project's database, object storage, import row counts, last month's order and return volumes, and approximate growth. Projections assume last month's volume and current average bytes per row. Check actual account usage in Supabase for shared quotas and bandwidth. Review the two plan limits in the script when changing plans.

The report flags 70% and 90% usage. Review image candidates by object ID and verify all links, including encoded filenames and other uses. A match failure is not proof that an object is unused. Nothing is removed automatically. New, large JPEG and still PNG photos are scaled to at most 1,600 pixels on the longest edge and saved as WebP only when smaller. The app keeps the original if conversion is unsupported or fails.

## Back up before maintenance

1. Export the complete result of `scripts/storage-backup.sql` from the Supabase SQL editor as CSV into a private folder outside this repository. Check that the editor has no extra result limit. The query covers all 17 application tables at the time of this change. Add any future tables to the script before backing up.
2. From the project root run `node scripts/verify-storage-backup.mjs "path-to-export.csv"`. The check rejects missing, duplicate and corrupted chunks. It is safe to verify repeatedly.
3. For recovery, add a new private folder path as the second argument. The verifier will create one JSON array for each non-empty table. It refuses to overwrite an existing folder. Content is sensitive and unencrypted. Never share the export, commit it or place it inside a web-served folder.
4. Restore into an isolated database with the matching schema before any live repair. Use the JSON arrays as parameters to PostgreSQL's json_populate_recordset with the matching table type. Compare IDs, quantities, mappings, totals and timestamps with the intended restore point. Review new records added since the backup before choosing any production changes. Do not merge a data snapshot as if it were a new marketplace export.

This is a data backup. It does not save Supabase Auth, database configuration or private Storage file bytes. Keep the hosted objects, separate original photo backups, and database schema or provider backups. The in-app Inventory backup remains available for quantities and mappings only.

## Validation

Run `npm run test:storage` for isolated PostgreSQL, cache, pagination, import and image tests. The storage migration adds only nullable source dates and invoker functions. All protected reads and writes use the caller's existing access rules. Apply the migration before updating a separate installation. Older app builds still use the old importer, so use the updated frontend to get the safeguards.
