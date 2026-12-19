import type { Matrix, MatrixCase, StateScenario, StateTransition, TLACase } from '@orkestrel/test'
import type { QueueInterface, QueueStoreInterface } from '@src/core'
import { readFileSync } from 'node:fs'
import { stringShape } from '@orkestrel/contract'
import {
	createRecorder,
	filterMatrixDistinct,
	parseMatrix,
	resolveMatrix,
	resolveRoot,
	waitForDelay,
} from '@orkestrel/test'
import { readMatrix } from '@orkestrel/test/server'
import { createInMemoryQueueStore, createQueue, isQueueError, Queue } from '@src/core'

const WORKSPACE_ROOT = resolveRoot(import.meta)
const MATRIX_DIRECTORY = new URL('tests/fixtures/matrices/', WORKSPACE_ROOT)
const MATRIX_FILE = new URL('tests/fixtures/matrices/queue.md', WORKSPACE_ROOT)

/** Lists all lifecycle states modeled for `Queue`. */
export const QUEUE_STATES: readonly string[] = Object.freeze([
	'running',
	'paused',
	'stopped',
	'stoppedPaused',
	'aborted',
	'destroyed',
])

/** Lists all lifecycle operations modeled for `Queue`. */
export const QUEUE_OPERATIONS: readonly string[] = Object.freeze([
	'enqueue',
	'restore',
	'start',
	'stop',
	'pause',
	'resume',
	'clear',
	'abort',
	'destroy',
])

/** Lists all operation outcomes modeled for `Queue`. */
export const QUEUE_OUTCOMES: readonly string[] = Object.freeze([
	'resolved',
	'queued',
	'noOp',
	'rejectedStopped',
	'rejectedAborted',
	'rejectedDestroyed',
])

/** Maps prose concepts in `queue.md` to the condition columns that ground them. */
export const QUEUE_SPOKEN_RULES: ReadonlyArray<
	readonly [pattern: RegExp, fields: readonly string[]]
> = Object.freeze([
	[
		/\bwhile running\b|\bwhile paused\b|\bwhile stopped\b|\bwhile stoppedPaused\b|\bwhile aborted\b|\bafter destroy\b/iu,
		['from'],
	],
	[
		/\benqueue\b|\brestore\b|\bpause\b|\bresume\b|\bclear\b|\bcalling stop\b|\brepeated stop\b|\brepeated abort\b|\brepeated destroy\b/iu,
		['event'],
	],
])

/** Names a modeled `Queue` lifecycle state. */
export type QueueLifecycleState =
	| 'running'
	| 'paused'
	| 'stopped'
	| 'stoppedPaused'
	| 'aborted'
	| 'destroyed'

/** Names a modeled `Queue` lifecycle operation. */
export type QueueLifecycleEvent =
	| 'enqueue'
	| 'restore'
	| 'start'
	| 'stop'
	| 'pause'
	| 'resume'
	| 'clear'
	| 'abort'
	| 'destroy'

/** Names a modeled `Queue` operation outcome. */
export type QueueLifecycleOutcome =
	| 'resolved'
	| 'queued'
	| 'noOp'
	| 'rejectedStopped'
	| 'rejectedAborted'
	| 'rejectedDestroyed'

interface QueueSeededFixture {
	readonly queue: QueueInterface<string, string>
	readonly store: QueueStoreInterface<string>
	readonly runs: ReturnType<typeof createRecorder<[string]>>
	readonly loads: ReturnType<typeof createRecorder<[]>>
}

function createObservedStore(
	inner: QueueStoreInterface<string>,
	loads: ReturnType<typeof createRecorder<[]>>,
): QueueStoreInterface<string> {
	return {
		save: (entry) => inner.save(entry),
		remove: (id) => inner.remove(id),
		load: () => {
			loads.handler()
			return inner.load()
		},
		clear: () => inner.clear(),
	}
}

function createQueueMatrixOptions(
	store: QueueStoreInterface<string>,
	runs: ReturnType<typeof createRecorder<[string]>>,
): {
	readonly store: QueueStoreInterface<string>
	readonly handler: (input: string) => string
} {
	return {
		store,
		handler: (input: string) => {
			runs.handler(input)
			return input
		},
	}
}

function createQueueMatrixFixture(useFactory: boolean): QueueSeededFixture {
	const inner = createInMemoryQueueStore(stringShape())
	const loads = createRecorder<[]>()
	const store = createObservedStore(inner, loads)
	const runs = createRecorder<[string]>()
	const options = createQueueMatrixOptions(store, runs)
	const queue = useFactory ? createQueue(options) : new Queue(options)
	return { queue, store, runs, loads }
}

async function measureEnqueueOutcome(promise: Promise<string>): Promise<QueueLifecycleOutcome> {
	const settled = await Promise.race([
		promise.then(
			() => 'resolved' as const,
			(error: unknown) => {
				if (isQueueError(error)) {
					if (error.code === 'stopped') return 'rejectedStopped' as const
					if (error.code === 'aborted') return 'rejectedAborted' as const
					if (error.code === 'destroyed') return 'rejectedDestroyed' as const
				}
				return 'rejectedAborted' as const
			},
		),
		waitForDelay(5).then(() => 'pending' as const),
	])
	if (settled === 'pending') {
		void promise.catch(() => {})
		return 'queued'
	}
	return settled
}

async function measureVoidOutcome(promise: Promise<void>): Promise<QueueLifecycleOutcome> {
	try {
		await promise
		return 'resolved'
	} catch (error: unknown) {
		if (isQueueError(error) && error.code === 'destroyed') return 'rejectedDestroyed'
		if (isQueueError(error) && error.code === 'aborted') return 'rejectedAborted'
		return 'rejectedStopped'
	}
}

async function readObservedState(
	queue: QueueInterface<string, string>,
): Promise<QueueLifecycleState> {
	if (!queue.stopped) return queue.paused ? 'paused' : 'running'
	try {
		await queue.enqueue('state-probe')
		throw new Error('Stopped queue unexpectedly accepted state probe')
	} catch (error: unknown) {
		if (!isQueueError(error)) throw error
		if (error.code === 'destroyed') return 'destroyed'
		if (error.code === 'aborted') return 'aborted'
		if (error.code === 'stopped') return queue.paused ? 'stoppedPaused' : 'stopped'
		throw new Error(`Unexpected QueueError code during state probe: ${error.code}`, {
			cause: error,
		})
	}
}

/** Holds the live `Queue` instance and observed outcome for one statechart scenario run. */
export class QueueScenarioContext {
	readonly #fixture: QueueSeededFixture
	#from: QueueLifecycleState = 'running'
	#event: QueueLifecycleEvent = 'start'
	#outcome: QueueLifecycleOutcome = 'resolved'

	constructor(useFactory = false) {
		this.#fixture = createQueueMatrixFixture(useFactory)
	}

	/** Reads the recorded operation outcome from the last `act` step. */
	get outcome(): QueueLifecycleOutcome {
		return this.#outcome
	}

	/** Reads the underlying `QueueInterface` under test. */
	get queue(): QueueInterface<string, string> {
		return this.#fixture.queue
	}

	/** Arranges the `Queue` into the requested `from` lifecycle state. */
	async arrange(from: QueueLifecycleState): Promise<void> {
		this.#from = from
		if (from === 'running') return
		if (from === 'paused') {
			this.#fixture.queue.pause()
			return
		}
		if (from === 'stopped') {
			await this.#fixture.queue.stop()
			return
		}
		if (from === 'stoppedPaused') {
			this.#fixture.queue.pause()
			await this.#fixture.queue.stop()
			return
		}
		if (from === 'aborted') {
			await this.#fixture.queue.abort()
			return
		}
		await this.#fixture.queue.destroy()
	}

	/** Executes one lifecycle event against the arranged `Queue`. */
	async act(event: QueueLifecycleEvent): Promise<void> {
		this.#event = event
		if (event === 'enqueue') {
			this.#outcome = await measureEnqueueOutcome(this.#fixture.queue.enqueue('item'))
			return
		}
		if (event === 'restore') {
			await this.#fixture.store.save({ id: 'seeded-1', input: 'seed', attempts: 0 })
			const loadsBefore = this.#fixture.loads.count
			await this.#fixture.queue.restore()
			if (this.#fixture.loads.count === loadsBefore) {
				this.#outcome = 'noOp'
				return
			}
			this.#outcome = this.#fixture.queue.paused ? 'queued' : 'resolved'
			return
		}
		if (event === 'start') {
			const stoppedBefore = this.#fixture.queue.stopped
			this.#fixture.queue.start()
			this.#outcome = stoppedBefore && !this.#fixture.queue.stopped ? 'resolved' : 'noOp'
			return
		}
		if (event === 'pause') {
			const pausedBefore = this.#fixture.queue.paused
			this.#fixture.queue.pause()
			this.#outcome = !pausedBefore && this.#fixture.queue.paused ? 'resolved' : 'noOp'
			return
		}
		if (event === 'resume') {
			const pausedBefore = this.#fixture.queue.paused
			this.#fixture.queue.resume()
			this.#outcome = pausedBefore && !this.#fixture.queue.paused ? 'resolved' : 'noOp'
			return
		}
		if (event === 'stop') {
			this.#outcome = await measureVoidOutcome(this.#fixture.queue.stop())
			return
		}
		if (event === 'clear') {
			this.#outcome = await measureVoidOutcome(this.#fixture.queue.clear())
			return
		}
		if (event === 'abort') {
			this.#outcome = await measureVoidOutcome(this.#fixture.queue.abort())
			return
		}
		this.#outcome = await measureVoidOutcome(this.#fixture.queue.destroy())
	}

	/** Asserts that the queue reached `to` and matched the matrix outcome, then cleans up. */
	async assert(to: QueueLifecycleState, matrix: Matrix): Promise<void> {
		try {
			const expected = resolveMatrix(matrix, { from: this.#from, event: this.#event }, 'today')
			if (expected.to !== to || expected.outcome !== this.#outcome) {
				throw new Error(
					`Matrix mismatch for (${this.#from}, ${this.#event}): expected ${JSON.stringify(expected)}, got to=${to}, outcome=${this.#outcome}`,
				)
			}
			const observed = await readObservedState(this.#fixture.queue)
			if (observed !== to) {
				throw new Error(
					`State mismatch for (${this.#from}, ${this.#event}): expected ${to}, observed ${observed}`,
				)
			}
		} finally {
			await this.#fixture.queue.destroy()
		}
	}
}

/** Reads and parses the tracked `queue` Markdown decision matrix fixture. */
export function readQueueMatrix(): Matrix {
	return readMatrix(MATRIX_DIRECTORY, 'queue')
}

function narrowQueueState(value: string): QueueLifecycleState {
	if (
		value === 'running' ||
		value === 'paused' ||
		value === 'stopped' ||
		value === 'stoppedPaused' ||
		value === 'aborted' ||
		value === 'destroyed'
	) {
		return value
	}
	throw new Error(`Invalid queue state: ${value}`)
}

function narrowQueueEvent(value: string): QueueLifecycleEvent {
	if (
		value === 'enqueue' ||
		value === 'restore' ||
		value === 'start' ||
		value === 'stop' ||
		value === 'pause' ||
		value === 'resume' ||
		value === 'clear' ||
		value === 'abort' ||
		value === 'destroy'
	) {
		return value
	}
	throw new Error(`Invalid queue event: ${value}`)
}

/** Builds typed `StateTransition` records for all 54 `(from × event)` cells. */
export function buildQueueTransitions(): ReadonlyArray<
	StateTransition<QueueLifecycleState, QueueLifecycleEvent>
> {
	const matrix = readQueueMatrix()
	return QUEUE_STATES.flatMap((fromValue) =>
		QUEUE_OPERATIONS.map((eventValue) => {
			const from = narrowQueueState(fromValue)
			const event = narrowQueueEvent(eventValue)
			const resolved = resolveMatrix(matrix, { from, event }, 'today')
			return {
				name: `${from} --(${event})--> ${String(resolved.to)}`,
				from,
				event,
				to: narrowQueueState(String(resolved.to)),
			}
		}),
	)
}

/** Builds executable `StateScenario` records covering all 54 `Queue` transitions. */
export function buildQueueScenarios(): ReadonlyArray<
	StateScenario<QueueLifecycleState, QueueLifecycleEvent, QueueScenarioContext>
> {
	const matrix = readQueueMatrix()
	return buildQueueTransitions().map((transition) => ({
		transition,
		async arrange(context, state) {
			await context.arrange(state)
		},
		async act(context, event) {
			await context.act(event)
		},
		async assert(context, state) {
			await context.assert(state, matrix)
		},
	}))
}

/** Creates a fresh `QueueScenarioContext` alternating between `new Queue(...)` and `createQueue(...)`. */
export function createQueueScenarioContext(index = 0): QueueScenarioContext {
	return new QueueScenarioContext(index % 2 === 1)
}

/** Executes all 54 `(from × event)` transitions against real `Queue` instances and returns distinct `MatrixCase` rows. */
export async function collectQueueCases(): Promise<readonly MatrixCase[]> {
	const matrix = readQueueMatrix()
	const transitions = buildQueueTransitions()
	const cases: MatrixCase[] = []
	for (const [index, transition] of transitions.entries()) {
		const context = createQueueScenarioContext(index)
		await context.arrange(transition.from)
		await context.act(transition.event)
		await context.assert(transition.to, matrix)
		cases.push({
			label: transition.name,
			subject: { from: transition.from, event: transition.event },
			observed: { to: transition.to, outcome: context.outcome },
		})
	}
	return filterMatrixDistinct(cases)
}

/** Appends a raw Markdown rule line to the `queue` matrix text (optionally dropping row ids) and re-parses it. */
export function appendRawQueueMatrixRow(rawLine: string, dropIds: readonly string[] = []): Matrix {
	const lines = readFileSync(MATRIX_FILE, 'utf8')
		.trimEnd()
		.split(/\r?\n/u)
		.filter((line) => !dropIds.some((id) => line.startsWith(`| ${id} `)))
	return parseMatrix('queue', `${lines.join('\n')}\n${rawLine}\n`)
}

/** Lists the bounded TLA-ts concurrency specifications and their planted negative controls. */
export const TLA_CASES: readonly TLACase[] = Object.freeze([
	Object.freeze({
		name: 'queueAdmissionCleanup',
		subjects: Object.freeze(['src/core/Queue.ts']),
		deadlock: false,
		invariants: Object.freeze([
			'singleFlightCleanup',
			'noReleaseWhileStored',
			'noReuseWhileStored',
		]),
		states: 20,
		controls: Object.freeze([
			Object.freeze({
				target: 'singleFlightCleanup',
				from: "if (state.cleanup === 'active') return",
				to: '',
			}),
			Object.freeze({
				target: 'noReleaseWhileStored',
				from: "if (state.removePhase !== 'done') return",
				to: '',
			}),
			Object.freeze({
				target: 'noReuseWhileStored',
				from: "if (state.live === 'yes') return",
				to: '',
			}),
		]),
	}),
	Object.freeze({
		name: 'queueRestoreClear',
		subjects: Object.freeze(['src/core/Queue.ts']),
		deadlock: false,
		invariants: Object.freeze([
			'noStaleRestoreAfterClear',
			'noStaleRestoreAfterStop',
			'noReviveTerminal',
		]),
		states: 1024,
		controls: Object.freeze([
			Object.freeze({
				target: 'noStaleRestoreAfterClear',
				from: 'state.epoch = state.epoch === 0 ? 1 : 2',
				to: '',
			}),
			Object.freeze({
				target: 'noStaleRestoreAfterStop',
				from: "state.lifecycle = 'stopped'\n\tstate.generation = state.generation === 0 ? 1 : 2",
				to: "state.lifecycle = 'stopped'",
			}),
			Object.freeze({
				target: 'noReviveTerminal',
				from: "if (state.lifecycle === 'aborted' || state.lifecycle === 'destroyed') return\n\tstate.revivedTerminal = state.terminal",
				to: 'state.revivedTerminal = state.terminal',
			}),
		]),
	}),
	Object.freeze({
		name: 'queueRetryAbort',
		subjects: Object.freeze(['src/core/Queue.ts']),
		deadlock: false,
		invariants: Object.freeze(['noStartWhileAborted', 'noRetryWhileAborted', 'settleAtMostOnce']),
		states: 40,
		controls: Object.freeze([
			Object.freeze({
				target: 'noStartWhileAborted',
				from: "if (state.phase !== 'claimed') return\n\tif (state.queueAbort === 'yes' || state.entryAbort === 'yes') {\n\t\tstate.phase = 'interrupted'\n\t\tif (state.settledFlag === 'no') {\n\t\t\tstate.settledFlag = 'yes'\n\t\t\tstate.settleCount = state.settleCount === 0 ? 1 : 2\n\t\t}\n\t\treturn\n\t}",
				to: "if (state.phase !== 'claimed') return",
			}),
			Object.freeze({
				target: 'noRetryWhileAborted',
				from: "if (state.phase !== 'saving') return\n\tif (state.queueAbort === 'yes' || state.entryAbort === 'yes') {\n\t\tstate.phase = 'interrupted'\n\t\tif (state.settledFlag === 'no') {\n\t\t\tstate.settledFlag = 'yes'\n\t\t\tstate.settleCount = state.settleCount === 0 ? 1 : 2\n\t\t}\n\t\treturn\n\t}",
				to: "if (state.phase !== 'saving') return",
			}),
			Object.freeze({
				target: 'settleAtMostOnce',
				from: "if (state.settledFlag === 'yes') return",
				to: '',
			}),
		]),
	}),
	Object.freeze({
		name: 'queueWorkerGeneration',
		subjects: Object.freeze(['src/core/Queue.ts']),
		deadlock: false,
		invariants: Object.freeze(['concurrencyWithinCap', 'noStaleWorkerClaim']),
		states: 400,
		controls: Object.freeze([
			Object.freeze({
				target: 'concurrencyWithinCap',
				from: "if (state.w1Phase !== 'idle') return",
				to: '',
			}),
			Object.freeze({
				target: 'noStaleWorkerClaim',
				from: "if (state.w1Gen !== state.generation || state.stopped === 'yes') {\n\t\tstate.w1Phase = 'idle'\n\t\tstate.w1Stale = 'no'\n\t\treturn\n\t}",
				to: '',
			}),
		]),
	}),
])
