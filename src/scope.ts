/** The scopes a binding is resolved in. */
export enum KnownScope {
  /** One instance is created and shared by everyone. */
  singleton = "singleton",
  /** A new instance is created each time one is requested. */
  instance = "instance"
}

/** The names of the known scopes. */
export type KnownScopes = keyof typeof KnownScope

/** A known scope, or the name of a scope of the caller's own. */
export type Scopes = KnownScopes | string
