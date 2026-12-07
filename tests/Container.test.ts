import "reflect-metadata"
import { describe, expect, it } from "@jest/globals"
import {
  CONTAINER_ID,
  Container,
  Injectable,
  InjectContainer,
  Scope
} from "@3fv/ditsy"
import { captureError, createLater } from "./helpers/timerUtils"

/** A decorated class to bind. */
@Injectable()
class Service {
  /** The text the instance holds. */
  name = "service"
}

/** A class that carries no `@Injectable`. */
class Plain {}

/** An abstract id with a class to bind to it. */
abstract class Port {
  /** The text the port gives. */
  abstract name(): string
}

/** The class bound to `Port`. */
@Injectable()
class Adapter extends Port {
  /** @inheritDoc */
  name() {
    return "adapter"
  }
}

/** A fixture that is given the container. */
@Injectable()
class NeedsContainer {
  /** Holds the container. */
  constructor(
    /** The container the fixture is given. */
    @InjectContainer() readonly container: Container
  ) {}
}

describe("Container binding", () => {
  it("binds itself under the container id", async () => {
    const container = await new Container().whenReady()

    expect(container.get(CONTAINER_ID)).toBe(container)
  })

  it("lists the ids it binds", () => {
    const container = new Container()
      .bindConstant("a", 1)
      .bindClass(Service)
      .bindFactory("f", () => 2)

    expect(container.allKeys).toEqual([CONTAINER_ID, "a", Service, "f"])
  })

  it("rejects an id that is already bound", () => {
    const container = new Container().bindConstant("a", 1)

    expect(() => container.bindConstant("a", 2)).toThrow(
      "InjectableId conflicts: a"
    )
  })

  it("rejects an alias that is already bound", () => {
    const container = new Container().bindConstant("a", 1)

    expect(() =>
      container.bindFactory("b", () => 2, { aliases: ["x", "a"] })
    ).toThrow("InjectableId conflicts: a")
  })

  it("binds the aliases of a binding to the same value", async () => {
    const container = await new Container()
      .bindFactory("b", () => ({ n: 1 }), {
        scope: "singleton",
        aliases: ["x", "y"]
      })
      .resolveAll()

    expect(container.get("x")).toBe(container.get("b"))
    expect(container.get("y")).toBe(container.get("b"))
  })

  it("takes null aliases as none", async () => {
    const container = await new Container()
      .bindFactory("b", () => 1, { aliases: null })
      .resolveAll()

    expect(container.get("b")).toBe(1)
  })

  it("binds a class under an id of its own", async () => {
    const container = await new Container()
        .bindClass("service", Service)
        .bindClass(Port, Adapter)
        .resolveAll(),
      port: Port = container.get(Port)

    expect(container.get<Service>("service")).toBeInstanceOf(Service)
    expect(port).toBeInstanceOf(Adapter)
    expect(port.name()).toBe("adapter")
  })

  it("binds a class under the id its options name", async () => {
    const container = await new Container()
      .bindClass(Port, Adapter, { id: "named" })
      .resolveAll()

    expect(container.get("named")).toBeInstanceOf(Adapter)
    expect(container.isIdKnown(Port)).toBe(false)
  })

  it("binds a class under the id its second argument names", async () => {
    const container = await new Container()
      .bindClass(Adapter, { id: "named" })
      .resolveAll()

    expect(container.get("named")).toBeInstanceOf(Adapter)
    expect(container.isIdKnown(Adapter)).toBe(false)
  })

  it("binds a class with options", async () => {
    const container = await new Container()
      .bindClass(Service, { scope: "singleton" })
      .resolveAll()

    expect(container.get(Service)).toBe(container.get(Service))
  })

  it("makes a new instance of an instance scoped class each time", async () => {
    const container = await new Container().bindClass(Service).resolveAll()

    expect(container.get(Service)).not.toBe(container.get(Service))
  })

  it("rejects a class that is not decorated", () => {
    expect(() => new Container().bindClass(Plain)).toThrow(
      /^Class not decorated with @Injectable \[/
    )
  })

  it("rejects a binding without a class or an id", () => {
    expect(() => new Container().bindClass("id", null)).toThrow(
      "Class constructor/id could not be established"
    )
    expect(() => new Container().bindClass(1 as never, 2 as never)).toThrow(
      "Class constructor/id could not be established"
    )
  })

  it("gives a class the container it is injected", async () => {
    const container = await new Container()
      .bindClass(NeedsContainer)
      .resolveAll()

    expect(container.get(NeedsContainer).container).toBe(container)
  })

  it("rejects a binding once resolution has begun", async () => {
    const container = new Container()
    expect(container.isBindable).toBe(true)

    await container.whenReady()

    expect(container.isBindable).toBe(false)
    expect(() => container.bindConstant("late", 1)).toThrow(/Once resolution/)
    expect(() => container.bindFactory("late", () => 1)).toThrow(
      /Once resolution/
    )
    expect(() => container.bindAsyncFactory("late", async () => 1)).toThrow(
      /Once resolution/
    )
    expect(() => container.bindClass(Service)).toThrow(/Once resolution/)
  })
})

describe("Container lookup", () => {
  it("fails to get an id that is not bound", async () => {
    const container = await new Container().whenReady()

    expect(() => container.get("missing")).toThrow("Symbol not bound: missing")
  })

  it("fails to resolve an id that is not bound", async () => {
    const container = new Container(),
      error = await captureError(container.resolve("missing"))

    expect(error.message).toBe("Symbol not bound: missing")
  })

  it("fails to get before it is ready", () => {
    expect(() => new Container().get(CONTAINER_ID)).toThrow(
      "Container has not finished initializing"
    )
  })

  it("rethrows the error a factory throws", async () => {
    const container = await new Container()
      .bindFactory("broken", () => {
        throw new Error("broken factory")
      })
      .whenReady()

    expect(() => container.get("broken")).toThrow("broken factory")
    expect((await captureError(container.resolve("broken"))).message).toBe(
      "broken factory"
    )
  })

  it("refuses a synchronous get of an asynchronous tree", async () => {
    const container = await new Container()
      .bindAsyncFactory("slow", () => createLater(() => 1))
      .whenReady()

    expect(() => container.get("slow")).toThrow(
      /^Synchronous request on unresolved asynchronous dependency tree: slow/
    )
    expect(await container.resolve("slow")).toBe(1)
  })

  it("resolves a value that is not asynchronous", async () => {
    const container = new Container().bindConstant("a", 1)

    expect(await container.resolve("a")).toBe(1)
  })

  it("knows the ids it binds, and those of its parents on request", () => {
    const parent = new Container().bindConstant("parent", 1),
      child = new Container(parent).bindConstant("child", 2)

    expect(child.isIdKnown("child")).toBe(true)
    expect(child.isIdKnown("parent")).toBe(false)
    expect(child.isIdKnown("parent", true)).toBe(true)
    expect(child.isIdKnown("other", true)).toBe(false)
    expect(parent.isIdKnown("other", true)).toBe(false)
  })

  it("gets the services of its parent", async () => {
    const parent = new Container().bindConstant("parent", 1),
      child = await new Container(parent).whenReady()

    expect(child.get("parent")).toBe(1)
    expect(await child.resolve("parent")).toBe(1)
    expect(() => child.get("missing")).toThrow("Symbol not bound: missing")
  })

  it("reports whether it is ready", async () => {
    const container = new Container()
    expect(container.isReady).toBe(false)

    await container.resolveAll()

    expect(container.isReady).toBe(true)
  })
})

describe("Container removal", () => {
  it("removes a binding", () => {
    const container = new Container().bindConstant("a", 1)

    container.removeBinding("a")

    expect(container.isIdKnown("a")).toBe(false)
  })

  it("removes a binding from a container without a parent", () => {
    const container = new Container().bindConstant("a", 1)

    expect(() => container.removeBinding("a", true)).not.toThrow()
    expect(container.isIdKnown("a")).toBe(false)
  })

  it("removes a binding from its parents on request", () => {
    const parent = new Container().bindConstant("a", 1),
      child = new Container(parent).bindConstant("a", 2)

    child.removeBinding("a", true)

    expect(child.isIdKnown("a")).toBe(false)
    expect(parent.isIdKnown("a")).toBe(false)
  })

  it("keeps the binding of its parent by default", () => {
    const parent = new Container().bindConstant("a", 1),
      child = new Container(parent).bindConstant("a", 2)

    child.removeBinding("a")

    expect(parent.isIdKnown("a")).toBe(true)
  })

  it("refuses to remove a binding once resolution has begun", async () => {
    const container = await new Container().bindConstant("a", 1).whenReady()

    expect(() => container.removeBinding("a")).toThrow(/Once resolution/)
  })
})

describe("Container scope", () => {
  it("takes the scope of a class from its @Scope", async () => {
    /** A singleton by its scope decorator. */
    @Injectable()
    @Scope("singleton")
    class Shared {}

    const container = await new Container().bindClass(Shared).resolveAll()

    expect(container.get(Shared)).toBe(container.get(Shared))
  })
})
