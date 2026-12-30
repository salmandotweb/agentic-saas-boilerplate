/** A source cannot close its data block and inject trusted instructions. */
export function untrustedData(name: string, value: unknown): string {
  const label = name.replaceAll(/[^a-zA-Z0-9._-]/g, "_")
  const json = (JSON.stringify(value) ?? "null")
    .replaceAll("<", "\\u003c")
    .replaceAll(">", "\\u003e")
  return `<untrusted_data name="${label}">\n${json}\n</untrusted_data>`
}
