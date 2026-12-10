import { describe, expect, it } from 'vitest'
import { isString } from '@orkestrel/contract'
import { captureError } from '@orkestrel/test'
import {
	deriveEntryError,
	isQueueConcurrency,
	isQueueError,
	readOption,
	validateOption,
} from '@src/core'

// src/core/helpers.ts — the option leaves the constructor and `enqueue` share.
// `readOption` owns the read boundary; `validateOption` owns the guard boundary;
// `deriveEntryError` owns the fault-to-`QueueError` mapping every reason and key branch.

describe('readOption', () => {
	it('returns the value a supplied option holds', () => {
		expect(readOption({ retries: 2 }, 'retries', 'queue retries could not be read')).toBe(2)
	})

	it('returns undefined for an absent options object', () => {
		expect(readOption(undefined, 'id', 'queue entry id could not be read')).toBeUndefined()
	})

	it('returns undefined for an omitted option', () => {
		expect(readOption({}, 'timeout', 'queue timeout could not be read')).toBeUndefined()
	})

	it('reads the property exactly once', () => {
		const reads: string[] = []
		const options = Object.defineProperty({}, 'id', {
			get() {
				reads.push('id')
				return 'job-1'
			},
		})
		expect(readOption(options, 'id', 'queue entry id could not be read')).toBe('job-1')
		expect(reads).toEqual(['id'])
	})

	it('contains a throwing getter as a coded invalid failure carrying its cause', () => {
		const cause = new Error('hostile id getter')
		const options = Object.defineProperty({}, 'id', {
			get() {
				throw cause
			},
		})
		const failure = captureError(() =>
			readOption(options, 'id', 'queue entry id could not be read'),
		)
		if (!isQueueError(failure)) throw new Error('expected a QueueError')
		expect(failure.message).toBe('queue entry id could not be read')
		expect(failure.code).toBe('invalid')
		expect(failure.context).toEqual({ option: 'id' })
		expect(failure.cause).toBe(cause)
	})
})

describe('validateOption', () => {
	it('returns the value its guard accepts, narrowed', () => {
		const concurrency: number = validateOption(
			4,
			isQueueConcurrency,
			'concurrency',
			'queue concurrency must be a positive safe integer',
		)
		expect(concurrency).toBe(4)
	})

	it('throws a coded invalid failure carrying the option and the refused value', () => {
		const failure = captureError(() =>
			validateOption(0, isQueueConcurrency, 'concurrency', 'queue concurrency must be positive'),
		)
		if (!isQueueError(failure)) throw new Error('expected a QueueError')
		expect(failure.message).toBe('queue concurrency must be positive')
		expect(failure.code).toBe('invalid')
		expect(failure.context).toEqual({ option: 'concurrency', value: 0 })
	})

	it('refuses undefined rather than treating absence as valid', () => {
		const failure = captureError(() =>
			validateOption(undefined, isString, 'id', 'queue entry id must be a string'),
		)
		if (!isQueueError(failure)) throw new Error('expected a QueueError')
		expect(failure.code).toBe('invalid')
		expect(failure.context?.option).toBe('id')
	})

	it('reports a hostile refused value without dereferencing it', () => {
		const hostile = Object.defineProperty({}, 'toString', {
			get() {
				throw new Error('hostile toString getter')
			},
		})
		const failure = captureError(() =>
			validateOption(hostile, isString, 'id', 'queue entry id must be a string'),
		)
		if (!isQueueError(failure)) throw new Error('expected a QueueError')
		expect(failure.context?.value).toBe(hostile)
	})
})

describe('deriveEntryError', () => {
	it('maps a record fault to the received value alone', () => {
		const received = ['not', 'a', 'record']
		const failure = deriveEntryError({ reason: 'record', path: [], received })
		expect(isQueueError(failure)).toBe(true)
		expect(failure.code).toBe('invalid')
		expect(failure.context).toEqual({ value: received })
		expect(Object.keys(failure.context ?? {})).toEqual(['value'])
	})

	it('maps a record fault carrying no received value to an undefined value', () => {
		const failure = deriveEntryError({ reason: 'record', path: [] })
		expect(failure.code).toBe('invalid')
		expect(Object.keys(failure.context ?? {})).toEqual(['value'])
		expect(failure.context?.value).toBeUndefined()
	})

	it.for(['id', 'concurrency', 'retries', 'timeout', 'signal', 'attempts'])(
		'maps a read fault on the %s option key to the option and its cause',
		(key) => {
			const cause = new Error('hostile getter')
			const failure = deriveEntryError({ reason: 'read', path: [key], key, cause })
			expect(failure.code).toBe('invalid')
			expect(failure.context).toStrictEqual({ option: key })
			expect(Object.keys(failure.context ?? {})).toEqual(['option'])
			expect(failure.cause).toBe(cause)
		},
	)

	it('maps a read fault on a non-option key to the key as the value and its cause', () => {
		const cause = new Error('hostile options getter')
		const failure = deriveEntryError({ reason: 'read', path: ['options'], key: 'options', cause })
		expect(failure.code).toBe('invalid')
		expect(failure.context).toStrictEqual({ value: 'options' })
		expect(Object.keys(failure.context ?? {})).toEqual(['value'])
		expect(failure.cause).toBe(cause)
	})

	it('maps a read fault with no key to an empty context and its cause', () => {
		const cause = new Error('hostile ownKeys')
		const failure = deriveEntryError({ reason: 'read', path: [], cause })
		expect(failure.code).toBe('invalid')
		expect(failure.context).toStrictEqual({})
		expect(Object.keys(failure.context ?? {})).toEqual([])
		expect(failure.cause).toBe(cause)
	})

	it('maps an unknown fault to the undeclared key as the value', () => {
		const failure = deriveEntryError({
			reason: 'unknown',
			path: ['input'],
			key: 'input',
			known: ['id', 'options', 'attempts'],
		})
		expect(failure.code).toBe('invalid')
		expect(failure.context).toEqual({ value: 'input' })
		expect(Object.keys(failure.context ?? {})).toEqual(['value'])
	})

	it('maps an unknown fault on an option-named key to the key as the value, never the option', () => {
		const failure = deriveEntryError({
			reason: 'unknown',
			path: ['concurrency'],
			key: 'concurrency',
		})
		expect(failure.context).toEqual({ value: 'concurrency' })
	})

	it('maps a missing fault on an option key to the option and an undefined value', () => {
		const failure = deriveEntryError({ reason: 'missing', path: ['id'], key: 'id' })
		expect(failure.code).toBe('invalid')
		expect(failure.context).toEqual({ option: 'id', value: undefined })
		expect(Object.keys(failure.context ?? {})).toEqual(['option', 'value'])
	})

	it('maps a missing fault on a non-option key to an undefined value alone', () => {
		const failure = deriveEntryError({ reason: 'missing', path: ['options'], key: 'options' })
		expect(failure.code).toBe('invalid')
		expect(Object.keys(failure.context ?? {})).toEqual(['value'])
		expect(failure.context?.value).toBeUndefined()
	})

	it('maps an invalid fault on an option key to the option and the received value', () => {
		const failure = deriveEntryError({
			reason: 'invalid',
			path: ['attempts'],
			key: 'attempts',
			received: -1,
		})
		expect(failure.code).toBe('invalid')
		expect(failure.context).toEqual({ option: 'attempts', value: -1 })
	})

	it('maps an invalid fault on a non-option key to the received value alone', () => {
		const received = new Map()
		const failure = deriveEntryError({
			reason: 'invalid',
			path: ['options'],
			key: 'options',
			received,
		})
		expect(failure.code).toBe('invalid')
		expect(Object.keys(failure.context ?? {})).toEqual(['value'])
		expect(failure.context?.value).toBe(received)
	})

	it('names the QueueEntry door in the message of every fault', () => {
		const failure = deriveEntryError({ reason: 'missing', path: ['id'], key: 'id' })
		expect(failure.message).toContain('QueueEntry')
	})
})
