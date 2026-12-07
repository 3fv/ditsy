/**
 * A method decorator that binds the method to the instance it is read from.
 *
 * @param _target the prototype of the class
 * @param _propertyKey the name of the method
 * @param descriptor the descriptor of the method
 */
export function Bind<A>(
  _target: A,
  _propertyKey: string,
  descriptor: PropertyDescriptor
) {
  const fn = descriptor.value

  return {
    configurable: true,
    get() {
      return fn.bind(this)
    }
  }
}
