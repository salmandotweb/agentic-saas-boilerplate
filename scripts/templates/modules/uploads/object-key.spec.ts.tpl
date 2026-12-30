import { contentDisposition, objectKey } from "./object-key.js"

describe("objectKey", () => {
  it("is the Workspace's id, then the Upload's, and nothing else", () => {
    expect(
      objectKey(
        "0192f4a0-0000-7000-8000-000000000001",
        "0192f4a0-0000-7000-8000-000000000002"
      )
    ).toBe(
      "workspaces/0192f4a0-0000-7000-8000-000000000001/uploads/0192f4a0-0000-7000-8000-000000000002"
    )
  })
})

describe("contentDisposition", () => {
  it("is always an attachment, with the name both ways a browser reads one", () => {
    expect(contentDisposition("Q3 report.pdf")).toBe(
      "attachment; filename=\"Q3 report.pdf\"; filename*=UTF-8''Q3%20report.pdf"
    )
  })

  it("keeps a quote, a backslash and a non-ASCII letter out of the quoted name", () => {
    const header = contentDisposition('a"b\\c – 履歴書.pdf')
    expect(header.startsWith('attachment; filename="a_b_c _ ___.pdf"; ')).toBe(
      true
    )
    expect(header).toContain(
      `filename*=UTF-8''${encodeURIComponent('a"b\\c – 履歴書.pdf')}`
    )
    // Nothing after the first parameter can close a quote or start a header.
    expect(header.split("filename*=")[1]).toMatch(/^UTF-8''[A-Za-z0-9%._~-]+$/)
  })

  it("shortens a long name and keeps its extension", () => {
    const header = contentDisposition(`${"x".repeat(300)}.pdf`)
    expect(header).toContain(`filename="${"x".repeat(116)}.pdf"`)
    expect(header.length).toBeLessThan(320)
  })
})
