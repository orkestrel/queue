import { describe, expect, it } from 'vitest'
import { numberShape, objectShape, stringShape } from '@orkestrel/contract'
import { createInMemoryQueueStore, isQueueError, InMemoryQueueStore } from '@src/core'
import { createStoredEntry, createVolatileQueueEntry, QueueReadCounter } from '../../../setup.js'

// src/core/stores/InMemoryQueueStore.ts — the zero-plumbing DEFAULT queue store
// over a plain `Map` (the twin of DatabaseQueueStore, which wraps an `@orkestrel/database`
// table for a driver-pluggable durable backend). Exercised directly over the real class (no
// mocks): every `StoredEntry` comes from the shared `createStoredEntry` builder in
// `tests/setup.ts` and is a real, typed value carrying the genuine `{ id; input; attempts }`
// shape (`.claude/rules/tests.md` § Test contract) — there is no codec to fake.
// The cases cover the surface and its semantics: a `save` → `load` round-trip by value, `save` upserts by id
// (never a duplicate), `remove` drops one (an absent id is a silent no-op), `load` returns
// EVERY outstanding entry (the bulk-restore semantic — the whole table is the work to
// resume), and `clear` empties it. Each primitive resolves a `Promise` (the async wrapper
// over the synchronous Map op), so the memory store is interchangeable with the
// driver-backed one behind `QueueStoreInterface`. Production-grade sections add scale (200
// entries), upsert churn on one id, interleaved-id isolation, and immutable owned
// structured-input snapshots.

describe('InMemoryQueueStore (a plain-Map queue store)', () => {
	it('round-trips a saved entry through load() — by value', async () => {
		const store = new InMemoryQueueStore(stringShape())
		await store.save(createStoredEntry('job-1', 'https://example.com'))

		const outstanding = await store.load()
		expect(outstanding).toHaveLength(1)
		expect(outstanding[0]).toEqual({ id: 'job-1', input: 'https://example.com', attempts: 0 })
	})

	it('returns a fresh snapshot array on each load without aliasing the backing store', async () => {
		const store = new InMemoryQueueStore(stringShape())
		await store.save(createStoredEntry('a', 'a'))

		const first = await store.load()
		const second = await store.load()
		// A fresh array each call — mutating one read never leaks into the store or a later read.
		expect(first).not.toBe(second)
		expect(second).toHaveLength(1)
	})

	it('upserts by id — re-saving the same id overwrites, never duplicates', async () => {
		const store = new InMemoryQueueStore(stringShape())
		await store.save(createStoredEntry('job-1', 'first', 0))
		await store.save(createStoredEntry('job-1', 'first', 2))

		const outstanding = await store.load()
		expect(outstanding).toHaveLength(1)
		expect(outstanding[0]).toEqual({ id: 'job-1', input: 'first', attempts: 2 })
	})

	it('removes one outstanding entry by id, leaving the rest', async () => {
		const store = new InMemoryQueueStore(stringShape())
		await store.save(createStoredEntry('a', 'a'))
		await store.save(createStoredEntry('b', 'b'))

		await store.remove('a')

		const outstanding = await store.load()
		expect(outstanding.map((entry) => entry.id)).toEqual(['b'])
	})

	it('ignores removing an absent id without throwing', async () => {
		const store = new InMemoryQueueStore(stringShape())
		await store.save(createStoredEntry('a', 'a'))

		await expect(store.remove('missing')).resolves.toBeUndefined()
		expect(await store.load()).toHaveLength(1)
	})

	it('returns every outstanding entry on load for bulk restore', async () => {
		const store = new InMemoryQueueStore(stringShape())
		await store.save(createStoredEntry('j1', 'a'))
		await store.save(createStoredEntry('j2', 'b'))
		await store.save(createStoredEntry('j3', 'c'))

		const outstanding = await store.load()
		// The whole table is the work to resume — all three come back (insertion order).
		expect(outstanding.map((entry) => entry.id)).toEqual(['j1', 'j2', 'j3'])
		expect(outstanding.map((entry) => entry.input)).toEqual(['a', 'b', 'c'])
	})

	it('empties the store on clear', async () => {
		const store = new InMemoryQueueStore(stringShape())
		await store.save(createStoredEntry('a', 'a'))
		await store.save(createStoredEntry('b', 'b'))

		await store.clear()

		expect(await store.load()).toEqual([])
	})
})

// ── Scale: save / load / remove / clear over many entries ────────────────────
//
// PRODUCTION GAP: the per-feature cases use 2–3 entries. A queue under load holds many
// outstanding rows; save → load → remove → clear must all stay correct at scale, with
// load returning every row.

describe('InMemoryQueueStore — at scale', () => {
	it('round-trips 200 entries, removes a half, then clears', async () => {
		const store = new InMemoryQueueStore(numberShape())
		const total = 200
		for (const index of Array.from({ length: total }).keys()) {
			await store.save(createStoredEntry(`job-${String(index).padStart(4, '0')}`, index, index % 4))
		}

		const loaded = await store.load()
		expect(loaded).toHaveLength(total)
		expect(loaded[0]).toEqual({ id: 'job-0000', input: 0, attempts: 0 })
		expect(loaded[total - 1]).toEqual({ id: 'job-0199', input: 199, attempts: 3 })

		// Remove every even-indexed entry; the odd ones remain.
		for (const index of Array.from({ length: total / 2 }, (_, offset) => offset * 2)) {
			await store.remove(`job-${String(index).padStart(4, '0')}`)
		}
		const remaining = await store.load()
		expect(remaining).toHaveLength(total / 2)
		expect(remaining.every((entry) => entry.input % 2 === 1)).toBe(true)

		await store.clear()
		expect(await store.load()).toEqual([])
	})
})

// ── Upsert churn on a single id + interleaved-id isolation ───────────────────
//
// PRODUCTION GAP: as an entry's attempt count climbs, the queue re-saves the SAME id many
// times. Hammering one id with repeated upserts must never accumulate duplicates — the
// store holds exactly one row, carrying the latest value — and interleaved upserts across
// several ids must not cross-contaminate.

describe('InMemoryQueueStore — upsert churn on one id', () => {
	it('keeps exactly one row after 100 re-saves of the same id (the last value wins)', async () => {
		const store = new InMemoryQueueStore(stringShape())
		for (const attempt of Array.from({ length: 100 }).keys()) {
			await store.save(createStoredEntry('climbing', `payload-${attempt}`, attempt))
		}
		const loaded = await store.load()
		expect(loaded).toHaveLength(1)
		expect(loaded[0]).toEqual({ id: 'climbing', input: 'payload-99', attempts: 99 })
	})

	it('interleaves upserts across several ids without cross-contaminating rows', async () => {
		const store = new InMemoryQueueStore(numberShape())
		for (const round of Array.from({ length: 10 }).keys()) {
			await store.save(createStoredEntry('a', round, round))
			await store.save(createStoredEntry('b', round * 10, round))
			await store.save(createStoredEntry('c', round * 100, round))
		}
		const loaded = await store.load()
		expect(loaded).toHaveLength(3)
		expect(loaded).toEqual([
			{ id: 'a', input: 9, attempts: 9 },
			{ id: 'b', input: 90, attempts: 9 },
			{ id: 'c', input: 900, attempts: 9 },
		])
	})
})

// ── Structured-object inputs round-trip by value ─────────────────────────────
//
// A real `input` payload is often a structured object, not a scalar. The memory store
// validates the supplied shape and clones the input into owned JSON, so
// nested fields survive while caller identity does not leak into the backing map.

describe('InMemoryQueueStore — structured-object inputs', () => {
	it('round-trips a nested-object input as an immutable owned snapshot', async () => {
		const store = new InMemoryQueueStore(
			objectShape({
				url: stringShape(),
				headers: objectShape({ accept: stringShape(), retries: numberShape() }),
			}),
		)
		const input = { url: 'https://example.com', headers: { accept: 'json', retries: 3 } }
		await store.save(createStoredEntry('job-nested', input, 1))

		const [entry] = await store.load()
		expect(entry?.input).toEqual(input)
		// The returned graph is frozen and does not share caller identity.
		expect(entry?.input).not.toBe(input)
		expect(Object.isFrozen(entry?.input)).toBe(true)
		expect(Object.isFrozen(entry?.input.headers)).toBe(true)
		// Typed access compiles (the class is generic over the input, not `unknown`).
		expect(entry?.input.headers.accept).toBe('json')
	})
})

describe('InMemoryQueueStore contract and ownership', () => {
	it('owns snapshots across caller and load-result mutation attempts', async () => {
		const store = createInMemoryQueueStore(
			objectShape({ label: stringShape(), nested: objectShape({ value: stringShape() }) }),
		)
		const input = { label: 'original', nested: { value: 'kept' } }
		await store.save({ id: 'job', input, attempts: 0 })
		input.label = 'changed'
		input.nested.value = 'changed'
		const first = await store.load()
		const second = await store.load()
		expect(first[0]?.input).toEqual({ label: 'original', nested: { value: 'kept' } })
		expect(first[0]?.input).not.toBe(input)
		expect(first[0]?.input).not.toBe(second[0]?.input)
		expect(Object.isFrozen(first[0]?.input.nested)).toBe(true)
	})

	it('enforces the supplied shape at the runtime save boundary', async () => {
		const store = createInMemoryQueueStore(stringShape())
		const saving = Reflect.apply(store.save, store, [{ id: 'invalid', input: 42, attempts: 0 }])
		await expect(saving).rejects.toSatisfy(
			(error: unknown) => isQueueError(error) && error.code === 'store',
		)
		expect(await store.load()).toEqual([])
	})

	it('captures a stateful id accessor once and keys the owned snapshot by that value', async () => {
		const store = createInMemoryQueueStore(stringShape())
		const reads = new QueueReadCounter()
		const entry = createVolatileQueueEntry(reads)
		await expect(Reflect.apply(store.save, store, [entry])).resolves.toBeUndefined()
		expect(reads.count).toBe(1)
		expect(await store.load()).toEqual([{ id: 'first', input: 'payload', attempts: 0 }])
		await store.remove('first')
		expect(await store.load()).toEqual([])
	})

	it('contains a hostile entry accessor as a coded save failure', async () => {
		const store = createInMemoryQueueStore(stringShape())
		const entry = Object.defineProperty({ id: 'hostile', input: 'payload', attempts: 0 }, 'input', {
			get() {
				throw new Error('hostile input getter')
			},
		})
		await expect(Reflect.apply(store.save, store, [entry])).rejects.toSatisfy(
			(error: unknown) =>
				isQueueError(error) && error.code === 'store' && error.context?.operation === 'save',
		)
		expect(await store.load()).toEqual([])
	})
})
