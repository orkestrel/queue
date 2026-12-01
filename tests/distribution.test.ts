import { cpSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
	buildDistributionCases,
	createDistributionSuite,
	readDistributionOutput,
	runDistributionNode,
	writeDistributionFile,
} from './setupDistribution.js'

const RECOGNITION = `import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
const require = createRequire(import.meta.url)
const copies = [
	await import('@orkestrel/queue'),
	require('@orkestrel/queue'),
	await import(pathToFileURL(process.argv[2]).href),
]
assert.equal(new Set(copies.map((entry) => entry.QueueError)).size, copies.length)
for (const owner of copies) {
	const error = new owner.QueueError('failure', { code: 'invalid' })
	class Derived extends owner.QueueError {
		name = 'Derived'
	}
	const child = new Derived('failure', { code: 'invalid' })
	const lookalike = Object.assign(new Error('failure'), { code: 'invalid' })
	const plain = {}
	Object.defineProperty(plain, Symbol.for('@orkestrel/queue.QueueError'), { value: plain })
	for (const reader of copies) {
		assert.equal(reader.isQueueError(error), true)
		assert.equal(reader.isQueueError(child), true)
		assert.equal(reader.isQueueError(lookalike), false)
		assert.equal(reader.isQueueError(new Proxy(error, {})), false)
		assert.equal(reader.isQueueError(plain), false)
	}
}
`

const DISTRIBUTION_SUITE = createDistributionSuite()

describe('installed package consumer', () => {
	const cases = buildDistributionCases(DISTRIBUTION_SUITE).map((row) => [row.label, row] as const)

	beforeAll(() => DISTRIBUTION_SUITE.start())

	afterAll(() => DISTRIBUTION_SUITE.destroy())

	it.for(cases)('proves the package %s', async ([, row], context) => {
		const observation = await row.observe(context)
		expect(observation.actual).toStrictEqual(observation.expected)
	})

	it('publishes no browser face this proof cannot drive [requires the registry]', (context) => {
		const faces = DISTRIBUTION_SUITE.read(context).entries.filter((entry) => entry.browsable)
		expect(faces.map((entry) => entry.subpath)).toStrictEqual([])
	})

	it('recognizes branded queue errors across distinct installed copies [requires the registry]', (context) => {
		const stage = DISTRIBUTION_SUITE.read(context)
		const copy = join(stage.consumer, 'node_modules', '@orkestrel', 'queue-copy')
		cpSync(stage.installed, copy, { recursive: true })
		const driver = join(stage.consumer, 'queue-errors.mjs')
		writeDistributionFile(driver, RECOGNITION)
		const result = runDistributionNode(
			[driver, join(copy, 'dist/src/core/index.js')],
			stage.consumer,
		)
		expect(readDistributionOutput(result)).toBe('')
		expect(result.status).toBe(0)
	})
})
