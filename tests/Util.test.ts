import { describe, expect, it, jest } from "@jest/globals"
import {
  createWarn,
  createWarnDefaultOptions,
  idHint,
  isId,
  isNotDefined,
  isNotEmpty,
  targetHint,
  warn
} from "@3fv/ditsy/util"

/** The warnings a `write` mock received. */
type Written = (string | number)[][]

/** Creates a `write` that records into `written`. */
function createRecorder(written: Written) {
  return (...args: (string | number)[]) => {
    written.push(args)
  }
}

describe("warn", () => {
  it("writes the arguments of a warning in development", () => {
    const written: Written = [],
      warnNow = createWarn({
        dev: true,
        env: {},
        write: createRecorder(written)
      })

    warnNow(true, "first", 2)

    expect(written).toEqual([["first", 2]])
  })

  it("writes a test that is not a boolean as the first argument", () => {
    const written: Written = [],
      warnNow = createWarn({
        dev: true,
        env: {},
        write: createRecorder(written)
      })

    warnNow("Failed to construct", "A")

    expect(written).toEqual([["Failed to construct", "A"]])
  })

  it("writes nothing for a falsy test", () => {
    const written: Written = [],
      warnNow = createWarn({
        dev: true,
        env: {},
        write: createRecorder(written)
      })

    warnNow(false, "ignored")
    warnNow(null, "ignored")

    expect(written).toEqual([])
  })

  it("writes nothing outside development", () => {
    const written: Written = [],
      warnNow = createWarn({
        dev: false,
        env: {},
        write: createRecorder(written)
      })

    warnNow(true, "ignored")

    expect(written).toEqual([])
  })

  it("writes nothing in a Jest worker", () => {
    const written: Written = [],
      warnNow = createWarn({
        dev: true,
        env: { JEST_WORKER_ID: "1" },
        write: createRecorder(written)
      })

    warnNow(true, "ignored")

    expect(written).toEqual([])
  })

  it("defaults to the console and the process environment", () => {
    const spy = jest.spyOn(console, "warn").mockImplementation(() => {}),
      options = createWarnDefaultOptions()

    options.write("a warning", 1)

    expect(spy).toHaveBeenCalledWith("a warning", 1)
    expect(options.env).toBe(process.env)
    spy.mockRestore()
  })

  it("is silent in this Jest worker", () => {
    const spy = jest.spyOn(console, "warn").mockImplementation(() => {})

    warn(true, "silent")

    expect(spy).not.toHaveBeenCalled()
    spy.mockRestore()
  })
})

describe("hints", () => {
  /** A class to name. */
  class Named {}

  it("names a function by its name, and anything else by its string", () => {
    expect(targetHint(Named)).toBe("Named")
    expect(targetHint("text")).toBe("text")
    expect(targetHint(undefined)).toBeUndefined()
  })

  it("names an id", () => {
    expect(idHint(Named)).toBe("Named")
    expect(idHint("text")).toBe("text")
    expect(idHint(Symbol("sym"))).toBe("Symbol(sym)")
  })

  it("recognizes an id", () => {
    expect(isId("text")).toBe(true)
    expect(isId(Symbol("sym"))).toBe(true)
    expect(isId(Named)).toBe(true)
    expect(isId(1)).toBe(false)
    expect(isId(new Named())).toBe(false)
  })

  it("negates the defined and empty checks", () => {
    expect(isNotDefined(null)).toBe(true)
    expect(isNotDefined(0)).toBe(false)
    expect(isNotEmpty([])).toBe(false)
    expect(isNotEmpty([1])).toBe(true)
  })
})
