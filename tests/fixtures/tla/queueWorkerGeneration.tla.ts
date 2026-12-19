// Traces: src/core/Queue.ts:279-321
// Traces: src/core/Queue.ts:448-521

interface QueueWorkerGenerationState {
	generation: 0 | 1 | 2
	stopped: 'no' | 'yes'
	paused: 'no' | 'yes'
	pending: 0 | 1 | 2
	active: 0 | 1 | 2
	w1Phase: 'idle' | 'parked' | 'running'
	w2Phase: 'idle' | 'parked' | 'running'
	w1Gen: 0 | 1 | 2
	w2Gen: 0 | 1 | 2
	w1Stale: 'no' | 'yes'
	w2Stale: 'no' | 'yes'
	staleClaim: 'no' | 'yes'
}

const state: QueueWorkerGenerationState = {
	generation: 0,
	stopped: 'no',
	paused: 'no',
	pending: 0,
	active: 0,
	w1Phase: 'idle',
	w2Phase: 'idle',
	w1Gen: 0,
	w2Gen: 0,
	w1Stale: 'no',
	w2Stale: 'no',
	staleClaim: 'no',
}

export function enqueuePending(): void {
	if (state.stopped === 'yes' || state.pending === 2) return
	state.pending = state.pending === 0 ? 1 : 2
}

export function spawnW1(): void {
	if (state.stopped === 'yes' || state.w1Phase !== 'idle') return
	if (state.active === 0 && state.pending === 0) return
	if (state.w2Phase !== 'idle') return
	state.w1Phase = 'parked'
	state.w1Gen = state.generation
	state.w1Stale = 'no'
}

export function spawnW2(): void {
	if (state.stopped === 'yes' || state.w2Phase !== 'idle') return
	if (state.active === 0 && state.pending === 0) return
	if (state.w1Phase !== 'idle') return
	state.w2Phase = 'parked'
	state.w2Gen = state.generation
	state.w2Stale = 'no'
}

export function claimW1(): void {
	if (state.w1Phase !== 'parked' || state.paused === 'yes' || state.pending === 0) return
	if (state.w1Gen !== state.generation || state.stopped === 'yes') {
		state.w1Phase = 'idle'
		state.w1Stale = 'no'
		return
	}
	state.staleClaim = state.w1Stale
	state.w1Phase = 'running'
	state.pending = state.pending === 2 ? 1 : 0
	state.active = state.active === 0 ? 1 : 2
}

export function claimW2(): void {
	if (state.w2Phase !== 'parked' || state.paused === 'yes' || state.pending === 0) return
	if (state.w2Gen !== state.generation || state.stopped === 'yes') {
		state.w2Phase = 'idle'
		state.w2Stale = 'no'
		return
	}
	state.staleClaim = state.w2Stale
	state.w2Phase = 'running'
	state.pending = state.pending === 2 ? 1 : 0
	state.active = state.active === 0 ? 1 : 2
}

export function finishW1(): void {
	if (state.w1Phase !== 'running') return
	state.w1Phase = 'idle'
	state.active = state.active === 2 ? 1 : 0
}

export function finishW2(): void {
	if (state.w2Phase !== 'running') return
	state.w2Phase = 'idle'
	state.active = state.active === 2 ? 1 : 0
}

export function callPause(): void {
	if (state.stopped === 'yes' || state.paused === 'yes') return
	state.paused = 'yes'
}

export function callResume(): void {
	if (state.stopped === 'yes' || state.paused === 'no') return
	state.paused = 'no'
}

export function callStop(): void {
	if (state.stopped === 'yes' || state.generation === 2) return
	state.stopped = 'yes'
	state.pending = 0
	state.generation = state.generation === 0 ? 1 : 2
	if (state.w1Phase === 'parked') state.w1Stale = 'yes'
	if (state.w2Phase === 'parked') state.w2Stale = 'yes'
}

export function callStart(): void {
	if (state.stopped === 'no') return
	state.stopped = 'no'
}

export function concurrencyWithinCap(): boolean {
	return state.active <= 1
}

export function noStaleWorkerClaim(): boolean {
	return state.staleClaim !== 'yes'
}
