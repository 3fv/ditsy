import { AsyncFactory, ProviderOptions } from "./Provider.js"
import { State } from "../State.js"
import { FactoryBasedProvider } from "./FactoryBasedProvider.js"
// lodash-module: lodash is CommonJS and Node's ESM loader cannot read its named exports, so each function comes from its own module
import identity from "lodash/identity.js"
import { Bind } from "../internal/index.js"

/**
 * @inheritDoc
 * This specialization invokes it's configured Factory asynchronously and waits until it can provide the result.
 */
export class AsyncFactoryBasedProvider<
  T,
  M extends AsyncFactory<T> = AsyncFactory<T>,
  Options extends ProviderOptions<T, M> = ProviderOptions<T, M>
> extends FactoryBasedProvider<T, M, Options> {
  /**
   * Invokes the factory and holds the promise of its result.
   */
  @Bind
  protected createState() {
    return State.create<T, M>(
      this.createPromiseForObj<T>(this.maker(this.injector), identity)
    )
  }
}
