/**
 * pnpm's install hooks: every dependency that is a sibling library checked out
 * beside this repository becomes `link:<its directory>`, so a local install
 * always builds against the working copies.
 *
 * Those `link:` specifiers land in `pnpm-lock.yaml` as well, and a lockfile
 * that names a path on one machine installs nowhere else, so the pre-commit
 * hook runs `pnpm lockfile:verify` against the staged lockfile and refuses a
 * commit that carries them.
 *
 * The hook never throws: an error is logged and the manifest stays as it was.
 */
/** Node's path module. */
const Path = require("node:path"),
  /** Node's file system module. */
  Fs = require("node:fs"),
  /** The repository directory. */
  WorkPath = Path.dirname(module.filename),
  /** The directory that holds the checkouts beside this one. */
  ParentPath = Path.resolve(WorkPath, ".."),
  /** The dependency fields the hook rewrites. */
  DependencyFields = ["dependencies", "devDependencies"]

/**
 * Whether a path names a directory; a path that cannot be read is none.
 *
 * @param {string} path the path to check
 * @returns {boolean} true for a directory
 */
function isDirectory(path) {
  try {
    return Fs.lstatSync(path).isDirectory()
  } catch {
    return false
  }
}

/**
 * The packages checked out beside this repository: the package name and
 * directory of every other directory that holds a `package.json`.
 *
 * @returns {Record<string, string>} each directory, by package name
 */
function findLocalPackages() {
  return Object.fromEntries(
    Fs.readdirSync(ParentPath)
      .map(name => Path.join(ParentPath, name))
      .filter(path => isDirectory(path) && path !== WorkPath)
      .filter(path => Fs.existsSync(Path.join(path, "package.json")))
      .flatMap(path => {
        try {
          return [[require(Path.join(path, "package.json")).name, path]]
        } catch (error) {
          console.error(`Failed to load package from ${path}: ${error.message}`)
          return []
        }
      })
  )
}

/**
 * pnpm's `readPackage` hook: points every dependency that is checked out
 * beside this repository at that checkout.
 *
 * @param {object} pkg the manifest pnpm read
 * @returns {object} the manifest with the rewrites
 */
function readPackage(pkg) {
  try {
    const local = findLocalPackages()

    for (const field of DependencyFields) {
      for (const name of Object.keys(pkg[field] ?? {})) {
        if (local[name]) {
          pkg[field][name] = `link:${local[name]}`
        }
      }
    }
    return pkg
  } catch (error) {
    console.error(
      `.pnpmfile.cjs left ${pkg && pkg.name} unchanged: ${error.message}`
    )
    return pkg
  }
}

module.exports = {
  hooks: {
    readPackage
  }
}
