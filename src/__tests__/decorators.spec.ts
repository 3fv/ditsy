import "reflect-metadata"
import "jest"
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
  PropertyInjectors
} from "../decorators.js"
import { InjectableId } from "../injector.js"
import { Container } from "../container.js"
import {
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
} from "../constants.js"
import { ProviderOptions } from "../providers/index.js"
import { ErrorReason } from "../error.js"

/** Resolves after `ms` milliseconds. */
function delay(ms: number) {
  return new Promise<void>(resolve => setTimeout(resolve, ms))
}

describe("@PostResolve", () => {
  it("Should generate proper metadata", () => {
    class A {
      @PostResolve()
      public one() {}

      @PostResolve(5)
      public two() {}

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
    class A {
      public one() {}
    }

    expect(_getPostResolveMetadata(A)).toEqual([])
  })

  it("Should include inherited methods, a subclass replacing the ones it decorates again", () => {
    class Base {
      @PostResolve(1)
      public first() {}

      @PostResolve(2)
      public second() {}
    }

    class Derived extends Base {
      @PostResolve(9)
      public second() {}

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
    function setup() {
      // noinspection JSUnusedLocalSymbols
      class A {
        @PostResolve()
        @PostResolve(1)
        public one() {}
      }
    }

    expect(setup).toThrow(/^@PostResolve applied multiple times \[.+/)
  })

  it("Should throw when applied to static member", () => {
    function setup() {
      // noinspection JSUnusedLocalSymbols
      class A {
        @PostResolve()
        public static one() {}
      }
    }

    expect(setup).toThrow(/^@PostResolve not applied to instance method \[.+/)
  })

  it("Should throw when applied to an accessor", () => {
    function setup() {
      // noinspection JSUnusedLocalSymbols
      class A {
        @PostResolve()
        public get one() {
          return 1
        }
      }
    }

    expect(setup).toThrow(/^@PostResolve not applied to instance method \[.+/)
  })

  it("Should throw when the priority is not a number", () => {
    function setup(priority: any) {
      return () => {
        // noinspection JSUnusedLocalSymbols
        class A {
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

describe("Container @PostResolve", () => {
  it("Should invoke the method with the container once all services are resolved", async () => {
    const events = Array<string>()

    @Singleton()
    class A {
      ready = false

      @PostConstruct()
      init(): Promise<void> {
        return delay(15).then(() => {
          this.ready = true
          events.push("A.init")
        })
      }
    }

    @Singleton()
    class B {
      receiver: B
      resolvedWith: Container
      wasReady: boolean

      constructor(readonly a: A) {
        events.push("B.constructor")
      }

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

    @Singleton()
    class Low {
      @PostResolve(-10)
      onResolved() {
        order.push("low")
      }
    }

    @Singleton()
    class Mixed {
      @PostResolve(-5)
      late() {
        order.push("mixed.late")
      }

      @PostResolve(5)
      early() {
        order.push("mixed.early")
      }
    }

    @Singleton()
    class Default {
      @PostResolve()
      onResolved() {
        order.push("default")
      }
    }

    @Singleton()
    class High {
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

    @Singleton()
    class A {
      @PostResolve(1)
      one() {
        order.push("A.one")
      }

      @PostResolve(1)
      two() {
        order.push("A.two")
      }
    }

    @Singleton()
    class B {
      @PostResolve(1)
      one() {
        order.push("B.one")
      }
    }

    @Singleton()
    class C {
      @PostResolve()
      one() {
        order.push("C.one")
      }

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

    @Singleton()
    class A {
      @PostResolve(2)
      async onResolved() {
        events.push("A.start")
        await delay(25)
        events.push("A.end")
      }
    }

    @Singleton()
    class B {
      @PostResolve(1)
      onResolved() {
        events.push("B.start")
        return delay(10).then(() => {
          events.push("B.end")
        })
      }
    }

    @Singleton()
    class C {
      @PostResolve()
      onResolved() {
        events.push("C")
      }
    }

    await new Container()
      .bindClass(C)
      .bindClass(B)
      .bindClass(A)
      .resolveAll()
      .then(() => events.push("resolved"))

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
    let release: () => void, readyWhileRunning: boolean
    const gate = new Promise<void>(resolve => (release = resolve)),
      returned = Array<string>()

    @Singleton()
    class A {
      @PostResolve()
      onResolved(container: Container) {
        readyWhileRunning = container.isReady
        return gate
      }
    }

    const container = new Container().bindClass(A),
      first = container.resolveAll().then(() => returned.push("resolveAll"))

    await delay(10)

    // A caller that arrives while the methods run waits for them as well.
    const second = container.whenReady().then(() => returned.push("whenReady"))

    await delay(10)
    expect(readyWhileRunning).toBe(false)
    expect(container.isReady).toBe(false)
    expect(returned).toEqual([])

    release()
    await Promise.all([first, second])

    expect(container.isReady).toBe(true)
    expect(returned.sort()).toEqual(["resolveAll", "whenReady"])
  })

  it("Should complete the methods before resolve() returns a service", async () => {
    @Singleton()
    class A {
      resolved = false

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
    @Singleton()
    class A {
      b: B

      @PostResolve()
      onResolved(container: Container) {
        this.b = container.get(B)
      }
    }

    @Singleton()
    class B {
      a: A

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

    @Singleton()
    class A {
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

    @Singleton()
    class A {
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

    class Service {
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

    class Service {
      constructor(readonly name: string) {}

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

    @Injectable()
    class A {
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

    class Base {
      @PostResolve(1)
      first() {
        order.push("Base.first")
      }

      @PostResolve(2)
      second() {
        order.push("Base.second")
      }
    }

    @Singleton()
    class Derived extends Base {
      @PostResolve(9)
      second() {
        order.push("Derived.second")
      }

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

    @Singleton()
    class A {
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

    @Singleton()
    class ParentService {
      @PostResolve(-100)
      async onResolved(container: Container) {
        await delay(15)
        order.push("parent")
        parentContainer = container
      }
    }

    @Singleton()
    class ChildService {
      parentService: ParentService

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

    @Singleton()
    class A {
      @PostResolve(2)
      onResolved() {
        order.push("A")
      }
    }

    @Singleton()
    class B {
      @PostResolve(1)
      onResolved() {
        order.push("B")
        throw new Error("Failed post resolve of B")
      }
    }

    @Singleton()
    class C {
      @PostResolve()
      onResolved() {
        order.push("C")
      }
    }

    const container = new Container().bindClass(A).bindClass(B).bindClass(C),
      reason = await container.resolveAll().then(
        () => undefined,
        err => err
      )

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
    @Singleton()
    class A {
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

describe("@Injectable", () => {
  it("Should generate proper metadata", () => {
    class A {}

    interface B {}

    @Injectable()
    class Target {
      // noinspection JSUnusedLocalSymbols
      public constructor(private a: A, private b: B) {}
    }

    const metadata = Reflect.getMetadata(REFLECT_PARAMS, Target)
    expect(Array.isArray(metadata)).toBeTruthy()
    expect(metadata[0]).toBe(A)
    expect(metadata[1]).toBe(Object)
  })

  it("Should throw when applied multiple times", () => {
    function setup() {
      @Injectable()
      @Injectable()
      class A {}
    }

    expect(setup).toThrow(/^@Injectable applied multiple times \[.+/)
  })
})

describe("@Singleton", () => {
  it("Should generate proper metadata", () => {
    class A {}

    interface B {}

    @Singleton()
    class Target {
      // noinspection JSUnusedLocalSymbols
      public constructor(private a: A, private b: B) {}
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
    function setup() {
      @Singleton()
      @Scope("instance")
      class A {}
    }

    expect(setup).toThrow(
      /^@Scope can not be specified if `scope` is provided in `options`.+/
    )
  })
})

describe("@Factory", () => {
  it("Should generate proper metadata", async () => {
    @Injectable()
    class A {}

    @Injectable()
    class B {}

    @Singleton()
    class Target {
      @Factory()
      static async create(a: A, b: B) {
        expect(a).toBeInstanceOf(A)
        expect(b).toBeInstanceOf(B)
        return new Promise(resolve => {
          setTimeout(() => resolve(new Target(a, b)), 10)
        })
      }

      // noinspection JSUnusedLocalSymbols
      public constructor(private a: A, private b: B) {}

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
    class A {
      @PostConstruct()
      public initMethod() {}
    }

    const smd = Reflect.getMetadata(POSTCONSTRUCT_SYNC_METADATA_KEY, A)
    expect(smd).toBe("initMethod")
    const amd = Reflect.getMetadata(POSTCONSTRUCT_ASYNC_METADATA_KEY, A)
    expect(amd).toBeUndefined()
  })
  it("Should detect an asynchronous return", () => {
    class A {
      @PostConstruct()
      public async initMethod(): Promise<void> {
        return Promise.resolve()
      }
    }

    const amd = Reflect.getMetadata(POSTCONSTRUCT_ASYNC_METADATA_KEY, A)
    const rt = Reflect.getMetadata(REFLECT_RETURN, A, "initMethod")
    const t = Reflect.getMetadata(REFLECT_TYPE, A, "initMethod")

    expect(amd).toBe("initMethod")
    const smd = Reflect.getMetadata(POSTCONSTRUCT_SYNC_METADATA_KEY, A)
    expect(smd).toBeUndefined()
  })

  it("Should throw when applied multiple times", () => {
    function setup() {
      // noinspection JSUnusedLocalSymbols
      class A {
        @PostConstruct()
        public one() {}

        @PostConstruct()
        public two() {}
      }
    }

    expect(setup).toThrow(/^@PostConstruct applied multiple times \[.+/)
  })

  it("Should throw when applied to static member", () => {
    function setup() {
      // noinspection JSUnusedLocalSymbols
      class A {
        @PostConstruct()
        public static three() {}
      }
    }

    expect(setup).toThrow(/^@PostConstruct not applied to instance method \[.+/)
  })
})

describe("@InjectContainer", () => {
  it("Should inject container", async () => {
    @Singleton()
    class A {
      public constructor(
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
  class A {}

  class B {}

  it("Should generate metadata for named parameters", () => {
    // noinspection JSUnusedLocalSymbols
    class C {}

    function makeDynamically(): InjectableId<symbol> {
      // Make it impossible for the Typescript compiler to predict the value.
      let d = new Date()
      if (d.getMilliseconds() > 1000) {
        return Symbol("C")
      }
      return Symbol("Error")
    }

    const dynamicId = makeDynamically()

    class D {
      public constructor(
        private primary: A,
        @Inject("B") private secondary: B,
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
    function setup(x) {
      // noinspection JSUnusedLocalSymbols
      class D {
        public constructor(@Inject(x) private k: A) {}
      }
    }

    expect(setup).toThrow(/^Undefined id passed to @Inject \[.+/)
  })

  it("Should inject member", () => {
    class D {
      @Inject(A)
      readonly a: A

      @Inject(B)
      readonly b: B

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

describe("@Optional", () => {
  @Injectable()
  class A {
    public constructor() {
      this.a = "A"
    }

    public a: string
  }

  @Injectable()
  class B {
    public constructor() {
      this.b = "B"
    }

    public b: string
  }

  it("Should allow a constructor parameter to be flagged as optional", async () => {
    const container = new Container()

    container.bindClass<A>("A", A)

    @Injectable()
    class T {
      public constructor(@Inject("A") a: A, @Inject("B") @Optional() b: B) {
        this.t = "T"
        this.a = a
        this.b = b
      }

      public t: string
      public a: A
      public b: B
    }

    container.bindClass<T>("T", T)

    let t = await container.resolve<T>("T")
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

    @Injectable()
    class T {
      public constructor(
        @Inject("A") a: A,
        @Inject("B") @Optional(defaultB) b: B
      ) {
        this.t = "T"
        this.a = a
        this.b = b
      }

      public t: string
      public a: A
      public b: B
    }

    container.bindClass<T>("T", T)

    let t = await container.resolve<T>("T")
    expect(t.t).toEqual("T")
    expect(t.a.a).toEqual("A")
    expect(t.b.b).toEqual("DefaultB")
    expect(() => container.bindClass<B>("B", B)).toThrow()
  })
})

export {}
