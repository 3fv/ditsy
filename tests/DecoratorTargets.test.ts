import "reflect-metadata"
import { describe, expect, it } from "@jest/globals"
import { Inject, Optional } from "@3fv/ditsy"

describe("Decorator targets", () => {
  it("rejects @Inject on a parameter of a method", () => {
    expect(() => {
      /** A class that injects into a method parameter. */
      class OnMethod {
        /** Takes an injected parameter. */
        take(@Inject("text") _text: string) {}
      }
      return OnMethod
    }).toThrow(/^@Inject is not valid here \[/)
  })

  it("rejects @Optional on a parameter of a method", () => {
    expect(() => {
      /** A class that marks a method parameter optional. */
      class OnMethod {
        /** Takes an optional parameter. */
        take(@(Optional() as ParameterDecorator) _text: string) {}
      }
      return OnMethod
    }).toThrow(/^@Optional is not valid here \[/)
  })

  it("rejects an @Inject that names undefined", () => {
    expect(() => {
      /** A class that injects an undefined id. */
      class Undefined {
        /** Holds the injected text. */
        constructor(
          /** The text injected. */
          @Inject(undefined) _text: string
        ) {}
      }
      return Undefined
    }).toThrow(/^Undefined id passed to @Inject \[/)
  })

  it("rejects @Inject twice on a property", () => {
    expect(() => {
      /** A class that injects a property twice. */
      class Twice {
        /** Injected twice. */
        @Inject("a")
        @Inject("b")
        text: string
      }
      return Twice
    }).toThrow("Can not inject a property twice")
  })

  it("rejects @Inject twice on one constructor parameter", () => {
    expect(() => {
      /** A class that injects a parameter twice. */
      class Twice {
        /** Injects the parameter twice. */
        constructor(@Inject("a") @Inject("b") _text: string) {}
      }
      return Twice
    }).toThrow(/^@Inject applied multiple times to the same parameter \[/)
  })

  it("rejects @Optional twice on one constructor parameter", () => {
    expect(() => {
      /** A class that marks a parameter optional twice. */
      class Twice {
        /** Marks the parameter optional twice. */
        constructor(@Optional() @Optional() _text: string) {}
      }
      return Twice
    }).toThrow(/^@Optional applied multiple times to the same parameter \[/)
  })
})
