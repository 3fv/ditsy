import { State } from "../State.js"

import { Injector, InjectableId } from "../Injector.js"
// lodash-module: lodash is CommonJS and Node's ESM loader cannot read its named exports, so each function comes from its own module
import defaults from "lodash/defaults.js"
import { OnErrorCallback } from "../error.js"
import { Scopes, KnownScope } from "../scope.js"
import { isDefined } from "@3fv/guard"
import { _constructorOf, isDisposable } from "../util.js"
import { isLifecycle } from "../Lifecycle.js"

/**
 * Type definition for functions that return a value.
 * The function should return a valid value, but may throw an exception if it cannot.
 */
export type SyncFactory<T> = (injector: Injector) => T

/**
 * Type definition for functions that return a Promise for a value.
 * The function *must* not throw and must return a valid Promise (e.g. pending, resolved, rejected).
 */
export type AsyncFactory<T> = (injector: Injector) => Promise<T>

/**
 * What a binding may be given. Every field is optional.
 */
// any-boundary: a provider makes a value of any type with a maker of any kind
export interface ProviderOptions<T = any, M = any> {
  /**
   * The id the binding is bound to, when it differs from the one it is bound under.
   */
  // any-boundary: an id of any type
  id?: InjectableId<any>

  /**
   * The scope of the binding: `singleton` or `instance` (the default), or a scope of the caller's own.
   */
  scope?: Scopes

  /**
   * Further ids the binding is bound to.
   */
  // any-boundary: an id of any type
  aliases?: InjectableId<any>[]

  /**
   * A user supplied error handling function.
   * Default value is undefined.
   */
  onError?: OnErrorCallback<T, M>
}

/**
 * The resolved options of a provider: every field present.
 */
// any-boundary: a provider makes a value of any type with a maker of any kind
export interface ProviderConfig<T = any, M = any> extends Required<
  ProviderOptions<T, M>
> {}

/**
 * The options a provider starts with: the instance scope and no aliases.
 */
export function createProviderDefaultOptions(): ProviderOptions {
  return {
    scope: KnownScope.instance,
    aliases: []
  }
}

/**
 * A reference to an instance a provider handed out that does not keep it
 * alive. A `WeakRef` is one, and a test may supply its own.
 */
export interface InstanceRef {
  /**
   * The instance, or undefined once it has been collected.
   */
  deref(): object
}

/**
 * A reference a provider holds, and the place of its instance in the order
 * every provider made its instances in.
 */
export interface RegisteredRef {
  /**
   * The reference that does not keep the instance alive.
   */
  ref: InstanceRef

  /**
   * When the instance was made, counted across every provider.
   */
  sequence: number
}

/**
 * An instance a provider handed out that is still alive, and when it was made.
 */
export interface RegisteredInstance {
  /**
   * The instance.
   */
  instance: object

  /**
   * When the instance was made, counted across every provider.
   */
  sequence: number
}

/**
 * Counts the instances the providers of the process hand out. A container
 * destroys what it holds in the reverse of this order, which is the reverse of
 * the order the instances were constructed in: a dependency is constructed
 * before the instance that asked for it, so it is destroyed after it. The
 * order ids were bound in does not say that, as a class may be bound before
 * the classes it depends on.
 */
let instanceSequence = 0

/**
 * Internally all InjectableIds are mapped to an abstract Provider<T>.
 * A Provider may choose to return a singleton or a new value each time it is queried.
 */
// any-boundary: a provider makes a value of any type with a maker of any kind
export abstract class Provider<T = any, M = any> {
  /**
   * The options this provider was created with, over the defaults.
   */
  readonly config: ProviderConfig<T, M>

  /**
   * The user supplied error handling function, if any.
   */
  protected get errorHandler() {
    return this.config.onError
  }

  /**
   * Resolves the options over the defaults, and readies the singleton slot of a singleton.
   *
   * @param options what the binding was given
   */
  protected constructor(options: ProviderOptions<T, M> = {}) {
    this.config = defaults(
      {},
      options,
      createProviderDefaultOptions()
    ) as ProviderConfig<T, M>

    if (this.isSingleton) {
      this.singleton = null
    }
  }

  /**
   * If the provider is configured as a singleton, this property will be the state of that singleton.
   * This value will be defined for resolved/resolving Singletons, null for Singletons that have not yet been queried,
   * and will remain undefined for non-Singleton Providers. Default value is undefined (e.g. not a Singleton).
   */
  protected singleton?: State<T> = undefined

  /**
   * The instances this provider handed out that a container destroys, in the
   * order they were made. The references are weak, so an instance scoped value
   * the application has dropped is collected rather than held until the
   * container is destroyed.
   */
  protected readonly registered: RegisteredRef[] = []

  /**
   * The instances this provider has recorded, so that one it provides more
   * than once keeps the one place it was first given. A value reaches
   * `register` twice where an error handler supplies the instance the failed
   * one was invoked on, and again where a factory settles a promise this
   * provider had already recovered.
   */
  private readonly registeredOnce = new WeakSet<object>()

  /**
   * Records `obj` for the container to destroy, once, and gives it back.
   *
   * Only a value that carries a disposer, or an instance of a class flagged by
   * `@Lifecycle`, is recorded: anything else has nothing to do when the
   * container is destroyed. A disposer belongs to the object, so the scope of
   * this provider and the decorators of the class play no part in the choice.
   *
   * @param obj what this provider is about to provide
   */
  protected register<T>(obj: T): T {
    if (!isDisposable(obj) && !isLifecycle(_constructorOf(obj))) {
      return obj
    }

    const instance = obj as object

    if (this.registeredOnce.has(instance)) {
      return obj
    }
    this.registeredOnce.add(instance)

    instanceSequence += 1
    this.registered.push({
      ref: new WeakRef(instance),
      sequence: instanceSequence
    })

    return obj
  }

  /**
   * The instances this provider handed out that are still alive, in the order
   * they were made, each with its place in that order.
   *
   * Reading this drops the references whose instances were collected, so a
   * provider that hands out many instance scoped values does not grow without
   * bound while its container lives.
   */
  get registeredEntries(): RegisteredInstance[] {
    const live = Array<RegisteredInstance>()
    // The live references are moved to the front and the array is then cut to
    // length. Rewriting it from a spread (`splice(0, length, ...live)`) would
    // pass one argument per reference and exceed the argument limit of the
    // call stack, which is the very case this compaction exists for.
    let kept = 0

    this.registered.forEach(entry => {
      // The reference is read once: a second read could find it collected.
      const instance = entry.ref.deref()

      if (!isDefined(instance)) {
        return
      }
      this.registered[kept] = entry
      kept += 1
      live.push({ instance, sequence: entry.sequence })
    })
    this.registered.length = kept

    return live
  }

  /**
   * The instances this provider handed out that are still alive, in the order
   * they were made.
   */
  get registeredInstances(): object[] {
    return this.registeredEntries.map(({ instance }) => instance)
  }

  /**
   * This is the workhorse method of the Provider, and is invoked directly or indirectly by both Injector.get and
   * Injector.resolve. This method returns the current State<T> if it is already known (which it might be for Singleton
   * scenarios). Otherwise, it resolves the State<T>. IF the Provider<T> is a Singleton, it's State<T> is updated before
   * returning.
   */
  abstract provideAsState(): State<T>

  /**
   * Whether this providers
   * result is only computed once
   */
  get isSingleton(): boolean {
    // raw-null-guard: the singleton slot is null until the first query and undefined for a provider that is not a singleton, and the two differ
    return (
      this.config.scope === KnownScope.singleton || this.singleton !== undefined
    )
  }

  /**
   * Base method to initialize the state of this Provider *if* (and only if) it has been configured as a Singleton.
   * If this Provider has not been configured as a singleton, this method is essentially a noop that returns undefined.
   *
   * @returns completion Promise if initialization requires asynchronicity, otherwise the
   *   return value is undefined.
   */
  async resolve(): Promise<T> {
    if (!this.isSingleton) {
      return undefined
    }

    const state = this.provideAsState()
    if (state.pending) {
      return state.promise
    }
    if (state.rejected) {
      return Promise.reject(state.rejected)
    }
    return state.fulfilled
  }
}
