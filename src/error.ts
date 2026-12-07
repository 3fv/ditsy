import { InjectableId, Injector } from "./Injector.js"
import { isString, isClass } from "@3fv/guard"
import { Option } from "@3fv/prelude-ts"
import { isId, idHint, targetHint } from "./util.js"

/**
 * You may bind an error handler which will be invoked, if the bound InjectableId could not be put into service.
 * An error handler *must* not throw, but may return an Error that will be propagated back up the call chain.
 *
 * @param binder   The Binder that experienced the error.
 * @param id   The identifier for what was trying to be made.
 * @param maker   The thing that made (or tried to provideAsState).  Will be one of type ClassConstructor, SyncFactory,
 *   or AsyncFactory, depending on how you registered the binding.
 * @param error   Identifies the problem that occurred.
 * @param value   If the 'maker' was able to create the thing, but it had an error during post construction, the made
 *   thing will be passed here.
 * @returns one of 3 results...
 *      A substitute thing (kind of like a 'maker' do-over) which must be fully operational (e.g. any @PostConstruct
 *   will be ignored). An alternate Error which will be propagated back up the call chain. Undefined, which means the
 *   'error' parameter will be propagated back up the call chain.
 */
export type OnErrorCallback<T, M> = (
  injector: Injector,
  id: InjectableId<T>,
  maker: M,
  error: Error,
  value?: T
) => T | Error | void

/**
 * The id and the reason a parsed `ErrorReason` holds.
 */
export interface ErrorReasonParts {
  /**
   * The id the reason is about, or the ids joined by commas.
   */
  // any-boundary: an id of any type
  id: InjectableId<any>

  /**
   * What went wrong.
   */
  // any-boundary: a reason is an error, a message, or any value the caller gave
  err: any
}

/**
 * Helper class to ensure we can distinguish between Error instances legitimately returned from Providers, and Errors
 * thrown by Providers.
 * @see resolve.
 */
// any-boundary: a reason is an error, a message, or any value the caller gave
export class ErrorReason extends Error {
  /**
   * Splits the constructor arguments into the id and the reason.
   *
   * @param args the arguments the `ErrorReason` was constructed with
   */
  static parse(args: any[]): ErrorReasonParts {
    if (isId(args[0])) {
      return {
        err: args[1],
        id: args[0]
      }
    }

    if (args[0] instanceof Map) {
      return Option.of(
        [...args[0].entries()].reduce(
          (pairs, [id, value]) => [
            [...pairs[0], idHint(id)],
            [
              ...pairs[1],
              isString(value)
                ? value
                : isClass(value)
                  ? targetHint(value)
                  : value
            ]
          ],
          [Array<string>(), Array<any>()]
        )
      )
        .map(([ids, values]) => ({
          id: ids.join(","),
          err: values
        }))
        .get()
    }

    return {
      id: "NONE",
      err: args
    }
  }

  /**
   * The message of an `ErrorReason` constructed with `args`.
   *
   * @param args the arguments the `ErrorReason` was constructed with
   */
  static format(args: any[]): string {
    if (args[1]?.message) {
      return args[1]?.message
    }

    const { err } = this.parse(args)

    return isString(err)
      ? err
      : Array.isArray(err)
        ? err.map(err => err?.message ?? err.toString()).join(", ")
        : err?.toString()
  }

  /**
   * The id the reason is about, or the ids joined by commas.
   */
  readonly id: InjectableId<any>

  /**
   * What went wrong.
   */
  readonly err: any

  /**
   * The arguments this reason was constructed with.
   */
  readonly args: any[]

  /**
   * The reasons of each id, for a reason made of several.
   */
  readonly details: Map<InjectableId<any>, ErrorReason>

  /**
   * Creates a reason made of the reasons of several ids.
   */
  constructor(reasons: Map<InjectableId<any>, ErrorReason>)
  /**
   * Creates the reason of one id.
   */
  constructor(id: InjectableId<any>, err: any)
  /**
   * Creates a reason made of several causes.
   */
  constructor(causes: ErrorReason[])
  constructor(...args: any[]) {
    super(ErrorReason.format(args))

    this.details =
      args[0] instanceof Map
        ? args[0]
        : new Map<InjectableId<any>, ErrorReason>()
    this.args = args

    Object.assign(this, ErrorReason.parse(args))
  }

  /**
   * The number of ids with a reason.
   */
  get size(): number {
    return this.details.size
  }

  /**
   * The reason of `id`.
   */
  get(id: InjectableId<any>): ErrorReason {
    return this.details.get(id)
  }

  /**
   * The message of this reason.
   */
  toString(): string {
    return this.args[1]?.message
      ? this.args[1]?.message
      : isString(this.args[1])
        ? this.args[1]
        : ErrorReason.format(this.args)
  }
}
