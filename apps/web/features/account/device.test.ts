import { describe, expect, it } from "vitest"

import { describeDevice, isMobileDevice } from "./device"

const AGENTS = {
  firefoxMac:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 14.6; rv:131.0) Gecko/20100101 Firefox/131.0",
  chromeWindows:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Safari/537.36",
  edgeWindows:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Safari/537.36 Edg/129.0.0.0",
  safariIphone:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
  chromeAndroid:
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Mobile Safari/537.36",
  firefoxLinux:
    "Mozilla/5.0 (X11; Linux x86_64; rv:131.0) Gecko/20100101 Firefox/131.0",
  chromeIpad:
    "Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/129.0.0.0 Mobile/15E148 Safari/604.1",
} as const

describe("describeDevice", () => {
  it.each([
    [AGENTS.firefoxMac, "Firefox on macOS"],
    [AGENTS.chromeWindows, "Chrome on Windows"],
    [AGENTS.edgeWindows, "Edge on Windows"],
    [AGENTS.safariIphone, "Safari on iOS"],
    [AGENTS.chromeAndroid, "Chrome on Android"],
    [AGENTS.firefoxLinux, "Firefox on Linux"],
    [AGENTS.chromeIpad, "Chrome on iOS"],
  ])("reads %s", (userAgent, label) => {
    expect(describeDevice(userAgent)).toBe(label)
  })

  it("says what it can, and never a blank", () => {
    expect(describeDevice(null)).toBe("Unknown device")
    expect(describeDevice("curl/8.7.1")).toBe("curl/8.7.1")
    expect(describeDevice("x".repeat(80))).toBe(`${"x".repeat(40)}…`)
  })
})

describe("isMobileDevice", () => {
  it("tells a phone or tablet from a computer", () => {
    expect(isMobileDevice(AGENTS.safariIphone)).toBe(true)
    expect(isMobileDevice(AGENTS.chromeAndroid)).toBe(true)
    expect(isMobileDevice(AGENTS.chromeIpad)).toBe(true)
    expect(isMobileDevice(AGENTS.firefoxMac)).toBe(false)
    expect(isMobileDevice(null)).toBe(false)
  })
})
