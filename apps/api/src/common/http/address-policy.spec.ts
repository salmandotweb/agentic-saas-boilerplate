import { addressRefusal, isLoopback } from "./address-policy.js"

/**
 * `OutboundHttp` refuses loopback, link-local and private addresses
 * (architecture 07 § Invariants: unit tests, one per case). Each range is a
 * row, with an address inside it and, where the edge matters, the first one
 * outside.
 */
describe("addressRefusal", () => {
  it.each([
    ["0.0.0.0", "this network"],
    ["0.255.255.255", "this network"],
    ["10.0.0.1", "private (10.0.0.0/8)"],
    ["10.255.255.255", "private (10.0.0.0/8)"],
    ["100.64.0.1", "carrier-grade NAT"],
    ["100.127.255.254", "carrier-grade NAT"],
    ["127.0.0.1", "loopback"],
    ["127.255.255.254", "loopback"],
    ["169.254.169.254", "the cloud metadata address"],
    ["169.254.0.1", "link-local (169.254.0.0/16)"],
    ["172.16.0.1", "private (172.16.0.0/12)"],
    ["172.31.255.254", "private (172.16.0.0/12)"],
    ["192.0.0.8", "IETF protocol assignments"],
    ["192.0.2.10", "documentation"],
    ["192.88.99.1", "6to4 relay"],
    ["192.168.1.1", "private (192.168.0.0/16)"],
    ["198.18.0.1", "benchmarking"],
    ["198.19.255.254", "benchmarking"],
    ["198.51.100.7", "documentation"],
    ["203.0.113.9", "documentation"],
    ["224.0.0.1", "multicast"],
    ["239.255.255.250", "multicast"],
    ["240.0.0.1", "reserved or broadcast"],
    ["255.255.255.255", "reserved or broadcast"],
  ])("refuses the IPv4 address %s as %s", (address, reason) => {
    expect(addressRefusal(address)).toContain(reason)
  })

  it.each([
    ["::", "unspecified"],
    ["::1", "loopback (::1)"],
    ["::127.0.0.1", "IPv4-compatible"],
    ["::a00:1", "IPv4-compatible"],
    ["100::1", "discard-only"],
    ["2001::1", "Teredo"],
    ["2001:0:4136:e378:8000:63bf:3fff:fdd2", "Teredo"],
    ["2001:db8::1", "documentation"],
    ["fc00::1", "unique-local"],
    ["fd12:3456:789a::1", "unique-local"],
    ["fe80::1", "link-local (fe80::/10)"],
    ["fe80::1%eth0", "link-local (fe80::/10)"],
    ["febf::1", "link-local (fe80::/10)"],
    ["fec0::1", "site-local"],
    ["ff02::1", "multicast"],
    ["fbff::1", "outside 2000::/3"],
    ["fe7f::1", "outside 2000::/3"],
    ["4000::1", "outside 2000::/3"],
  ])("refuses the IPv6 address %s as %s", (address, reason) => {
    expect(addressRefusal(address)).toContain(reason)
  })

  it.each([
    ["::ffff:127.0.0.1", "loopback"],
    ["::ffff:7f00:1", "loopback"],
    ["::ffff:10.0.0.1", "private (10.0.0.0/8)"],
    ["::ffff:169.254.169.254", "the cloud metadata address"],
    ["::ffff:a9fe:a9fe", "the cloud metadata address"],
    ["64:ff9b::a9fe:a9fe", "the cloud metadata address"],
    ["64:ff9b::192.168.0.1", "private (192.168.0.0/16)"],
    ["2002:7f00:1::", "loopback"],
    ["2002:a9fe:a9fe::1", "the cloud metadata address"],
  ])(
    "judges the IPv4 address inside %s by the IPv4 rules (%s)",
    (address, reason) => {
      const refusal = addressRefusal(address)
      expect(refusal).toContain(reason)
      expect(refusal).toContain("carried in IPv6")
    }
  )

  it.each([
    "1.1.1.1",
    "93.184.216.34",
    "9.255.255.255",
    "11.0.0.1",
    "100.63.255.255",
    "100.128.0.1",
    "169.253.255.255",
    "172.15.255.255",
    "172.32.0.1",
    "192.167.255.255",
    "198.17.255.255",
    "223.255.255.254",
    "2606:4700:4700::1111",
    "2a00:1450:4009:80b::200e",
    "::ffff:1.1.1.1",
    "64:ff9b::101:101",
    "2002:5db8:d822::",
    "2001:4860:4860::8888",
    "2600::1",
  ])("admits the public address %s", (address) => {
    expect(addressRefusal(address)).toBeUndefined()
  })

  it("refuses what is not an address at all", () => {
    expect(addressRefusal("localhost")).toBe("not an IP address")
    expect(addressRefusal("")).toBe("not an IP address")
  })
})

describe("isLoopback", () => {
  it.each(["127.0.0.1", "127.3.2.1", "::1", "::ffff:127.0.0.1"])(
    "recognises %s",
    (address) => {
      expect(isLoopback(address)).toBe(true)
    }
  )

  it.each(["10.0.0.1", "169.254.169.254", "::", "fe80::1", "1.1.1.1", "x"])(
    "does not stretch to %s",
    (address) => {
      expect(isLoopback(address)).toBe(false)
    }
  )
})
