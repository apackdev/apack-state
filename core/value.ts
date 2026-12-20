// Structural checks of declarations and already captured data.
export { CaptureError as Refused } from '../contract/ownership.ts'

/**
 * Whether an object is plain data: a plain object (`Object.prototype` or `Object.create(null)`) or a plain array
 * (`Array.isArray` with `Array.prototype`). A null-prototype object is plain data; any class instance (including an
 * `Array` subclass), built-in object (`Map`, `Set`, `Date`, `Error`, `RegExp`, `Promise`, typed arrays / buffers), or
 * object from another realm is not.
 */
export const plain = (value: object): boolean => {
  if (ArrayBuffer.isView(value)) return false
  const proto: unknown = Object.getPrototypeOf(value)
  return Array.isArray(value) ? proto === Array.prototype : proto === null || proto === Object.prototype
}

/** A table of declarations or fields: a plain object that is no array. */
export const table = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && plain(value)

/** Whether a table has a field of its own that is listed: the only fields of a change or of what is given. */
export const lists = (fields: object, field: string): boolean =>
  Object.prototype.propertyIsEnumerable.call(fields, field)

/** Whether a value is what `await` would wait for: an object or a function whose `then` is a function. */
export const thenable = (value: unknown): boolean =>
  ((typeof value === 'object' && value !== null) || typeof value === 'function') &&
  typeof (value as { then?: unknown }).then === 'function'
