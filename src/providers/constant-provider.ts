import { State } from "../state.js"
import { Provider } from "./provider.js"

/**
 * @inheritDoc
 * This specialization is always a Singleton.
 */
export class ConstantProvider<T> extends Provider<T> {
  constructor(constant: T) {
    super()
    this.singleton = State.create<T>(null, undefined, constant)
  }

  provideAsState(): State<T> {
    return this.singleton
  }
}
