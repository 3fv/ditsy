/**
 * These decorators all apply the information they collect (whether class,
 * method, or parameter data) as tagged metadata on the class's constructor
 */
import "reflect-metadata"
import { AnyConstructor, InjectableId } from "./Injector.js"
import {
  INJECT_METADATA_KEY,
  INJECTABLE_METADATA_KEY,
  LIFECYCLE_METADATA_KEY,
  OPTIONAL_METADATA_KEY,
  POSTCONSTRUCT_ASYNC_METADATA_KEY,
  POSTCONSTRUCT_SYNC_METADATA_KEY,
  POSTRESOLVE_METADATA_KEY,
  REFLECT_RETURN,
  SCOPE_METADATA_KEY,
  REFLECT_PARAMS,
  FACTORY_METADATA_KEY,
  CONTAINER_ID,
  INJECT_METADATA_PROP_KEY
} from "./constants.js"
import { isClass, isFunction, isNumber } from "@3fv/guard"
import { ProviderOptions } from "./providers/index.js"
import { KnownScope, Scopes } from "./scope.js"
import { targetHint, isNotEmpty } from "./util.js"
import { Option } from "@3fv/prelude-ts"

/**
 * The ids injected into the properties of a class, by property.
 */
export interface PropertyInjectors {
  /**
   * The id injected into the property.
   */
  // any-boundary: an id of any type
  [key: string | symbol]: InjectableId<any>
}

/**
 * Ensure consistency in our meta-data name getting/setting.
 */
function createParamIdxKey(idx: number): string {
  return `index-${idx}`
}

/**
 * Validate that the specified target is a parameter of a class constructor
 */
function validateConstructorParam(
  decorator: string,
  metadataKey: string,
  target: AnyConstructor<object>,
  idx: number
): string {
  if (!isClass(target)) {
    throw new Error(
      "@" + decorator + " is not valid here [" + targetHint(target) + "]"
    )
  }
  const paramKey = createParamIdxKey(idx)
  if (Reflect.hasOwnMetadata(metadataKey, target, paramKey)) {
    throw new Error(
      "@" +
        decorator +
        " applied multiple times to the same parameter [" +
        targetHint(target) +
        "]"
    )
  }
  return paramKey
}

/**
 * The options of a singleton: those of any binding, without a scope.
 */
// options-shape: the options of a singleton are those of a provider, without a scope
// type-refinement: a singleton fixes its scope, so its options are the provider options without one
export type SingletonOptions<T> = Omit<ProviderOptions<T>, "scope">

/**
 * A decorator `applyDecorators` composes: one of the three kinds the language
 * applies to a class, to a method or to a property.
 */
export type AnyDecorator = ClassDecorator | MethodDecorator | PropertyDecorator

/**
 * Composes `decorators` into the one decorator that applies each of them, in
 * the order they are given. The result serves every placement: it applies a
 * class decorator when the target is a constructor and no descriptor came with
 * it, and a member decorator otherwise.
 *
 * @param decorators the decorators to apply, in order
 */
export function applyDecorators(...decorators: AnyDecorator[]) {
  /**
   * @param target the decorated class, or the prototype that holds the member
   * @param propertyKey the name of the member, for a member decorator
   * @param descriptor the descriptor of the member, for a method decorator
   * @returns Undefined (nothing); each composed decorator applies itself.
   */
  return <V>(
    target: object,
    propertyKey?: string | symbol,
    descriptor?: TypedPropertyDescriptor<V>
  ) => {
    decorators.forEach(decorator => {
      if (isFunction(target) && !descriptor) {
        const applyToClass = decorator as ClassDecorator

        applyToClass(target)
        return
      }
      // A property decorator takes the two arguments it reads and ignores the
      // descriptor, which is undefined where one is placed anyway.
      const applyToMember = decorator as MethodDecorator

      applyToMember(target, propertyKey, descriptor)
    })
  }
}

/**
 * Defines `value` as the metadata `key` of `target`, once.
 *
 * @param key the metadata key
 * @param value the metadata value
 * @param target the decorated class
 * @param reason what is wrong when `key` is already defined
 */
function defineMetadataOnce<T>(
  key: string,
  value: object | string,
  target: T,
  reason: string
): void {
  if (Reflect.hasOwnMetadata(key, target)) {
    throw new Error(reason + " [" + targetHint(target) + "]")
  }
  Reflect.defineMetadata(key, value, target)
}

/**
 * Shortcut for singletons
 *
 * @param options the options of the binding, which has no scope of its own
 */
export function Singleton<
  T,
  Options extends SingletonOptions<T> = SingletonOptions<T>
>(options: Options = {} as Options): (target: T) => void {
  return Injectable({
    ...options,
    scope: KnownScope.singleton
  })
}

/**
 * Placed just before the class declaration, this class decorator applies
 * metadata to the class constructor indicating that the user intends to bind
 * the class into the container. This decorator will throw if not placed on a
 * class declaration, or if placed more than once on a class declaration.
 */
export function Injectable<
  T,
  Options extends ProviderOptions<T> = ProviderOptions<T>
>(options: Options = {} as Options) {
  /**
   * @param target   The constructor function of the class that is being
   *   decorated
   * @returns Undefined (nothing), as this decorator does not modify the
   *   constructor in any way.
   */
  return function (target: T) {
    defineMetadataOnce(
      INJECTABLE_METADATA_KEY,
      options,
      target,
      "@Injectable applied multiple times"
    )
    Option.ofNullable(options.scope)
      .filter(isNotEmpty)
      .map(Scope)
      .ifSome(scope => scope(target))
  }
}

/**
 * Placed just before the class declaration, this class decorator sets the
 * scope of the class. It throws if the scope is already set, whether by
 * another `@Scope` or by the `scope` option of `@Injectable`.
 *
 * @param scope the scope of the class
 */
export function Scope<T>(scope: Scopes) {
  return function (target: T) {
    defineMetadataOnce(
      SCOPE_METADATA_KEY,
      scope,
      target,
      "@Scope can not be specified if `scope` is provided in `options` for @Injectable"
    )
  }
}

/**
 * Placed just before a constructor parameter, this parameter decorator injects
 * the container itself into the parameter.
 */
export function InjectContainer() {
  return function (
    target: AnyConstructor<object>,
    parameterName: string | symbol,
    parameterIndex: number
  ) {
    Inject(CONTAINER_ID)(target, parameterName, parameterIndex)
  }
}

/**
 * Placed just before a constructor parameter, this parameter decorator allows
 * for specificity and control over the type of the type of Object that will be
 * injected into the parameter. In the absence of this decorator the container
 * will use whatever is bound to a parameter's type (or throw an error if it is
 * unable to recognize the type).
 * @param id  The identifier of the bound type that should be injected.
 */
// any-boundary: an id of any type
export function Inject(id: InjectableId<any>) {
  /**
   * @param target  The constructor function of the class (we don't allow
   *   @Inject on anything else).
   * @param paramOrPropertyName The name of the parameter, or of the property
   * @param paramIndexOrPropDescriptor The ordinal index of the parameter in the
   *   function’s parameter list, or the descriptor of the property
   * @returns Undefined (nothing), as this decorator does not modify the
   *   parameter in any way.
   */
  // any-boundary: the target of a decorator is a constructor or a prototype of any class
  return function (
    target: any,
    paramOrPropertyName: string | symbol,
    paramIndexOrPropDescriptor?: number | PropertyDescriptor
  ) {
    if (isNumber(paramIndexOrPropDescriptor)) {
      // raw-null-guard: only an id of undefined is rejected here, and an id of null is passed on
      if (id === undefined) {
        throw new Error(
          "Undefined id passed to @Inject [" + targetHint(target) + "]"
        )
      }
      validateConstructorParam(
        "Inject",
        INJECT_METADATA_KEY,
        target,
        paramIndexOrPropDescriptor
      )
      Reflect.defineMetadata(
        INJECT_METADATA_KEY,
        id,
        target,
        createParamIdxKey(paramIndexOrPropDescriptor)
      )
      return
    }

    const props = (Reflect.getMetadata(INJECT_METADATA_PROP_KEY, target) ??
      {}) as PropertyInjectors
    if (props[paramOrPropertyName]) {
      throw new Error("Can not inject a property twice")
    }
    props[paramOrPropertyName] = id
    Reflect.defineMetadata(INJECT_METADATA_PROP_KEY, props, target)
  }
}

/**
 * This is a helper function used by the container to retrieve the @Inject
 * metadata for a specifically indexed constructor parameter
 * @param target  The constructor function of the class (we don't allow @Inject
 *   on anything else).
 * @param parameterIndex    The ordinal index of the parameter in the
 *   constructor’s parameter list
 * @see Inject
 */
// any-boundary: the target is the constructor of any class
export function _getInjectedIdAt(
  target: any,
  parameterIndex: number
): InjectableId<any> {
  return Reflect.getMetadata(
    INJECT_METADATA_KEY,
    target,
    createParamIdxKey(parameterIndex)
  )
}

/**
 * The default an `@Optional` parameter is given.
 */
export interface OptionalDefault {
  /**
   * The value to supply when the parameter cannot be resolved.
   */
  // any-boundary: the default is a value of any type, which the caller must match to the parameter
  value: any
}

/**
 * Placed just before a constructor parameter, this parameter decorator signals
 * the container that it should supply the 'alt' constant value (undefined by
 * default) if for *any* reason it is unable to otherwise resolve the type of
 * the parameter. WARNING!  It is your responsibility to ensure that alt is of
 * the appropriate type/value.
 */
// any-boundary: the default is a value of any type, which the caller must match to the parameter
export function Optional(alt?: any) {
  /**
   * @param target  The constructor function of the class (we don't allow
   *   @Optional on anything else).
   * @param _parameterName The name of the parameter
   * @param parameterIndex The ordinal index of the parameter in the function’s
   *   parameter list
   * @returns Undefined (nothing), as this decorator does not modify the
   *   parameter in any way.
   */
  return function (
    target: AnyConstructor<object>,
    _parameterName: string | symbol,
    parameterIndex: number
  ) {
    validateConstructorParam(
      "Optional",
      OPTIONAL_METADATA_KEY,
      target,
      parameterIndex
    )
    Reflect.defineMetadata(
      OPTIONAL_METADATA_KEY,
      { value: alt },
      target,
      createParamIdxKey(parameterIndex)
    )
  }
}

/**
 * This is a helper function used by the container to retrieve the @Optional
 * metadata for a specifically indexed constructor parameter
 * @param target  The constructor function of the class (we don't allow
 *   @Optional on anything else).
 * @param parameterIndex    The ordinal index of the parameter in the
 *   constructor’s parameter list
 * @see Optional
 * @returns an object containing the value provided in the decorator, or
 *   undefined if no annotation was present.
 */
// any-boundary: the target is the constructor of any class
export function _getOptionalDefaultAt(
  target: any,
  parameterIndex: number
): OptionalDefault {
  return Reflect.getMetadata(
    OPTIONAL_METADATA_KEY,
    target,
    createParamIdxKey(parameterIndex)
  ) // See the @Optional decorator before making any changes here.
}

/**
 * Placed just before a class method, this method decorator flags a method that
 * should be called after an object has been instantiated by the container, but
 * before it is put into service. The method will be assumed to be synchronous
 * unless the method signature explicitly declares it's return type to be ":
 * Promise<something>" This decorator will throw if placed on a non-method or a
 * static method of a class, or if placed on a method more than once, or if
 * placed on more than one method for a class.
 */
export function PostConstruct() {
  /**
   * The prototype of the target class (we don't allow
   *   @PostConstruct on anything other than a class instance method.
   *
   * @param target   class prototype
   * @param methodName   The name of the method.
   * @param _descriptor   The Property Descriptor for the method.
   * @returns Undefined (nothing), as this decorator does not modify the method
   *   in any way.
   */
  // any-boundary: the target of a decorator is a prototype of any class
  return function (
    target: any,
    methodName: string,
    _descriptor: PropertyDescriptor
  ) {
    if (
      typeof target !== "object" ||
      typeof target.constructor !== "function"
    ) {
      throw new Error(
        "@PostConstruct not applied to instance method [" +
          target +
          "/" +
          methodName +
          "]"
      )
    }
    if (
      [POSTCONSTRUCT_SYNC_METADATA_KEY, POSTCONSTRUCT_ASYNC_METADATA_KEY].some(
        key => Reflect.hasOwnMetadata(key, target.constructor)
      )
    ) {
      throw new Error(
        "@PostConstruct applied multiple times [" +
          targetHint(target.constructor) +
          "]"
      )
    }
    // The class decorators of a class run after its method decorators, so an
    // `@Lifecycle` on this very class is not written yet; one on a super class
    // is, and the container starts such a class through its `start` instead.
    if (Reflect.hasMetadata(LIFECYCLE_METADATA_KEY, target.constructor)) {
      throw new Error(
        "@PostConstruct can not be combined with @Lifecycle [" +
          targetHint(target.constructor) +
          "/" +
          methodName +
          "]"
      )
    }

    Reflect.defineMetadata(
      Reflect.getMetadata(REFLECT_RETURN, target, methodName) === Promise
        ? POSTCONSTRUCT_ASYNC_METADATA_KEY
        : POSTCONSTRUCT_SYNC_METADATA_KEY,
      methodName,
      target.constructor
    )
  }
}

/**
 * A method flagged with @PostResolve, and the priority it is sequenced by.
 */
export interface PostResolveMetadata {
  /**
   * The name of the flagged method.
   */
  methodName: string | symbol

  /**
   * The priority the method is sequenced by: the higher goes first.
   */
  priority: number
}

/**
 * Placed just before a class method, this method decorator flags a method that
 * the container should call once all of its services are resolved, and before
 * it returns to the caller that asked it to resolve (`resolveAll`, `whenReady`
 * or `resolve`). The method is passed the container, whose services it may
 * `get` and `resolve`; it must not wait for `resolveAll` or `whenReady` of
 * that container, as those wait for the method itself. The method may return
 * a Promise, which is awaited before the next method is called.
 *
 * All the @PostResolve methods of a container are called one at a time, the
 * higher priority first. Methods of equal priority are called in the order
 * their services were bound, and those of one class in the order they are
 * declared. A method that throws (or rejects) stops the sequence, and fails
 * the resolution of the container.
 *
 * Only singletons take part (constants and the results of singleton factories
 * included), as the container holds no instance of any other binding. A class
 * may flag several methods, and inherits the flagged methods of its super
 * classes.
 *
 * This decorator will throw if placed on a non-method or a static method of a
 * class, if placed on a method more than once, or if the priority is not a
 * number.
 *
 * @param priority  The scheduling priority of the method among all the
 *   @PostResolve methods of a container. Default value is 0.
 */
export function PostResolve(priority = 0) {
  /**
   * @param target   The prototype of the class (we don't allow @PostResolve
   *   on anything other than a class instance method).
   * @param methodName   The name of the method.
   * @param descriptor   The Property Descriptor for the method.
   * @returns Undefined (nothing), as this decorator does not modify the method
   *   in any way.
   */
  // any-boundary: the target of a decorator is a prototype of any class
  return function (
    target: any,
    methodName: string | symbol,
    descriptor: PropertyDescriptor
  ) {
    const hint =
      targetHint(isFunction(target) ? target : target?.constructor) +
      "/" +
      String(methodName)

    if (
      typeof target !== "object" ||
      typeof target.constructor !== "function" ||
      !isFunction(descriptor?.value)
    ) {
      throw new Error(
        "@PostResolve not applied to instance method [" + hint + "]"
      )
    }
    if (!isNumber(priority)) {
      throw new Error("@PostResolve priority is not a number [" + hint + "]")
    }

    const methods: PostResolveMetadata[] =
      Reflect.getOwnMetadata(POSTRESOLVE_METADATA_KEY, target.constructor) ?? []
    if (methods.some(method => method.methodName === methodName)) {
      throw new Error("@PostResolve applied multiple times [" + hint + "]")
    }

    Reflect.defineMetadata(
      POSTRESOLVE_METADATA_KEY,
      [...methods, { methodName, priority }],
      target.constructor
    )
  }
}

/**
 * This is a helper function used by the container to retrieve the @PostResolve
 * metadata of a class, which includes the methods flagged by its super
 * classes: those come first, and a method the class flags again takes the
 * priority the class gives it.
 * @param target  The constructor function of the class.
 * @see PostResolve
 */
// any-boundary: the target is the constructor of any class
export function _getPostResolveMetadata(target: any): PostResolveMetadata[] {
  if (!isFunction(target) || target === Function.prototype) {
    return []
  }

  const inherited = _getPostResolveMetadata(Object.getPrototypeOf(target)),
    own: PostResolveMetadata[] =
      Reflect.getOwnMetadata(POSTRESOLVE_METADATA_KEY, target) ?? [],
    // A Map keeps the place of the first entry set for a key, so a method the
    // class flags again keeps the place of the inherited one.
    methods = new Map<string | symbol, PostResolveMetadata>()

  inherited
    .concat(own)
    .forEach(method => methods.set(method.methodName, method))
  return [...methods.values()]
}

/**
 * The `@Factory` method of a class, and the types of its parameters.
 */
export interface FactoryMetadata {
  /**
   * The name of the static factory method.
   */
  methodName: string

  /**
   * The types of the parameters of the method.
   */
  // any-boundary: the parameter types of a method are of any type
  params: any[]
}

/**
 * Placed just before a static method, this method decorator flags the method
 * the container calls to make the instance of the class, passing it what is
 * bound to the types of its parameters. The method returns the instance, or a
 * promise of it.
 */
export function Factory() {
  // any-boundary: the target of a decorator is the constructor of any class
  return function (
    target: any,
    methodName: string,
    _descriptor: PropertyDescriptor
  ) {
    const params = Reflect.getMetadata(REFLECT_PARAMS, target, methodName),
      metadata: FactoryMetadata = {
        methodName,
        params
      }

    Reflect.defineMetadata(FACTORY_METADATA_KEY, metadata, target)
  }
}
