import { Deferred } from "@3fv/deferred"

/** The time a deferred value takes in the tests, in milliseconds. */
export const DefaultDelayMillis = 25

/** Gives `make()` after `millis` milliseconds. */
export async function createLater<T>(
  make: () => T,
  millis = DefaultDelayMillis
): Promise<T> {
  await Deferred.delay(millis)
  return make()
}

/** Rejects with an `Error` that carries `message`, after `millis` milliseconds. */
export async function failLater(
  message: string,
  millis = DefaultDelayMillis
): Promise<never> {
  await Deferred.delay(millis)
  throw new Error(message)
}

/** The error `promise` rejects with, or `null` when it resolves. */
// unknown-boundary: a promise of any value is awaited
export async function captureError<E extends Error = Error>(
  promise: Promise<unknown>
): Promise<E> {
  try {
    await promise
    return null
  } catch (err) {
    return err
  }
}
