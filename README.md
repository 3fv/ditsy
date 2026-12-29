# `@3fv/ditsy` dependency injection

An asynchronous dependency injection container for TypeScript: classes,
constants and synchronous or asynchronous factories bound to ids, resolved in
hierarchies of containers.

Extended from [async-injection](https://github.com/pcafstockf/async-injection),
by Frank Stock, which served as the springboard for this library. Its license
text is kept in `License.txt` next to ours.

```sh
pnpm add @3fv/ditsy reflect-metadata
```

The decorators need `experimentalDecorators` and `emitDecoratorMetadata` in the
`tsconfig` of the consumer, and `import "reflect-metadata"` once before any
decorated class is loaded. A class a container injects into another is imported
as a value, never with `import type`, and two services must not import each
other: the emitted metadata would be `Object` or `undefined`, and the container
could not resolve the dependency.

## API

Everything is exported from the root, `@3fv/ditsy`. Each module is also
reachable by its path (`@3fv/ditsy/Container`), but the root is the stable entry
point.

### Containers

`new Container(parent?)` binds ids to providers. A container that has a parent
asks it for every id it does not bind itself.

| Method                                    | Binds an id to                                            |
| ----------------------------------------- | --------------------------------------------------------- |
| `bindConstant(id, value)`                 | a constant, which is always a singleton                   |
| `bindClass(Class, options?)`              | a class, under its own id                                 |
| `bindClass(id, Class, options?)`          | a class, under a string, a symbol or an abstract class    |
| `bindFactory(id, factory, options?)`      | a function that makes the value                           |
| `bindAsyncFactory(id, factory, options?)` | a function that makes the promise of the value            |
| `get(id)`                                 | (reads) the value, synchronously                          |
| `resolve(id)`                             | (reads) the promise of the value, waiting for its tree    |
| `whenReady()`, `resolveAll()`             | (waits) for every provider, then for every `@PostResolve` |
| `isIdKnown(id, ascending?)`               | (asks) whether the id is bound, in the parents on request |
| `removeBinding(id, ascending?)`           | (removes) the binding, from the parents on request        |
| `destroy()`                               | (stops and disposes) every instance it handed out         |
| `[Symbol.asyncDispose]()`                 | (destroys) the container, for `await using`               |

Every `bind` method returns the container. Nothing can be bound once resolution
has begun (`whenReady`, `resolveAll` or `resolve`), and an id, or an alias, can
be bound once.

The options of a binding (`ProviderOptions`) are all optional:

| Option    | Meaning                                                           |
| --------- | ----------------------------------------------------------------- |
| `scope`   | `"singleton"` (one shared instance) or `"instance"` (the default) |
| `aliases` | further ids bound to the same provider                            |
| `id`      | the id of a class bound with three arguments                      |
| `onError` | the handler asked when the binding cannot be put into service     |

```ts
import "reflect-metadata"
import { Container, Inject, Injectable, Optional } from "@3fv/ditsy"

@Injectable()
class SharedService {
  constructor(
    @Inject("LogLevel") @Optional("warn") readonly logLevel: string
  ) {}
}

@Injectable()
class TransactionHandler {
  constructor(readonly service: SharedService) {}
}

const container = new Container()
  .bindClass(SharedService, { scope: "singleton" })
  .bindClass(TransactionHandler)
  .bindConstant("LogLevel", "info")

await container.whenReady()
const handler = container.get(TransactionHandler)
```

### Decorators

| Decorator                  | Placed on               | Effect                                                             |
| -------------------------- | ----------------------- | ------------------------------------------------------------------ |
| `@Injectable(opts?)`       | a class                 | marks it as bindable; `opts` are the options of its binding        |
| `@Singleton(opts?)`        | a class                 | `@Injectable` with the `singleton` scope                           |
| `@Scope(name)`             | a class                 | sets its scope                                                     |
| `@Lifecycle()`             | a class                 | flags it as a service the container starts and stops               |
| `@LifecycleInjectable(o?)` | a class                 | `@Injectable` and `@Lifecycle` in one                              |
| `@SingletonLifecycle(o?)`  | a class                 | `@Singleton` and `@Lifecycle` in one                               |
| `@Inject(id)`              | a parameter, a property | injects what is bound to `id` rather than to the parameter's type  |
| `@InjectContainer()`       | a parameter             | injects the container                                              |
| `@Optional(value?)`        | a parameter             | supplies `value` when nothing is bound to the parameter            |
| `@PostConstruct()`         | an instance method      | runs once the instance exists; may return a promise                |
| `@PostResolve(n?)`         | an instance method      | runs with the container once everything is resolved (priority `n`) |
| `@Factory()`               | a static method         | makes the instance in place of the constructor                     |

A `@PostConstruct` method that returns a promise must declare `Promise` as its
return type, and the instance is put into service once the promise resolves. The
container does not run `@PostConstruct` on a value a factory returns.
`@PostResolve` methods run for singletons only, one at a time, the higher
priority first.

`applyDecorators(...decorators)` composes decorators into one, and is what
`@LifecycleInjectable` and `@SingletonLifecycle` are built from. It serves every
placement: a class, a method or a property.

### Lifecycle

A service that holds resources — a connection, a server, a worker — implements
`Lifecycle`, which extends the language's own `AsyncDisposable`:

```ts
interface Lifecycle extends AsyncDisposable {
  start(): Promise<void>
  stop(): Promise<void>
  isRunning(): boolean
}
```

`BaseLifecycle` implements the bookkeeping: `start` and `stop` each run their
hook once however many times they are called, disposing an instance stops it,
and a subclass supplies the work in `onStart` and `onStop` without ever calling
either itself. A service counts as started before `onStart` is awaited, so a
`stop` after a failed start still runs `onStop` to release whatever that start
had acquired.

```ts
import { BaseLifecycle, Container, SingletonLifecycle } from "@3fv/ditsy"

@SingletonLifecycle()
class Database extends BaseLifecycle {
  private pool: Pool

  protected async onStart(): Promise<void> {
    this.pool = await openPool()
  }

  protected async onStop(): Promise<void> {
    await this.pool.close()
  }
}

await using container = await new Container().bindClass(Database).whenReady()
container.get(Database).isRunning() // true: start() ran during whenReady()
// the scope ends: Database.stop() runs, then its disposer
```

`@Lifecycle()` only sets a flag; it does not make a class bindable. Pair it with
`@Injectable` or `@Singleton`, or use `@LifecycleInjectable` or
`@SingletonLifecycle`, which apply both at once. The container asserts a flagged
class has `start` and `stop`, and starts it by treating `start` as its
`@PostConstruct` — so the two are mutually exclusive, and a class that carries
both is rejected where it is declared.

`isLifecycle(val)` is the type guard for the flag, narrowing to
`ClassConstructor<Lifecycle>`. It asks about a **class**, not an instance — the
flag belongs to the class, and the container has the class first. To ask about a
value, pass its class: `isLifecycle(_constructorOf(value))`, with
`_constructorOf` from `@3fv/ditsy/util`.

Because `start` returns a promise, an **instance scoped** lifecycle service is
read with `resolve`, not `get`, exactly like any other asynchronous tree. A
singleton is resolved by `whenReady()`, after which `get` reads it.

`destroy()` tears the container down: it walks every instance the container
handed out, newest first, stops the ones whose class is flagged, and then runs
the first disposer each one carries — `[Symbol.asyncDispose]` if it has one,
otherwise `[Symbol.dispose]`, never both. A disposer belongs to the object, so a
plain `Disposable` constant or factory result is disposed too, with no ditsy
decorator anywhere on it. One instance that fails does not end the sweep: the
rest are destroyed and the reasons are thrown together as an `ErrorReason`.
Concurrent `destroy()` calls await the same teardown and receive the same
errors. Calling it after teardown completes does nothing, even after a failed
sweep. The parent of a container is left alone, as a child does not own it.

Before collecting instances, `destroy()` waits for any initialization already in
progress and for pending resolutions. This includes factories started by a
synchronous `get` that threw because its result was still pending. Callers still
receive resolution errors and cleanup proceeds. A factory or hook that never
settles holds teardown open. A factory, hook or disposer must not await its own
container's `destroy()`.

Instance scoped values are held weakly, so the container never keeps one alive;
one the application has already dropped may have been collected, and is then
left out of the sweep. Singletons are always destroyed.

The order is the reverse of the order the instances were **constructed** in, not
the reverse of the order their ids were **bound** in: a class may be bound
before the classes it depends on, while a dependency is always constructed
before the instance that asked for it. A dependency is therefore destroyed after
its dependent, whatever order the two were bound in.

Two things to know about a sweep that goes by what an object carries rather than
by what its class declares. A value that merely looks disposable is treated as
disposable — a permissive proxy that answers every property with a function has
its `[Symbol.asyncDispose]` called — so wrap such a value, or bind it behind a
factory that returns a plain object. Lookups still work after `destroy()`. You
can inspect a stopped singleton, but the container does not run another sweep
for values created after it collected the instances to destroy. Use a new
container for new work.

### Asynchronous values

`get(id)` throws when the tree of `id` holds a value that is not yet available;
`resolve(id)` waits for the whole tree. Call `whenReady()` (or `resolveAll()`)
once after the last `bind` to resolve every singleton, after which `get` reads
them synchronously. Instance scoped bindings with an asynchronous dependency are
still read with `resolve`.

```ts
const container = new Container()
  .bindAsyncFactory(
    SharedService,
    async () => {
      const service = new SharedService()
      await service.connect()
      return service
    },
    { scope: "singleton" }
  )
  .bindClass(TransactionHandler)

const handler = await container.resolve(TransactionHandler)
```

### Errors

A handler set with `onError` is called with the injector, the id, the maker, the
error and, when the object was made but failed after construction, that object.
It returns a replacement, an `Error` to throw instead, or nothing to throw the
original error. A container that cannot resolve some of its providers rejects
with an `ErrorReason`, which holds the reason of each id (`reason.get(id)`).

## Layout

| Path                 | Contents                                                       |
| -------------------- | -------------------------------------------------------------- |
| `src/`               | The sources; `src/index.ts` is the root entry point            |
| `src/providers/`     | The providers a container binds ids to                         |
| `tests/`             | Jest tests, which import the package by name                   |
| `lib/cjs`, `lib/esm` | The build: CommonJS and ES modules with declarations (ignored) |

`STYLE.md` is the code style, and `AGENTS.md` describes the repository for
contributors and coding agents, including every command.

## Commands

[pnpm](https://pnpm.io) is the package manager, at the version pinned by the
`packageManager` field of `package.json`.

| Command              | What it does                                                                         |
| -------------------- | ------------------------------------------------------------------------------------ |
| `pnpm build`         | Compiles `src/` to `lib/cjs` and `lib/esm`                                           |
| `pnpm test`          | Cleans, builds and runs the tests                                                    |
| `pnpm test:coverage` | The same, with the 100% coverage threshold on the unit tests                         |
| `pnpm lint`          | ESLint, including this repository's own rules                                        |
| `pnpm check`         | Everything CI runs: format, lint, build, typecheck, coverage, package and API checks |
| `pnpm dev`           | Rebuilds and reruns the tests on change                                              |

To use a local checkout from another project, run `pnpm link /path/to/ditsy` in
that project after `pnpm build` here.

`pnpm install` installs a [husky](https://typicode.github.io/husky/) pre-commit
hook (`.husky/pre-commit`) that runs `lockfile:verify`, `lint` and `test`, and
ends the commit at the first failure. `lockfile:verify` is the gate `pnpm check`
does not run: it reads the **staged** lockfile, so a `link:` or `file:`
reference to a local checkout cannot reach a commit. Pass `--no-verify` to skip
the hook once.

## Releasing

Releases run in GitHub Actions (`.github/workflows/release.yml`). `pnpm release`
starts a patch release; `pnpm release:minor` and `pnpm release:major` start the
others. The same is available as
`gh workflow run release.yml --ref master -f bump=<patch|minor|major>`, adding
`-f dist-tag=<tag>` to publish under a tag other than `latest`.

1. The version job installs from the lockfile, checks that the lockfile holds no
   link outside the repository, runs `pnpm check`, then bumps the version,
   commits, tags `vX.Y.Z` and pushes to `master`.
2. The publish job checks out that tag, builds it and runs `npm publish` through
   npm trusted publishing, so no npm token or two-factor prompt is involved. If
   it fails, re-run that job alone: it publishes the same tag.

Trusted publishing needs a one-time registration of the workflow on npm:

    npm trust github @3fv/ditsy --repo 3fv/ditsy --file release.yml --allow-publish

## Acknowledgements

Thanks to the contributors of
[InversifyJS](https://github.com/inversify/InversifyJS), a powerful, clean and
flexible design, and to everyone at
[NestJS](https://docs.nestjs.com/fundamentals/async-providers) for asynchronous
providers. Thanks to Darcy Rayner for describing a
[DI implementation](https://dev.to/darcyrayner/typescript-dependency-injection-in-200-loc-12j7)
so simply, and to Carlos Delgado for the idea of a
["QuerablePromise"](https://ourcodeworld.com/articles/read/317/how-to-check-if-a-javascript-promise-has-been-fulfilled-rejected-or-resolved),
which let asynchronous injection blend with the simplicity of synchronous
injection.

## License

MIT; see `License.txt`. The part of this library that derives from
async-injection carries the license of that work:

> Copyright (c) 2020 Frank Stock
>
> Permission is hereby granted, free of charge, to any person obtaining a copy
> of this software and associated documentation files (the "Software"), to deal
> in the Software without restriction, including without limitation the rights
> to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
> copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all
> copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
> SOFTWARE.
