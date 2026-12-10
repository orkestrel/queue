import type { QueueEntryInput, QueueEntryInterface, QueueEntryOptions } from './types.js'
import {
	defaultOption,
	isString,
	optionalGroupOption,
	optionalOption,
	requiredOption,
	resolveOptions,
} from '@orkestrel/contract'
import { deriveEntryError } from './helpers.js'
import { isQueueRetries, isQueueSignal, isQueueTimeout } from './validators.js'

/**
 * Represents one queue reservation's execution and settlement state — the identity and
 * work a queue claims, the attempts it has completed, and whether it has settled.
 *
 * @typeParam TInput - The work input the reservation carries
 *
 * @remarks
 * The constructor takes the work `input` first and passes it through as given, never refused. It
 * resolves its second argument, the {@link QueueEntryInput} metadata, through `resolveOptions`
 * and throws a `QueueError` with code `'invalid'` for each refusal that metadata declares.
 *
 * @throws {QueueError} From the constructor, code `'invalid'`, for each {@link QueueEntryInput} refusal.
 *
 * @example Track an entry
 * ```ts
 * import { QueueEntry } from '@orkestrel/queue'
 *
 * const entry = new QueueEntry('task', { id: 'job-1', attempts: 1 })
 * entry.complete() // 2
 * entry.settle()
 * entry.settled // true
 * ```
 */
export class QueueEntry<TInput> implements QueueEntryInterface<TInput> {
	readonly id: string
	readonly input: TInput
	readonly options: QueueEntryOptions | undefined
	#attempts: number
	#settled = false

	/**
	 * Creates a queue entry.
	 *
	 * @param input - The reservation's work payload, stored as given and never refused
	 * @param metadata - The reservation's id, optional per-entry options, and completed attempts
	 * @throws {QueueError} Code `'invalid'` for each {@link QueueEntryInput} refusal.
	 */
	constructor(input: TInput, metadata: QueueEntryInput) {
		const resolved = resolveOptions(
			metadata,
			{
				id: requiredOption(isString),
				options: optionalGroupOption({
					id: optionalOption(isString),
					retries: optionalOption(isQueueRetries),
					timeout: optionalOption(isQueueTimeout),
					signal: optionalOption(isQueueSignal),
				}),
				attempts: defaultOption(isQueueRetries, 0),
			},
			{ door: 'QueueEntry', refuse: deriveEntryError },
		)
		this.id = resolved.id
		this.input = input
		this.options = resolved.options
		this.#attempts = resolved.attempts
	}

	get attempts(): number {
		return this.#attempts
	}

	get settled(): boolean {
		return this.#settled
	}

	complete(): number {
		this.#attempts += 1
		return this.#attempts
	}

	settle(): void {
		this.#settled = true
	}
}
