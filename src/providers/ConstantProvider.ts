import { State } from "../State.js"
import { Provider } from "./Provider.js"

/**
 * @inheritDoc
 * This specialization is always a Singleton.
 */
export class ConstantProvider<T> extends Provider<T> {
  /**
   * Holds `constant` as a fulfilled singleton.
   *
   * @param constant the value this provider provides
   */
  constructor(constant: T) {
    super()
    this.singleton = State.create<T>(null, undefined, this.register(constant))
  }

  /**
   * @inheritDoc
   */
  provideAsState(): State<T> {
    return this.singleton
  }
}
