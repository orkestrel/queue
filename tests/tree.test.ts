import type { TLACase } from '@orkestrel/test'
import { join } from 'node:path'
import * as tla from 'tla'
import {
	appendMatrixConflict,
	buildMatrixSubjects,
	collectMatrixOwed,
	dropMatrixRow,
	executeScenarios,
	renderMatrixFindings,
	renderTLAFindings,
	replaceMatrixOutcome,
	scanMatrix,
	scanMatrixCases,
	scanMatrixIdle,
	scanMatrixSilent,
	scanMatrixSpoken,
	scanMatrixTransitions,
	scanMatrixUnlisted,
} from '@orkestrel/test'
import { listTLASpecs, readTLASpec, scanTLA, scanTLACitations } from '@orkestrel/test/server'
import { describe, expect, it } from 'vitest'
import {
	appendRawQueueMatrixRow,
	buildQueueScenarios,
	collectQueueCases,
	createQueueScenarioContext,
	QUEUE_OPERATIONS,
	QUEUE_SPOKEN_RULES,
	QUEUE_STATES,
	readQueueMatrix,
	TLA_CASES,
} from './setupServer.js'

const QUEUE_MATRIX = readQueueMatrix()
const TLA_DIRECTORY = join(import.meta.dirname, 'fixtures', 'tla')
const PACKAGE_ROOT = join(import.meta.dirname, '..')

describe('queue lifecycle transition matrix proofs', () => {
	it('passes structural validation and has zero conflicts across ruled and today', () => {
		const findings = scanMatrix(QUEUE_MATRIX)

		expect(QUEUE_MATRIX.findings).toEqual([])
		expect(QUEUE_MATRIX.rows).toHaveLength(28)
		expect(renderMatrixFindings(findings)).toBe('')
		expect(findings).toEqual([])
		expect(collectMatrixOwed([QUEUE_MATRIX])).toEqual([])
	})

	it('proves state-event completeness, determinism, reachability, terminal immutability, and zero sinks', () => {
		const ruled = scanMatrixTransitions(QUEUE_MATRIX, {
			states: [...QUEUE_STATES],
			events: [...QUEUE_OPERATIONS],
			initial: ['running'],
			terminal: ['destroyed'],
			time: 'ruled',
		})
		const today = scanMatrixTransitions(QUEUE_MATRIX, {
			states: [...QUEUE_STATES],
			events: [...QUEUE_OPERATIONS],
			initial: ['running'],
			terminal: ['destroyed'],
			time: 'today',
		})

		expect(renderMatrixFindings(ruled)).toBe('')
		expect(renderMatrixFindings(today)).toBe('')
		expect(ruled).toEqual([])
		expect(today).toEqual([])
	})

	it('covers every declared Queue state and event in condition columns', () => {
		const missingStates = scanMatrixUnlisted(QUEUE_MATRIX, 'from', [...QUEUE_STATES])
		const missingEvents = scanMatrixUnlisted(QUEUE_MATRIX, 'event', [...QUEUE_OPERATIONS])

		expect(renderMatrixFindings(missingStates)).toBe('')
		expect(renderMatrixFindings(missingEvents)).toBe('')
		expect(missingStates).toEqual([])
		expect(missingEvents).toEqual([])
	})

	it('grounds every rationale sentence in matching condition checks', () => {
		const findings = scanMatrixSpoken(QUEUE_MATRIX, QUEUE_SPOKEN_RULES)

		expect(renderMatrixFindings(findings)).toBe('')
		expect(findings).toEqual([])
	})

	it('reaches every rule row and verifies all 54 real Queue transitions without silent outcomes', async () => {
		const subjects = buildMatrixSubjects({ from: QUEUE_STATES, event: QUEUE_OPERATIONS })
		const cases = await collectQueueCases()

		expect(cases).toHaveLength(54)
		expect(renderMatrixFindings(scanMatrixIdle(QUEUE_MATRIX, subjects, 'today'))).toBe('')
		expect(renderMatrixFindings(scanMatrixSilent(QUEUE_MATRIX, subjects, 'to', 'today'))).toBe('')
		expect(renderMatrixFindings(scanMatrixSilent(QUEUE_MATRIX, subjects, 'outcome', 'today'))).toBe(
			'',
		)
		expect(renderMatrixFindings(scanMatrixCases(QUEUE_MATRIX, cases, 'today'))).toBe('')
		expect(renderMatrixFindings(scanMatrixCases(QUEUE_MATRIX, cases, 'ruled'))).toBe('')
	})

	it('drives all 54 StateScenario transitions sequentially through executeScenarios', async () => {
		const scenarios = buildQueueScenarios()

		await executeScenarios(scenarios, () => createQueueScenarioContext())

		expect(scenarios).toHaveLength(54)
	})
})

describe('queue matrix planted negative controls', () => {
	it('catches a dropped transition row through scanMatrixTransitions and scanMatrixCases', async () => {
		const mutated = dropMatrixRow(QUEUE_MATRIX, 'queue-1')
		const transitionFindings = scanMatrixTransitions(mutated, {
			states: [...QUEUE_STATES],
			events: [...QUEUE_OPERATIONS],
			initial: ['running'],
			terminal: ['destroyed'],
			time: 'today',
		})
		const caseFindings = scanMatrixCases(mutated, await collectQueueCases(), 'today')

		expect(
			transitionFindings.some((finding) => finding.detail.includes('missing transition cell')),
		).toBe(true)
		expect(caseFindings.some((finding) => finding.rule === 'outcome')).toBe(true)
	})

	it('catches a planted outcome conflict through scanMatrix and scanMatrixTransitions', () => {
		const mutated = appendMatrixConflict(QUEUE_MATRIX, 'queue-1', 'to', 'paused', 'queue-999')
		const staticFindings = scanMatrix(mutated)
		const transitionFindings = scanMatrixTransitions(mutated, {
			states: [...QUEUE_STATES],
			events: [...QUEUE_OPERATIONS],
			initial: ['running'],
			terminal: ['destroyed'],
			time: 'today',
		})

		expect(staticFindings.some((finding) => finding.rule === 'conflict')).toBe(true)
		expect(
			transitionFindings.some((finding) => finding.detail.includes('conflicting transitions')),
		).toBe(true)
	})

	it('catches an unreachable state through scanMatrixTransitions', () => {
		const mutated = appendRawQueueMatrixRow(
			'| queue-999 | orphan | start | orphan | resolved | Orphaned state loop. | holds | |',
		)
		const findings = scanMatrixTransitions(mutated, {
			states: [...QUEUE_STATES, 'orphan'],
			events: [...QUEUE_OPERATIONS],
			initial: ['running'],
			terminal: ['destroyed'],
			time: 'today',
		})

		expect(
			findings.some((finding) => finding.detail.includes('state is unreachable from initial')),
		).toBe(true)
	})

	it('catches a terminal-state exit through scanMatrixTransitions', () => {
		const mutated = replaceMatrixOutcome(QUEUE_MATRIX, 'queue-26', 'to', 'running')
		const findings = scanMatrixTransitions(mutated, {
			states: [...QUEUE_STATES],
			events: [...QUEUE_OPERATIONS],
			initial: ['running'],
			terminal: ['destroyed'],
			time: 'today',
		})

		expect(
			findings.some((finding) => finding.detail.includes('terminal state transitions to running')),
		).toBe(true)
	})

	it('catches a non-terminal sink state through scanMatrixTransitions', () => {
		const withSink = appendRawQueueMatrixRow(
			`| queue-25 | running | destroy | sink | resolved | Enters sink state. | holds | |\n| queue-29 | paused | destroy | destroyed | resolved | Enters destroyed from paused. | holds | |\n| queue-30 | stopped | destroy | destroyed | resolved | Enters destroyed from stopped. | holds | |\n| queue-31 | stoppedPaused | destroy | destroyed | resolved | Enters destroyed from stoppedPaused. | holds | |\n| queue-32 | aborted | destroy | destroyed | resolved | Enters destroyed from aborted. | holds | |\n| queue-33 | destroyed | destroy | destroyed | resolved | Remains destroyed. | holds | |\n| queue-34 | sink | ${QUEUE_OPERATIONS.join(' \\| ')} | sink | noOp | Loops inside sink state. | holds | |`,
			['queue-25'],
		)
		const findings = scanMatrixTransitions(withSink, {
			states: [...QUEUE_STATES, 'sink'],
			events: [...QUEUE_OPERATIONS],
			initial: ['running'],
			terminal: ['destroyed'],
			time: 'today',
		})

		expect(
			findings.some(
				(finding) =>
					finding.id === 'sink' &&
					finding.detail.includes('reachable non-terminal state has no outgoing exit'),
			),
		).toBe(true)
	})

	it('catches an unlisted catalog value through scanMatrixUnlisted', () => {
		const findings = scanMatrixUnlisted(QUEUE_MATRIX, 'event', [...QUEUE_OPERATIONS, 'flush'])

		expect(findings).toEqual([
			{ id: 'flush', rule: 'column', detail: 'no row names it as a event' },
		])
	})

	it('catches an ungrounded prose rationale through scanMatrixSpoken', () => {
		const mutated = appendRawQueueMatrixRow(
			'| queue-999 | | destroy | destroyed | resolved | While paused, destroy tears down the queue. | holds | |',
		)
		const findings = scanMatrixSpoken(mutated, QUEUE_SPOKEN_RULES)

		expect(
			findings.some((finding) => finding.id === 'queue-999' && finding.rule === 'condition'),
		).toBe(true)
	})
})

describe('TLA-ts concurrency models', () => {
	it('lists every tracked TLA-ts specification 1:1 with TLA_CASES', () => {
		const names = TLA_CASES.map((entry: TLACase) => entry.name)
		expect(listTLASpecs(TLA_DIRECTORY)).toStrictEqual(
			names.toSorted((left, right) => left.localeCompare(right, 'en')),
		)
	})

	it.for(TLA_CASES)(
		'verifies $name TLA-ts model and negative controls',
		{ timeout: 60_000 },
		async (entry) => {
			const source = readTLASpec(TLA_DIRECTORY, entry.name)
			expect(renderTLAFindings(scanTLACitations(PACKAGE_ROOT, entry, source))).toBe('')
			const result = await scanTLA(tla, entry, source)
			expect(renderTLAFindings(result.findings)).toBe('')
			expect(result.distinct).toBeGreaterThan(0)
		},
	)
})
