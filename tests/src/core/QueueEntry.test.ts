import type { QueueEntryInput, QueueEntryInterface } from '@src/core'
import { describe, expect, it } from 'vitest'
import { captureError } from '@orkestrel/test'
import { isQueueError, QueueEntry } from '@src/core'

// src/core/QueueEntry.ts — one reservation's state. Real construction against the real
// `resolveOptions`; every refusal is read off the thrown `QueueError`, never a stub. The first
// argument is the work `input`, passed through untouched; the second is the `QueueEntryInput`
// metadata `resolveOptions` resolves. Metadata a typed caller cannot write reaches the
// constructor through `Reflect.construct`.

describe('QueueEntry — creation and interface parity', () => {
	it('holds the creation values with absent options and zero attempts', () => {
		const entry = new QueueEntry('task', { id: 'job-1' })
		expect(entry.id).toBe('job-1')
		expect(entry.input).toBe('task')
		expect(entry.options).toBeUndefined()
		expect(entry.attempts).toBe(0)
		expect(entry.settled).toBe(false)
	})

	it('exposes exactly the members QueueEntryInterface declares', () => {
		const entry: QueueEntryInterface<string> = new QueueEntry('task', { id: 'job-1' })
		expect(Object.getOwnPropertyNames(Object.getPrototypeOf(entry)).sort()).toEqual([
			'attempts',
			'complete',
			'constructor',
			'settle',
			'settled',
		])
		expect(Object.keys(entry).sort()).toEqual(['id', 'input', 'options'])
	})

	it('accepts an empty id', () => {
		const entry = new QueueEntry(1, { id: '' })
		expect(entry.id).toBe('')
	})

	it('accepts an undefined input and keeps it', () => {
		const entry = new QueueEntry(undefined, { id: 'job-1' })
		expect(entry.input).toBeUndefined()
		expect(entry.attempts).toBe(0)
	})

	it('keeps every kind of input by identity', () => {
		const payload = { nested: [1, 2] }
		expect(new QueueEntry(payload, { id: 'a' }).input).toBe(payload)
		expect(new QueueEntry(null, { id: 'a' }).input).toBeNull()
		expect(new QueueEntry(0, { id: 'a' }).input).toBe(0)
	})

	it('keeps the supplied options and the signal identity', () => {
		const controller = new AbortController()
		const entry = new QueueEntry('task', {
			id: 'job-1',
			options: { id: 'trace', retries: 2, timeout: 500, signal: controller.signal },
		})
		expect(entry.options).toEqual({
			id: 'trace',
			retries: 2,
			timeout: 500,
			signal: controller.signal,
		})
		expect(entry.options?.signal).toBe(controller.signal)
	})

	it('accepts an empty options record', () => {
		const entry = new QueueEntry('task', { id: 'job-1', options: {} })
		expect(entry.options).toEqual({})
	})

	it('starts from the supplied attempts', () => {
		const entry = new QueueEntry('task', { id: 'job-1', attempts: 2 })
		expect(entry.attempts).toBe(2)
	})

	it('accepts a null-prototype metadata record', () => {
		const metadata: QueueEntryInput = { id: 'job-1', attempts: 1 }
		Object.setPrototypeOf(metadata, null)
		expect(Object.getPrototypeOf(metadata)).toBeNull()
		const entry = new QueueEntry('task', metadata)
		expect(entry.id).toBe('job-1')
		expect(entry.attempts).toBe(1)
	})

	it('treats an own undefined options as an omitted options', () => {
		const metadata: QueueEntryInput = Object.defineProperties(
			{ id: 'a' },
			{ options: { value: undefined, enumerable: true } },
		)
		expect(Object.keys(metadata)).toEqual(['id', 'options'])
		const entry = new QueueEntry('task', metadata)
		const omitted = new QueueEntry('task', { id: 'a' })
		expect(entry.options).toBeUndefined()
		expect(entry.options).toStrictEqual(omitted.options)
		expect(entry.attempts).toBe(omitted.attempts)
		expect(Object.keys(entry)).toStrictEqual(Object.keys(omitted))
	})

	it('treats an own undefined attempts as an omitted attempts', () => {
		const metadata: QueueEntryInput = Object.defineProperties(
			{ id: 'a' },
			{ attempts: { value: undefined, enumerable: true } },
		)
		expect(Object.keys(metadata)).toEqual(['id', 'attempts'])
		const entry = new QueueEntry('task', metadata)
		const omitted = new QueueEntry('task', { id: 'a' })
		expect(entry.attempts).toBe(0)
		expect(entry.attempts).toBe(omitted.attempts)
		expect(entry.complete()).toBe(omitted.complete())
		expect(Object.keys(entry)).toStrictEqual(Object.keys(omitted))
	})

	it('treats an own undefined options and attempts together as omitted', () => {
		const metadata: QueueEntryInput = Object.defineProperties(
			{ id: 'a' },
			{
				options: { value: undefined, enumerable: true },
				attempts: { value: undefined, enumerable: true },
			},
		)
		const entry = new QueueEntry('task', metadata)
		expect(entry.id).toBe('a')
		expect(entry.options).toBeUndefined()
		expect(entry.attempts).toBe(0)
	})
})

describe('QueueEntry — the first argument is never inspected', () => {
	it('accepts and stores by identity an input whose every trap throws', () => {
		const input = new Proxy(
			{},
			{
				get() {
					throw new Error('the input must never be read')
				},
				has() {
					throw new Error('the input must never be probed')
				},
				ownKeys() {
					throw new Error('the input must never be enumerated')
				},
				getOwnPropertyDescriptor() {
					throw new Error('the input must never be described')
				},
				getPrototypeOf() {
					throw new Error('the input must never be classified')
				},
			},
		)
		const entry = new QueueEntry(input, { id: 'job-1' })
		expect(entry.input).toBe(input)
	})

	it('leaves an input getter unread', () => {
		const reads: string[] = []
		const input = Object.defineProperty({}, 'value', {
			enumerable: true,
			get() {
				reads.push('value')
				return 1
			},
		})
		const entry = new QueueEntry(input, { id: 'job-1' })
		expect(entry.input).toBe(input)
		expect(reads).toEqual([])
	})

	it('refuses a stray input key on the metadata as an undeclared key', () => {
		const error = captureError(() =>
			Reflect.construct(QueueEntry, ['task', { id: 'job-1', input: 'task' }]),
		)
		expect(isQueueError(error)).toBe(true)
		expect(error).toEqual(expect.objectContaining({ code: 'invalid', context: { value: 'input' } }))
	})

	it('refuses a stray input key without reading it', () => {
		const reads: string[] = []
		const metadata = Object.defineProperty({ id: 'job-1' }, 'input', {
			enumerable: true,
			get() {
				reads.push('input')
				return 'task'
			},
		})
		const error = captureError(() => Reflect.construct(QueueEntry, ['task', metadata]))
		expect(error).toEqual(expect.objectContaining({ code: 'invalid', context: { value: 'input' } }))
		expect(reads).toEqual([])
	})
})

describe('QueueEntry — single-read metadata', () => {
	it('reads each of id, attempts, and options at most once', () => {
		const reads: string[] = []
		const metadata = Object.defineProperties(
			{},
			{
				id: {
					enumerable: true,
					get() {
						reads.push('id')
						return 'job-1'
					},
				},
				attempts: {
					enumerable: true,
					get() {
						reads.push('attempts')
						return 3
					},
				},
				options: {
					enumerable: true,
					get() {
						reads.push('options')
						return { retries: 1 }
					},
				},
			},
		)
		const entry: unknown = Reflect.construct(QueueEntry, ['task', metadata])
		expect(Reflect.get(Object(entry), 'id')).toBe('job-1')
		expect(Reflect.get(Object(entry), 'attempts')).toBe(3)
		expect(Reflect.get(Object(entry), 'options')).toEqual({ retries: 1 })
		expect(reads.filter((key) => key === 'id')).toHaveLength(1)
		expect(reads.filter((key) => key === 'attempts')).toHaveLength(1)
		expect(reads.filter((key) => key === 'options')).toHaveLength(1)
	})
})

describe('QueueEntry — complete and settle', () => {
	it('counts each completed attempt from the starting attempts', () => {
		const entry = new QueueEntry('task', { id: 'job-1', attempts: 2 })
		expect(entry.complete()).toBe(3)
		expect(entry.complete()).toBe(4)
		expect(entry.attempts).toBe(4)
	})

	it('settles once and stays settled', () => {
		const entry = new QueueEntry('task', { id: 'job-1' })
		expect(entry.settled).toBe(false)
		entry.settle()
		entry.settle()
		expect(entry.settled).toBe(true)
	})

	it('keeps counting attempts after settling', () => {
		const entry = new QueueEntry('task', { id: 'job-1' })
		entry.settle()
		expect(entry.complete()).toBe(1)
		expect(entry.settled).toBe(true)
	})
})

describe('QueueEntry — attempts bounds', () => {
	it.for([0, 1, Number.MAX_SAFE_INTEGER])('accepts an attempts of %s', (attempts) => {
		expect(new QueueEntry('task', { id: 'job-1', attempts }).attempts).toBe(attempts)
	})

	it('accepts a negative zero attempts', () => {
		expect(new QueueEntry('task', { id: 'job-1', attempts: -0 }).attempts).toBe(-0)
	})

	it.for([
		{ label: 'negative', value: -1 },
		{ label: 'fractional', value: 1.5 },
		{ label: 'NaN', value: Number.NaN },
		{ label: 'infinite', value: Infinity },
		{ label: 'above the safe range', value: Number.MAX_SAFE_INTEGER + 1 },
		{ label: 'a string', value: '1' },
		{ label: 'null', value: null },
	])('refuses a $label attempts with the option and value', ({ value }) => {
		const error = captureError(() =>
			Reflect.construct(QueueEntry, ['task', { id: 'job-1', attempts: value }]),
		)
		expect(isQueueError(error)).toBe(true)
		expect(error).toEqual(
			expect.objectContaining({ code: 'invalid', context: { option: 'attempts', value } }),
		)
	})
})

describe('QueueEntry — id refusals', () => {
	it('refuses a missing id as an invalid option with an undefined value', () => {
		const error = captureError(() => Reflect.construct(QueueEntry, ['task', {}]))
		expect(isQueueError(error)).toBe(true)
		expect(error).toEqual(
			expect.objectContaining({ code: 'invalid', context: { option: 'id', value: undefined } }),
		)
		expect(Object.keys(Reflect.get(Object(error), 'context'))).toEqual(['option', 'value'])
	})

	it('refuses an own undefined id as a missing id', () => {
		const error = captureError(() => Reflect.construct(QueueEntry, ['task', { id: undefined }]))
		expect(error).toEqual(
			expect.objectContaining({ code: 'invalid', context: { option: 'id', value: undefined } }),
		)
	})

	it('refuses an undefined metadata root as a missing id', () => {
		const error = captureError(() => Reflect.construct(QueueEntry, ['task', undefined]))
		expect(isQueueError(error)).toBe(true)
		expect(error).toEqual(
			expect.objectContaining({ code: 'invalid', context: { option: 'id', value: undefined } }),
		)
	})

	it.for([
		{ label: 'a number', value: 42 },
		{ label: 'null', value: null },
		{ label: 'an object', value: {} },
	])('refuses $label as the id with the option and value', ({ value }) => {
		const error = captureError(() => Reflect.construct(QueueEntry, ['task', { id: value }]))
		expect(error).toEqual(
			expect.objectContaining({ code: 'invalid', context: { option: 'id', value } }),
		)
	})
})

describe('QueueEntry — root and options record refusals', () => {
	it.for([
		{ label: 'null', value: null },
		{ label: 'a string', value: 'job-1' },
		{ label: 'a number', value: 7 },
		{ label: 'an array', value: [] },
		{ label: 'a function', value: () => 'job-1' },
		{
			label: 'a class instance',
			value: new (class Metadata {
				readonly kind = 'metadata'
			})(),
		},
		{ label: 'a Map', value: new Map([['id', 'job-1']]) },
		{ label: 'a Date', value: new Date(0) },
	])('refuses $label as the metadata root with only the value', ({ value }) => {
		const error = captureError(() => Reflect.construct(QueueEntry, ['task', value]))
		expect(isQueueError(error)).toBe(true)
		expect(error).toEqual(expect.objectContaining({ code: 'invalid', context: { value } }))
		expect(Object.keys(Reflect.get(Object(error), 'context'))).toEqual(['value'])
	})

	it('refuses a class instance root even when it carries a valid id', () => {
		const value = new (class Metadata {
			readonly id = 'job-1'
		})()
		const error = captureError(() => Reflect.construct(QueueEntry, ['task', value]))
		expect(error).toEqual(expect.objectContaining({ code: 'invalid', context: { value } }))
	})

	it.for([
		{ label: 'null', value: null },
		{ label: 'a string', value: 'retry' },
		{ label: 'a number', value: 3 },
		{ label: 'an array', value: [] },
		{ label: 'a function', value: () => 0 },
		{ label: 'a Map', value: new Map() },
		{ label: 'a Date', value: new Date(0) },
	])('refuses $label as options with only the value', ({ value }) => {
		const error = captureError(() =>
			Reflect.construct(QueueEntry, ['task', { id: 'job-1', options: value }]),
		)
		expect(isQueueError(error)).toBe(true)
		expect(error).toEqual(expect.objectContaining({ code: 'invalid', context: { value } }))
		expect(Object.keys(Reflect.get(Object(error), 'context'))).toEqual(['value'])
	})
})

describe('QueueEntry — options member refusals', () => {
	it.for([
		{ option: 'id', value: 42 },
		{ option: 'retries', value: -1 },
		{ option: 'retries', value: 1.5 },
		{ option: 'timeout', value: 2_147_483_648 },
		{ option: 'timeout', value: Number.NaN },
		{ option: 'signal', value: {} },
	])('refuses an options $option of $value with the option and value', ({ option, value }) => {
		const error = captureError(() =>
			Reflect.construct(QueueEntry, ['task', { id: 'job-1', options: { [option]: value } }]),
		)
		expect(isQueueError(error)).toBe(true)
		expect(error).toEqual(expect.objectContaining({ code: 'invalid', context: { option, value } }))
	})

	it('accepts the timeout range bounds', () => {
		expect(new QueueEntry('task', { id: 'job-1', options: { timeout: 0 } }).options?.timeout).toBe(
			0,
		)
		expect(
			new QueueEntry('task', { id: 'job-1', options: { timeout: 2_147_483_647 } }).options?.timeout,
		).toBe(2_147_483_647)
	})

	it('refuses an undeclared options key with the key as the value', () => {
		const error = captureError(() =>
			Reflect.construct(QueueEntry, ['task', { id: 'job-1', options: { concurrency: 2 } }]),
		)
		expect(isQueueError(error)).toBe(true)
		expect(error).toEqual(
			expect.objectContaining({ code: 'invalid', context: { value: 'concurrency' } }),
		)
	})
})

describe('QueueEntry — root key refusals', () => {
	it('refuses an undeclared root key with the key as the value', () => {
		const error = captureError(() =>
			Reflect.construct(QueueEntry, ['task', { id: 'job-1', extra: 1 }]),
		)
		expect(isQueueError(error)).toBe(true)
		expect(error).toEqual(expect.objectContaining({ code: 'invalid', context: { value: 'extra' } }))
	})

	it('refuses an undeclared key before reading a declared one', () => {
		const error = captureError(() =>
			Reflect.construct(QueueEntry, ['task', { id: 'job-1', attempt: 1, attempts: -1 }]),
		)
		expect(error).toEqual(
			expect.objectContaining({ code: 'invalid', context: { value: 'attempt' } }),
		)
	})
})

describe('QueueEntry — throwing reads', () => {
	it('refuses a throwing id getter with the option and the cause', () => {
		const thrown = new Error('hostile id getter')
		const metadata = Object.defineProperty({}, 'id', {
			enumerable: true,
			get() {
				throw thrown
			},
		})
		const error = captureError(() => Reflect.construct(QueueEntry, ['task', metadata]))
		expect(error).toEqual(expect.objectContaining({ code: 'invalid', cause: thrown }))
		const context: unknown = Reflect.get(Object(error), 'context')
		expect(context).toStrictEqual({ option: 'id' })
		expect(Object.keys(Object(context))).toEqual(['option'])
	})

	it('refuses a throwing attempts getter with the option and the cause', () => {
		const thrown = new Error('hostile attempts getter')
		const metadata = Object.defineProperty({ id: 'job-1' }, 'attempts', {
			enumerable: true,
			get() {
				throw thrown
			},
		})
		const error = captureError(() => Reflect.construct(QueueEntry, ['task', metadata]))
		expect(error).toEqual(expect.objectContaining({ code: 'invalid', cause: thrown }))
		const context: unknown = Reflect.get(Object(error), 'context')
		expect(context).toStrictEqual({ option: 'attempts' })
		expect(Object.keys(Object(context))).toEqual(['option'])
	})

	it('refuses a throwing options getter with the key as the value and the cause', () => {
		const thrown = new Error('hostile options getter')
		const metadata = Object.defineProperty({ id: 'job-1' }, 'options', {
			enumerable: true,
			get() {
				throw thrown
			},
		})
		const error = captureError(() => Reflect.construct(QueueEntry, ['task', metadata]))
		expect(error).toEqual(expect.objectContaining({ code: 'invalid', cause: thrown }))
		const context: unknown = Reflect.get(Object(error), 'context')
		expect(context).toStrictEqual({ value: 'options' })
		expect(Object.keys(Object(context))).toEqual(['value'])
	})

	it('refuses a throwing options member getter with the option and the cause', () => {
		const thrown = new Error('hostile retries getter')
		const options = Object.defineProperty({}, 'retries', {
			enumerable: true,
			get() {
				throw thrown
			},
		})
		const error = captureError(() =>
			Reflect.construct(QueueEntry, ['task', { id: 'job-1', options }]),
		)
		expect(error).toEqual(expect.objectContaining({ code: 'invalid', cause: thrown }))
		const context: unknown = Reflect.get(Object(error), 'context')
		expect(context).toStrictEqual({ option: 'retries' })
		expect(Object.keys(Object(context))).toEqual(['option'])
	})

	it('refuses a container whose key enumeration throws with an empty context and the cause', () => {
		const thrown = new Error('hostile ownKeys')
		const metadata = new Proxy(
			{ id: 'job-1' },
			{
				ownKeys() {
					throw thrown
				},
			},
		)
		const error = captureError(() => Reflect.construct(QueueEntry, ['task', metadata]))
		expect(isQueueError(error)).toBe(true)
		expect(error).toEqual(expect.objectContaining({ code: 'invalid', cause: thrown }))
		const context: unknown = Reflect.get(Object(error), 'context')
		expect(context).toStrictEqual({})
		expect(Object.keys(Object(context))).toEqual([])
	})
})
