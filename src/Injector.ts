/**
 * A value whose `prototype` is a `T`, as a class's is.
 */
interface HasPrototype<T> {
  /** The object the instances inherit from. */
  prototype: T
}

/**
 * Any class whose instances are `T`: abstract or not, and whatever the
 * visibility of its constructor. `NewableFunction` keeps plain functions out
 * where `strictBindCallApply` is on.
 */
export type AbstractConstructor<T> = NewableFunction & HasPrototype<T>

/**
 * Standard definition of a constructor.
 */
// any-boundary: a constructor of any parameters, so that every class is assignable
export type ClassConstructor<T> = new (...args: any[]) => T

/**
 * Generic `any` constructor type
 */
export type AnyConstructor<T> = AbstractConstructor<T> | ClassConstructor<T>

/**
 * Universal id that can be bound to a constant, class, or factories.
 */
export type InjectableId<T> = string | symbol | AnyConstructor<T>

/**
 * Retrieve instances previously bound to the specified InjectableId.
 */
export interface Injector {
  /**
   * Check to see if the existing InjectableId is known (aka has been bound).
   * Error callbacks may wish to know if a particular InjectableId is available.
   * Also the Binder's bindXXX calls always overwrite any previous bindings, so you may want to use this as a gate.
   *
   * @param id    The id to check for.
   * @param ascending If true, this will search up the chain of parent containers (if they exist).  Default is false (only checks if the id is bound within this container).
   */
  isIdKnown<T>(id: InjectableId<T>, ascending?: boolean): boolean

  /**
   * Return an instance of <T> previously bound to 'id'.
   * @throws Error if the InjectableId was never registered, OR if there are unresolved asynchronous dependencies in the dependency tree for 'id'.
   */
  get<T>(id: InjectableId<T>): T

  /**
   * awaits the asynchronous resolution of all dependencies in the tree for 'id'.
   */
  resolve<T>(id?: InjectableId<T>): Promise<T>
}
