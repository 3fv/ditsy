import { InjectableId, Injector } from "../Injector.js"
import { SyncFactory, ProviderOptions, AsyncFactory } from "./Provider.js"
import { State } from "../State.js"
import { BindableProvider } from "./BindableProvider.js"
import { asOption, Either } from "@3fv/prelude-ts"
// lodash-module: lodash is CommonJS and Node's ESM loader cannot read its named exports, so each function comes from its own module
import identity from "lodash/identity.js"
import { Bind } from "../internal/index.js"

/**
 * @inheritDoc
 * This specialization simply invokes it's configured Factory and provides the
 *   result.
 */
export class FactoryBasedProvider<
  T,
  M extends SyncFactory<T> | AsyncFactory<T> = SyncFactory<T>,
  Options extends ProviderOptions<T, M> = ProviderOptions<T, M>
> extends BindableProvider<T, M> {
  /**
   * Binds the provider to its factory.
   *
   * @param injector the injector the factory is given
   * @param id the id the provider is bound to
   * @param maker the factory
   * @param options what the binding was given
   */
  constructor(
    injector: Injector,
    id: InjectableId<T>,
    maker: M,
    options: Options = {} as Options
  ) {
    super(injector, id, maker, options)
  }

  /**
   * Invokes the factory and holds its result.
   */
  @Bind
  protected createState() {
    return State.create<T, M>(
      null,
      undefined,
      this.register((this.maker as SyncFactory<T>)(this.injector))
    )
  }

  /**
   * @inheritDoc
   * This specialization invokes it's configured Factory and provides the
   *   result (or invokes the error handler if necessary).
   */
  provideAsState(): State<T, M> {
    const state = asOption(this.singleton).getOrCall(() =>
      Either.try(this.createState).match({
        // There was an error, give the errorHandler (if any) a crack at recovery.
        Left: err =>
          Either.try(() =>
            State.create<T>(null, undefined, this.queryErrorHandler(err))
          ).match({
            // could not recover, propagate the error.
            Left: e => State.create<T>(null, e, undefined),
            Right: identity
          }),
        Right: identity
      })
    )

    // raw-null-guard: the singleton slot is null for a singleton not yet queried and undefined for any other provider, and the two differ
    if (this.singleton === null) {
      this.singleton = state
    }

    return state
  }
}
