import { State } from "../State.js"

import { Injector, InjectableId } from "../Injector.js"
// lodash-module: lodash is CommonJS and Node's ESM loader cannot read its named exports, so each function comes from its own module
import defaults from "lodash/defaults.js"
import { OnErrorCallback } from "../error.js"
import { Scopes, KnownScope } from "../scope.js"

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
