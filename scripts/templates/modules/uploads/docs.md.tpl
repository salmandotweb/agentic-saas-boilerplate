# Uploads

Files a Workspace owns. Installed by `pnpm add:module uploads` (ADR-013); this
page is the module's own, added with it.

A file never passes through the API. The browser sends it straight to an
S3-compatible bucket on a link the API signs, and fetches it back on another:

1. `POST /workspaces/:workspaceId/uploads` with the file's name, type and
   size. The API checks the limits and the plan's storage, records the upload
   and answers it with `target`: one signed `PUT`, good for 15 minutes, that
   storage accepts for exactly that size and type.
2. The browser sends the file to `target.url` with `target.headers`.
3. `POST /uploads/:uploadId/confirm`. The API looks at the object in storage
   and, when it is there and the size the upload was started for, sets
   `confirmed_at` and records `upload.created`.

`GET /uploads/:uploadId/download` answers a signed link that fetches the file
as an attachment for 5 minutes. `DELETE /uploads/:uploadId` deletes the upload
and records `upload.deleted` in one transaction, then removes the object.

## Routes

Under `/api/v1`, session only. A `viewer` reads and downloads
(`upload:read`); a `member` uploads and deletes (`upload:write`).

| Method   | Path                              | Floor  | Answers                                                      |
| -------- | --------------------------------- | ------ | ------------------------------------------------------------ |
| `GET`    | `/workspaces/:workspaceId/uploads` | viewer | A keyset page, newest first; waiting uploads included        |
| `POST`   | `/workspaces/:workspaceId/uploads` | member | `201` `{ upload, target }`                                   |
| `GET`    | `/uploads/:uploadId`              | viewer | The upload                                                   |
| `POST`   | `/uploads/:uploadId/confirm`      | member | The upload, confirmed; `409 conflict` until the file arrives |
| `GET`    | `/uploads/:uploadId/download`     | viewer | `{ url, expires_at }`                                        |
| `DELETE` | `/uploads/:uploadId`              | member | `204`                                                        |

Another Workspace's upload is `404` on every one of them, and storage is never
asked about it. `503 upstream_unavailable` on a confirm means storage did not
answer: nothing changed, and it can be sent again.

## Limits

Constants, not environment (ADR-007):

- `UPLOAD_MAX_BYTES` (25 MB) and `UPLOAD_CONTENT_TYPES` (PNG, JPEG, WebP, GIF,
  PDF, plain text, CSV, JSON, ZIP) in `packages/shared/src/schemas/upload.ts`.
  The API refuses anything else `422`, and the signed `PUT` holds storage to
  the same size and type. HTML and SVG are off the list on purpose: a
  download is always served as an attachment, never rendered.
- Link lifetimes and the hour an unconfirmed upload holds its place, in
  `apps/api/src/modules/uploads/uploads.config.ts`.
- `storageMb` in `PLAN_LIMITS`: megabytes a Workspace may store, counting
  uploads still on their way. One byte past it is `403 plan_limit_reached`.

## Set up storage

Any S3-compatible bucket — AWS S3, Cloudflare R2, Backblaze B2 — reached at an
`https` endpoint on a public address, addressed path-style
(`<endpoint>/<bucket>/<key>`). Set all five, or none:

| Variable                    | Value                                                     |
| --------------------------- | --------------------------------------------------------- |
| `STORAGE_ENDPOINT`          | The S3 API's origin, e.g. `https://s3.eu-west-1.amazonaws.com` |
| `STORAGE_REGION`            | The bucket's region; `auto` on R2                         |
| `STORAGE_BUCKET`            | The bucket's name                                         |
| `STORAGE_ACCESS_KEY_ID`     | A key that may get, put and delete objects in that bucket |
| `STORAGE_SECRET_ACCESS_KEY` | Its secret                                                |

With none set, the routes that need storage answer `409 provider_unavailable`;
listing, reading and deleting still work.

The bucket stays private: nothing is public, and every link is signed. Because
the browser sends the file itself, the bucket needs a CORS rule that allows
`PUT` with a `Content-Type` header from the web app's origin (and `GET` if a
page fetches a download with script rather than following the link).

A local MinIO over plain `http` on `localhost` is refused: every call out of
the API goes through `OutboundHttp`, which reaches public `https` addresses
only (architecture 07). Use a real bucket for development, with its own
credentials.

## In the web app

`apps/web/features/uploads/uploads.ts` is the data layer — `uploadProblem`,
`uploadFile`, `listUploads`, `downloadLink`, `deleteUpload` — and there is no
screen yet. Build one on it, and show it in `/design-system` in the same
change.

## What it does not do yet

- **No sweep.** An upload that is started and never confirmed keeps its row,
  and its object if the file was sent, until someone deletes it. It stops
  counting against the plan after an hour. A scheduled job that removes
  lapsed uploads is the next step (`queue.upsertJobScheduler`). The same job
  should clear objects no row names: a delete whose removal storage refused
  (logged as a failed after-commit callback), a signed `PUT` used after its
  upload was deleted, and the files of a deleted Workspace.
- **No content check.** The type is the one the uploader declared; nothing
  reads the bytes. Scan files before you serve them to other people.
- **One request per file.** No multipart upload, so 25 MB is the ceiling
  until that is added.
