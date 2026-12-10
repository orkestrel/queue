import type { Guard, OptionFault } from '@orkestrel/contract'
import type { QueueEntryOptions, QueueOption } from './types.js'
import { optionFaultToError } from '@orkestrel/contract'
import { QueueError } from './errors.js'

/**
 * Reads one named option from a caller-supplied entry options object exactly once,
 * containing a throwing getter as a coded failure.
 *
 * @remarks
 * An absent options object reads nothing and yields `undefined`.
 *
 * @param options - The caller's own entry options, or `undefined`
 * @param option - The option key to read
 * @param message - The failure description the thrown error carries
 * @returns The value the property held, or `undefined` when no options object was supplied
 * @throws {QueueError} Thrown when reading the property throws, coded `invalid` with the
 *   option in its context.
 *
 * @example
 * ```ts
 * readOption({ retries: 2 }, 'retries', 'queue retries could not be read') // 2
 * ```
 */
export function readOption(
	options: QueueEntryOptions | undefined,
	option: keyof QueueEntryOptions,
	message: string,
): unknown {
	try {
		return options?.[option]
	} catch (error: unknown) {
		throw new QueueError(message, {
			code: 'invalid',
			cause: error,
			context: { option },
		})
	}
}

/**
 * Validates one already-read queue option against its guard, and throws the coded invalid
 * failure carrying the option and the refused value when the guard refuses it.
 *
 * @param value - The option value to check
 * @param guard - The total guard the value must satisfy
 * @param option - The option key the failure context reports
 * @param message - The failure description the thrown error carries
 * @returns The same value, narrowed by the guard
 * @throws {QueueError} Thrown when the guard refuses the value, coded `invalid` with the
 *   option and the refused value in its context.
 *
 * @example
 * ```ts
 * validateOption(4, isQueueConcurrency, 'concurrency', 'queue concurrency must be positive') // 4
 * ```
 */
export function validateOption<TValue>(
	value: unknown,
	guard: Guard<TValue>,
	option: QueueOption,
	message: string,
): TValue {
	if (guard(value)) return value
	throw new QueueError(message, {
		code: 'invalid',
		context: { option, value },
	})
}

/**
 * Maps one option-resolution fault to the coded `QueueError` a `QueueEntry` constructor throws.
 *
 * @remarks
 * Every fault is code `'invalid'`. A `'record'` fault carries `{ value }`. A `'read'` fault
 * carries its `cause` and `{ option }` for a `QueueOption` key, `{ value: key }` for any
 * other key, or `{}` when enumerating the container threw. An `'unknown'` fault carries
 * `{ value: key }`. A `'missing'` or `'invalid'` fault carries `{ option, value }`.
 *
 * @param fault - The fault `resolveOptions` observed
 * @returns The coded `QueueError`, ready to throw
 *
 * @example
 * ```ts
 * deriveEntryError({ reason: 'missing', path: ['id'], key: 'id' }).context // { option: 'id', value: undefined }
 * ```
 */
export function deriveEntryError(fault: OptionFault): QueueError {
	const key = fault.key
	const option =
		key === 'id' ||
		key === 'concurrency' ||
		key === 'retries' ||
		key === 'timeout' ||
		key === 'signal' ||
		key === 'attempts'
			? key
			: undefined
	const message = optionFaultToError(fault, 'QueueEntry').message
	switch (fault.reason) {
		case 'record':
			return new QueueError(message, { code: 'invalid', context: { value: fault.received } })
		case 'read':
			return new QueueError(message, {
				code: 'invalid',
				cause: fault.cause,
				context: key === undefined ? {} : option === undefined ? { value: key } : { option },
			})
		case 'unknown':
			return new QueueError(message, { code: 'invalid', context: { value: key } })
		case 'missing':
			return new QueueError(message, {
				code: 'invalid',
				context: option === undefined ? { value: undefined } : { option, value: undefined },
			})
		case 'invalid':
			return new QueueError(message, {
				code: 'invalid',
				context:
					option === undefined ? { value: fault.received } : { option, value: fault.received },
			})
	}
}
