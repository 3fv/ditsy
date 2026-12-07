import { describe, expect, it } from "@jest/globals"
import { State } from "@3fv/ditsy"

describe("State", () => {
  it("holds a value", () => {
    const state = State.create<number>(null, undefined, 5)

    expect(state.status).toBe("fulfilled")
    expect(state.pending).toBe(false)
    expect(state.fulfilled).toBe(5)
    expect(state.rejected).toBeNull()
    expect(state.promise).toBeNull()
  })

  it("holds a rejection", () => {
    const error = new Error("failed"),
      state = State.create<number>(null, error)

    expect(state.status).toBe("rejected")
    expect(state.rejected).toBe(error)
    expect(state.fulfilled).toBeNull()
  })

  it("tracks a promise that fulfills", async () => {
    const state = State.create<number>(Promise.resolve(7))

    expect(state.status).toBe("pending")
    expect(state.pending).toBe(true)
    expect(await state.promise).toBe(7)
    expect(state.status).toBe("fulfilled")
    expect(state.fulfilled).toBe(7)
  })

  it("tracks a promise passed as the value", async () => {
    const state = State.create<number>(
      null,
      undefined,
      Promise.resolve(8) as never
    )

    expect(state.pending).toBe(true)
    expect(await state.promise).toBe(8)
    expect(state.fulfilled).toBe(8)
  })

  it("tracks a promise that rejects", async () => {
    const error = new Error("late"),
      state = State.create<number>(Promise.reject(error))

    await expect(state.promise).rejects.toBe(error)
    expect(state.status).toBe("rejected")
    expect(state.rejected).toBe(error)
  })
})
