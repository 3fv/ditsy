import { isPromise } from "@3fv/guard"

/**
 * The data a `State` tracks.
 */
export interface StateData<T, _E> {
  /**
   * Whether the promise is still pending.
   */
  pending: boolean

  /**
   * The promise of the value, while one is pending or settled.
   */
  promise?: Promise<T>

  /**
   * The value, once fulfilled.
   */
  value?: T

  /**
   * The rejection, once rejected.
   */
  // any-boundary: a promise rejects with a value of any type
  rejection?: Error | any
}

/**
 * The statuses a `State` is in.
 */
export enum StateStatusKind {
  /** The value is not yet known. */
  pending = "pending",
  /** The state holds a rejection. */
  rejected = "rejected",
  /** The state holds a value. */
  fulfilled = "fulfilled"
}

/**
 * The status of a `State`: `"pending"`, `"rejected"` or `"fulfilled"`.
 */
export type StateStatus = `${StateStatusKind}`

/**
 * Internal class that allows us to track the state of a promise (chain).
 */
// any-boundary: a state may hold a value and a rejection of any type
export class State<T = any, E = any> {
  /**
   * Create a state record
   *
   * @param promise a promise to track, when the state is pending
   * @param rejection the rejection to hold
   * @param value the value to hold; a promise is tracked like `promise`
   */
  static create<T = any, E = any>(
    promise: Promise<T>,
    rejection?: E,
    value?: T
  ): State<T> {
    const state = new State<T, E>(),
      { data } = state

    if (isPromise(promise) || isPromise(value)) {
      Object.assign(data, {
        pending: true,
        // promise-primitive: a state tracks the outcome of the promise it wraps
        promise: Promise.resolve(isPromise(value) ? value : promise).then(
          v => {
            data.value = v
            data.pending = false
            return v
          },
          // any-boundary: a promise rejects with a value of any type
          (e: any) => {
            data.rejection = e
            data.pending = false
            throw e
          }
        )
      })
      return state
    }

    data.pending = false
    data.promise = null
    Object.assign(data, rejection ? { rejection } : { value })
    return state
  }

  /**
   * What the state holds.
   */
  protected readonly data: StateData<T, E>

  /**
   * Creates a pending state, which `create` fills in.
   */
  protected constructor() {
    this.data = {
      pending: true,
      promise: null,
      value: null,
      rejection: null
    }
  }

  /**
   * The promise of the value, while one is pending or settled.
   */
  get promise(): Promise<T> {
    return this.data.promise
  }

  /**
   * Whether the value is not yet known.
   */
  get pending(): boolean {
    return this.data.pending
  }

  /**
   * The value, once fulfilled.
   */
  get fulfilled(): T {
    return this.data.value
  }

  /**
   * The rejection, once rejected.
   */
  // any-boundary: a promise rejects with a value of any type
  get rejected(): E | any {
    return this.data.rejection
  }

  /**
   * The status: pending, rejected or fulfilled.
   */
  get status(): StateStatus {
    return this.pending
      ? StateStatusKind.pending
      : this.rejected
        ? StateStatusKind.rejected
        : StateStatusKind.fulfilled
  }
}
