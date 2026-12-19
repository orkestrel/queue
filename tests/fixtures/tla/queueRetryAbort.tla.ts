// Traces: src/core/Queue.ts:595-667
// Traces: src/core/Queue.ts:680-714

interface QueueRetryAbortState {
	queueAbort: 'no' | 'yes'
	entryAbort: 'no' | 'yes'
	aborted: 'no' | 'yes'
	phase: 'claimed' | 'attempting' | 'failed' | 'saving' | 'retrying' | 'settled' | 'interrupted'
	emittedStartAtAbort: 'no' | 'yes'
	emittedRetryAtAbort: 'no' | 'yes'
	settledFlag: 'no' | 'yes'
	settleCount: 0 | 1 | 2
}

const state: QueueRetryAbortState = {
	queueAbort: 'no',
	entryAbort: 'no',
	aborted: 'no',
	phase: 'claimed',
	emittedStartAtAbort: 'no',
	emittedRetryAtAbort: 'no',
	settledFlag: 'no',
	settleCount: 0,
}

export function abortQueue(): void {
	if (state.queueAbort === 'yes') return
	state.queueAbort = 'yes'
	state.aborted = 'yes'
}

export function abortEntry(): void {
	if (state.entryAbort === 'yes') return
	state.entryAbort = 'yes'
	state.aborted = 'yes'
}

export function emitStart(): void {
	if (state.phase !== 'claimed') return
	if (state.queueAbort === 'yes' || state.entryAbort === 'yes') {
		state.phase = 'interrupted'
		if (state.settledFlag === 'no') {
			state.settledFlag = 'yes'
			state.settleCount = state.settleCount === 0 ? 1 : 2
		}
		return
	}
	state.emittedStartAtAbort = state.aborted
	state.phase = 'attempting'
}

export function failAttempt(): void {
	if (state.phase !== 'attempting') return
	state.phase = 'failed'
}

export function interruptFailed(): void {
	if (state.phase !== 'failed') return
	if (state.queueAbort !== 'yes' && state.entryAbort !== 'yes') return
	state.phase = 'interrupted'
	if (state.settledFlag === 'no') {
		state.settledFlag = 'yes'
		state.settleCount = state.settleCount === 0 ? 1 : 2
	}
}

export function beginSaveAttempt(): void {
	if (state.phase !== 'failed') return
	if (state.queueAbort === 'yes' || state.entryAbort === 'yes') return
	state.phase = 'saving'
}

export function finishSaveAndRetry(): void {
	if (state.phase !== 'saving') return
	if (state.queueAbort === 'yes' || state.entryAbort === 'yes') {
		state.phase = 'interrupted'
		if (state.settledFlag === 'no') {
			state.settledFlag = 'yes'
			state.settleCount = state.settleCount === 0 ? 1 : 2
		}
		return
	}
	state.emittedRetryAtAbort = state.aborted
	state.phase = 'retrying'
}

export function settleEntry(): void {
	if (state.phase !== 'attempting' && state.phase !== 'retrying' && state.phase !== 'settled') {
		return
	}
	if (state.settledFlag === 'yes') return
	state.settledFlag = 'yes'
	state.settleCount = state.settleCount === 0 ? 1 : 2
	state.phase = 'settled'
}

export function noStartWhileAborted(): boolean {
	return state.emittedStartAtAbort !== 'yes'
}

export function noRetryWhileAborted(): boolean {
	return state.emittedRetryAtAbort !== 'yes'
}

export function settleAtMostOnce(): boolean {
	return state.settleCount <= 1
}
