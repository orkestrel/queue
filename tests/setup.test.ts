// The base setup module (`tests/setup.ts`) owns this workspace's queue-shaped test
// infrastructure: the scripted `QueueStoreInterface` boundary stub, the `StoredEntry`
// builder, the driver-backed store builder, volatile option/entry fixtures, and the emitter
// event-name table. Every suite imports them from there rather than declaring its own copy,
// so this proof keeps every export verified.
import { describe, expect, it } from 'vitest'
import { stringShape } from '@orkestrel/contract'
import { createRecorder } from '@orkestrel/test'
import {
	createCallableQueueContext,
	createDriverQueueStore,
	createObservedQueueEntryOptions,
	createObservedQueueOptions,
	createStoredEntry,
	createStubStore,
	createVolatileQueueEntry,
	QUEUE_EVENTS,
	QueueActivity,
	QueueContextFixture,
	QueueReadCounter,
} from './setup.js'

describe('createStubStore', () => {
	it('resolves an empty load and a no-op remove with no primitive supplied', async () => {
		const { store, removes } = createStubStore<string>()

		await expect(store.remove('absent')).resolves.toBeUndefined()
		expect(await store.load()).toEqual([])
		expect(removes).toEqual(['absent'])
	})

	it('records a save before the supplied primitive rejects', async () => {
		const { store, saves } = createStubStore<string>({
			save: () => Promise.reject(new Error('store offline')),
		})

		await expect(store.save(createStoredEntry('job-1', 'task'))).rejects.toThrow('store offline')
		expect(saves).toEqual([{ id: 'job-1', input: 'task', attempts: 0 }])
	})

	it('delegates load and clear to the supplied primitives', async () => {
		const cleared: string[] = []
		const { store } = createStubStore<string>({
			load: () => Promise.resolve([createStoredEntry('job-1', 'task', 2)]),
			clear: () => {
				cleared.push('clear')
				return Promise.resolve()
			},
		})

		expect(await store.load()).toEqual([{ id: 'job-1', input: 'task', attempts: 2 }])
		await store.clear()
		expect(cleared).toEqual(['clear'])
	})
})

describe('createStoredEntry', () => {
	it('defaults attempts to 0 and carries the supplied id and input', () => {
		expect(createStoredEntry('job-1', 'task')).toEqual({
			id: 'job-1',
			input: 'task',
			attempts: 0,
		})
	})

	it('keeps a supplied attempt count', () => {
		expect(createStoredEntry('job-1', 'task', 3).attempts).toBe(3)
	})
})

describe('createDriverQueueStore', () => {
	it('round-trips an entry through the driver-backed store', async () => {
		const store = createDriverQueueStore(stringShape())
		await store.save({ id: 'job-1', input: 'task', attempts: 0 })

		const outstanding = await store.load()
		expect(outstanding).toEqual([{ id: 'job-1', input: 'task', attempts: 0 }])
		// The loaded `input` is typed as `string`: a string method compiles with no assertion.
		expect(outstanding[0]?.input.toUpperCase()).toBe('TASK')
	})
})

describe('QUEUE_EVENTS', () => {
	it('lists every QueueEventMap name the emitter suites record', () => {
		expect([...QUEUE_EVENTS]).toEqual([
			'enqueue',
			'start',
			'retry',
			'success',
			'failure',
			'abort',
			'drain',
		])
	})
})

describe('QueueContextFixture and createCallableQueueContext', () => {
	it('constructs a class context fixture carrying the job id', () => {
		const fixture = new QueueContextFixture()

		expect(fixture).toBeInstanceOf(QueueContextFixture)
		expect(fixture.id).toBe('job')
	})

	it('creates a callable context carrying the job id', () => {
		const callable = createCallableQueueContext()

		expect(typeof callable).toBe('function')
		expect(callable()).toBeUndefined()
		expect(callable.id).toBe('job')
	})
})

describe('QueueActivity and QueueReadCounter', () => {
	it('tracks peak simultaneous entries across enter and leave calls', () => {
		const activity = new QueueActivity()
		expect(activity.peak).toBe(0)

		activity.enter()
		activity.enter()
		activity.leave()
		activity.enter()
		activity.leave()
		activity.leave()

		expect(activity.peak).toBe(2)
	})

	it('increments monotonically on each read', () => {
		const counter = new QueueReadCounter()
		expect(counter.count).toBe(0)
		expect(counter.read()).toBe(1)
		expect(counter.read()).toBe(2)
		expect(counter.count).toBe(2)
	})
})

describe('observed queue options and volatile entry fixtures', () => {
	it('records reads for every QueueOptions getter', () => {
		const reads = createRecorder<[string]>()
		const errors = createRecorder<readonly [unknown, string]>()
		const options = createObservedQueueOptions(3, 2, 50, reads, errors)

		expect(options.handler(4, { id: 'j', attempt: 1, signal: new AbortController().signal })).toBe(
			4,
		)
		expect(options.concurrency).toBe(3)
		expect(options.retries).toBe(2)
		expect(options.timeout).toBe(50)
		expect(options.on).toEqual({})
		expect(options.error).toBe(errors.handler)
		expect(reads.calls).toEqual([['concurrency'], ['retries'], ['timeout'], ['on'], ['error']])
	})

	it('changes volatile entry id after the initial read', () => {
		const counter = new QueueReadCounter()
		const entry = createVolatileQueueEntry(counter)

		expect(entry.id).toBe('first')
		expect(entry.id).toBe('second')
		expect(entry.input).toBe('payload')
		expect(entry.attempts).toBe(0)
	})

	it('records reads for every QueueEntryOptions getter', () => {
		const reads = createRecorder<[string]>()
		const controller = new AbortController()
		const options = createObservedQueueEntryOptions(reads, controller.signal)

		expect(options.id).toBe('snapshotted')
		expect(options.retries).toBe(0)
		expect(options.timeout).toBe(0)
		expect(options.signal).toBe(controller.signal)
		expect(reads.calls).toEqual([['id'], ['retries'], ['timeout'], ['signal']])
	})
})
