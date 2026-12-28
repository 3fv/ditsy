import { InjectableId, Injector, ClassConstructor } from "../Injector.js"
import {
  _getInjectedIdAt,
  _getOptionalDefaultAt,
  FactoryMetadata
} from "../decorators.js"
import {
  POSTCONSTRUCT_ASYNC_METADATA_KEY,
  POSTCONSTRUCT_SYNC_METADATA_KEY,
  REFLECT_PARAMS,
  FACTORY_METADATA_KEY
} from "../constants.js"
import { State } from "../State.js"
import { BindableProvider } from "./BindableProvider.js"
import { ProviderOptions } from "./Provider.js"
import { Option, Either, asOption } from "@3fv/prelude-ts"
import { isNotEmpty, warn, targetHint } from "../util.js"
import { match } from "ts-pattern"
import { isDefined, isFunction, isPromise } from "@3fv/guard"

/**
 * Resolves the state of the id a constructor parameter asks for.
 */
// any-boundary: an id of any type
export type ResolveStateCallback = (id: InjectableId<any>) => State

/**
 * @inheritDoc
 * This specialization invokes it's configured class constructor synchronously and then scans for (and invokes) any
 *   @PostConstruct (which may be synchronous or asynchronous).
 */
export class ClassBasedProvider<
  T,
  M extends ClassConstructor<T> = ClassConstructor<T>,
  Options extends ProviderOptions<T, M> = ProviderOptions<T, M>
> extends BindableProvider<T, M, Options> {
  /**
   * Binds the provider to its class.
   *
   * @param injector the injector handed to error handlers
   * @param id the id the provider is bound to
   * @param maker the class constructor
   * @param stateResolver resolves the states of the constructor parameters
   * @param options what the binding was given
   */
  constructor(
    injector: Injector,
    id: InjectableId<T>,
    maker: M,
    protected stateResolver: ResolveStateCallback,
    options: Options = {} as Options
  ) {
    super(injector, id, maker, options)
  }

  /**
   * @inheritDoc
   * @see the class description for this Provider.
   * This method is just a singleton guard, the real work is done by provideAsStateImpl.
   */
  provideAsState(): State<T> {
    if (this.singleton) {
      return this.singleton
    }

    const state = this.provideAsStateImpl()
    // raw-null-guard: the singleton slot is null for a singleton not yet queried and undefined for any other provider, and the two differ
    if (this.singleton === null) {
      this.singleton = state
    }
    return state
  }

  /**
   * Make a resolved or pending State that reflects any @PostConstruct annotations.
   */
  // any-boundary: the instance of a class of unknown origin is of any type
  protected createPostConstructState(obj: any) {
    // Check to see if there is a @PostConstruct annotation on a method of the class.
    if (typeof obj === "object" && !Array.isArray(obj) && obj.constructor) {
      const syncMethod = Reflect.getMetadata(
          POSTCONSTRUCT_SYNC_METADATA_KEY,
          obj.constructor
        ),
        maybeAsync = !syncMethod,
        postConstruct =
          syncMethod ??
          Reflect.getMetadata(POSTCONSTRUCT_ASYNC_METADATA_KEY, obj.constructor)

      if (
        postConstruct &&
        typeof obj.constructor.prototype[postConstruct] === "function"
      ) {
        // any-boundary: a post construct method gives back a value of any type
        let result: any
        try {
          result = obj[postConstruct]()
        } catch (err) {
          // The post construction method threw while executing, give the errorHandler (if any) a crack at recovery.
          try {
            // The returned obj is unlikely to be the original obj.
            return State.create<T>(
              null,
              undefined,
              this.queryErrorHandler(err, obj)
            )
          } catch (e) {
            // could not recover, propagate the error.
            return State.create<T>(null, e, undefined)
          }
        }
        // The post construction method says it will let us know when it's finished.
        if (
          result instanceof Promise ||
          (maybeAsync && typeof result.then === "function")
        ) {
          // Return a State that is pending (the other return statements in this method return a State which is
          // resolved or rejected).
          return State.create<T>(
            this.createPromiseForObj<void>(result, () => obj)
          )
        }
      }
    }
    // No PostConstruct, just return a resolved State
    return State.create<T>(null, undefined, obj)
  }

  /**
   * Whether a factory is configured or not
   */
  get hasFactory(): boolean {
    return Reflect.hasMetadata(FACTORY_METADATA_KEY, this.maker)
  }

  /**
   * The metadata of the `@Factory` method of the class.
   */
  getFactoryMetadata(): FactoryMetadata {
    return Reflect.getMetadata(
      FACTORY_METADATA_KEY,
      this.maker
    ) as FactoryMetadata
  }

  /**
   * This method collects the States of all the constructor parameters for our target class.
   */
  protected getRequiredParameterStates(): State[] {
    return asOption(this.getFactoryMetadata())
      .map(({ params }) => params)
      .filter(Array.isArray)
      .orElse(() =>
        // any-boundary: the parameter types of a class are of any type
        asOption(
          Reflect.getMetadata(REFLECT_PARAMS, this.maker) as Array<any>
        ).filter(Array.isArray)
      )
      .map(params =>
        params.map((argType, index) =>
          asOption(argType)
            .map(argType => this.resolveParameterState(argType, index))
            .getOrCall(() => {
              throw new Error(
                `Injection error. Recursive dependency in constructor for ${this.maker.toString()} at index ${index}`
              )
            })
        )
      )
      .getOrElse([])
  }

  /**
   * The state of the constructor parameter at `index`: what is bound to its
   * type, or to the id `@Inject` names, or else the default `@Optional` gives.
   *
   * @param argType the type of the parameter
   * @param index the position of the parameter
   */
  // any-boundary: the type of a parameter is of any type
  private resolveParameterState(argType: any, index: number): State {
    const overrideToken = _getInjectedIdAt(this.maker, index),
      // Ask our configured container to resolve the parameter.
      // raw-null-guard: an `@Inject` of null names the id null, and only a parameter without `@Inject` keeps its type
      param = this.stateResolver(
        overrideToken === undefined ? argType : overrideToken
      )

    // If the parameter could not be resolved, see if there is an @Optional annotation
    if (!param.pending && param.rejected) {
      const md = _getOptionalDefaultAt(this.maker, index)
      if (md) {
        return State.create(null, undefined, md.value)
      }
    }
    return param
  }

  /**
   * Gather the needed constructor parameters, invoke the constructor, and figure out what post construction needs done.
   */
  private provideAsStateImpl(): State<T> {
    const params = this.getRequiredParameterStates(),
      // If any of the params are in a rejected state, we cannot construct.
      paramRejection = params.find(p => !p.pending && p.rejected)
    if (paramRejection) {
      return paramRejection
    }
    // If any of the params are in a pending state, we will have to wait for them to be resolved before we can
    // construct.
    return Option.of(
      params.filter(({ pending }) => pending).map(({ promise }) => promise)
    )
      .filter(isNotEmpty)
      .match({
        Some: pendingParams =>
          // Some of the parameters needed for construction are not yet available, wait for them and then attempt
          // construction.
          State.create<T>(
            this.constructWhenReady(
              this.createPromiseForObj(
                Promise.all(pendingParams),
                // All the parameters are now available, instantiate the class.
                // If this throws, it will be handled by our caller.
                () => this.createInstance(params)
              )
            )
          ),
        None: () =>
          // All parameters needed for construction are available, instantiate the object.
          Either.try(() =>
            Option.of(this.createInstance(params))
              .map(o => this.createPostConstructState(o))
              .get()
          )
            .recoverWith(err => {
              warn("Failed to construct", err)

              return Either.try(() =>
                State.create<T>(null, undefined, this.queryErrorHandler(err))
              ).recoverWith(err2 => {
                warn("Failed to construct", err2)
                return Either.right(State.create<T>(null, err2, undefined))
              })
            })
            .getOrThrow(`Unable to create state`)
      })
  }

  /**
   * Waits for the instance, then for its post construct method.
   *
   * @param objPromise the promise of the instance
   */
  private constructWhenReady(objPromise: Promise<T>): Promise<T> {
    // promise-primitive: the pending state tracks the promise chain that builds the instance
    return objPromise
      .then(obj =>
        match<State<T>>(this.createPostConstructState(obj))
          .with({ pending: true }, ({ promise }) => promise)
          .when(
            ({ rejected }) => isDefined(rejected),
            ({ rejected }) => Promise.reject(rejected)
          )
          .otherwise(({ fulfilled }) => Promise.resolve(fulfilled))
      )
      .catch(err => {
        warn("Failed to construct " + targetHint(this.maker))
        throw err
      })
  }

  /**
   * Constructs the class, or calls its `@Factory` method.
   *
   * @param params the states of the constructor parameters
   */
  private createInstance(params: State[]): Promise<T> | T {
    const args = params.map(p => p.fulfilled)

    if (!this.hasFactory) {
      return this.register(Reflect.construct(this.maker, args))
    }

    return asOption(this.getFactoryMetadata())
      .map(({ methodName }) =>
        asOption(this.maker[methodName])
          .filter(isFunction)
          .getOrThrow(`Factory method not found: ${methodName}`)
      )
      .map(factoryFn => {
        const result = factoryFn.apply(this.maker, args)
        // promise-primitive: a factory method may give the instance or the promise of one
        return isPromise(result)
          ? result.then(value => this.register(this.checkFactoryValue(value)))
          : this.register(this.checkFactoryValue(result))
      })
      .get()
  }

  /**
   * Checks that a `@Factory` method made an instance of the class.
   *
   * @param value what the factory method gave
   */
  private checkFactoryValue(value: T): T {
    // any-boundary: the id of a class binding is a constructor of any parameters
    if (
      !(value instanceof this.maker) &&
      !(isFunction(this.id) && value instanceof (this.id as any))
    ) {
      throw new Error(
        `Factory result value is not an instanceof class: ${targetHint(
          this.maker
        )}`
      )
    }

    return value
  }
}
