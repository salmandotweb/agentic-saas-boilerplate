import { isIP } from "node:net"

/**
 * Which addresses `OutboundHttp` may connect to (architecture 07 § Outbound
 * requests). Public unicast only: a crafted URL or a poisoned DNS answer
 * that points at loopback, a private or link-local range or the cloud
 * metadata address would otherwise turn an outbound call into a request
 * into the network the database sits on.
 *
 * Pure functions over the address text, so each range is a unit test.
 */

/** Why `address` must not be reached, or `undefined` when it may be. */
export function addressRefusal(address: string): string | undefined {
  const family = isIP(address)
  if (family === 4) return refusalV4(bytesV4(address))
  if (family === 6) return refusalV6(bytesV6(address))
  return "not an IP address"
}

/**
 * `127.0.0.0/8` and `::1`, directly or inside an IPv6 address that carries
 * an IPv4 one. What the test seam admits, so a spec can reach a server it
 * started on this machine; nothing else is ever admitted.
 */
export function isLoopback(address: string): boolean {
  const family = isIP(address)
  if (family === 4) return bytesV4(address)[0] === 127
  if (family !== 6) return false
  const bytes = bytesV6(address)
  const embedded = embeddedV4(bytes)
  if (embedded) return embedded[0] === 127
  return bytes.subarray(0, 15).every((byte) => byte === 0) && bytes[15] === 1
}

function bytesV4(address: string): Uint8Array {
  return Uint8Array.from(address.split(".").map(Number))
}

/** `isIP` has already validated the text, so this only has to expand it. */
function bytesV6(address: string): Uint8Array {
  const [head = "", tail] = (address.split("%")[0] ?? "").split("::")
  const expand = (part: string): number[] => {
    if (!part) return []
    const pieces = part.split(":")
    return pieces.flatMap((piece, index) => {
      if (index === pieces.length - 1 && piece.includes(".")) {
        const [a = 0, b = 0, c = 0, d = 0] = bytesV4(piece)
        return [(a << 8) | b, (c << 8) | d]
      }
      return [Number.parseInt(piece, 16)]
    })
  }
  const left = expand(head)
  const right = tail === undefined ? [] : expand(tail)
  const groups =
    tail === undefined
      ? left
      : [
          ...left,
          ...Array<number>(8 - left.length - right.length).fill(0),
          ...right,
        ]
  const bytes = new Uint8Array(16)
  groups.forEach((group, index) => {
    bytes[index * 2] = (group >> 8) & 0xff
    bytes[index * 2 + 1] = group & 0xff
  })
  return bytes
}

function refusalV4(bytes: Uint8Array): string | undefined {
  const [a = 0, b = 0, c = 0, d = 0] = bytes
  if (a === 0) return "this network (0.0.0.0/8)"
  if (a === 10) return "private (10.0.0.0/8)"
  if (a === 100 && b >= 64 && b <= 127)
    return "carrier-grade NAT (100.64.0.0/10)"
  if (a === 127) return "loopback (127.0.0.0/8)"
  if (a === 169 && b === 254) {
    return c === 169 && d === 254
      ? "the cloud metadata address (169.254.169.254)"
      : "link-local (169.254.0.0/16)"
  }
  if (a === 172 && b >= 16 && b <= 31) return "private (172.16.0.0/12)"
  if (a === 192 && b === 0 && c === 0)
    return "IETF protocol assignments (192.0.0.0/24)"
  if (a === 192 && b === 0 && c === 2) return "documentation (192.0.2.0/24)"
  if (a === 192 && b === 88 && c === 99) return "6to4 relay (192.88.99.0/24)"
  if (a === 192 && b === 168) return "private (192.168.0.0/16)"
  if (a === 198 && (b === 18 || b === 19)) return "benchmarking (198.18.0.0/15)"
  if (a === 198 && b === 51 && c === 100)
    return "documentation (198.51.100.0/24)"
  if (a === 203 && b === 0 && c === 113) return "documentation (203.0.113.0/24)"
  if (a >= 224 && a <= 239) return "multicast (224.0.0.0/4)"
  if (a >= 240) return "reserved or broadcast (240.0.0.0/4)"
  return undefined
}

function refusalV6(bytes: Uint8Array): string | undefined {
  // An IPv4 address wearing an IPv6 hat reaches the same host, so it is
  // judged by the IPv4 rules: `::ffff:169.254.169.254` is the metadata
  // address, and `64:ff9b::a9fe:a9fe` is the same address through NAT64.
  const embedded = embeddedV4(bytes)
  if (embedded) {
    const refusal = refusalV4(embedded)
    return refusal ? `${refusal}, carried in IPv6` : undefined
  }
  const zeroes = (from: number, to: number) =>
    bytes.subarray(from, to).every((byte) => byte === 0)
  if (zeroes(0, 16)) return "unspecified (::)"
  if (zeroes(0, 15) && bytes[15] === 1) return "loopback (::1)"
  // Anything else in `::/96` is a deprecated IPv4-compatible address; the
  // whole range is unroutable, so nothing in it is allowed.
  if (zeroes(0, 12)) return "IPv4-compatible (::/96)"
  const [a = 0, b = 0, c = 0, d = 0] = bytes
  if (a === 0x01 && zeroes(1, 8)) return "discard-only (100::/64)"
  // Teredo tunnels to an IPv4 address it carries obfuscated.
  if (a === 0x20 && b === 0x01 && c === 0 && d === 0)
    return "Teredo (2001::/32)"
  if (a === 0x20 && b === 0x01 && c === 0x0d && d === 0xb8)
    return "documentation (2001:db8::/32)"
  if ((a & 0xfe) === 0xfc) return "unique-local (fc00::/7)"
  if (a === 0xfe && (b & 0xc0) === 0x80) return "link-local (fe80::/10)"
  if (a === 0xfe && (b & 0xc0) === 0xc0) return "site-local (fec0::/10)"
  if (a === 0xff) return "multicast (ff00::/8)"
  // Only 2000::/3 is routed on the Internet; the rest is reserved.
  if ((a & 0xe0) !== 0x20) return "reserved (outside 2000::/3)"
  return undefined
}

/**
 * The IPv4 address carried by an IPv4-mapped (`::ffff:0:0/96`), NAT64
 * (`64:ff9b::/96`) or 6to4 (`2002::/16`) address, each of which reaches the
 * IPv4 host it names.
 */
function embeddedV4(bytes: Uint8Array): Uint8Array | undefined {
  const zeroes = (from: number, to: number) =>
    bytes.subarray(from, to).every((byte) => byte === 0)
  const mapped = zeroes(0, 10) && bytes[10] === 0xff && bytes[11] === 0xff
  const nat64 =
    bytes[0] === 0x00 &&
    bytes[1] === 0x64 &&
    bytes[2] === 0xff &&
    bytes[3] === 0x9b &&
    zeroes(4, 12)
  if (mapped || nat64) return bytes.subarray(12)
  return bytes[0] === 0x20 && bytes[1] === 0x02
    ? bytes.subarray(2, 6)
    : undefined
}
