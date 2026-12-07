import { describe, expect, it } from "@jest/globals"
import { ErrorReason } from "@3fv/ditsy"

/** A class that is an id. */
class Service {}

describe("ErrorReason", () => {
  it("holds the reason of one id", () => {
    const reason = new ErrorReason("A", new Error("A failed"))

    expect(reason.id).toBe("A")
    expect(reason.message).toBe("A failed")
    expect(reason.toString()).toBe("A failed")
    expect(reason.size).toBe(0)
  })

  it("uses a string reason as the message", () => {
    const reason = new ErrorReason("A", "A is unavailable")

    expect(reason.err).toBe("A is unavailable")
    expect(reason.message).toBe("A is unavailable")
    expect(reason.toString()).toBe("A is unavailable")
  })

  it("holds the reasons of several ids", () => {
    const first = new ErrorReason("A", new Error("A failed")),
      reason = new ErrorReason(new Map([["A", first]]))

    expect(reason.size).toBe(1)
    expect(reason.get("A")).toBe(first)
    expect(reason.id).toBe("A")
    expect(reason.err).toEqual([first])
  })

  it("names a class or a string a reason maps to", () => {
    const first = new ErrorReason("A", "plain"),
      reason = new ErrorReason(
        new Map<string | typeof Service, ErrorReason>([
          ["A", first],
          ["B", Service as never],
          [Service, "text" as never]
        ])
      )

    expect(reason.id).toBe("A,B,Service")
    expect(reason.err).toEqual([first, "Service", "text"])
  })

  it("keeps the message of the first reason of several causes", () => {
    const reason = new ErrorReason(
      new Map([["A", new ErrorReason("A", new Error("A failed"))]])
    )

    expect(reason.message).toBe("A failed")
  })

  it("describes causes it is given as a list", () => {
    const reason = new ErrorReason([new ErrorReason("A", "first")])

    expect(reason.id).toBe("NONE")
    expect(reason.size).toBe(0)
    expect(reason.message).toBe(String([new ErrorReason("A", "first")]))
  })

  it("joins the descriptions of arguments that are not an id", () => {
    const reason = new ErrorReason(new Error("first") as never, "second")

    expect(reason.id).toBe("NONE")
    expect(reason.message).toBe("first, second")
    expect(reason.toString()).toBe("second")
  })

  it("takes the message from the second argument when it has one", () => {
    const reason = new ErrorReason("A", new Error("from the cause"))

    expect(ErrorReason.format(["A", new Error("from the cause")])).toBe(
      "from the cause"
    )
    expect(reason.toString()).toBe("from the cause")
  })

  it("describes a reason that is neither a message nor a list", () => {
    const reason = new ErrorReason("A", 5 as never)

    expect(reason.message).toBe("5")
    expect(reason.toString()).toBe("5")
  })
})
