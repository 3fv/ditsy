import "reflect-metadata"
import { beforeEach, describe, expect, it } from "@jest/globals"
import {
  applyDecorators,
  BaseLifecycle,
  ClassConstructor,
  ConstantProvider,
  Container,
  CONTAINER_ID,
  ErrorReason,
  Factory,
  INJECTABLE_METADATA_KEY,
  Injectable,
  isDisposable,
  isLifecycle,
  InjectableId,
  InstanceRef,
  Lifecycle,
  LIFECYCLE_METADATA_KEY,
  LifecycleInjectable,
  PostConstruct,
  Provider,
  SCOPE_METADATA_KEY,
  SingletonLifecycle
} from "@3fv/ditsy"
import { _constructorOf } from "@3fv/ditsy/util"
import { captureError, createLater } from "./helpers/timerUtils"

/** What the container fixtures record, in the order it happened. */
const journal: string[] = []

beforeEach(() => {
  journal.length = 0
})

/**
 * A lifecycle that records the hooks it ran, so a test can count them.
 */
class Recorder extends BaseLifecycle {
  /** The hooks that ran, in order. */
  readonly calls: string[] = []

  /** @inheritDoc */
  protected async onStart(): Promise<void> {
    this.calls.push("start")
  }

  /** @inheritDoc */
  protected async onStop(): Promise<void> {
    this.calls.push("stop")
  }
}

/**
 * A lifecycle whose `onStart` always fails.
 */
class BrokenStart extends BaseLifecycle {
  /** The hooks that ran, in order. */
  readonly calls: string[] = []

  /** Always throws. */
  protected async onStart(): Promise<void> {
    this.calls.push("start")
    throw new Error("boom")
  }

  /** @inheritDoc */
  protected async onStop(): Promise<void> {
    this.calls.push("stop")
  }
}

/**
 * Starts `recorder` inside a scope that disposes it when the scope ends.
 */
async function startInDisposingScope(recorder: Recorder): Promise<void> {
  await using held = recorder

  await held.start()
  expect(held.isRunning()).toBe(true)
}

/**
 * The flag `@Lifecycle` writes on `target`, its super classes included.
 */
// unknown-boundary: the flag is read back as it was written
function lifecycleFlagOf(target: object): unknown {
  return Reflect.getMetadata(LIFECYCLE_METADATA_KEY, target)
}

/**
 * The binding options `@Injectable` writes on `target`.
 */
// unknown-boundary: the options are read back as they were written
function injectableOptionsOf(target: object): unknown {
  return Reflect.getMetadata(INJECTABLE_METADATA_KEY, target)
}

/**
 * The scope `@Scope` writes on `target`.
 */
// unknown-boundary: the scope is read back as it was written
function scopeOf(target: object): unknown {
  return Reflect.getMetadata(SCOPE_METADATA_KEY, target)
}

describe("BaseLifecycle", () => {
  it("is not running before it is started", () => {
    expect(new Recorder().isRunning()).toBe(false)
  })

  it("runs its start hook once", async () => {
    const recorder = new Recorder()

    await recorder.start()
    await recorder.start()

    expect(recorder.isRunning()).toBe(true)
    expect(recorder.calls).toEqual(["start"])
  })

  it("runs its stop hook once", async () => {
    const recorder = new Recorder()

    await recorder.start()
    await recorder.stop()
    await recorder.stop()

    expect(recorder.isRunning()).toBe(false)
    expect(recorder.calls).toEqual(["start", "stop"])
  })

  it("does nothing when stopped before it is started", async () => {
    const recorder = new Recorder()

    await recorder.stop()

    expect(recorder.isRunning()).toBe(false)
    expect(recorder.calls).toEqual([])
  })

  it("stops when it is disposed", async () => {
    const recorder = new Recorder()
    await recorder.start()

    await recorder[Symbol.asyncDispose]()

    expect(recorder.isRunning()).toBe(false)
    expect(recorder.calls).toEqual(["start", "stop"])
  })

  it("stops when the scope of an `await using` ends", async () => {
    const recorder = new Recorder()

    await startInDisposingScope(recorder)

    expect(recorder.isRunning()).toBe(false)
    expect(recorder.calls).toEqual(["start", "stop"])
  })

  it("keeps a failed start running, so stopping still releases what it took", async () => {
    const broken = new BrokenStart()

    await expect(broken.start()).rejects.toThrow("boom")
    expect(broken.isRunning()).toBe(true)

    await broken.stop()

    expect(broken.isRunning()).toBe(false)
    expect(broken.calls).toEqual(["start", "stop"])
  })
})

describe("applyDecorators", () => {
  it("applies class decorators in the order they are given", () => {
    const calls: string[] = [],
      /** Records that it ran on a class. */
      record =
        (name: string): ClassDecorator =>
        () => {
          calls.push(name)
        }

    /** A class both decorators are applied to. */
    @applyDecorators(record("first"), record("second"))
    class Decorated {}

    expect(Decorated.name).toBe("Decorated")
    expect(calls).toEqual(["first", "second"])
  })

  it("gives a method decorator the name and the descriptor of the method", () => {
    const calls: string[] = [],
      /** Records the member it ran on, and whether it was given a descriptor. */
      record: MethodDecorator = (_target, key, descriptor) => {
        calls.push(`${String(key)}:${typeof descriptor?.value}`)
      }

    /** A class with a decorated method. */
    class Decorated {
      /** The decorated method. */
      @applyDecorators(record)
      run(): void {}
    }

    expect(new Decorated().run).toBeInstanceOf(Function)
    expect(calls).toEqual(["run:function"])
  })

  it("gives a property decorator the name of the property and no descriptor", () => {
    const calls: string[] = [],
      /** Records the property it ran on. */
      record: PropertyDecorator = (_target, key) => {
        calls.push(String(key))
      }

    /** A class with a decorated property. */
    class Decorated {
      /** The decorated property. */
      @applyDecorators(record)
      value: string
    }

    expect(new Decorated().value).toBeUndefined()
    expect(calls).toEqual(["value"])
  })

  it("does nothing when it is given no decorator", () => {
    /** A class decorated with nothing at all. */
    @applyDecorators()
    class Bare {}

    expect(new Bare()).toBeInstanceOf(Bare)
  })
})

/** A service the flag alone is placed on, which stays unbindable. */
@Lifecycle()
class FlaggedOnly extends Recorder {}

/** A subclass of a flagged service that does not flag itself. */
class InheritsFlag extends FlaggedOnly {}

describe("@Lifecycle", () => {
  it("flags the class it is placed on without making it bindable", () => {
    expect(lifecycleFlagOf(FlaggedOnly)).toBe(true)
    expect(injectableOptionsOf(FlaggedOnly)).toBeUndefined()
  })

  it("is inherited by a subclass", () => {
    expect(lifecycleFlagOf(InheritsFlag)).toBe(true)
    expect(Reflect.hasOwnMetadata(LIFECYCLE_METADATA_KEY, InheritsFlag)).toBe(
      false
    )
  })

  it("rejects being applied twice", () => {
    expect(() => {
      /** A service flagged twice. */
      @Lifecycle()
      @Lifecycle()
      class Twice extends Recorder {}

      return Twice
    }).toThrow(/^@Lifecycle applied multiple times \[/)
  })

  it("rejects a class that has a @PostConstruct method", () => {
    expect(() => {
      /** A service that flags both ways of starting. */
      @Lifecycle()
      class Both extends Recorder {
        /** Runs after construction. */
        @PostConstruct()
        init(): void {}
      }

      return Both
    }).toThrow(/^@Lifecycle can not be combined with @PostConstruct \[/)
  })

  it("accepts a subclass of a flagged class that flags itself again", () => {
    /** A subclass that flags itself again. */
    @Lifecycle()
    class Reflagged extends FlaggedOnly {}

    expect(Reflect.hasOwnMetadata(LIFECYCLE_METADATA_KEY, Reflagged)).toBe(true)
  })
})

describe("@PostConstruct with @Lifecycle", () => {
  it("rejects a method of a subclass of a flagged class", () => {
    expect(() => {
      /** A subclass that adds a post construct method. */
      class Derived extends FlaggedOnly {
        /** Runs after construction. */
        @PostConstruct()
        init(): void {}
      }

      return Derived
    }).toThrow(/^@PostConstruct can not be combined with @Lifecycle \[/)
  })

  it("leaves a class without the flag alone", () => {
    /** A plain service with a post construct method. */
    @Injectable()
    class Plain {
      /** Runs after construction. */
      @PostConstruct()
      init(): void {}
    }

    expect(lifecycleFlagOf(Plain)).toBeUndefined()
  })
})

/** A service made bindable and flagged by one decorator. */
@LifecycleInjectable()
class FlaggedInjectable extends Recorder {}

/** A service made bindable and flagged, with an alias. */
@LifecycleInjectable({ aliases: ["injectable-alias"] })
class FlaggedInjectableAliased extends Recorder {}

/** A singleton service made bindable and flagged by one decorator. */
@SingletonLifecycle()
class FlaggedSingleton extends Recorder {}

/** A singleton service made bindable and flagged, with an alias. */
@SingletonLifecycle({ aliases: ["singleton-alias"] })
class FlaggedSingletonAliased extends Recorder {}

describe("@LifecycleInjectable", () => {
  it("makes the class bindable and flags it, in the instance scope", () => {
    expect(lifecycleFlagOf(FlaggedInjectable)).toBe(true)
    expect(injectableOptionsOf(FlaggedInjectable)).toEqual({})
    expect(scopeOf(FlaggedInjectable)).toBeUndefined()
  })

  it("passes its options to the binding", () => {
    expect(injectableOptionsOf(FlaggedInjectableAliased)).toEqual({
      aliases: ["injectable-alias"]
    })
  })
})

describe("@SingletonLifecycle", () => {
  it("makes the class a bindable singleton and flags it", () => {
    expect(lifecycleFlagOf(FlaggedSingleton)).toBe(true)
    expect(scopeOf(FlaggedSingleton)).toBe("singleton")
  })

  it("passes its options to the binding", () => {
    expect(injectableOptionsOf(FlaggedSingletonAliased)).toEqual({
      aliases: ["singleton-alias"],
      scope: "singleton"
    })
  })
})

/**
 * A lifecycle that writes its name to the shared journal as it starts and
 * stops, so a test can read the order the container worked in.
 */
abstract class Journaled extends BaseLifecycle {
  /** The name written to the journal. */
  protected abstract readonly label: string

  /** @inheritDoc */
  protected async onStart(): Promise<void> {
    journal.push(`start:${this.label}`)
  }

  /** @inheritDoc */
  protected async onStop(): Promise<void> {
    journal.push(`stop:${this.label}`)
  }
}

/** The first singleton service a container binds. */
@SingletonLifecycle()
class FirstService extends Journaled {
  /** @inheritDoc */
  protected readonly label = "first"
}

/** The second singleton service a container binds. */
@SingletonLifecycle()
class SecondService extends Journaled {
  /** @inheritDoc */
  protected readonly label = "second"
}

/** A service bound in the instance scope, one per request. */
@LifecycleInjectable()
class PerRequestService extends Journaled {
  /** @inheritDoc */
  protected readonly label = "per-request"
}

/** A singleton service whose `onStop` always fails. */
@SingletonLifecycle()
class BrokenStopService extends Journaled {
  /** @inheritDoc */
  protected readonly label = "broken"

  /** Always throws. */
  protected async onStop(): Promise<void> {
    journal.push("stop:broken")
    throw new Error("stop failed")
  }
}

/** A service that another service is constructed from. */
@SingletonLifecycle()
class Dependency extends Journaled {
  /** @inheritDoc */
  protected readonly label = "dependency"
}

/**
 * A service constructed from `Dependency`. A test binds it BEFORE the service
 * it depends on, so that bind order and construction order disagree.
 */
@SingletonLifecycle()
class Dependent extends Journaled {
  /** @inheritDoc */
  protected readonly label = "dependent"

  /** Holds the service this one is constructed from. */
  constructor(
    /** The service this one is constructed from. */
    readonly dependency: Dependency
  ) {
    super()
  }
}

/** An instance scoped service whose `onStop` always fails. */
@LifecycleInjectable()
class BrokenPerRequestService extends Journaled {
  /** @inheritDoc */
  protected readonly label = "broken-per-request"

  /** Always throws. */
  protected async onStop(): Promise<void> {
    journal.push("stop:broken-per-request")
    throw new Error("per request stop failed")
  }
}

/** A value that is disposed synchronously and carries no ditsy decorator. */
class SyncDisposable {
  /** Records that it was disposed. */
  [Symbol.dispose](): void {
    journal.push("dispose:sync")
  }
}

/** A value that is disposed asynchronously and carries no ditsy decorator. */
class AsyncDisposableValue {
  /** Records that it was disposed. */
  async [Symbol.asyncDispose](): Promise<void> {
    journal.push("dispose:async")
  }
}

/** A value that carries both disposers, of which only one may run. */
class BothDisposable {
  /** Records the asynchronous disposal. */
  async [Symbol.asyncDispose](): Promise<void> {
    journal.push("dispose:both-async")
  }

  /** Records the synchronous disposal, which must not run. */
  [Symbol.dispose](): void {
    journal.push("dispose:both-sync")
  }
}

/** A disposable value a synchronous `@Factory` method makes. */
// factory: the container binds the class, so it needs a constructor it can name
@Injectable({ scope: "singleton" })
class FactoryMade {
  /** Records that it was disposed. */
  [Symbol.dispose](): void {
    journal.push("dispose:factory-made")
  }

  /** Makes the instance. */
  @Factory()
  static create(): FactoryMade {
    return new FactoryMade()
  }
}

/** A disposable value an asynchronous `@Factory` method makes. */
// factory: the container binds the class, so it needs a constructor it can name
@Injectable({ scope: "singleton" })
class FactoryMadeLater {
  /** Records that it was disposed. */
  async [Symbol.asyncDispose](): Promise<void> {
    journal.push("dispose:factory-made-later")
  }

  /** Makes the instance later. */
  @Factory()
  static create(): Promise<FactoryMadeLater> {
    return createLater(() => new FactoryMadeLater())
  }
}

/** A value with nothing to do when the container is destroyed. */
class Inert {
  /** The text the instance holds. */
  name = "inert"
}

/** Counts the instances a container made of it. */
@Injectable()
class Counted {
  /** How many instances were made. */
  static made = 0

  /** Records the instance. */
  constructor() {
    Counted.made += 1
  }
}

/** A flagged class that never got a `start`. */
@Injectable()
@Lifecycle()
class MissingStart {
  /** The half of the contract this class does carry. */
  async stop(): Promise<void> {}
}

/** A flagged class that never got a `stop`. */
@Injectable()
@Lifecycle()
class MissingStop {
  /** The half of the contract this class does carry. */
  async start(): Promise<void> {}
}

/** A provider a test adds references of its own to. */
class OpenProvider extends ConstantProvider<object> {
  /** Adds `ref` to the references this provider registers. */
  addRef(ref: InstanceRef): void {
    this.registered.push({ ref, sequence: 0 })
  }

  /** How many references this provider holds, collected ones included. */
  get refCount(): number {
    return this.registered.length
  }
}

/**
 * A disposable service whose `@PostConstruct` fails, so that an error handler
 * can give back the very instance the failed method was invoked on.
 */
@Injectable({ scope: "singleton" })
class RecoveredService {
  /** Always throws. */
  @PostConstruct()
  init(): void {
    throw new Error("post construct failed")
  }

  /** Records that it was disposed. */
  [Symbol.dispose](): void {
    journal.push("dispose:recovered")
  }
}

/**
 * The provider a container bound `id` to, which only a test reaches into.
 */
// any-boundary: the providers of a container are keyed by ids of any type
function containerProviderOf(
  container: Container,
  // any-boundary: an id of any type
  id: InjectableId<any>
): Provider {
  // any-boundary: the provider map is protected, and only a test reads it
  return (container as any).providers.get(id) as Provider
}

/**
 * Readies a container that binds `service`, and resolves two instances of it:
 * the binding is instance scoped, so each call makes one of its own.
 */
async function resolveTwo<T>(
  service: ClassConstructor<T>
): Promise<[Container, T, T]> {
  const container = await new Container().bindClass(service).whenReady()

  return [
    container,
    await container.resolve(service),
    await container.resolve(service)
  ]
}

/**
 * Readies a container inside a scope that destroys it when the scope ends.
 */
async function destroyInUsingScope(): Promise<void> {
  await using container = await new Container()
    .bindClass(FirstService)
    .whenReady()

  expect(container.get(FirstService).isRunning()).toBe(true)
}

describe("Provider registration", () => {
  it("registers a value that carries a disposer", () => {
    const value = new SyncDisposable(),
      provider = new ConstantProvider(value)

    expect(provider.registeredInstances).toEqual([value])
  })

  it("registers an instance of a flagged class", () => {
    const value = new FirstService(),
      provider = new ConstantProvider(value)

    expect(provider.registeredInstances).toEqual([value])
  })

  it("registers neither a plain value nor a primitive", () => {
    expect(new ConstantProvider(new Inert()).registeredInstances).toEqual([])
    expect(new ConstantProvider(42).registeredInstances).toEqual([])
    expect(new ConstantProvider(null).registeredInstances).toEqual([])
  })

  it("keeps the order the instances were made in", async () => {
    const [, first, second] = await resolveTwo(PerRequestService)

    expect(first).not.toBe(second)
    expect(journal).toEqual(["start:per-request", "start:per-request"])
  })

  it("leaves out a reference whose instance was collected, and drops it", () => {
    const value = new SyncDisposable(),
      provider = new OpenProvider(value)

    provider.addRef({ deref: () => undefined })
    expect(provider.refCount).toBe(2)

    expect(provider.registeredInstances).toEqual([value])
    // Reading compacts, so a provider that hands out many instance scoped
    // values does not grow without bound while its container lives.
    expect(provider.refCount).toBe(1)
  })

  it("compacts a great many live references without failing", () => {
    const alive = new SyncDisposable(),
      provider = new OpenProvider(new SyncDisposable())

    // The LIVE references are the ones a rewrite has to carry over, and
    // rewriting the array from a spread (`splice(0, length, ...live)`) passes
    // one argument each, which throws a RangeError well below this count. The
    // container latches itself destroyed before it sweeps, so such a failure
    // would leave it destroyed with nothing disposed and no way to retry.
    for (let index = 0; index < 200_000; index += 1) {
      provider.addRef({ deref: () => alive })
    }
    // One collected reference, so the compaction still has something to drop.
    provider.addRef({ deref: () => undefined })

    expect(provider.refCount).toBe(200_002)
    expect(provider.registeredInstances).toHaveLength(200_001)
    expect(provider.refCount).toBe(200_001)
  })

  it("records a value it provides more than once only once", async () => {
    const container = await new Container()
        .bindClass(RecoveredService, {
          onError: (_injector, _id, _maker, _error, value) => value
        })
        .whenReady(),
      service = container.get(RecoveredService),
      provider = containerProviderOf(container, RecoveredService)

    // The post construct method threw and the handler gave back the very
    // instance it was invoked on, so that instance reaches `register` twice.
    expect(service).toBeInstanceOf(RecoveredService)
    expect(provider.registeredInstances).toEqual([service])
  })

  it("counts the instances of every provider in one order", () => {
    const first = new ConstantProvider(new SyncDisposable()),
      second = new ConstantProvider(new SyncDisposable())

    expect(second.registeredEntries[0].sequence).toBeGreaterThan(
      first.registeredEntries[0].sequence
    )
  })
})

describe("bindClass with @Lifecycle", () => {
  it("starts a singleton once the container is ready", async () => {
    const container = await new Container().bindClass(FirstService).whenReady()

    expect(container.get(FirstService).isRunning()).toBe(true)
    expect(journal).toEqual(["start:first"])
  })

  it("starts an instance scoped service when it is resolved", async () => {
    const container = await new Container()
        .bindClass(PerRequestService)
        .whenReady(),
      service = await container.resolve(PerRequestService)

    expect(service.isRunning()).toBe(true)
    expect(journal).toEqual(["start:per-request"])
  })

  it("rejects a flagged class without a start", () => {
    expect(() => new Container().bindClass(MissingStart)).toThrow(
      "@Lifecycle class is missing start [MissingStart]"
    )
  })

  it("rejects a flagged class without a stop", () => {
    expect(() => new Container().bindClass(MissingStop)).toThrow(
      "@Lifecycle class is missing stop [MissingStop]"
    )
  })

  it("binds the same class into two containers", async () => {
    const first = await new Container().bindClass(FirstService).whenReady(),
      second = await new Container().bindClass(FirstService).whenReady()

    expect(first.get(FirstService).isRunning()).toBe(true)
    expect(second.get(FirstService)).not.toBe(first.get(FirstService))
    expect(journal).toEqual(["start:first", "start:first"])
  })

  it("starts a subclass of a class that is already bound", async () => {
    await new Container().bindClass(FirstService).whenReady()

    /** A subclass bound after its super class was. */
    @SingletonLifecycle()
    class Derived extends FirstService {}

    const container = await new Container().bindClass(Derived).whenReady()

    expect(container.get(Derived).isRunning()).toBe(true)
  })

  it("leaves a class without the flag alone", async () => {
    const container = await new Container().bindClass(Counted).whenReady()

    expect(Reflect.hasMetadata("POSTCONSTRUCT_ASYNC_KEY", Counted)).toBe(false)
    expect(container.get(Counted)).toBeInstanceOf(Counted)
  })
})

describe("Container.destroy", () => {
  it("stops and disposes the services it made, the newest first", async () => {
    const container = await new Container()
      .bindClass(FirstService)
      .bindClass(SecondService)
      .whenReady()

    await container.destroy()

    expect(journal).toEqual([
      "start:first",
      "start:second",
      "stop:second",
      "stop:first"
    ])
    expect(container.get(FirstService).isRunning()).toBe(false)
  })

  it("destroys a dependency after the service constructed from it, whatever order they were bound in", async () => {
    const container = await new Container()
      .bindClass(Dependent)
      .bindClass(Dependency)
      .whenReady()

    // Bind order puts the dependent first, construction order puts it last:
    // the two disagree, which is what makes the teardown order below a real
    // check rather than a restatement of the bind order.
    expect(container.allKeys).toEqual([CONTAINER_ID, Dependent, Dependency])
    expect(journal).toEqual(["start:dependency", "start:dependent"])

    await container.destroy()

    // Reverse bind order would stop the dependency while the service holding
    // it was still running; reverse construction order does not.
    expect(journal).toEqual([
      "start:dependency",
      "start:dependent",
      "stop:dependent",
      "stop:dependency"
    ])
  })

  it("destroys every instance of an instance scoped service", async () => {
    const [container, first, second] = await resolveTwo(PerRequestService)

    await container.destroy()

    expect(first.isRunning()).toBe(false)
    expect(second.isRunning()).toBe(false)
    expect(journal).toEqual([
      "start:per-request",
      "start:per-request",
      "stop:per-request",
      "stop:per-request"
    ])
  })

  it("disposes a value that carries a disposer and no decorator", async () => {
    const container = await new Container()
      .bindConstant("sync", new SyncDisposable())
      .bindFactory("async", () => new AsyncDisposableValue(), {
        scope: "singleton"
      })
      .whenReady()

    await container.destroy()

    expect(journal).toEqual(["dispose:async", "dispose:sync"])
  })

  it("runs only the asynchronous disposer of a value that carries both", async () => {
    const container = await new Container()
      .bindConstant("both", new BothDisposable())
      .whenReady()

    await container.destroy()

    expect(journal).toEqual(["dispose:both-async"])
  })

  it("disposes a value a @Factory method made", async () => {
    const container = await new Container().bindClass(FactoryMade).whenReady()

    await container.destroy()

    expect(journal).toEqual(["dispose:factory-made"])
  })

  it("disposes a value an asynchronous @Factory method made", async () => {
    const container = await new Container()
      .bindClass(FactoryMadeLater)
      .whenReady()

    await container.destroy()

    expect(journal).toEqual(["dispose:factory-made-later"])
  })

  it("disposes the replacement an error handler supplied", async () => {
    const replacement = new SyncDisposable(),
      container = await new Container()
        .bindFactory(
          "broken",
          () => {
            throw new Error("boom")
          },
          { scope: "singleton", onError: () => replacement }
        )
        .whenReady()

    expect(container.get("broken")).toBe(replacement)

    await container.destroy()

    expect(journal).toEqual(["dispose:sync"])
  })

  it("leaves a value with nothing to destroy alone", async () => {
    const container = await new Container()
      .bindConstant("inert", new Inert())
      .whenReady()

    await container.destroy()

    expect(journal).toEqual([])
  })

  it("destroys the one instance of an aliased binding once", async () => {
    const container = await new Container()
      .bindClass(FirstService, { aliases: ["alias"] })
      .whenReady()

    await container.destroy()

    expect(journal).toEqual(["start:first", "stop:first"])
  })

  it("does nothing the second time", async () => {
    const container = await new Container().bindClass(FirstService).whenReady()

    await container.destroy()
    await container.destroy()

    expect(journal).toEqual(["start:first", "stop:first"])
  })

  it("constructs nothing when the container was never resolved", async () => {
    Counted.made = 0
    const container = new Container().bindClass(Counted)

    await container.destroy()

    expect(Counted.made).toBe(0)
  })

  it("destroys a container it binds, but not itself twice", async () => {
    const child = await new Container().bindClass(FirstService).whenReady(),
      parent = await new Container().bindConstant("child", child).whenReady()

    await parent.destroy()

    expect(child.get(FirstService).isRunning()).toBe(false)
    expect(journal).toEqual(["start:first", "stop:first"])
  })

  it("destroys the rest when one service fails, and reports the reasons", async () => {
    const container = await new Container()
        .bindClass(FirstService)
        .bindClass(BrokenStopService)
        .whenReady(),
      error = await captureError(container.destroy())

    expect(error).toBeInstanceOf(ErrorReason)
    expect(error.message).toBe("stop failed")
    expect(journal).toEqual([
      "start:first",
      "start:broken",
      "stop:broken",
      "stop:first"
    ])
  })

  it("gathers the reasons of several instances bound to one id", async () => {
    const [container, first, second] = await resolveTwo(
        BrokenPerRequestService
      ),
      error = await captureError(container.destroy())

    expect(first).not.toBe(second)
    expect(error).toBeInstanceOf(ErrorReason)
    expect(journal).toEqual([
      "start:broken-per-request",
      "start:broken-per-request",
      "stop:broken-per-request",
      "stop:broken-per-request"
    ])
  })

  it("destroys the container when the scope of an `await using` ends", async () => {
    await destroyInUsingScope()

    expect(journal).toEqual(["start:first", "stop:first"])
  })
})

describe("Lifecycle readers", () => {
  /** A value that refuses every property read, as a strict proxy does. */
  const strict = new Proxy({} as object, {
    /** Always throws. */
    get(_target, key) {
      throw new Error(`refused: ${String(key)}`)
    }
  })

  it("finds the disposer a value carries", () => {
    expect(isDisposable(new SyncDisposable())).toBe(true)
    expect(isDisposable(new AsyncDisposableValue())).toBe(true)
    expect(isDisposable(new Inert())).toBe(false)
  })

  it("takes a value that is no object as carrying none", () => {
    expect(isDisposable(42)).toBe(false)
    expect(isDisposable(null)).toBe(false)
    expect(isDisposable(undefined)).toBe(false)
  })

  it("takes a value that refuses the question as carrying none", () => {
    expect(isDisposable(strict)).toBe(false)
  })

  it("reads the class of a value", () => {
    expect(_constructorOf(new Inert())).toBe(Inert)
    expect(_constructorOf(null)).toBeUndefined()
    expect(_constructorOf(42)).toBeUndefined()
  })

  it("takes a value that refuses its class as having none", () => {
    expect(_constructorOf(strict)).toBeUndefined()
  })

  it("narrows a class the decorator flagged", () => {
    // unknown-boundary: the guard is shown narrowing a value that arrives untyped
    const flagged: unknown = FlaggedOnly

    expect(isLifecycle(flagged)).toBe(true)
    // The guard narrows to a constructor of the service, so `prototype` carries
    // the methods the container calls.
    expect(isLifecycle(flagged) && typeof flagged.prototype.start).toBe(
      "function"
    )
  })

  it("narrows a subclass that inherits the flag", () => {
    expect(isLifecycle(InheritsFlag)).toBe(true)
  })

  it("takes anything that is not a flagged class as none", () => {
    expect(isLifecycle(Inert)).toBe(false)
    expect(isLifecycle(SyncDisposable)).toBe(false)
    expect(isLifecycle(undefined)).toBe(false)
    expect(isLifecycle(null)).toBe(false)
    expect(isLifecycle(42)).toBe(false)
    // An INSTANCE is not a flagged class; its class is.
    expect(isLifecycle(new FlaggedOnly())).toBe(false)
    expect(isLifecycle(_constructorOf(new FlaggedOnly()))).toBe(true)
  })
})
