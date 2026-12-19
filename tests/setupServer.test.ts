import { describe, expect, it } from 'vitest'
import {
	appendRawQueueMatrixRow,
	buildQueueScenarios,
	buildQueueTransitions,
	collectQueueCases,
	createQueueScenarioContext,
	QUEUE_OPERATIONS,
	QUEUE_OUTCOMES,
	QUEUE_SPOKEN_RULES,
	QUEUE_STATES,
	readQueueMatrix,
	TLA_CASES,
} from './setupServer.js'

describe('queue matrix catalogs and loaders', () => {
	it('reads the queue matrix fixture with zero parse findings', () => {
		const matrix = readQueueMatrix()

		expect(matrix.scope).toBe('queue')
		expect(matrix.findings).toEqual([])
		expect(matrix.rows).toHaveLength(28)
	})

	it('exports frozen state, operation, outcome, and spoken catalogs', () => {
		expect(Object.isFrozen(QUEUE_STATES)).toBe(true)
		expect(Object.isFrozen(QUEUE_OPERATIONS)).toBe(true)
		expect(Object.isFrozen(QUEUE_OUTCOMES)).toBe(true)
		expect(Object.isFrozen(QUEUE_SPOKEN_RULES)).toBe(true)
		expect(QUEUE_STATES).toEqual([
			'running',
			'paused',
			'stopped',
			'stoppedPaused',
			'aborted',
			'destroyed',
		])
		expect(QUEUE_OPERATIONS).toHaveLength(9)
		expect(QUEUE_OUTCOMES).toHaveLength(6)
		expect(QUEUE_SPOKEN_RULES).toHaveLength(2)
	})

	it('builds all 54 transitions, scenarios, and real-queue cases', async () => {
		const transitions = buildQueueTransitions()
		const scenarios = buildQueueScenarios()
		const cases = await collectQueueCases()

		expect(transitions).toHaveLength(54)
		expect(scenarios).toHaveLength(54)
		expect(cases).toHaveLength(54)
	})
})

describe('QueueScenarioContext and matrix mutation helpers', () => {
	it('arranges paused state, resumes to running, and verifies state', async () => {
		const matrix = readQueueMatrix()
		const context = createQueueScenarioContext(1)

		await context.arrange('paused')
		await context.act('resume')
		await context.assert('running', matrix)

		expect(context.outcome).toBe('resolved')
		expect(context.queue.stopped).toBe(true)
	})

	it('appends raw queue matrix rows and drops named ids', () => {
		const matrix = readQueueMatrix()
		const appended = appendRawQueueMatrixRow(
			'| queue-998 | orphan | start | orphan | resolved | Orphaned state row. | holds | |',
			['queue-1'],
		)

		expect(appended.rows).toHaveLength(matrix.rows.length)
	})
})

describe('TLA-ts case catalog', () => {
	it('exports frozen TLA-ts case descriptors covering Queue concurrency protocols', () => {
		expect(Object.isFrozen(TLA_CASES)).toBe(true)
		expect(TLA_CASES).toHaveLength(4)
		expect(
			TLA_CASES.every(
				(entry) =>
					Object.isFrozen(entry) &&
					entry.subjects.length > 0 &&
					entry.invariants.length > 0 &&
					entry.controls.length > 0 &&
					entry.states > 0,
			),
		).toBe(true)
	})
})
