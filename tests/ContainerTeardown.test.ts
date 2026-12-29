import "reflect-metadata"
import { setImmediate } from "node:timers/promises"
import { Deferred } from "@3fv/deferred"
import { describe, expect, it, jest } from "@jest/globals"
import {
  Container,
  ErrorReason,
  Injectable,
  Inject,
  KnownScope,
  LifecycleInjectable,
  PostResolve,
  Factory
} from "@3fv/ditsy"
import { captureError } from "./helpers/timerUtils"

/** Binding names and corresponding entries in the disposal journal. */
const Label = {
    first: "first",
    second: "second",
    dependency: "dependency",
    dependent: "dependent",
    value: "value",
    late: "late",
    parent: "parent",
    existing: "existing",
    alias: "alias",
    failure: "failure",
    started: "started",
    stopped: "stopped",
    disposed: "disposed",
    ready: "ready"
  } as const,
  /** A single instance is disposed once regardless of aliases or callers. */
  ExpectedDisposals = 1,
  /** The diagnostic from synchronous access to an asynchronous tree. */
  PendingTreeMessage = "unresolved asynchronous",
  /** The factory error that must reach the original caller. */
  FactoryFailureMessage = "factory failed"

/** Records whether a promise settled without changing its outcome. */
function observeCompletion(promise: Promise<void>) {
  const completion = { settled: false },
    settled = () => {
      completion.settled = true
    }
  // promise-primitive: observe either outcome without replacing the original promise
  void promise.then(settled, settled)
  return completion
}

/** Creates a disposable that records its teardown position. */
function recordDisposal(
  journal: string[],
  name: string,
  failure?: Error
): Disposable {
  return {
    [Symbol.dispose]: () => {
      journal.push(name)
      if (failure) throw failure
    }
  }
}

describe("Container asynchronous teardown", () => {
  it("waits for a pending factory before disposing its dependency", async () => {
    const gate = new Deferred<Disposable>(),
      started = new Deferred<void>(),
      journal: string[] = [],
      dependency = recordDisposal(journal, Label.dependency),
      value = recordDisposal(journal, Label.value),
      container = await new Container()
        .bindConstant(Label.dependency, dependency)
        .bindAsyncFactory(Label.value, async injector => {
          expect(injector.get(Label.dependency)).toBe(dependency)
          started.resolve()
          return gate.promise
        })
        .whenReady(),
      resolution = container.resolve(Label.value)

    await started.promise
    const destruction = container.destroy(),
      completion = observeCompletion(destruction)
    await setImmediate()
    const beforeRelease = [...journal],
      settledBeforeRelease = completion.settled
    gate.resolve(value)
    expect(await resolution).toBe(value)
    await destruction
    await container.destroy()

    expect(settledBeforeRelease).toBe(false)
    expect(beforeRelease).toEqual([])
    expect(journal).toEqual([Label.value, Label.dependency])
  })

  it("includes a singleton factory still initializing the container", async () => {
    const gate = new Deferred<Disposable>(),
      dispose = jest.fn(),
      value: Disposable = { [Symbol.dispose]: dispose },
      container = new Container().bindAsyncFactory(
        Label.value,
        () => gate.promise,
        { scope: KnownScope.singleton }
      ),
      initialization = container.whenReady(),
      destruction = container.destroy(),
      completion = observeCompletion(destruction)

    await setImmediate()
    const settledBeforeRelease = completion.settled
    gate.resolve(value)
    await initialization
    await destruction
    expect(settledBeforeRelease).toBe(false)
    expect(dispose).toHaveBeenCalledTimes(ExpectedDisposals)
  })

  it("waits for lifecycle startup before stopping and disposing it", async () => {
    const gate = new Deferred<void>(),
      started = new Deferred<void>(),
      journal: string[] = []

    /** Service whose startup is controlled by the test. */
    @LifecycleInjectable()
    class Service {
      /** Begins startup and waits for release. */
      async start(): Promise<void> {
        started.resolve()
        await gate.promise
        journal.push(Label.started)
      }
      /** Records shutdown. */
      async stop(): Promise<void> {
        journal.push(Label.stopped)
      }
      /** Reports whether startup completed. */
      isRunning(): boolean {
        return journal.includes(Label.started)
      }
      /** Records disposal after stopping. */
      [Symbol.dispose](): void {
        journal.push(Label.disposed)
      }
    }

    const container = await new Container().bindClass(Service).whenReady(),
      resolution = container.resolve(Service)
    await started.promise
    const destruction = container.destroy()
    await setImmediate()
    const beforeRelease = [...journal]
    gate.resolve()
    await resolution
    await destruction
    expect(beforeRelease).toEqual([])
    expect(journal).toEqual([Label.started, Label.stopped, Label.disposed])
  })

  it("shares concurrent destruction completion and aggregated errors", async () => {
    const gate = new Deferred<void>(),
      entered = new Deferred<void>(),
      firstError = new Error(Label.first),
      secondError = new Error(Label.second),
      journal: string[] = [],
      first = recordDisposal(journal, Label.first, firstError),
      second: AsyncDisposable = {
        [Symbol.asyncDispose]: async () => {
          journal.push(Label.second)
          entered.resolve()
          await gate.promise
          throw secondError
        }
      },
      container = new Container()
        .bindConstant(Label.first, first)
        .bindConstant(Label.second, second),
      destruction = container.destroy()
    await entered.promise
    const concurrent = container.destroy(),
      completion = observeCompletion(concurrent),
      results = Promise.all(
        [destruction, concurrent, container[Symbol.asyncDispose]()].map(
          promise => captureError<ErrorReason>(promise)
        )
      )
    await setImmediate()
    const settledBeforeRelease = completion.settled
    gate.resolve()
    const [error, ...otherErrors] = await results
    expect(settledBeforeRelease).toBe(false)
    expect(error).toBeInstanceOf(ErrorReason)
    expect(otherErrors.every(reason => reason === error)).toBe(true)
    expect(error.details).toEqual(
      new Map([
        [Label.second, secondError],
        [Label.first, firstError]
      ])
    )
    await container.destroy()
    expect(journal).toEqual([Label.second, Label.first])
  })

  it("preserves binding and resolution after destroying an uninitialized container", async () => {
    const dispose = jest.fn(),
      container = new Container().bindFactory(Label.value, () => ({
        [Symbol.dispose]: dispose
      }))

    await container.destroy()
    expect(container.isBindable).toBe(true)
    container.bindConstant(Label.late, {})
    expect(await container.whenReady()).toBe(container)
    expect(await container.resolveAll()).toBe(container)
    expect(container.get(Label.late)).toEqual({})
    expect(await container.resolve(Label.value)).not.toBe(
      container.get(Label.value)
    )
    await container.destroy()
    expect(dispose).not.toHaveBeenCalled()
  })

  it("destroys a class built from a pending dependency in reverse construction order", async () => {
    const gate = new Deferred<Disposable>(),
      started = new Deferred<void>(),
      journal: string[] = [],
      value = recordDisposal(journal, Label.dependency)

    /** Dependent is only constructed after the factory completes. */
    @Injectable()
    class Dependent {
      /** Holds the dependency for its lifetime. */
      constructor(
        /** The injected dependency, retained until disposal. */
        @Inject(Label.dependency) readonly dependency: Disposable
      ) {}
      /** Records disposal. */
      [Symbol.dispose](): void {
        journal.push(Label.dependent)
      }
    }

    const container = await new Container()
        .bindClass(Dependent)
        .bindAsyncFactory(Label.dependency, async () => {
          started.resolve()
          return gate.promise
        })
        .whenReady(),
      resolution = container.resolve(Dependent)
    await started.promise
    const destruction = container.destroy()
    gate.resolve(value)
    const dependent = await resolution
    await destruction
    expect(dependent.dependency).toBe(value)
    expect(journal).toEqual([Label.dependent, Label.dependency])
  })

  it.each([false, true])(
    "tracks work started by get (factory rejects %s)",
    async reject => {
      const gate = new Deferred<Disposable>(),
        journal: string[] = [],
        value = recordDisposal(journal, Label.value),
        container = await new Container()
          .bindConstant(Label.existing, recordDisposal(journal, Label.existing))
          .bindAsyncFactory(Label.value, () => gate.promise)
          .whenReady()
      expect(() => container.get(Label.value)).toThrow(PendingTreeMessage)
      const destruction = container.destroy(),
        completion = observeCompletion(destruction)
      await setImmediate()
      const settledBeforeRelease = completion.settled
      if (reject) gate.reject(new Error(FactoryFailureMessage))
      if (!reject) gate.resolve(value)
      await destruction
      expect(settledBeforeRelease).toBe(false)
      expect(journal).toEqual(
        reject ? [Label.existing] : [Label.value, Label.existing]
      )
    }
  )

  it("keeps cached and parent lookups available during and after teardown", async () => {
    const gate = new Deferred<void>(),
      value: AsyncDisposable = { [Symbol.asyncDispose]: () => gate.promise },
      parent = await new Container().bindConstant(Label.parent, {}).whenReady(),
      container = await new Container(parent)
        .bindConstant(Label.value, value)
        .whenReady(),
      destruction = container.destroy(),
      concurrent = container.destroy()
    expect(concurrent).toBe(destruction)
    expect(container.get(Label.value)).toBe(value)
    expect(container.get(Label.parent)).toBe(parent.get(Label.parent))
    gate.resolve()
    await Promise.all([destruction, concurrent])
    expect(await container.resolve(Label.value)).toBe(value)
    expect(await container.resolve(Label.parent)).toBe(parent.get(Label.parent))
    expect(await container.resolveAll()).toBe(container)
    expect(container.isBindable).toBe(false)
    await parent.destroy()
  })

  it.each([false, true])(
    "includes a resolution awaiting initialization when teardown starts (already ready %s)",
    async ready => {
      const dispose = jest.fn(),
        container = new Container().bindAsyncFactory(Label.value, async () => ({
          [Symbol.dispose]: dispose
        }))

      if (ready) await container.whenReady()

      const request = container.resolve(Label.value),
        destruction = container.destroy()
      await Promise.all([request, destruction])
      expect(dispose).toHaveBeenCalledTimes(ExpectedDisposals)
    }
  )

  it("cleans up after failed initialization without reporting resolution errors as teardown errors", async () => {
    const gate = new Deferred<Disposable>(),
      failure = new Error(FactoryFailureMessage),
      dispose = jest.fn(),
      container = new Container()
        .bindConstant(Label.existing, { [Symbol.dispose]: dispose })
        .bindAsyncFactory(Label.failure, () => gate.promise, {
          scope: KnownScope.singleton
        }),
      initialization = container.whenReady(),
      rejected = expect(initialization).rejects.toThrow(failure.message),
      destruction = container.destroy()
    gate.reject(failure)
    await rejected
    await destruction
    expect(dispose).toHaveBeenCalledTimes(ExpectedDisposals)
  })

  it("includes replacements supplied by async error handlers", async () => {
    const gate = new Deferred<Disposable>(),
      dispose = jest.fn(),
      replacement: Disposable = { [Symbol.dispose]: dispose },
      container = await new Container()
        .bindAsyncFactory(Label.value, () => gate.promise, {
          onError: () => replacement
        })
        .whenReady()
    expect(() => container.get(Label.value)).toThrow(PendingTreeMessage)
    const destruction = container.destroy()
    gate.reject(new Error(FactoryFailureMessage))
    await destruction
    expect(dispose).toHaveBeenCalledTimes(ExpectedDisposals)
  })

  it("waits for post resolve hooks before disposing their singleton", async () => {
    const entered = new Deferred<void>(),
      gate = new Deferred<void>(),
      journal: string[] = []

    /** Singleton with a controlled final initialization hook. */
    @Injectable({ scope: KnownScope.singleton })
    class PostResolved {
      /** Completes initialization when released. */
      @PostResolve()
      async ready(): Promise<void> {
        entered.resolve()
        await gate.promise
        journal.push(Label.ready)
      }
      /** Records disposal after initialization. */
      [Symbol.dispose](): void {
        journal.push(Label.disposed)
      }
    }

    const container = new Container().bindClass(PostResolved),
      initialization = container.whenReady()
    await entered.promise
    const destruction = container.destroy()
    expect(await container.resolve(PostResolved)).toBeInstanceOf(PostResolved)
    await setImmediate()
    const beforeRelease = [...journal]
    gate.resolve()
    await initialization
    await destruction
    expect(beforeRelease).toEqual([])
    expect(journal).toEqual([Label.ready, Label.disposed])
  })

  it("includes an asynchronous class factory already in flight", async () => {
    const gate = new Deferred<void>(),
      dispose = jest.fn()

    /** Instance made asynchronously by its decorated factory. */
    @Injectable()
    class FactoryValue {
      /** Waits until the test permits creation. */
      // factory: bindClass requires a public constructor even for decorated factories
      @Factory()
      static async create(): Promise<FactoryValue> {
        await gate.promise
        return new FactoryValue()
      }
      /** Records disposal. */
      [Symbol.dispose](): void {
        dispose()
      }
    }

    const container = await new Container().bindClass(FactoryValue).whenReady()
    expect(() => container.get(FactoryValue)).toThrow(PendingTreeMessage)
    const destruction = container.destroy()
    gate.resolve()
    await destruction
    expect(dispose).toHaveBeenCalledTimes(ExpectedDisposals)
  })

  it("tracks a factory that synchronously requests teardown before returning its promise", async () => {
    const gate = new Deferred<Disposable>(),
      dispose = jest.fn(),
      value: Disposable = { [Symbol.dispose]: dispose }
    let destruction: Promise<void>
    const container = await new Container()
      .bindAsyncFactory(Label.value, () => {
        destruction = container.destroy()
        return gate.promise
      })
      .whenReady()
    expect(() => container.get(Label.value)).toThrow(PendingTreeMessage)
    gate.resolve(value)
    await destruction
    expect(dispose).toHaveBeenCalledTimes(ExpectedDisposals)
  })

  it("orders multiple pending instances by completion and aggregates failures under one id", async () => {
    const gates = [new Deferred<Disposable>(), new Deferred<Disposable>()],
      journal: string[] = [],
      firstError = new Error(Label.first),
      secondError = new Error(Label.second),
      first = recordDisposal(journal, Label.first, firstError),
      second = recordDisposal(journal, Label.second, secondError)
    let calls = 0
    const container = await new Container()
      .bindAsyncFactory(Label.value, () => gates[calls++].promise, {
        aliases: [Label.alias]
      })
      .whenReady()
    expect(() => container.get(Label.value)).toThrow(PendingTreeMessage)
    expect(() => container.get(Label.alias)).toThrow(PendingTreeMessage)
    const destruction = container.destroy(),
      result = captureError<ErrorReason>(destruction)
    gates[1].resolve(second)
    await setImmediate()
    gates[0].resolve(first)
    const error = await result
    expect(error).toBeInstanceOf(ErrorReason)
    expect(error.details).toEqual(
      new Map([[Label.value, [firstError, secondError]]])
    )
    await container.destroy()
    expect(journal).toEqual([Label.first, Label.second])
  })
})

/** A class whose first dependency fails before the second is ready. */
@Injectable()
class RequiresBoth {
  /** Receives the two independently constructed arguments. */
  constructor(
    @Inject(Label.failure) _first: object,
    @Inject(Label.dependency) _second: Disposable
  ) {}
}

describe("Container destruction during dependency resolution", () => {
  it("tracks an inherited factory on its owner when a child resolves it", async () => {
    const gate = new Deferred<Disposable>(),
      started = new Deferred<void>(),
      dispose = jest.fn(),
      parent = new Container().bindAsyncFactory(Label.parent, () => {
        started.resolve()
        return gate.promise
      }),
      child = await new Container(parent).whenReady(),
      request = child.resolve(Label.parent)

    await started.promise
    const destruction = parent.destroy()
    gate.resolve({ [Symbol.dispose]: dispose })
    await Promise.all([request, destruction])
    expect(dispose).toHaveBeenCalledTimes(ExpectedDisposals)
    await child.destroy()
    expect(dispose).toHaveBeenCalledTimes(ExpectedDisposals)
  })

  it("waits for another pending dependency after a constructor argument rejects", async () => {
    const value = new Deferred<Disposable>(),
      failure = new Error(FactoryFailureMessage),
      dispose = jest.fn<() => void>(),
      container = await new Container()
        .bindAsyncFactory(Label.failure, async () => {
          throw failure
        })
        .bindAsyncFactory(Label.dependency, () => value.promise)
        .bindClass(RequiresBoth)
        .whenReady()

    expect(await captureError(container.resolve(RequiresBoth))).toBe(failure)
    const destruction = container.destroy()
    value.resolve({ [Symbol.dispose]: dispose })
    await destruction
    expect(dispose).toHaveBeenCalledTimes(ExpectedDisposals)
  })

  it("does not wait on itself through a pair of bound containers", async () => {
    const other = new Container(),
      dispose = jest.fn<() => void>(),
      container = new Container()
        .bindConstant(Label.value, other)
        .bindConstant(Label.dependency, { [Symbol.dispose]: dispose })

    other.bindConstant(Label.value, container)
    await container.destroy()
    await other.destroy()
    expect(dispose).toHaveBeenCalledTimes(ExpectedDisposals)
  })
})
