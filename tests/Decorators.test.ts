import "reflect-metadata"
import { Deferred } from "@3fv/deferred"
import { describe, expect, it } from "@jest/globals"
import {
  _getPostResolveMetadata,
  _getInjectedIdAt,
  Inject,
  Injectable,
  Optional,
  PostConstruct,
  Singleton,
  Scope,
  Factory,
  FactoryMetadata,
  PostResolve,
  InjectContainer,
  PropertyInjectors,
  InjectableId,
  Container,
  ErrorReason,
  ProviderOptions,
  POSTCONSTRUCT_ASYNC_METADATA_KEY,
  POSTCONSTRUCT_SYNC_METADATA_KEY,
  REFLECT_PARAMS,
  INJECTABLE_METADATA_KEY,
  SCOPE_METADATA_KEY,
  FACTORY_METADATA_KEY,
  REFLECT_RETURN,
  REFLECT_TYPE,
  INJECT_METADATA_PROP_KEY,
  POSTRESOLVE_METADATA_KEY
} from "@3fv/ditsy"
import { captureError, createLater } from "./helpers/timerUtils"

/** Resolves after `ms` milliseconds. */
const delay = Deferred.delay

/** Records `label` in `returned` once `promise` resolves. */
async function record(
  promise: Promise<Container>,
  returned: string[],
  label: string
) {
  await promise
  returned.push(label)
}

describe("@PostResolve", () => {
  it("Should generate proper metadata", () => {
    /** The `A` fixture class. */
    class A {
      /** The `one` method of the fixture. */
      @PostResolve()
      public one() {}

      /** The `two` method of the fixture. */
      @PostResolve(5)
      public two() {}

      /** The `three` method of the fixture. */
      @PostResolve(-3)
      public three() {}
    }

    const expected = [
      { methodName: "one", priority: 0 },
      { methodName: "two", priority: 5 },
      { methodName: "three", priority: -3 }
    ]

    expect(Reflect.getOwnMetadata(POSTRESOLVE_METADATA_KEY, A)).toEqual(
      expected
    )
    expect(_getPostResolveMetadata(A)).toEqual(expected)
  })

  it("Should generate no metadata for an undecorated class", () => {
    /** The `A` fixture class. */
    class A {
      /** The `one` method of the fixture. */
      public one() {}
    }

    expect(_getPostResolveMetadata(A)).toEqual([])
  })

  it("Should include inherited methods, a subclass replacing the ones it decorates again", () => {
    /** The `Base` fixture class. */
    class Base {
      /** The `first` method of the fixture. */
      @PostResolve(1)
      public first() {}

      /** The `second` method of the fixture. */
      @PostResolve(2)
      public second() {}
    }

    /** The `Derived` fixture class. */
    class Derived extends Base {
      /** The `second` method of the fixture. */
      @PostResolve(9)
      public second() {}

      /** The `third` method of the fixture. */
      @PostResolve(3)
      public third() {}
    }

    expect(_getPostResolveMetadata(Base)).toEqual([
      { methodName: "first", priority: 1 },
      { methodName: "second", priority: 2 }
    ])
    expect(_getPostResolveMetadata(Derived)).toEqual([
      { methodName: "first", priority: 1 },
      { methodName: "second", priority: 9 },
      { methodName: "third", priority: 3 }
    ])
  })

  it("Should throw when applied multiple times to a method", () => {
    /** The `setup` helper. */
    function setup() {
      // noinspection JSUnusedLocalSymbols
      /** The `A` fixture class. */
      class _A {
        /** The `one` method of the fixture. */
        @PostResolve()
        @PostResolve(1)
        public one() {}
      }
    }

    expect(setup).toThrow(/^@PostResolve applied multiple times \[.+/)
  })

  it("Should throw when applied to static member", () => {
    /** The `setup` helper. */
    function setup() {
      // noinspection JSUnusedLocalSymbols
      /** The `A` fixture class. */
      class _A {
        /** The `one` method of the fixture. */
        @PostResolve()
        public static one() {}
      }
    }

    expect(setup).toThrow(/^@PostResolve not applied to instance method \[.+/)
  })

  it("Should throw when applied to an accessor", () => {
    /** The `setup` helper. */
    function setup() {
      // noinspection JSUnusedLocalSymbols
      /** The `A` fixture class. */
      class _A {
        /** The `one` method of the fixture. */
        @PostResolve()
        public get one() {
          return 1
        }
      }
    }

    expect(setup).toThrow(/^@PostResolve not applied to instance method \[.+/)
  })

  it("Should throw when the priority is not a number", () => {
    /** The `setup` helper. */
    // any-boundary: the test passes values that are not numbers
    function setup(priority: any) {
      return () => {
        // noinspection JSUnusedLocalSymbols
        /** The `A` fixture class. */
        class _A {
          /** The `one` method of the fixture. */
          @PostResolve(priority)
          public one() {}
        }
      }
    }

    expect(setup(NaN)).toThrow(/^@PostResolve priority is not a number \[.+/)
    expect(setup("1")).toThrow(/^@PostResolve priority is not a number \[.+/)
    expect(setup(null)).toThrow(/^@PostResolve priority is not a number \[.+/)
  })
})

// jscpd:ignore-start: each test declares its own decorated fixture classes so that it reads on its own; they differ in names, priorities and logged text
describe("Container @PostResolve", () => {
  it("Should invoke the method with the container once all services are resolved", async () => {
    const events = Array<string>()

    /** The `A` fixture class. */
    @Singleton()
    class A {
      /** The `ready` value of the fixture. */
      ready = false

      /** The `init` method of the fixture. */
      @PostConstruct()
      async init(): Promise<void> {
        await delay(15)
        this.ready = true
        events.push("A.init")
      }
    }

    /** The `B` fixture class. */
    @Singleton()
    class B {
      /** The `receiver` value of the fixture. */
      receiver: B
      /** The `resolvedWith` value of the fixture. */
      resolvedWith: Container
      /** The `wasReady` value of the fixture. */
      wasReady: boolean

      /** Creates the fixture. */
      constructor(/** The `a` value. */ readonly a: A) {
        events.push("B.constructor")
      }

      /** The `onResolved` method of the fixture. */
      @PostResolve()
      onResolved(container: Container) {
        events.push("B.onResolved")
        this.receiver = this
        this.resolvedWith = container
        this.wasReady = this.a.ready
      }
    }

    const container = new Container().bindClass(B).bindClass(A)

    expect(await container.resolveAll()).toBe(container)

    const b = container.get(B)
    expect(b.receiver).toBe(b)
    expect(b.resolvedWith).toBe(container)
    expect(b.wasReady).toBe(true)
    expect(events).toEqual(["A.init", "B.constructor", "B.onResolved"])
  })

  it("Should sequence the methods by priority, highest first", async () => {
    const order = Array<string>()

    /** The `Low` fixture class. */
    @Singleton()
    class Low {
      /** The `onResolved` method of the fixture. */
      @PostResolve(-10)
      onResolved() {
        order.push("low")
      }
    }

    /** The `Mixed` fixture class. */
    @Singleton()
    class Mixed {
      /** The `late` method of the fixture. */
      @PostResolve(-5)
      late() {
        order.push("mixed.late")
      }

      /** The `early` method of the fixture. */
      @PostResolve(5)
      early() {
        order.push("mixed.early")
      }
    }

    /** The `Default` fixture class. */
    @Singleton()
    class Default {
      /** The `onResolved` method of the fixture. */
      @PostResolve()
      onResolved() {
        order.push("default")
      }
    }

    /** The `High` fixture class. */
    @Singleton()
    class High {
      /** The `onResolved` method of the fixture. */
      @PostResolve(10)
      onResolved() {
        order.push("high")
      }
    }

    await new Container()
      .bindClass(Low)
      .bindClass(Mixed)
      .bindClass(Default)
      .bindClass(High)
      .resolveAll()

    expect(order).toEqual([
      "high",
      "mixed.early",
      "default",
      "mixed.late",
      "low"
    ])
  })

  it("Should keep binding order, then declaration order, for equal priorities", async () => {
    const order = Array<string>()

    /** The `A` fixture class. */
    @Singleton()
    class A {
      /** The `one` method of the fixture. */
      @PostResolve(1)
      one() {
        order.push("A.one")
      }

      /** The `two` method of the fixture. */
      @PostResolve(1)
      two() {
        order.push("A.two")
      }
    }

    /** The `B` fixture class. */
    @Singleton()
    class B {
      /** The `one` method of the fixture. */
      @PostResolve(1)
      one() {
        order.push("B.one")
      }
    }

    /** The `C` fixture class. */
    @Singleton()
    class C {
      /** The `one` method of the fixture. */
      @PostResolve()
      one() {
        order.push("C.one")
      }

      /** The `two` method of the fixture. */
      @PostResolve(1)
      two() {
        order.push("C.two")
      }
    }

    await new Container().bindClass(C).bindClass(A).bindClass(B).resolveAll()

    expect(order).toEqual(["C.two", "A.one", "A.two", "B.one", "C.one"])
  })

  it("Should wait for an asynchronous method before invoking the next", async () => {
    const events = Array<string>()

    /** The `A` fixture class. */
    @Singleton()
    class A {
      /** The `onResolved` method of the fixture. */
      @PostResolve(2)
      async onResolved() {
        events.push("A.start")
        await delay(25)
        events.push("A.end")
      }
    }

    /** The `B` fixture class. */
    @Singleton()
    class B {
      /** The `onResolved` method of the fixture. */
      @PostResolve(1)
      async onResolved() {
        events.push("B.start")
        await delay(10)
        events.push("B.end")
      }
    }

    /** The `C` fixture class. */
    @Singleton()
    class C {
      /** The `onResolved` method of the fixture. */
      @PostResolve()
      onResolved() {
        events.push("C")
      }
    }

    await new Container().bindClass(C).bindClass(B).bindClass(A).resolveAll()
    events.push("resolved")

    expect(events).toEqual([
      "A.start",
      "A.end",
      "B.start",
      "B.end",
      "C",
      "resolved"
    ])
  })

  it("Should not be ready, nor return the container, until the methods complete", async () => {
    let readyWhileRunning: boolean
    const gate = new Deferred<void>(),
      returned = Array<string>()

    /** The `A` fixture class. */
    @Singleton()
    class A {
      /** The `onResolved` method of the fixture. */
      @PostResolve()
      onResolved(container: Container) {
        readyWhileRunning = container.isReady
        return gate.promise
      }
    }

    const container = new Container().bindClass(A),
      first = record(container.resolveAll(), returned, "resolveAll")

    await delay(10)

    // A caller that arrives while the methods run waits for them as well.
    const second = record(container.whenReady(), returned, "whenReady")

    await delay(10)
    expect(readyWhileRunning).toBe(false)
    expect(container.isReady).toBe(false)
    expect(returned).toEqual([])

    gate.resolve()
    await Promise.all([first, second])

    expect(container.isReady).toBe(true)
    expect(returned.sort()).toEqual(["resolveAll", "whenReady"])
  })

  it("Should complete the methods before resolve() returns a service", async () => {
    /** The `A` fixture class. */
    @Singleton()
    class A {
      /** The `resolved` value of the fixture. */
      resolved = false

      /** The `onResolved` method of the fixture. */
      @PostResolve()
      async onResolved() {
        await delay(15)
        this.resolved = true
      }
    }

    const a = await new Container().bindClass(A).resolve(A)

    expect(a).toBeInstanceOf(A)
    expect(a.resolved).toBe(true)
  })

  it("Should let a method get and resolve services through the container it is passed", async () => {
    /** The `A` fixture class. */
    @Singleton()
    class A {
      /** The `b` value of the fixture. */
      b: B

      /** The `onResolved` method of the fixture. */
      @PostResolve()
      onResolved(container: Container) {
        this.b = container.get(B)
      }
    }

    /** The `B` fixture class. */
    @Singleton()
    class B {
      /** The `a` value of the fixture. */
      a: A

      /** The `onResolved` method of the fixture. */
      @PostResolve()
      async onResolved(container: Container) {
        this.a = await container.resolve(A)
      }
    }

    const container = await new Container()
        .bindClass(A)
        .bindClass(B)
        .resolveAll(),
      a = container.get(A),
      b = container.get(B)

    expect(a.b).toBe(b)
    expect(b.a).toBe(a)
  })

  it("Should invoke the methods once, however often the container is resolved", async () => {
    let count = 0

    /** The `A` fixture class. */
    @Singleton()
    class A {
      /** The `onResolved` method of the fixture. */
      @PostResolve()
      onResolved() {
        count++
      }
    }

    const container = new Container().bindClass(A)

    await Promise.all([
      container.resolveAll(),
      container.whenReady(),
      container.resolve(A)
    ])
    await container.resolveAll()
    await container.resolve(A)

    expect(count).toBe(1)
  })

  it("Should invoke the methods of an aliased binding once", async () => {
    let count = 0

    /** The `A` fixture class. */
    @Singleton()
    class A {
      /** The `onResolved` method of the fixture. */
      @PostResolve()
      onResolved() {
        count++
      }
    }

    const container = await new Container()
      .bindClass(A, { aliases: ["a", "alias"] })
      .resolveAll()

    expect(container.get("alias")).toBe(container.get(A))
    expect(count).toBe(1)
  })

  it("Should invoke the methods of an instance bound more than once only once", async () => {
    let count = 0

    /** The `Service` fixture class. */
    class Service {
      /** The `onResolved` method of the fixture. */
      @PostResolve()
      onResolved() {
        count++
      }
    }

    const service = new Service()

    await new Container()
      .bindConstant("one", service)
      .bindConstant("two", service)
      .resolveAll()

    expect(count).toBe(1)
  })

  it("Should invoke the methods of singletons bound as constants and by factories", async () => {
    const invoked = Array<string>()

    /** The `Service` fixture class. */
    class Service {
      /** Creates the fixture. */
      constructor(/** The `name` value. */ readonly name: string) {}

      /** The `onResolved` method of the fixture. */
      @PostResolve()
      onResolved() {
        invoked.push(this.name)
      }
    }

    await new Container()
      .bindConstant("constant", new Service("constant"))
      .bindFactory("factory", () => new Service("factory"), {
        scope: "singleton"
      })
      .bindAsyncFactory(
        "asyncFactory",
        async () => {
          await delay(10)
          return new Service("asyncFactory")
        },
        { scope: "singleton" }
      )
      .resolveAll()

    expect(invoked).toEqual(["constant", "factory", "asyncFactory"])
  })

  it("Should not invoke the methods of instance scoped bindings", async () => {
    let count = 0

    /** The `A` fixture class. */
    @Injectable()
    class A {
      /** The `onResolved` method of the fixture. */
      @PostResolve()
      onResolved() {
        count++
      }
    }

    const container = await new Container()
      .bindClass(A)
      .bindFactory("factory", () => new A())
      .resolveAll()

    expect(container.get(A)).toBeInstanceOf(A)
    expect(container.get("factory")).toBeInstanceOf(A)
    expect(count).toBe(0)
  })

  it("Should invoke inherited methods, and an overridden one once", async () => {
    const order = Array<string>()

    /** The `Base` fixture class. */
    class Base {
      /** The `first` method of the fixture. */
      @PostResolve(1)
      first() {
        order.push("Base.first")
      }

      /** The `second` method of the fixture. */
      @PostResolve(2)
      second() {
        order.push("Base.second")
      }
    }

    /** The `Derived` fixture class. */
    @Singleton()
    class Derived extends Base {
      /** The `second` method of the fixture. */
      @PostResolve(9)
      second() {
        order.push("Derived.second")
      }

      /** The `third` method of the fixture. */
      @PostResolve(3)
      third() {
        order.push("Derived.third")
      }
    }

    await new Container().bindClass(Derived).resolveAll()

    expect(order).toEqual(["Derived.second", "Derived.third", "Base.first"])
  })

  it("Should support a symbol named method", async () => {
    const onResolved = Symbol("onResolved")
    let invoked = false

    /** The `A` fixture class. */
    @Singleton()
    class A {
      /** The `onResolved` value of the fixture. */
      @PostResolve()
      [onResolved]() {
        invoked = true
      }
    }

    expect(_getPostResolveMetadata(A)).toEqual([
      { methodName: onResolved, priority: 0 }
    ])

    await new Container().bindClass(A).resolveAll()

    expect(invoked).toBe(true)
  })

  it("Should complete a parent container's methods before its child's", async () => {
    const order = Array<string>()
    let parentContainer: Container, childContainer: Container

    /** The `ParentService` fixture class. */
    @Singleton()
    class ParentService {
      /** The `onResolved` method of the fixture. */
      @PostResolve(-100)
      async onResolved(container: Container) {
        await delay(15)
        order.push("parent")
        parentContainer = container
      }
    }

    /** The `ChildService` fixture class. */
    @Singleton()
    class ChildService {
      /** The `parentService` value of the fixture. */
      parentService: ParentService

      /** The `onResolved` method of the fixture. */
      @PostResolve(100)
      onResolved(container: Container) {
        order.push("child")
        childContainer = container
        this.parentService = container.get(ParentService)
      }
    }

    const parent = new Container().bindClass(ParentService),
      child = new Container(parent).bindClass(ChildService)

    await child.resolveAll()

    expect(order).toEqual(["parent", "child"])
    expect(parentContainer).toBe(parent)
    expect(childContainer).toBe(child)
    expect(child.get(ChildService).parentService).toBe(
      parent.get(ParentService)
    )
  })

  it("Should reject with the error of a failing method, and skip the rest", async () => {
    const order = Array<string>()

    /** The `A` fixture class. */
    @Singleton()
    class A {
      /** The `onResolved` method of the fixture. */
      @PostResolve(2)
      onResolved() {
        order.push("A")
      }
    }

    /** The `B` fixture class. */
    @Singleton()
    class B {
      /** The `onResolved` method of the fixture. */
      @PostResolve(1)
      onResolved() {
        order.push("B")
        throw new Error("Failed post resolve of B")
      }
    }

    /** The `C` fixture class. */
    @Singleton()
    class C {
      /** The `onResolved` method of the fixture. */
      @PostResolve()
      onResolved() {
        order.push("C")
      }
    }

    const container = new Container().bindClass(A).bindClass(B).bindClass(C),
      reason = await captureError<ErrorReason>(container.resolveAll())

    expect(reason).toBeInstanceOf(ErrorReason)
    expect(reason.size).toBe(1)
    expect(reason.get(B)?.message).toBe("Failed post resolve of B")
    expect(order).toEqual(["A", "B"])
    expect(container.isReady).toBe(false)
    expect(() => container.get(A)).toThrow(
      /Container has not finished initializing/
    )
  })

  it("Should reject when an asynchronous method rejects", async () => {
    /** The `A` fixture class. */
    @Singleton()
    class A {
      /** The `onResolved` method of the fixture. */
      @PostResolve()
      async onResolved() {
        await delay(10)
        throw new Error("Failed post resolve of A")
      }
    }

    await expect(new Container().bindClass(A).resolve(A)).rejects.toThrow(
      "Failed post resolve of A"
    )
  })
})
// jscpd:ignore-end

// jscpd:ignore-start: each metadata test declares its own decorated fixtures so that it reads on its own
describe("@Injectable", () => {
  it("Should generate proper metadata", () => {
    /** The `A` fixture class. */
    class A {}

    /** The `B` value of the fixture. */
    interface B {}

    /** The `Target` fixture class. */
    @Injectable()
    class Target {
      // noinspection JSUnusedLocalSymbols
      /** Creates the fixture. */
      public constructor(
        /** The `a` value. */ private a: A,
        /** The `b` value. */ private b: B
      ) {}
    }

    const metadata = Reflect.getMetadata(REFLECT_PARAMS, Target)
    expect(Array.isArray(metadata)).toBeTruthy()
    expect(metadata[0]).toBe(A)
    expect(metadata[1]).toBe(Object)
  })

  it("Should throw when applied multiple times", () => {
    /** The `setup` helper. */
    function setup() {
      /** The `A` fixture class. */
      @Injectable()
      @Injectable()
      class _A {}
    }

    expect(setup).toThrow(/^@Injectable applied multiple times \[.+/)
  })
})
// jscpd:ignore-end

// jscpd:ignore-start: each metadata test declares its own decorated fixtures so that it reads on its own
describe("@Singleton", () => {
  it("Should generate proper metadata", () => {
    /** The `A` fixture class. */
    class A {}

    /** The `B` value of the fixture. */
    interface B {}

    /** The `Target` fixture class. */
    @Singleton()
    class Target {
      // noinspection JSUnusedLocalSymbols
      /** Creates the fixture. */
      public constructor(
        /** The `a` value. */ private a: A,
        /** The `b` value. */ private b: B
      ) {}
    }

    const metadata = Reflect.getMetadata(REFLECT_PARAMS, Target)
    expect(Array.isArray(metadata)).toBeTruthy()
    expect(metadata[0]).toBe(A)
    expect(metadata[1]).toBe(Object)

    const options = Reflect.getMetadata(
        INJECTABLE_METADATA_KEY,
        Target
      ) as ProviderOptions<Target>,
      scope = Reflect.getMetadata(SCOPE_METADATA_KEY, Target)

    expect(scope).toEqual("singleton")
    expect(scope).toEqual(options.scope)
  })

  it("Should throw when applied multiple times", () => {
    /** The `setup` helper. */
    function setup() {
      /** The `A` fixture class. */
      @Singleton()
      @Scope("instance")
      class _A {}
    }

    expect(setup).toThrow(
      /^@Scope can not be specified if `scope` is provided in `options`.+/
    )
  })
})
// jscpd:ignore-end

describe("@Factory", () => {
  it("Should generate proper metadata", async () => {
    /** The `A` fixture class. */
    @Injectable()
    class A {}

    /** The `B` fixture class. */
    @Injectable()
    class B {}

    /** The `Target` fixture class. */
    // factory: the container binds the class, so it needs a constructor it can name
    @Singleton()
    class Target {
      /** The `create` method of the fixture. */
      @Factory()
      static async create(a: A, b: B) {
        expect(a).toBeInstanceOf(A)
        expect(b).toBeInstanceOf(B)
        return createLater(() => new Target(a, b), 10)
      }

      // noinspection JSUnusedLocalSymbols
      /** Creates the fixture. */
      public constructor(
        /** The `a` value. */ private a: A,
        /** The `b` value. */ private b: B
      ) {}

      /** The `test` method of the fixture. */
      test() {
        expect(this.a).toBeInstanceOf(A)
        expect(this.b).toBeInstanceOf(B)
      }
    }

    const params = Reflect.getMetadata(REFLECT_PARAMS, Target, "create")

    expect(Array.isArray(params)).toBeTruthy()
    expect(params?.length).toEqual(2)

    const md = Reflect.getMetadata(
      FACTORY_METADATA_KEY,
      Target
    ) as FactoryMetadata
    expect(md).toBeDefined()
    expect(md.methodName).toEqual("create")
    expect(params.every((param, idx) => md.params[idx] === param)).toBeTruthy()

    const container = new Container()
    container.bindClass(A)
    container.bindClass(B)
    container.bindClass(Target)
    const target = await container.resolve(Target)
    target.test()

    // expect(metadata[0]).toBe(A)
    // expect(metadata[1]).toBe(Object)
    //
    // const
    //   options = Reflect.getMetadata(INJECTABLE_METADATA_KEY, Target) as ProviderOptions<Target>,
    //   scope = Reflect.getMetadata(SCOPE_METADATA_KEY, Target)
    //
    // expect(scope).toEqual("singleton")
    // expect(scope).toEqual(options.scope)
  })

  // it("Should throw when applied multiple times", () => {
  //   function setup() {
  //     @Singleton()
  //     @Scope("instance")
  //     class A {}
  //   }
  //
  //   expect(setup).toThrow(/^@Scope can not be specified if `scope` is provided in `options`.+/)
  // })
})

describe("@PostConstruct", () => {
  it("Should generate proper metadata", () => {
    /** The `A` fixture class. */
    class A {
      /** The `initMethod` method of the fixture. */
      @PostConstruct()
      public initMethod() {}
    }

    const smd = Reflect.getMetadata(POSTCONSTRUCT_SYNC_METADATA_KEY, A)
    expect(smd).toBe("initMethod")
    const amd = Reflect.getMetadata(POSTCONSTRUCT_ASYNC_METADATA_KEY, A)
    expect(amd).toBeUndefined()
  })
  it("Should detect an asynchronous return", () => {
    /** The `A` fixture class. */
    class A {
      /** The `initMethod` method of the fixture. */
      @PostConstruct()
      public async initMethod(): Promise<void> {
        return Promise.resolve()
      }
    }

    const amd = Reflect.getMetadata(POSTCONSTRUCT_ASYNC_METADATA_KEY, A),
      rt = Reflect.getMetadata(REFLECT_RETURN, A.prototype, "initMethod"),
      t = Reflect.getMetadata(REFLECT_TYPE, A.prototype, "initMethod")

    expect(amd).toBe("initMethod")
    expect(rt).toBe(Promise)
    expect(t).toBe(Function)
    const smd = Reflect.getMetadata(POSTCONSTRUCT_SYNC_METADATA_KEY, A)
    expect(smd).toBeUndefined()
  })

  it("Should throw when applied multiple times", () => {
    /** The `setup` helper. */
    function setup() {
      // noinspection JSUnusedLocalSymbols
      /** The `A` fixture class. */
      class _A {
        /** The `one` method of the fixture. */
        @PostConstruct()
        public one() {}

        /** The `two` method of the fixture. */
        @PostConstruct()
        public two() {}
      }
    }

    expect(setup).toThrow(/^@PostConstruct applied multiple times \[.+/)
  })

  it("Should throw when applied to static member", () => {
    /** The `setup` helper. */
    function setup() {
      // noinspection JSUnusedLocalSymbols
      /** The `A` fixture class. */
      class _A {
        /** The `three` method of the fixture. */
        @PostConstruct()
        public static three() {}
      }
    }

    expect(setup).toThrow(/^@PostConstruct not applied to instance method \[.+/)
  })
})

describe("@InjectContainer", () => {
  it("Should inject container", async () => {
    /** The `A` fixture class. */
    @Singleton()
    class A {
      /** Creates the fixture. */
      public constructor(
        /** The `container` value of the fixture. */
        @InjectContainer()
        public container: Container
      ) {
        expect(container).toBeInstanceOf(Container)
      }
    }

    const container = await new Container().bindClass(A).resolveAll(),
      a = container.get(A)

    expect(a).toBeInstanceOf(A)
    expect(a.container).toBeInstanceOf(Container)
  })
})

describe("@Inject", () => {
  /** The `A` fixture class. */
  class A {}

  /** The `B` fixture class. */
  class B {}

  it("Should generate metadata for named parameters", () => {
    // noinspection JSUnusedLocalSymbols
    /** The `C` fixture class. */
    class _C {}

    /** The `createDynamically` helper. */
    function createDynamically(): InjectableId<symbol> {
      // Make it impossible for the Typescript compiler to predict the value.
      const d = new Date()
      if (d.getMilliseconds() > 1000) {
        return Symbol("C")
      }
      return Symbol("Error")
    }

    const dynamicId = createDynamically()

    /** The `D` fixture class. */
    class D {
      /** Creates the fixture. */
      public constructor(
        /** The `primary` value of the fixture. */
        private primary: A,
        /** The `secondary` value of the fixture. */
        @Inject("B") private secondary: B,
        /** The `tertiary` value of the fixture. */
        // any-boundary: the type of an injected value is whatever the id is bound to
        @Inject(dynamicId) private tertiary: any
      ) {}
    }

    const paramsMetadata = Reflect.getMetadata(REFLECT_PARAMS, D)
    expect(Array.isArray(paramsMetadata) && paramsMetadata.length).toBeTruthy()

    // assert metadata for first argument
    const inject0 = _getInjectedIdAt(D, 0)
    expect(inject0).toBeUndefined()
    expect(paramsMetadata[0].name).toBe("A")
    // assert metadata for second argument
    const inject1 = _getInjectedIdAt(D, 1)
    expect(inject1.toString()).toBe(paramsMetadata[1].name)

    // assert metadata for second argument
    const inject2 = _getInjectedIdAt(D, 2)
    expect(inject2).toBe(dynamicId)
    expect(paramsMetadata[2].name).toBe("Object")

    const inject3 = _getInjectedIdAt(D, 3)
    expect(inject3).toBeUndefined()
  })

  it("Should throw when applied with undefined", () => {
    /** The `setup` helper. */
    function setup(x) {
      // noinspection JSUnusedLocalSymbols
      /** The `D` fixture class. */
      class _D {
        /** Creates the fixture. */
        public constructor(/** The `k` value. */ @Inject(x) private k: A) {}
      }
    }

    expect(setup).toThrow(/^Undefined id passed to @Inject \[.+/)
  })

  it("Should inject member", () => {
    /** The `D` fixture class. */
    class D {
      /** The `a` value of the fixture. */
      @Inject(A)
      readonly a: A

      /** The `b` value of the fixture. */
      @Inject(B)
      readonly b: B

      /** Creates the fixture. */
      public constructor() {}
    }

    const propInjectors = Reflect.getMetadata(
        INJECT_METADATA_PROP_KEY,
        D.prototype
      ) as PropertyInjectors,
      propInjectorKeys = Object.keys(propInjectors)

    expect(propInjectorKeys.length).toBe(2)
  })
})

// jscpd:ignore-start: each test declares its own decorated fixtures so that it reads on its own
describe("@Optional", () => {
  /** The `A` fixture class. */
  @Injectable()
  class A {
    /** Creates the fixture. */
    public constructor() {
      this.a = "A"
    }

    /** The `a` value of the fixture. */
    public a: string
  }

  /** The `B` fixture class. */
  @Injectable()
  class B {
    /** Creates the fixture. */
    public constructor() {
      this.b = "B"
    }

    /** The `b` value of the fixture. */
    public b: string
  }

  it("Should allow a constructor parameter to be flagged as optional", async () => {
    const container = new Container()

    container.bindClass<A>("A", A)

    /** The `T` fixture class. */
    @Injectable()
    class T {
      /** Creates the fixture. */
      public constructor(@Inject("A") a: A, @Inject("B") @Optional() b: B) {
        this.t = "T"
        this.a = a
        this.b = b
      }

      /** The `t` value of the fixture. */
      public t: string
      /** The `a` value of the fixture. */
      public a: A
      /** The `b` value of the fixture. */
      public b: B
    }

    container.bindClass<T>("T", T)

    const t = await container.resolve<T>("T")
    expect(t.t).toEqual("T")
    expect(t.a.a).toEqual("A")
    expect(t.b).toBeUndefined()
    expect(() => container.bindClass<B>("B", B)).toThrow()
  })

  it("Should allow a default value to be specified", async () => {
    const container = new Container()

    container.bindClass<A>("A", A)

    const defaultB = new B()
    defaultB.b = "DefaultB"

    /** The `T` fixture class. */
    @Injectable()
    class T {
      /** Creates the fixture. */
      public constructor(
        @Inject("A") a: A,
        @Inject("B") @Optional(defaultB) b: B
      ) {
        this.t = "T"
        this.a = a
        this.b = b
      }

      /** The `t` value of the fixture. */
      public t: string
      /** The `a` value of the fixture. */
      public a: A
      /** The `b` value of the fixture. */
      public b: B
    }

    container.bindClass<T>("T", T)

    const t = await container.resolve<T>("T")
    expect(t.t).toEqual("T")
    expect(t.a.a).toEqual("A")
    expect(t.b.b).toEqual("DefaultB")
    expect(() => container.bindClass<B>("B", B)).toThrow()
  })
})
// jscpd:ignore-end

export {}
