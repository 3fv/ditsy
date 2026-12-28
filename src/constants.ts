/** The metadata key of the options a class is made injectable with. */
export const INJECTABLE_METADATA_KEY = "INJECTABLE_KEY"

/** The metadata key of the scope of a class. */
export const SCOPE_METADATA_KEY = "SCOPE_KEY"

/** The metadata key of the factory method of a class. */
export const FACTORY_METADATA_KEY = "FACTORY_KEY"

/** The metadata key of the id injected into a constructor parameter. */
export const INJECT_METADATA_KEY = "INJECT_KEY"

/** The metadata key of the ids injected into the properties of a class. */
export const INJECT_METADATA_PROP_KEY = "INJECT_PROP_KEY"

/** The id every container binds itself to. */
export const CONTAINER_ID = "CONTAINER"

/** The metadata key of the synchronous `@PostConstruct` method of a class. */
export const POSTCONSTRUCT_SYNC_METADATA_KEY = "POSTCONSTRUCT_SYNC_KEY"

/** The metadata key of the asynchronous `@PostConstruct` method of a class. */
export const POSTCONSTRUCT_ASYNC_METADATA_KEY = "POSTCONSTRUCT_ASYNC_KEY"

/** The metadata key of the `@PostResolve` methods of a class. */
export const POSTRESOLVE_METADATA_KEY = "POSTRESOLVE_KEY"

/** The metadata key flagging a class the `@Lifecycle` decorator marked. */
export const LIFECYCLE_METADATA_KEY = "LIFECYCLE_KEY"

/** The metadata key of the synchronous dispose method of a class. */
export const DISPOSE_SYNC_METADATA_KEY = "DISPOSE_SYNC_KEY"

/** The metadata key of the asynchronous dispose method of a class. */
export const DISPOSE_ASYNC_METADATA_KEY = "DISPOSE_ASYNC_KEY"

/** The metadata key of the default value of an `@Optional` parameter. */
export const OPTIONAL_METADATA_KEY = "OPTIONAL_KEY"

/** The metadata key of the parameter types of a class constructor or method. */
// external-value: the key the TypeScript compiler emits the parameter types of a decorated class under
export const REFLECT_PARAMS = "design:paramtypes"

/** The metadata key of the return type of a method. */
// external-value: the key the TypeScript compiler emits the return type of a decorated method under
export const REFLECT_RETURN = "design:returntype"

/** The metadata key of the type of a property. */
// external-value: the key the TypeScript compiler emits the type of a decorated member under
export const REFLECT_TYPE = "design:type"
