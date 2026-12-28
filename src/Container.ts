import { Deferred } from "@3fv/deferred"
import { isDefined, isFunction, isObject, isString } from "@3fv/guard"
import { asOption } from "@3fv/prelude-ts"
import { match } from "ts-pattern"
// lodash-module: lodash is CommonJS and Node's ESM loader cannot read its named exports, so each function comes from its own module
import uniq from "lodash/uniq.js"
import "reflect-metadata"
import { Binder } from "./Binder.js"
import {
  CONTAINER_ID,
  INJECTABLE_METADATA_KEY,
  POSTCONSTRUCT_ASYNC_METADATA_KEY,
  POSTCONSTRUCT_SYNC_METADATA_KEY,
  SCOPE_METADATA_KEY
} from "./constants.js"
import { _getPostResolveMetadata, PostResolveMetadata } from "./decorators.js"
import { ErrorReason } from "./error.js"
import {
  AbstractConstructor,
  ClassConstructor,
  InjectableId
} from "./Injector.js"
import { isLifecycle, Lifecycle } from "./Lifecycle.js"
import {
  AsyncFactory,
  AsyncFactoryBasedProvider,
  ClassBasedProvider,
  ConstantProvider,
  FactoryBasedProvider,
  Provider,
  ProviderOptions,
  SyncFactory
} from "./providers/index.js"
import { State, StateStatusKind } from "./State.js"
import {
  _constructorOf,
  isNotDefined,
  isNotEmpty,
  targetHint,
  warn
} from "./util.js"

/**
 * A `@PostResolve` method of a singleton held by a container.
 */
interface PostResolveInvocation extends PostResolveMetadata {
  /**
   * The id the singleton is bound to
   */
  // any-boundary: an id of any type
  id: InjectableId<any>

  /**
   * The singleton the method is invoked on
   */
  // any-boundary: the singleton is an instance of any class
  instance: any
}

/**
 * An instance a container destroys, and where it came from.
 */
interface DestroyableInstance {
  /**
   * The id the provider that made the instance is bound to
   */
  // any-boundary: an id of any type
  id: InjectableId<any>

  /**
   * The instance to destroy
   */
  // any-boundary: the instance is of any class
  instance: any

  /**
   * When the instance was made, counted across every provider
   */
  sequence: number
}

/**
 * Binder and Injector (aka Container) to handle (a)synchronous dependency
 * management.
 */
export class Container implements Binder, AsyncDisposable {
  /**
   * initialization `Deferred<Container>`
   */
  private initDeferred: Deferred<this>

  /**
   * Whether the `@PostResolve` methods are being invoked: every provider is
   * resolved by then, but the container is not ready until they complete
   */
  private postResolving = false

  /**
   * Whether this container has been destroyed, so that it is destroyed once
   */
  private destroyed = false

  /**
   * Map of IDs to Providers
   */
  // any-boundary: an id of any type
  protected providers = new Map<InjectableId<any>, Provider>()

  /**
   * Create a new Container, with an optional parent Injector which will be
   * searched if any given InjectableId is not bound within this Container.
   *
   * @param parent
   */
  constructor(protected parent?: Container) {
    this.bindConstant(CONTAINER_ID, this)
  }

  /**
   * Sync `isReady` check
   */
  get isReady() {
    return this.initDeferred?.isFulfilled() === true
  }

  /**
   * Add an instance provider for an ID
   *
   * @param id
   * @param provider
   * @param options
   */
  // any-boundary: an id of any type
  protected addProvider(
    id: InjectableId<any>,
    provider: Provider,
    options?: ProviderOptions
  ) {
    const allIds = uniq([
        id,
        ...(options?.aliases ?? []),
        ...(provider.config?.aliases ?? [])
      ]),
      conflictedIds = allIds.filter(id => this.providers.has(id))
    if (isNotEmpty(conflictedIds)) {
      throw new Error(`InjectableId conflicts: ${conflictedIds.join(", ")}`)
    }

    allIds.forEach(id => this.providers.set(id, provider))
  }

  /**
   * Promise, resolving when all providers are resolved and every
   * `@PostResolve` method has completed
   *
   * @returns promise (`this.initDeferred.promise`), which is resolved when all
   *   providers have resolved and every `@PostResolve` method has completed
   */
  whenReady(): Promise<this> {
    return this.init()
  }

  /**
   * @inheritDoc
   */
  isIdKnown<T>(id: InjectableId<T>, ascending?: boolean): boolean {
    if (this.providers.get(id)) return true
    if (ascending && this.parent) return this.parent.isIdKnown(id, true)
    return false
  }

  /**
   * @inheritDoc
   */
  get<T>(id: InjectableId<T>): T {
    // The `@PostResolve` methods get services from the container they are
    // passed, which is not ready until they complete.
    if (!this.isReady && !this.postResolving) {
      throw Error("Container has not finished initializing")
    }

    const provider = this.providers.get(id)
    if (!provider) {
      if (this.parent) return this.parent.get<T>(id)
      throw new Error("Symbol not bound: " + targetHint(id))
    }
    const state = provider.provideAsState()

    return match(state.status)
      .with(StateStatusKind.pending, () => {
        throw new Error(
          "Synchronous request on unresolved asynchronous dependency tree: " +
            targetHint(id)
        )
      })
      .with(StateStatusKind.rejected, () => {
        throw state.rejected
      })
      .otherwise(() => state.fulfilled)
  }

  /**
   * Every id this container binds.
   */
  // any-boundary: an id of any type
  get allKeys(): InjectableId<any>[] {
    return [...this.providers.keys()]
  }

  /**
   * Once resolution (`init`) has begun,
   * nothing else can be bound to this container
   * and the only option is a child or a whole new container
   *
   * @returns {boolean}
   */
  get isBindable(): boolean {
    return !this.initDeferred
  }

  /**
   * Once resolution (`init`) has begun,
   * nothing else can be bound to this container
   * and the only option is a child or a whole new container
   */
  assertBindable(): void {
    if (!this.isBindable) {
      throw Error(`
         Once resolution (\`init\`) has begun,
         nothing else can be bound to this container
         and the only option is a child or a whole new container
       `)
    }
  }

  /**
   * Resolves one provider.
   *
   * @param id the id the provider is bound to
   * @param provider the provider to resolve
   * @returns the id, what the provider resolved to or the `ErrorReason` it
   *   failed with, and the provider
   */
  // any-boundary: an id and a value of any type
  private async resolveProvider(
    id: InjectableId<any>,
    provider: Provider
  ): Promise<[InjectableId<any>, any, Provider]> {
    try {
      return [id, await provider.resolve(), provider]
    } catch (e) {
      return [id, new ErrorReason(new Map([[id, e]])), provider]
    }
  }

  /**
   * Resolves every provider, then invokes the `@PostResolve` methods. Once it
   * has begun nothing else can be bound to this container.
   */
  protected async init(): Promise<this> {
    if (this.initDeferred) {
      return this.initDeferred.promise
    }

    const deferred = (this.initDeferred = new Deferred<this>())

    // The caller that began the init gets the error thrown; every later
    // `whenReady()` gets the same rejection through the deferred.
    // promise-primitive: marks the rejection handled, nothing is awaited
    deferred.promise.catch(() => null)

    try {
      if (this.parent) {
        await this.parent.init()
      }

      const results = await Promise.all(
        [...this.providers.entries()].map(([id, provider]) =>
          this.resolveProvider(id, provider)
        )
      )

      // any-boundary: an id of any type
      asOption(
        results
          .filter(([, value]) => value instanceof ErrorReason)
          .reduce((errors, [key, err]) => {
            errors.set(key, err)
            return errors
          }, new Map<InjectableId<any>, ErrorReason>())
      )
        .filter(it => it.size > 0)
        .ifSome(errors => {
          warn("Failed to resolve", ...errors)
          throw new ErrorReason(errors)
        })

      await this.postResolve()
    } catch (err) {
      deferred.reject(err)
      throw err
    }

    deferred.resolve(this)
    return deferred.promise
  }

  /**
   * The `@PostResolve` methods of the singletons held by this container, in
   * the order they are invoked: the higher priority first, then the order
   * their singletons were bound in, then the order their class declares them
   * in.
   */
  private postResolveInvocations(): PostResolveInvocation[] {
    // any-boundary: a singleton is an instance of any class
    const instances = new Set<any>(),
      invocations = this.providers.entries().reduce((items, [id, provider]) => {
        // Only a singleton provider holds an instance, and it holds the same
        // one for every id (alias) it is mapped to.
        const instance = provider.isSingleton
          ? provider.provideAsState().fulfilled
          : undefined

        if (!isObject(instance) || instances.has(instance)) {
          return items
        }
        instances.add(instance)

        _getPostResolveMetadata(instance.constructor).forEach(metadata =>
          items.push({ ...metadata, id, instance })
        )

        return items
      }, Array<PostResolveInvocation>())

    // The sort is stable: equal priorities keep the order they were found in.
    return invocations.sort((a, b) => b.priority - a.priority)
  }

  /**
   * Invokes the `@PostResolve` methods of the singletons held by this
   * container, one at a time, passing each this container. The first method
   * that fails ends the sequence.
   */
  private async postResolve(): Promise<void> {
    this.postResolving = true
    try {
      for (const {
        id,
        instance,
        methodName
      } of this.postResolveInvocations()) {
        try {
          await instance[methodName](this)
        } catch (err) {
          warn("Failed to post resolve", id, err)
          throw new ErrorReason(
            new Map([[id, new ErrorReason(new Map([[id, err]]))]])
          )
        }
      }
    } finally {
      this.postResolving = false
    }
  }

  /**
   * Resolve all bindings
   *
   * @returns {Promise<this>}
   */
  resolveAll(): Promise<this> {
    return this.init()
  }

  /**
   * @inheritDoc
   */
  async resolve<T>(id: InjectableId<T>): Promise<T> {
    // A `@PostResolve` method resolving a service must not wait for `init()`,
    // which is waiting for that method; every provider is resolved by then.
    if (!this.postResolving) {
      await this.init()
    }

    const state = this.resolveState(id)

    if (state.promise) {
      return state.promise
    }
    if (state.rejected) {
      return Promise.reject(state.rejected)
    }
    return Promise.resolve(state.fulfilled)
  }

  /**
   * The instances this container handed out that it destroys, the newest
   * first, each with an id of the provider that made it.
   *
   * The order is the reverse of the order the instances were constructed in,
   * which the providers count as they hand them out; it is not the reverse of
   * the order their ids were bound in, because a class may be bound before the
   * classes it depends on. A dependency is constructed before the instance
   * that asked for it, so it is destroyed after it.
   *
   * A provider bound to several aliases is walked once, and the container
   * leaves itself out: it is bound to itself, so the sweep would otherwise
   * reach its own disposer.
   */
  private destroyableInstances(): DestroyableInstance[] {
    const providers = new Set<Provider>(),
      instances = new Set<object>(),
      items = Array<DestroyableInstance>()

    this.providers.forEach((provider, id) => {
      if (providers.has(provider)) {
        return
      }
      providers.add(provider)

      provider.registeredEntries.forEach(({ instance, sequence }) => {
        // The container is bound to itself, and destroying it here would
        // re-enter this very sweep.
        if (instance === this || instances.has(instance)) {
          return
        }
        instances.add(instance)
        items.push({ id, instance, sequence })
      })
    })

    return items.sort((left, right) => right.sequence - left.sequence)
  }

  /**
   * Stops `instance` when it is a `Lifecycle`, then disposes it through the
   * first disposer it carries. The disposer belongs to the object, so an
   * instance of any class is disposed, whatever its scope and whatever
   * decorators its class has.
   *
   * @param instance the instance to destroy
   */
  // any-boundary: the instances of any class are destroyed
  private async destroyInstance(instance: any): Promise<void> {
    // The flag belongs to the class, so the instance is asked about through it.
    if (isLifecycle(_constructorOf(instance))) {
      await (instance as Lifecycle).stop()
    }

    // type-refinement: only the two disposers of the instance are read, and either may be absent
    const disposable = instance as Partial<AsyncDisposable & Disposable>

    if (isFunction(disposable[Symbol.asyncDispose])) {
      await disposable[Symbol.asyncDispose]()
      return
    }
    if (isFunction(disposable[Symbol.dispose])) {
      disposable[Symbol.dispose]()
    }
  }

  /**
   * Stops and disposes every instance this container handed out, the newest
   * first, and marks the container destroyed; a second call does nothing.
   *
   * An instance of a class the `@Lifecycle` decorator flagged is stopped
   * before it is disposed. Every instance that carries a disposer is disposed,
   * singleton or not and decorated or not, because a disposer belongs to the
   * object. An instance scoped value the application has already dropped may
   * have been collected, and is then left out.
   *
   * One instance that fails does not end the sweep: the rest are destroyed,
   * and the reasons are thrown together as an `ErrorReason`. The parent of
   * this container is left alone, as a child does not own it.
   */
  async destroy(): Promise<void> {
    if (this.destroyed) {
      return
    }
    // The sweep reaches the instances this container holds, among them the
    // containers it binds; the flag is set first so a container that is bound
    // to itself does not re-enter this method.
    this.destroyed = true

    // any-boundary: an id of any type, and a reason of any type
    const errors = new Map<InjectableId<any>, any>()

    for (const { id, instance } of this.destroyableInstances()) {
      try {
        await this.destroyInstance(instance)
      } catch (err) {
        warn("Failed to destroy", id, err)
        const previous = errors.get(id)

        errors.set(id, isDefined(previous) ? [previous, err].flat() : err)
      }
    }

    if (errors.size > 0) {
      throw new ErrorReason(errors)
    }
  }

  /**
   * @inheritDoc
   * Destroys the container, so `await using` releases its services.
   */
  async [Symbol.asyncDispose](): Promise<void> {
    return await this.destroy()
  }

  // noinspection JSUnusedGlobalSymbols
  /**
   * This method is not part of the Binding interface, because it is highly
   * unusual. But that doesn't mean we can't imagine scenarios where you might
   * require it.
   * @param id    The id to be removed.
   * @param ascending  If true, this will remove all bindings of the specified
   *   id all the way up the parent container chain (if it exists).
   */
  removeBinding<T>(id: InjectableId<T>, ascending?: boolean): void {
    this.assertBindable()
    this.providers.delete(id)
    if (ascending) {
      this.parent?.removeBinding(id, true)
    }
  }

  /**
   * @inheritDoc
   */
  bindConstant<T>(id: InjectableId<T>, value: T) {
    this.assertBindable()
    this.addProvider(id, new ConstantProvider(value))
    return this
  }

  /**
   * @inheritDoc
   */
  bindClass<T>(
    constructor: ClassConstructor<T>,
    options?: ProviderOptions
  ): this
  bindClass<T>(
    id: string | symbol | AbstractConstructor<T>,
    constructor: ClassConstructor<T>,
    options?: ProviderOptions
  ): this
  bindClass<T>(
    constructorOrAbstractOrId: InjectableId<T> | ClassConstructor<T>,
    constructorOrOptions: ClassConstructor<T> | ProviderOptions = undefined,
    options: ProviderOptions = undefined
  ) {
    this.assertBindable()
    const [defaultId, constructor] = (
        isFunction(constructorOrAbstractOrId)
          ? !isFunction(constructorOrOptions)
            ? [constructorOrAbstractOrId, constructorOrAbstractOrId]
            : [constructorOrAbstractOrId, constructorOrOptions]
          : isFunction(constructorOrOptions)
            ? [constructorOrAbstractOrId, constructorOrOptions]
            : [undefined, undefined]
      ) as [InjectableId<T>, ClassConstructor<T>],
      id =
        options?.id ??
        (isObject(constructorOrOptions) && !isFunction(constructorOrOptions)
          ? (constructorOrOptions as ProviderOptions).id
          : null) ??
        defaultId

    if ([id, constructor].some(isNotDefined)) {
      throw Error(`Class constructor/id could not be established`)
    }

    if (!options) {
      options = (
        isObject(constructorOrOptions) && constructorOrOptions !== constructor
          ? constructorOrOptions
          : {}
      ) as ProviderOptions
    }

    if (!Reflect.getMetadata(INJECTABLE_METADATA_KEY, constructor)) {
      throw new Error(
        "Class not decorated with @Injectable [" + constructor.toString() + "]"
      )
    }

    if (isLifecycle(constructor)) {
      this.prepareLifecycle(constructor)
    }

    asOption(Reflect.getMetadata(SCOPE_METADATA_KEY, constructor))
      .filter(isString)
      .filter(isNotEmpty)
      .ifSome(scope => Object.assign(options, { scope }))

    const provider = new ClassBasedProvider(
      this,
      id,
      constructor,
      id => this.resolveState(id),
      options
    )
    this.addProvider(id, provider, options)
    return this
  }

  /**
   * Readies a class the `@Lifecycle` decorator flagged: it must carry `start`
   * and `stop`, and the container starts it by registering `start` as its post
   * construct method, which the class provider already invokes.
   *
   * @param constructor the flagged class
   */
  private prepareLifecycle<T>(constructor: ClassConstructor<T>): void {
    const missing = ["start", "stop"].filter(
      name => !isFunction(constructor.prototype?.[name])
    )

    if (isNotEmpty(missing)) {
      throw new Error(
        "@Lifecycle class is missing " +
          missing.join("/") +
          " [" +
          targetHint(constructor) +
          "]"
      )
    }

    // The post construct method is read through the prototype chain, so a
    // class already carries the `start` of a flagged super class that was
    // bound before it, and binding the same class twice writes once.
    if (
      [POSTCONSTRUCT_SYNC_METADATA_KEY, POSTCONSTRUCT_ASYNC_METADATA_KEY].some(
        key => Reflect.hasMetadata(key, constructor)
      )
    ) {
      return
    }

    // `start` gives a promise back, so it is the asynchronous kind.
    Reflect.defineMetadata(
      POSTCONSTRUCT_ASYNC_METADATA_KEY,
      "start",
      constructor
    )
  }

  /**
   * @inheritDoc
   */
  bindFactory<T>(
    id: InjectableId<T>,
    factory: SyncFactory<T>,
    options: ProviderOptions = {}
  ): this {
    this.assertBindable()
    const provider = new FactoryBasedProvider(this, id, factory, options)
    this.addProvider(id, provider, options)
    return this
  }

  /**
   * @inheritDoc
   */
  bindAsyncFactory<T>(
    id: InjectableId<T>,
    factory: AsyncFactory<T>,
    options: ProviderOptions = {}
  ): this {
    this.assertBindable()
    const provider = new AsyncFactoryBasedProvider(this, id, factory, options)
    this.addProvider(id, provider, options)
    return this
  }

  // inject<T>(o: T): T {}

  // instance<T>(ctor: AnyConstructor<T>, mutate?: (o:T) => T): T {

  // }

  /**
   * As implied by the name prefix, this is a factored out method invoked only
   * by the 'resolve' method. It makes searching our parent (if it exists)
   * easier (and quicker) IF our parent is a fellow instance of Container.
   */
  protected resolveState<T>(id: InjectableId<T>): State<T> {
    const provider = this.providers.get(id)
    if (!provider) {
      return this.parent?.isIdKnown(id, true)
        ? this.parent.resolveState<T>(id)
        : State.create<T>(null, new Error("Symbol not bound: " + id.toString()))
    }
    return provider.provideAsState()
  }
}
