import "reflect-metadata"
import { describe, expect, it } from "@jest/globals"
import {
  ClassConstructor,
  Container,
  Factory,
  Inject,
  Injectable,
  Optional,
  OnErrorCallback,
  PostConstruct,
  REFLECT_PARAMS
} from "@3fv/ditsy"
import { captureError, createLater, failLater } from "./helpers/timerUtils"

/** A value to hand around. */
class Value {
  /** The text the instance holds. */
  name = "value"
}

/** What a handler is given about a failure. */
interface HandlerCall {
  /** The id that failed. */
  // unknown-boundary: a handler is given ids of any type
  id: unknown

  /** The error that was thrown. */
  error: Error

  /** The object a failed `@PostConstruct` was invoked on. */
  // unknown-boundary: a handler is given the instances of any class
  value: unknown
}

/** Creates a handler that records its calls, and answers with `answer`. */
// unknown-boundary: a handler is given makers of any kind
function createHandler<T>(
  calls: HandlerCall[],
  answer: () => T | Error | void
): OnErrorCallback<T, unknown> {
  return (_injector, id, _maker, error, value) => {
    calls.push({ id, error, value })
    return answer()
  }
}

/** Creates the error the tests throw. */
function createBoom() {
  return new Error("boom")
}

/** Expects getting `clazz`, whose handler answers with an error, to throw that error. */
async function expectHandlerError(clazz: ClassConstructor<object>) {
  const container = await new Container()
    .bindClass(clazz, {
      onError: createHandler([], () => new Error("replaced"))
    })
    .whenReady()

  expect(() => container.get(clazz)).toThrow("replaced")
}

describe("Factory provider errors", () => {
  /** Binds a factory that throws, with a handler that gives `answer`. */
  const bindBroken = (answer: () => Value | Error | void) => {
    const calls: HandlerCall[] = [],
      container = new Container().bindFactory(
        "value",
        () => {
          throw createBoom()
        },
        { onError: createHandler(calls, answer) }
      )
    return { calls, container }
  }

  it("lets a handler provide a replacement", async () => {
    const replacement = new Value(),
      { calls, container } = bindBroken(() => replacement)

    await container.whenReady()

    expect(container.get("value")).toBe(replacement)
    expect(calls).toHaveLength(1)
    expect(calls[0].id).toBe("value")
    expect(calls[0].error.message).toBe("boom")
  })

  it("throws the error a handler gives back", async () => {
    const { container } = bindBroken(() => new Error("replaced"))

    await container.whenReady()

    expect(() => container.get("value")).toThrow("replaced")
  })

  it("throws the original error when a handler has no opinion", async () => {
    const { container } = bindBroken(() => undefined)

    await container.whenReady()

    expect(() => container.get("value")).toThrow("boom")
  })

  it("takes null as a replacement", async () => {
    const { container } = bindBroken(() => null)

    await container.whenReady()

    expect(container.get("value")).toBeNull()
  })

  it("takes an object shaped like an error as an error", async () => {
    const { container } = bindBroken(
      () => ({ message: "shaped", stack: "stack" }) as never
    )

    await container.whenReady()

    expect(() => container.get("value")).toThrow(
      expect.objectContaining({ message: "shaped" })
    )
  })

  it("takes any other value as a replacement", async () => {
    const { container } = bindBroken(() => "text" as never)

    await container.whenReady()

    expect(container.get("value")).toBe("text")
  })

  it("fails the container when a singleton factory throws", async () => {
    const container = new Container().bindFactory(
        "value",
        () => {
          throw createBoom()
        },
        { scope: "singleton" }
      ),
      error = await captureError(container.resolveAll())

    expect(error.message).toBe("boom")
  })
})

describe("Asynchronous factory errors", () => {
  /** Binds an asynchronous factory that fails, with a handler that gives `answer`. */
  const bindBroken = (answer: () => Value | Error | void) =>
    new Container().bindAsyncFactory("value", () => failLater("late boom"), {
      onError: createHandler([], answer)
    })

  it("rejects with the original error when a handler has no opinion", async () => {
    const error = await captureError(
      bindBroken(() => undefined).resolve("value")
    )

    expect(error.message).toBe("late boom")
  })

  it("rejects with the error a handler gives back", async () => {
    const error = await captureError(
      bindBroken(() => new Error("replaced")).resolve("value")
    )

    expect(error.message).toBe("replaced")
  })

  it("rejects with an object shaped like an error", async () => {
    const error = await captureError(
      bindBroken(
        () => ({ message: "shaped", stack: "stack" }) as never
      ).resolve("value")
    )

    expect(error.message).toBe("shaped")
  })

  it("resolves with the replacement of a handler", async () => {
    const replacement = new Value(),
      value = await bindBroken(() => replacement).resolve("value")

    expect(value).toBe(replacement)
  })
})

describe("Class provider errors", () => {
  /** A class whose constructor throws. */
  @Injectable()
  class BrokenConstructor {
    /** Always throws. */
    constructor() {
      throw createBoom()
    }
  }

  it("throws the error of a constructor", async () => {
    const container = await new Container()
      .bindClass(BrokenConstructor)
      .whenReady()

    expect(() => container.get(BrokenConstructor)).toThrow("boom")
  })

  it("lets a handler replace a class that could not be made", async () => {
    const calls: HandlerCall[] = [],
      replacement = Object.create(BrokenConstructor.prototype),
      container = await new Container()
        .bindClass(BrokenConstructor, {
          onError: createHandler(calls, () => replacement)
        })
        .whenReady()

    expect(container.get(BrokenConstructor)).toBe(replacement)
    expect(calls[0].error.message).toBe("boom")
  })

  it("throws the error a handler gives back", async () => {
    await expectHandlerError(BrokenConstructor)
  })
})

describe("PostConstruct errors", () => {
  /** A class whose synchronous `@PostConstruct` throws. */
  @Injectable()
  class BrokenStart {
    /** Always throws. */
    @PostConstruct()
    init(): void {
      throw createBoom()
    }
  }

  it("throws the error of a synchronous method", async () => {
    const container = await new Container().bindClass(BrokenStart).whenReady()

    expect(() => container.get(BrokenStart)).toThrow("boom")
  })

  it("lets a handler replace the instance whose method threw", async () => {
    const calls: HandlerCall[] = [],
      replacement = new BrokenStart(),
      container = await new Container()
        .bindClass(BrokenStart, {
          onError: createHandler(calls, () => replacement)
        })
        .whenReady(),
      made = container.get(BrokenStart)

    expect(made).toBe(replacement)
    expect(calls[0].value).toBeInstanceOf(BrokenStart)
    expect(calls[0].value).not.toBe(replacement)
  })

  it("throws the error a handler gives back", async () => {
    await expectHandlerError(BrokenStart)
  })

  it("waits for a promise a method returns without declaring it", async () => {
    /** A class whose method returns a promise its signature does not declare. */
    @Injectable()
    class Untyped {
      /** The text set once the method completes. */
      text = ""

      /** Completes later. */
      @PostConstruct()
      init() {
        return createLater(() => {
          this.text = "ready"
        })
      }
    }

    const container = await new Container().bindClass(Untyped).whenReady()

    expect(() => container.get(Untyped)).toThrow(
      /^Synchronous request on unresolved asynchronous dependency tree/
    )
    expect((await container.resolve(Untyped)).text).toBe("ready")
  })

  it("waits for an object with a then method an asynchronous method returns", async () => {
    /** A class whose asynchronous method returns a thenable that is not a promise. */
    @Injectable()
    class Thenable {
      /** The text set once the method completes. */
      text = ""

      /** Returns something that is only shaped like a promise. */
      @PostConstruct()
      init(): Promise<void> {
        return {
          then: (resolve: () => void) => {
            this.text = "ready"
            resolve()
          }
        } as never
      }
    }

    const container = await new Container().bindClass(Thenable).whenReady()

    expect((await container.resolve(Thenable)).text).toBe("ready")
  })

  it("does not wait for a value an asynchronous method returns that is no promise", async () => {
    /** A class whose asynchronous method returns a value that is no promise. */
    @Injectable()
    class NotAPromise {
      /** Returns a plain object. */
      @PostConstruct()
      init(): Promise<void> {
        return {} as never
      }
    }

    const container = await new Container().bindClass(NotAPromise).whenReady()

    expect(container.get(NotAPromise)).toBeInstanceOf(NotAPromise)
  })

  it("rejects when the method of a class that waits for a dependency throws", async () => {
    /** A class that waits for an asynchronous dependency, and whose method throws. */
    @Injectable()
    class WaitsThenBreaks {
      /** Holds the dependency. */
      constructor(
        /** The dependency. */
        @Inject("slow") readonly slow: number
      ) {
        expect(slow).toBe(1)
      }

      /** Always throws. */
      @PostConstruct()
      init(): void {
        throw createBoom()
      }
    }

    const container = new Container()
        .bindAsyncFactory("slow", () => createLater(() => 1))
        .bindClass(WaitsThenBreaks),
      error = await captureError(container.resolve(WaitsThenBreaks))

    expect(error.message).toBe("boom")
  })

  it("resolves a class that waits for a dependency and for its method", async () => {
    /** A class that waits for an asynchronous dependency and its own method. */
    @Injectable()
    class WaitsThenWaits {
      /** The text set once the method completes. */
      text = ""

      /** Holds the dependency. */
      constructor(
        /** The dependency. */
        @Inject("slow") readonly slow: number
      ) {}

      /** Completes later. */
      @PostConstruct()
      async init(): Promise<void> {
        await createLater(() => this.slow)
        this.text = "ready"
      }
    }

    const container = new Container()
        .bindAsyncFactory("slow", () => createLater(() => 1))
        .bindClass(WaitsThenWaits),
      made = await container.resolve(WaitsThenWaits)

    expect(made.text).toBe("ready")
  })
})

describe("Constructor parameters", () => {
  it("injects the id a parameter names", async () => {
    /** A class that names the id of a parameter. */
    @Injectable()
    class Named {
      /** Holds the injected text. */
      constructor(
        /** The text injected. */
        @Inject("text") readonly text: string
      ) {}
    }

    const container = await new Container()
      .bindConstant("text", "injected")
      .bindClass(Named)
      .whenReady()

    expect(container.get(Named).text).toBe("injected")
  })

  it("supplies the default of an optional parameter that is not bound", async () => {
    /** A class with an optional parameter. */
    @Injectable()
    class WithOptional {
      /** Holds the optional text. */
      constructor(
        /** The text, or its default. */
        @Inject("text") @Optional("fallback") readonly text: string
      ) {}
    }

    const container = await new Container().bindClass(WithOptional).whenReady()

    expect(container.get(WithOptional).text).toBe("fallback")
  })

  it("fails when a required parameter is not bound", async () => {
    /** A class with a required parameter that is not bound. */
    @Injectable()
    class WithRequired {
      /** Holds the required value. */
      constructor(
        /** The value. */
        readonly value: Value
      ) {}
    }

    const container = await new Container().bindClass(WithRequired).whenReady()

    expect(() => container.get(WithRequired)).toThrow(/^Symbol not bound: /)
  })

  it("fails with the error of a parameter that cannot be made", async () => {
    /** A class that depends on a service that cannot be made. */
    @Injectable()
    class Dependent {
      /** Holds the dependency. */
      constructor(
        /** The dependency. */
        @Inject("broken") readonly broken: Value
      ) {}
    }

    const container = await new Container()
      .bindFactory("broken", () => {
        throw createBoom()
      })
      .bindClass(Dependent)
      .whenReady()

    expect(() => container.get(Dependent)).toThrow("boom")
  })

  it("fails when a parameter has no type", async () => {
    /** A class whose parameter type is lost, as a circular import would. */
    @Injectable()
    class Circular {
      /** Holds the lost parameter. */
      constructor(
        /** The parameter whose type is lost. */
        readonly lost: Value
      ) {}
    }
    Reflect.defineMetadata(REFLECT_PARAMS, [undefined], Circular)

    const container = await new Container().bindClass(Circular).whenReady()

    expect(() => container.get(Circular)).toThrow(
      /^Injection error\. Recursive dependency in constructor for /
    )
  })
})

describe("Factory methods", () => {
  /** A class made by a synchronous factory method. */
  // factory: the container binds the class, so it needs a constructor it can name
  @Injectable()
  class Sync {
    /** The text the instance holds. */
    text = "made"

    /** Makes the instance. */
    @Factory()
    static create(): Sync {
      return new Sync()
    }
  }

  /** A class made by an asynchronous factory method. */
  // factory: the container binds the class, so it needs a constructor it can name
  @Injectable()
  class Slow {
    /** The text the instance holds. */
    text = "made"

    /** Makes the instance later. */
    @Factory()
    static create(): Promise<Slow> {
      return createLater(() => new Slow())
    }
  }

  /** A class whose factory method makes something else. */
  // factory: the container binds the class, so it needs a constructor it can name
  @Injectable()
  class Wrong {
    /** Makes a value that is not an instance. */
    @Factory()
    static create(): Wrong {
      return new Value() as never
    }
  }

  /** A class whose asynchronous factory method makes something else. */
  // factory: the container binds the class, so it needs a constructor it can name
  @Injectable()
  class WrongLater {
    /** Makes a value that is not an instance, later. */
    @Factory()
    static create(): Promise<WrongLater> {
      return createLater(() => new Value() as never)
    }
  }

  /** An abstract id. */
  abstract class Base {
    /** The text the instance holds. */
    abstract text(): string
  }

  /** The class a factory method makes in place of the one bound. */
  class Other extends Base {
    /** @inheritDoc */
    text() {
      return "other"
    }
  }

  /** A class bound to `Base` whose factory method makes an `Other`. */
  // factory: the container binds the class, so it needs a constructor it can name
  @Injectable()
  class Bound extends Base {
    /** @inheritDoc */
    text() {
      return "bound"
    }

    /** Makes an instance of the abstract id instead. */
    @Factory()
    static create(): Base {
      return new Other()
    }
  }

  it("makes an instance with a synchronous method", async () => {
    const container = await new Container().bindClass(Sync).whenReady()

    expect(container.get(Sync).text).toBe("made")
  })

  it("makes an instance with an asynchronous method", async () => {
    const container = await new Container().bindClass(Slow).whenReady()

    expect((await container.resolve(Slow)).text).toBe("made")
  })

  it("accepts an instance of the id the class is bound to", async () => {
    const container = await new Container().bindClass(Base, Bound).whenReady()

    expect(container.get(Base).text()).toBe("other")
  })

  it("rejects a synchronous method that makes another type", async () => {
    const container = await new Container().bindClass(Wrong).whenReady()

    expect(() => container.get(Wrong)).toThrow(
      /^Factory result value is not an instanceof class: Wrong/
    )
  })

  it("rejects a synchronous method that makes another type for an id that is not a class", async () => {
    const container = await new Container()
      .bindClass("wrong", Wrong)
      .whenReady()

    expect(() => container.get("wrong")).toThrow(
      /^Factory result value is not an instanceof class: Wrong/
    )
  })

  it("rejects an asynchronous method that makes another type", async () => {
    const container = await new Container().bindClass(WrongLater).whenReady(),
      error = await captureError(container.resolve(WrongLater))

    expect(error.message).toMatch(
      /^Factory result value is not an instanceof class: WrongLater/
    )
  })

  it("fails when the factory method is gone", async () => {
    /** A class whose factory method is removed after it is decorated. */
    // factory: the container binds the class, so it needs a constructor it can name
    @Injectable()
    class Gone {
      /** Removed below. */
      @Factory()
      static create(): Gone {
        return new Gone()
      }
    }
    Reflect.deleteProperty(Gone, "create")

    const container = await new Container().bindClass(Gone).whenReady()

    expect(() => container.get(Gone)).toThrow(
      "Factory method not found: create"
    )
  })
})
