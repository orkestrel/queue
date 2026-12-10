import type { QueueOption } from '@src/core'
import { describe, expect, it } from 'vitest'
import { isQueueError, QueueError } from '@src/core'
import { createCallableQueueContext, QueueContextFixture } from '../../setup.js'

describe('queue error context types', () => {
	it('accepts a class-instance context', () => {
		const error = new QueueError('failure', { code: 'invalid' })
		Object.defineProperty(error, 'context', { value: new QueueContextFixture() })
		expect(isQueueError(error)).toBe(true)
	})

	it('accepts a callable context', () => {
		const error = new QueueError('failure', { code: 'invalid' })
		Object.defineProperty(error, 'context', { value: createCallableQueueContext() })
		expect(isQueueError(error)).toBe(true)
	})

	it.for<QueueOption>(['id', 'concurrency', 'retries', 'timeout', 'signal', 'attempts'])(
		'accepts the %s option in the context',
		(option) => {
			const error = new QueueError('failure', { code: 'invalid', context: { option } })
			expect(isQueueError(error)).toBe(true)
		},
	)

	it('refuses an option the queue does not declare', () => {
		const error = new QueueError('failure', { code: 'invalid' })
		Object.defineProperty(error, 'context', { value: { option: 'options' } })
		expect(isQueueError(error)).toBe(false)
	})
})
