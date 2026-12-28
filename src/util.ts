import {
  isClass,
  isDefined,
  isFunction,
  isObject,
  isString,
  isSymbol
} from "@3fv/guard"
// lodash-module: lodash is CommonJS and Node's ESM loader cannot read its named exports, so each function comes from its own module
import isEmpty from "lodash/isEmpty.js"
// lodash-module: lodash is CommonJS and Node's ESM loader cannot read its named exports, so each function comes from its own module
import negate from "lodash/negate.js"
import { isDev } from "./dev.js"
import { InjectableId } from "./Injector.js"

/**
 * What `warn` reads from its surroundings. Every field is optional.
 */
export interface WarnOptions {
  /**
   * Whether the process runs outside production, where warnings are written.
   */
  dev?: boolean

  /**
   * The environment variables of the process: warnings are not written in a
   * Jest worker, which sets `JEST_WORKER_ID`.
   */
  env?: Record<string, string>

  /**
   * Writes a warning.
   */
  // unknown-boundary: a warning is made of values of any type
  write?: (...args: unknown[]) => void
}

/**
 * The resolved warn options: every field present.
 */
export type WarnConfig = Required<WarnOptions>

/**
 * Writes a warning, when `test` is truthy. A `test` that is not a boolean is
 * the first part of the warning.
 */
// unknown-boundary: a warning is made of values of any type
export type Warn = (test: unknown, ...args: unknown[]) => void

/**
 * The options `warn` starts with: the process environment, and `console.warn`.
 */
export function createWarnDefaultOptions(): WarnConfig {
  return {
    dev: isDev,
    env: process.env as Record<string, string>,
    // console-primitive: ditsy sits below logger-proxy and writes its warnings to the console by design
    write: (...args) => console.warn(...args)
  }
}

/**
 * Builds a `warn` that reads `options` over the defaults.
 */
export function createWarn(options: WarnOptions = {}): Warn {
  const { dev, env, write } = { ...createWarnDefaultOptions(), ...options }

  return (test, ...args) => {
    if (!dev || !test || env["JEST_WORKER_ID"]) {
      return
    }
    write(...(typeof test === "boolean" ? args : [test, ...args]))
  }
}

/**
 * Writes a warning in development, except in a Jest worker.
 */
export const warn: Warn = createWarn()

/**
 * Help user locate misapplied decorators.
 */
export function targetHint<T>(target: T): string {
  return isFunction(target) ? target.name : target?.toString()
}

/**
 * Whether `id` is an `InjectableId`: a string, a symbol or a class.
 */
// unknown-boundary: a value of any type is tested
export function isId(id: unknown): id is InjectableId<unknown> {
  return isString(id) || isSymbol(id) || isClass(id)
}

/**
 * A readable name for `id`.
 */
// unknown-boundary: an id of any type has a name
export function idHint(id: InjectableId<unknown>): string {
  return isFunction(id) ? id.name : id?.toString()
}

/**
 * Whether `value` carries a disposer, asynchronous or synchronous. A disposer
 * belongs to the object, so this says nothing about the scope of a binding or
 * about any decorator the class of the value carries.
 */
// unknown-boundary: a value of any type is tested for a disposer
export function isDisposable(value: unknown): boolean {
  if (!isObject(value)) {
    return false
  }
  // type-refinement: only the two disposers of the value are read, and either may be absent
  const disposable = value as Partial<AsyncDisposable & Disposable>

  try {
    return (
      isFunction(disposable[Symbol.asyncDispose]) ||
      isFunction(disposable[Symbol.dispose])
    )
  } catch {
    // A proxy may refuse a property its target does not declare. A value that
    // will not say whether it has a disposer is not disposed, and asking must
    // not fail the binding that is merely storing it.
    return false
  }
}

/**
 * This is a helper function used by the container and its providers to read
 * the class of a value they hold, which they ask `isLifecycleClass` about. A proxy
 * may refuse a property its target does not declare, and a value that will not
 * say which class it has is treated as having none.
 *
 * @param value  The value whose class is read.
 */
// unknown-boundary: a value of any type is asked for its class
export function _constructorOf(value: unknown): unknown {
  if (!isObject(value)) {
    return undefined
  }

  try {
    return (value as object).constructor
  } catch {
    return undefined
  }
}

/**
 * Whether a value is `null` or `undefined`.
 */
export const isNotDefined = negate(isDefined)

/**
 * Whether `value` is not empty.
 */
export const isNotEmpty = negate(isEmpty)
