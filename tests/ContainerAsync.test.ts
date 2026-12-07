import "reflect-metadata"
import { describe, expect, it } from "@jest/globals"
import {
  Container,
  ErrorReason,
  Injectable,
  ClassConstructor,
  PostConstruct,
  ProviderOptions,
  Scope
} from "@3fv/ditsy"
import { captureError, createLater, failLater } from "./helpers/timerUtils"

/** A value an asynchronous factory makes. */
class Fetched {
  /** Holds the number. */
  constructor(
    /** The number the instance holds. */
    readonly c: number
  ) {}
}

/** A value an asynchronous factory makes, which a fixture depends on. */
class Made {
  /** The text the instance holds. */
  a = "A"
}

/** A fixture that waits for an asynchronous `@PostConstruct`. */
@Injectable()
class SlowStart {
  /** Set by the `@PostConstruct` method. */
  a: string

  /** Sets `a` after a delay. */
  @PostConstruct()
  init(): Promise<void> {
    return createLater(() => {
      this.a = "A"
    })
  }
}

/** A fixture that depends on a value, which may be asynchronous. */
@Injectable()
class NeedsFetched {
  /** Holds the value it depends on. */
  constructor(
    /** The value the instance depends on. */
    readonly a: Made
  ) {}
}

/** A container with `NeedsFetched` and a `Made` that fails to be made. */
function createFailingContainer(options: ProviderOptions<Made> = {}) {
  return new Container()
    .bindClass(NeedsFetched)
    .bindAsyncFactory(Made, () => failLater("Unable to create A"), options)
}

/** The grandchild of a container that binds `"A"` to an asynchronous singleton. */
function createHierarchy() {
  const root = new Container().bindAsyncFactory(
    "A",
    () => createLater(() => new Fetched(1)),
    { scope: "singleton" }
  )

  return new Container(new Container(root))
}

/** A container with a singleton `Fetched`, and the time its asynchronous factory was asked. */
interface TimedContainer {
  /** The container. */
  container: Container

  /** When the factory was asked for the value. */
  requested: Date
}

/** Creates a container whose singleton `Fetched` takes a while to make. */
function createTimedContainer(): TimedContainer {
  const timed: TimedContainer = { container: new Container(), requested: null }

  timed.container.bindAsyncFactory(
    Fetched,
    async () => {
      timed.requested = new Date()
      return createLater(() => new Fetched(1))
    },
    { scope: "singleton" }
  )
  return timed
}

/** A container with every class bound. */
function bindClasses(...classes: ClassConstructor<object>[]) {
  const container = new Container()
  classes.forEach(clazz => container.bindClass(clazz))
  return container
}

describe("Async factories", () => {
  it("Should support delayed retrieval", async () => {
    const timed = createTimedContainer(),
      a = await timed.container.resolve(Fetched),
      end = new Date()

    expect(end.getTime() - timed.requested.getTime()).toBeGreaterThanOrEqual(20)
    expect(a.c).toEqual(1)
  })

  it("Should support async initialization", async () => {
    const timed = createTimedContainer()

    await timed.container.whenReady()
    const end = new Date()

    expect(end.getTime() - timed.requested.getTime()).toBeGreaterThanOrEqual(20)
    expect(timed.container.get(Fetched).c).toEqual(1)
  })

  it("Should respect the resolveSingletons call contract", async () => {
    // All the other code binds to objects, lets bind to a number (which is perfectly valid).
    const fetchA = (n: number) =>
        createLater(() => {
          if (isNaN(n)) {
            throw new Error("Not a number")
          }
          return n
        }),
      container = new Container()
    container.bindAsyncFactory("A", () => fetchA(1), { scope: "singleton" })
    container.bindAsyncFactory("B", () => fetchA(NaN), { scope: "singleton" })

    const error = await captureError(container.whenReady())
    expect(error).toBeInstanceOf(ErrorReason)

    const reason = error as ErrorReason
    expect(reason.size).toBe(1)
    expect(reason.get("B")).toBeDefined()
    expect(reason.get("B").message).toBe("Not a number")
  })

  it("Should reject every whenReady() after a failed init", async () => {
    const container = new Container()
    container.bindAsyncFactory("B", () => failLater("boom"), {
      scope: "singleton"
    })

    const first = await captureError(container.whenReady())
    expect(first).toBeInstanceOf(ErrorReason)
    expect(await captureError(container.whenReady())).toBe(first)
  })

  it("Should throw if you request an unresolved dependency tree", async () => {
    const container = new Container()
    container.bindAsyncFactory(
      Fetched,
      () => createLater(() => new Fetched(1)),
      { scope: "singleton" }
    )

    expect(() => container.get(Fetched)).toThrow(
      /Container has not finished initializing/
    )
  })

  it("Should support sync Factory with async PostConstruct in the dependency chain as long as resolve is used", async () => {
    const container = new Container()
    container.bindClass(SlowStart, { scope: "singleton" })
    container.bindFactory(NeedsFetched, i => new NeedsFetched(i.get(SlowStart)))
    await container.whenReady() // This will resolve A which is an async singleton, so the factory will have immediate access to it.

    expect(container.get(NeedsFetched).a.a).toEqual("A")
  })

  it("Multiple async in dependency tree should all properly resolve", async () => {
    const container = new Container()
    container.bindClass(NeedsFetched)
    container.bindAsyncFactory(Made, () => createLater(() => new Made()))
    const b = await container.resolve(NeedsFetched)

    expect(b.a.a).toEqual("A")
  })

  it("Failure in async dependency tree should propagate", async () => {
    const container = createFailingContainer(),
      error = await captureError(container.resolve(NeedsFetched))

    expect(error).toBeInstanceOf(Error)
    expect(error.message).toBe("Unable to create A")
  })

  it("Failure in async dependency tree should invoke ErrorHandler", async () => {
    const container = createFailingContainer({
        onError: (_injector, id, _maker, _error, value) => {
          expect(value).toBeUndefined() // We didn't create it, so nothing should be passed.
          return new Error("Unable to recover " + (id as typeof Made).name)
        }
      }),
      error = await captureError(container.resolve(NeedsFetched))

    expect(error).toBeInstanceOf(Error)
    expect(error.message).toBe("Unable to recover Made")
  })

  it("Failure in async dependency tree should allow ErrorHandler to provide alternative", async () => {
    const container = createFailingContainer({
        onError: (_injector, _id, _maker, _error, value) => {
          expect(value).toBeUndefined() // We didn't create it, so nothing should be passed.
          return new Made()
        }
      }),
      b = await container.resolve(NeedsFetched)

    expect(b.a.a).toBe("A")
  })
})

describe("Container asynchronous hierarchy", () => {
  it("Should be able to get services from parent container", async () => {
    const grandChild = createHierarchy()
    await grandChild.whenReady()

    const a = grandChild.get<Fetched>("A")
    expect(a instanceof Fetched).toBeTruthy()
    expect(a.c).toEqual(1)
  })

  it("Should be able to get services from parent container", async () => {
    const a = await createHierarchy().resolve<Fetched>("A")

    expect(a instanceof Fetched).toBeTruthy()
    expect(a.c).toEqual(1)
  })
})

describe("Edge cases", () => {
  it("Should successfully invoke resolve even on a fully synchronous dependency tree", async () => {
    /** A synchronous singleton. */
    @Injectable()
    @Scope("singleton")
    class A {
      /** The text the instance holds. */
      a = "A"
    }

    /** A fixture that depends on the synchronous singleton. */
    @Injectable()
    class B {
      /** Holds the dependency. */
      constructor(
        /** The dependency. */
        readonly a: A
      ) {}
    }

    const container = bindClasses(A, B),
      b1 = await container.resolve(B)

    expect(b1 instanceof B).toBeTruthy()
    expect(b1.a.a).toEqual("A")
    const b2 = container.get(B)
    expect(b2 instanceof B).toBeTruthy()
  })
})

/** A fixture whose asynchronous `@PostConstruct` fails. */
@Injectable()
class FailingStart {
  /** The text the instance holds. */
  a = "A"

  /** Fails after a delay. */
  @PostConstruct()
  init(): Promise<void> {
    return failLater("Failed post construction of A")
  }
}

/** A fixture that depends on a `SlowStart`, and whose own `@PostConstruct` fails. */
@Injectable()
class FailingAfterStart {
  /** Holds the dependency. */
  constructor(
    /** The dependency. */
    readonly a: SlowStart
  ) {}

  /** Fails after a delay. */
  @PostConstruct()
  init(): Promise<void> {
    return failLater("Failed post construction of B")
  }
}

describe("Asynchronous error handling", () => {
  it("Async initialization followed by another Async PostConstruct which fails, should propagate the error", async () => {
    const container = bindClasses(SlowStart, FailingAfterStart),
      error = await captureError(container.resolve(FailingAfterStart))

    expect(error).toBeInstanceOf(Error)
    expect(error.message).toBe("Failed post construction of B")
  })

  it("Pending constructor parameters that subsequently fail, should propagate the error", async () => {
    /** A fixture that depends on the failing fixture. */
    @Injectable()
    class B {
      /** Holds the dependency. */
      constructor(
        /** The dependency. */
        readonly a: FailingStart
      ) {}
    }

    const container = bindClasses(FailingStart, B),
      error = await captureError(container.resolve(B))

    expect(error).toBeInstanceOf(Error)
    expect(error.message).toBe("Failed post construction of A")
  })
})
