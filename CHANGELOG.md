# Changelog

## 2.1.3 / 2026-12-29

### Fixed

- `Container.destroy()` waits for pending initialization and resolutions before
  disposing instances in reverse construction order. This includes results from
  asynchronous factories. Concurrent calls share completion and teardown errors.
  Later calls remain no-ops, and lookups still work after destruction.

## 2.1.0 / 2026-12-28

### Added

- **Lifecycle services.** `Lifecycle` is a service the container starts and
  stops; it extends `AsyncDisposable`, and `BaseLifecycle` implements the
  start/stop bookkeeping, with the work supplied by `onStart` and `onStop`. The
  class decorator `Lifecycle()` flags a class; `LifecycleInjectable(options)`
  and `SingletonLifecycle(options)` flag it and make it bindable in one. A
  flagged class must carry `start` and `stop`, the container starts it by
  treating `start` as its `@PostConstruct`, and the two decorators are therefore
  mutually exclusive.
- **`Container.destroy()`** stops and disposes every instance the container
  handed out, newest first, and `Container` implements `AsyncDisposable` by
  destroying itself, so `await using` releases a container's services. A flagged
  instance is stopped, then every instance is given the first disposer it
  carries (`[Symbol.asyncDispose]`, else `[Symbol.dispose]`) whatever its scope
  and whatever decorators its class has. Failures are gathered into one
  `ErrorReason` rather than ending the sweep.
- **`Provider.registeredInstances`** and `Provider.registeredEntries`, with the
  `InstanceRef`, `RegisteredRef` and `RegisteredInstance` they are built on: a
  provider records what it produces, weakly, so `destroy()` can reach instance
  scoped values without keeping them alive. Reading either getter drops the
  references whose instances were collected. A subclass of `Provider` that
  already declares `register`, `registered`, `registeredEntries` or
  `registeredInstances`, or of `Container` that declares `destroy`, now collides
  with these.
- **`applyDecorators(...decorators)`** composes decorators into one, for a
  class, a method or a property; `AnyDecorator` is what it composes.
- **`isLifecycle(val): val is ClassConstructor<Lifecycle>`**, the type guard for
  the flag. It asks about a **class**, not an instance, because that is what the
  flag belongs to and what `bindClass` has before anything is constructed; to
  ask about a value, pass its class (`isLifecycle(_constructorOf(value))`).
- **`isDisposable(value)`** in `./util`, re-exported from the root beside the
  `Lifecycle` decorator, and the `LIFECYCLE_METADATA_KEY` metadata key.
  `_constructorOf(value)` is also in `./util` but is not re-exported from the
  root: it reads a property of any value and says nothing about a lifecycle.

## 2.0.1 / 2026-12-07

### Changed (breaking)

- Requires `@3fv/guard` 2, `@3fv/deferred` 2 and `@3fv/prelude-ts` 1.1.
- **Deep import paths.** The modules behind the package's `./*` subpaths were
  renamed to follow the file-naming rules. Migration: import from the root
  `@3fv/ditsy`, which now exports every public name, or use the new paths:
  - `./binder` is now `./Binder`, `./container` is now `./Container`,
    `./injector` is now `./Injector` and `./state` is now `./State`
  - `./providers/provider` is now `./providers/Provider`
  - `./providers/class-provider` is now `./providers/ClassBasedProvider`
  - `./providers/bindable-provider` is now `./providers/BindableProvider`
  - `./providers/sync-factory-provider` is now
    `./providers/FactoryBasedProvider`
  - `./providers/async-factory-provider` is now
    `./providers/AsyncFactoryBasedProvider`
  - `./providers/constant-provider` is now `./providers/ConstantProvider`
- **Provider options.** `Provider.defaults` is removed; call
  `createProviderDefaultOptions()` for the defaults. `ProviderOptions` is an
  interface whose fields are all optional, and `ProviderConfig` is the resolved
  form, with every field present. The defaults no longer share one `aliases`
  array between providers.
- **`AbstractConstructor<T>`** is a `NewableFunction` whose `prototype` is a
  `T`; it was `Function & { prototype: T }`. Every class, abstract or not and
  whatever the visibility of its constructor, is still an `InjectableId`; where
  `strictBindCallApply` is on, a plain function is not. The published 2.0.0
  typed it `abstract new (...args: any[]) => T`, which rejected a class with a
  `private` or `protected` constructor. Migration: bind a class.
- **`ClassConstructor<T>`** is written `new (...args: any[]) => T`; it is the
  same type as the object type with a construct signature it was. `idHint`
  returns a `string`.
- **Decorator types.** The parameter decorators `InjectContainer` and `Optional`
  take an `AnyConstructor<object>` target (it was `Function`).
  `_getOptionalDefaultAt` returns the new `OptionalDefault`. The options of
  `Singleton` are the new `SingletonOptions`, and the default of the options
  type parameter of `Singleton`, `Injectable`, `ClassBasedProvider`,
  `FactoryBasedProvider`, `AsyncFactoryBasedProvider` and `BindableProvider` is
  `ProviderOptions` (it was `{}`).
- **Renamed protected methods.** `BindableProvider.makePromiseForObj` is now
  `createPromiseForObj`, and `ClassBasedProvider.makePostConstructState` is now
  `createPostConstructState`. `ClassBasedProvider.getRequiredParameterStates`
  has no type parameter. Migration: rename the overrides and the calls.
- **`util`.** `debug` and `info` are removed; they were never used. `warn` is
  built by the new `createWarn(options)` from `WarnOptions`, whose defaults come
  from `createWarnDefaultOptions()` (the process environment, `console.warn`),
  so the Jest worker check can be injected. `warn` takes the same arguments.
- **`StateStatus`** is derived from the new enum `StateStatusKind`; it is still
  the union of the strings `"pending"`, `"rejected"` and `"fulfilled"`.
- **`ts-pattern` 5 and `reflect-metadata` 0.2.** The dependencies are
  `ts-pattern` 5 and `reflect-metadata` 0.2; the other dependencies are at their
  latest versions. The package is built for the changes of `@3fv/guard`,
  `@3fv/deferred` and `@3fv/prelude-ts` (their changelogs list them): in
  particular a deferred that is canceled now rejects its promise.
- **Removed overrides.** `FactoryBasedProvider.resolve` and the constructor of
  `AsyncFactoryBasedProvider` only repeated what they inherit; behavior is the
  same.

- **Duplicate parameter decorators throw.** `@Inject` or `@Optional` applied
  twice to one constructor parameter throws
  `@Inject applied multiple times to the same parameter` (or the `@Optional`
  equivalent); the check never fired before and the last decorator won.
  Migration: keep one decorator per parameter.
- **`bindClass(Class, { id })`** binds under the `id` of the second-argument
  options, as it already did in the third. It used to bind under `Class` and
  ignore the `id`. Migration: code that passed an `id` there and resolved by the
  class now resolves by that `id`.

### Fixed

- A `Container` whose init failed left `whenReady()` pending forever; it rejects
  with the init error (an `ErrorReason`), on every call. Migration: none needed;
  handle the rejection.
- `Container.removeBinding(id, true)` threw a `TypeError` in a container that
  has no parent; it removes the binding there and goes up only when there is a
  parent.
- A `@Factory` method of a class bound to an id that is not a class (a string or
  a symbol) threw a `TypeError` when it made a value of another type; it throws
  the intended `Factory result value is not an instanceof class` error.

### Added

- The root entry point exports `ErrorReason` and the rest of `error`, the
  providers (`providers/index`), `State` and `StateStatusKind`, which were only
  reachable by their paths.
- `ErrorReasonParts`, `OptionalDefault`, `SingletonOptions`,
  `createProviderDefaultOptions`, `createWarn`, `createWarnDefaultOptions`,
  `WarnOptions`, `WarnConfig` and `Warn`.

## 1.0.8 / 2020-06-08

- Add ability to walk up the parent container hierarchy to methods
  `Injector.isIdKnown` and `Container.removeBinding`.
- Update tslib.
- Update ts-node and nyc devDependencies.

## 1.0.7 / 2019-04-27

- Fix issue #1.
- Update ts-node and source-map-support devDependencies.
- Add tslint and Changelog.
- Update ReadMe with badges.
