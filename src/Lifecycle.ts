/**
 * The lifecycle of a service that holds resources, and the decorators that
 * flag one.
 *
 * The decorators live beside the interface rather than in `decorators.ts`
 * because `Lifecycle` names both a type and a value. A name exported as a type
 * by one module and as a value by another is an ambiguous star export of the
 * root barrel, and neither meaning would survive it.
 */
import "reflect-metadata"
import {
  LIFECYCLE_METADATA_KEY,
  POSTCONSTRUCT_ASYNC_METADATA_KEY,
  POSTCONSTRUCT_SYNC_METADATA_KEY
} from "./constants.js"
import {
  applyDecorators,
  Injectable,
  Singleton,
  SingletonOptions
} from "./decorators.js"
import { isFunction } from "@3fv/guard"
import { ClassConstructor } from "./Injector.js"
import { ProviderOptions } from "./providers/index.js"
import { targetHint } from "./util.js"

// `isDisposable` lives in `util.ts`, which imports nothing of the providers and
// so can be imported by them; it is re-exported here so that the root entry
// point carries it beside the decorator this module defines. `_constructorOf`
// stays out: it reads a property of any value and says nothing about a
// lifecycle, so it is reachable at `@3fv/ditsy/util` and no further.
export { isDisposable } from "./util.js"

/**
 * A service that holds resources: a connection, a server, a worker. The
 * container starts it once it is constructed and stops it when the container
 * is destroyed. Disposing an instance stops it, so `await using` releases the
 * resources of a service the caller made itself.
 */
export interface Lifecycle extends AsyncDisposable {
  /**
   * Acquires the resources of the service, and returns once it is ready.
   */
  start(): Promise<void>

  /**
   * Releases what `start` acquired.
   */
  stop(): Promise<void>

  /**
   * Whether the service is started.
   */
  isRunning(): boolean
}

/**
 * Whether `val` is a class the `@Lifecycle` decorator flagged, the flag of its
 * super classes included: a class whose instances are `Lifecycle` services.
 *
 * The container asks this of a class rather than of an instance, because it
 * has the class first — `bindClass` checks it before anything is constructed —
 * and because the flag belongs to the class. To ask about a value, pass its
 * class: `isLifecycle(_constructorOf(value))`.
 *
 * @param val the value to test, normally a constructor
 */
// any-boundary: a value of any type is tested, and narrowed when it is a flagged class
export function isLifecycle(val: any): val is ClassConstructor<Lifecycle> {
  return isFunction(val) && Reflect.hasMetadata(LIFECYCLE_METADATA_KEY, val)
}

/**
 * The bookkeeping half of a `Lifecycle`: `start` and `stop` run their hook
 * once however many times they are called, and disposing the instance stops
 * it. A subclass supplies the work in `onStart` and `onStop`, and never calls
 * either itself.
 */
export abstract class BaseLifecycle implements Lifecycle {
  /**
   * Whether the service is started.
   */
  private running = false

  /**
   * @inheritDoc
   */
  isRunning(): boolean {
    return this.running
  }

  /**
   * Acquires the resources of the service. `start` calls this once.
   */
  protected abstract onStart(): Promise<void>

  /**
   * Releases the resources of the service. `stop` calls this once.
   */
  protected abstract onStop(): Promise<void>

  /**
   * @inheritDoc
   * The service counts as started before `onStart` is awaited, so a second
   * `start` while the first is still running does nothing, and a `stop` after
   * a failed start still runs `onStop` to release whatever that start had
   * acquired before it failed.
   */
  async start(): Promise<void> {
    if (this.running) {
      return
    }
    this.running = true

    await this.onStart()
  }

  /**
   * @inheritDoc
   */
  async stop(): Promise<void> {
    if (!this.running) {
      return
    }
    this.running = false

    await this.onStop()
  }

  /**
   * @inheritDoc
   */
  async [Symbol.asyncDispose](): Promise<void> {
    return await this.stop()
  }
}

/**
 * Placed just before a class declaration, this class decorator flags the class
 * as a `Lifecycle`. The container then asserts the class has `start` and
 * `stop`, calls `start` once an instance is constructed, and calls `stop` on
 * every instance it handed out when it is destroyed.
 *
 * The flag alone does not make a class bindable: pair it with `@Injectable` or
 * `@Singleton`, or use `@LifecycleInjectable` or `@SingletonLifecycle`, which
 * apply both at once.
 *
 * This decorator will throw if placed on a class more than once, or on a class
 * that carries a `@PostConstruct` method: the container already starts a
 * lifecycle class through its `start`, so the two ways of running code after
 * construction are mutually exclusive.
 */
export function Lifecycle<T>() {
  /**
   * @param target   The constructor function of the class that is being
   *   decorated
   * @returns Undefined (nothing), as this decorator does not modify the
   *   constructor in any way.
   */
  return function (target: T) {
    if (Reflect.hasOwnMetadata(LIFECYCLE_METADATA_KEY, target)) {
      throw new Error(
        "@Lifecycle applied multiple times [" + targetHint(target) + "]"
      )
    }
    // A class that inherits the flag inherits the `start` the container
    // registered as the post construct method of its super class, which is not
    // a `@PostConstruct` of the user's and does not conflict with anything.
    if (
      !Reflect.hasMetadata(LIFECYCLE_METADATA_KEY, target) &&
      [POSTCONSTRUCT_SYNC_METADATA_KEY, POSTCONSTRUCT_ASYNC_METADATA_KEY].some(
        key => Reflect.hasMetadata(key, target)
      )
    ) {
      throw new Error(
        "@Lifecycle can not be combined with @PostConstruct [" +
          targetHint(target) +
          "]"
      )
    }

    Reflect.defineMetadata(LIFECYCLE_METADATA_KEY, true, target)
  }
}

/**
 * Placed just before a class declaration, this class decorator makes the class
 * bindable and flags it as a `Lifecycle`: `@Injectable` and `@Lifecycle` in
 * one. The binding keeps the default `instance` scope unless `options` names
 * another.
 *
 * @param options the options of the binding
 */
export function LifecycleInjectable<
  T,
  Options extends ProviderOptions<T> = ProviderOptions<T>
>(options: Options = {} as Options) {
  return applyDecorators(Injectable(options), Lifecycle())
}

/**
 * Placed just before a class declaration, this class decorator makes the class
 * a bindable singleton and flags it as a `Lifecycle`: `@Singleton` and
 * `@Lifecycle` in one.
 *
 * @param options the options of the binding, which has no scope of its own
 */
export function SingletonLifecycle<
  T,
  Options extends SingletonOptions<T> = SingletonOptions<T>
>(options: Options = {} as Options) {
  return applyDecorators(Singleton(options), Lifecycle())
}
