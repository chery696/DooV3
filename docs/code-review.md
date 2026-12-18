# Code review — MFA gate and video sources (round 6)

Scope: `src/lib/media/*`, `src/routes/api/media/*`, `src/lib/auth/*`, the admin
gate in `src/chemstream/api.ts`, and the player/admin UI in
`src/chemstream/ChemApp.tsx` and `src/chemstream/AdminDesk.tsx`.
Branch: `feature/chemstream-production-upgrade`.

## What holds up

- The MFA rule lives in one place per surface: `requireAdmin` for server
  functions, `requireAdminRequest` for the raw media routes. Both read
  `twoFactorEnabled` from the database, so hiding the UI is not the only gate.
- `planAdminSeed` is pure, and the deployed rule (no starter password, at least
  10 characters) is covered by tests.
- Media paths never leave the server: the browser only sees
  `/api/media/hdd?key=…`, and `redactMediaError` strips paths, hosts and IPs.
- Upload bytes go to disk, one chunk at a time. The free-space check runs before
  the first byte is written.
- The player has one fallback path and one error path, so a dead link is visible
  to the viewer.

## Changes in this round (simplify and harden)

1. `MediaError` moved to `src/lib/media/errors.ts`. The admin guard no longer
   imports the upload server (disk, database, streams) only to throw an error.
2. `/api/media/upload` has one handler wrapper instead of three copies of the
   same try/catch.
3. `/api/media/hdd` builds its JSON errors with one helper instead of five
   repeated blocks.
4. `HEAD` on a local file no longer opens a file handle, and a ranged `HEAD`
   now returns `Content-Range` and the correct `Content-Length`.
5. The poster action refuses an oversized cover from `Content-Length` before the
   bytes are read into memory.
6. Removed a no-op ternary and a dynamic `node:fs/promises` import inside
   `persistUpload`.

## Round 7 — cleanup and cache

- `temp-files.ts` holds the rule: remove a `*.part` / `*.poster.*` only when it
  is older than `UPLOAD_STALE_HOURS` (default 6) and no open session owns it.
- `cleanup.server.ts` closes `open`/`error` sessions idle past that age, then
  removes their temp files. It runs at most once per ten minutes, from an upload
  start request, and never blocks the upload.
- `playable-cache.ts` keeps a positive "this key plays" answer for
  `MEDIA_KEY_CACHE_MS` (default 30 s, `0` off), so one film no longer runs a
  database query per Range request. A negative answer is never stored.
- Tests: `temp-files.test.ts` (real temp folder: stale leftover removed, running
  upload kept, stored film untouched) and `playable-cache.test.ts` (hit, expiry,
  no negative cache, off, size cap).

## Round 8 — can cleanup delete a file being written?

Four gaps existed in round 7. All are closed:

1. `appendChunk` bumped `updated_at` only after the bytes landed, so a long
   chunk on a slow link looked idle. The row is now claimed before the write,
   guarded by `received_bytes`, so a second chunk for the same offset fails.
2. `startUpload` created `<id>.part` before inserting the row: the file was
   briefly unowned. The row is inserted first; a chunk append creates the file
   if the touch failed.
3. Nothing stopped a cleanup in the same process from unlinking a live file.
   `upload-lock.ts` counts writes per id; cleanup skips a busy id and the unlink
   re-checks it. `removeTempFiles` also re-stats each file just before the
   unlink, so a write that started after the folder scan keeps its file.
4. Cleanup expired rows with one bulk update and then trusted a separate list of
   open ids. Each row is now claimed by a guarded update (`status in
   ('open','error') and updated_at < cutoff`), and the unlink asks the database
   again whether an open row still owns the id.

`finishUpload`, `cancelUpload` and `storePoster` also hold the guard around the
move/unlink, so the temp file cannot vanish between the size check and
`persistUpload`. `appendChunk` re-reads the row after the write: if cleanup
closed the session while bytes were on the wire, the client gets `409 closed`
instead of a silent loss.

Checked in the running app with a throwaway route (since removed): while one
session held a write, the cleanup expired and deleted only the idle session;
after release, the same id was expired and its file removed.

## Suggested before merge

Must:

- Set `ADMIN_PASSWORD` on the deployment (not the built-in starter password,
  at least 10 characters). Without it no bootstrap admin is created.
- Set the storage variables (`HDD_LOCAL_DIR` or `HDD_BASE_URL`, plus
  `UPLOAD_TARGET`) before an admin uploads a film.
- Finish TOTP enrollment before opening the admin desk; the gate is enforced on
  the server, so a stolen password is not enough.

Should:

- Test one real play from the router with `HDD_PLAYBACK_MODE=redirect` and one
  with `proxy`. This sandbox has no router credentials.
- Watch the cleanup log line on a busy site; the job runs at most once per ten
  minutes, from an upload start request.

Nice to have:

- Split `src/lib/media/source.ts` (URL rules, path sanitizing, subtitles, file
  names, MIME) into two files if it grows further; it is 260 lines now and every
  function is independent, so the split is mechanical.
- An HLS transcode ladder for `.mkv` and `.avi`, which most browsers cannot
  play inline. Today those files stream but may not play in the browser.
- A shared `mediaErrorResponse` for both routes; the HDD route answers viewers
  with plain text so it stays readable when the player is the client.

## Known limits

- WebDAV upload and playback were exercised with unit tests and stubs only.
- No signed playback URLs; a key is public once a published episode points at it.
- No virus scan for an uploaded file.
