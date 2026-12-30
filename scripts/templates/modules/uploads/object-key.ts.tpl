/**
 * How an Upload is named in storage and offered back on download. Both are
 * pure, and neither lets a caller's text reach a path.
 */

/**
 * The object's key: the Workspace's id, then the Upload's. Two database
 * uuids and nothing a caller typed, so a key cannot be steered into another
 * Workspace's prefix, and a bucket listing reads as tenants.
 */
export function objectKey(workspaceId: string, uploadId: string): string {
  return `workspaces/${workspaceId}/uploads/${uploadId}`
}

/** The longest name a download link carries; a longer one keeps its ending. */
const MAX_NAME_LENGTH = 120

function shortened(name: string): string {
  const chars = [...name]
  if (chars.length <= MAX_NAME_LENGTH) return name
  const dot = name.lastIndexOf(".")
  const extension =
    dot > 0 && name.length - dot <= 12 ? [...name.substring(dot)] : []
  return [
    ...chars.slice(0, MAX_NAME_LENGTH - extension.length),
    ...extension,
  ].join("")
}

/**
 * The `Content-Disposition` storage answers a download with: always
 * `attachment`, so a browser saves the file and never renders it on the
 * bucket's origin, with the name both ways a browser reads one — a quoted
 * ASCII fallback, and the real name percent-encoded (RFC 6266).
 */
export function contentDisposition(name: string): string {
  const short = shortened(name)
  const ascii = [...short]
    .map((char) => {
      const code = char.codePointAt(0) ?? 0
      return code < 0x20 || code > 0x7e || char === '"' || char === "\\"
        ? "_"
        : char
    })
    .join("")
  const encoded = encodeURIComponent(short).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`
  )
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`
}
