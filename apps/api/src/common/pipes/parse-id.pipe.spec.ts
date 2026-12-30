import { ID_PREFIXES, idToUuid, newId, newUuid } from "@acme/shared/types/ids"

import { ProblemException } from "../problems/problem.exception.js"
import { ParseIdPipe } from "./parse-id.pipe.js"

describe("ParseIdPipe", () => {
  const pipe = new ParseIdPipe(ID_PREFIXES.project, "projectId")

  it("turns a wire id of its prefix into the UUID its column stores", () => {
    const id = newId("proj")
    expect(pipe.transform(id)).toBe(idToUuid(id, "proj"))
  })

  it("refuses a raw UUID, another prefix and garbage as 422 naming the parameter", () => {
    for (const value of [newUuid(), newId("ws"), "proj_short", undefined]) {
      try {
        pipe.transform(value)
        expect.unreachable()
      } catch (error) {
        expect(error).toBeInstanceOf(ProblemException)
        expect(error).toMatchObject({
          code: "validation_failed",
          errors: [{ path: "projectId" }],
        })
      }
    }
  })
})
