// Traces: src/core/Queue.ts:216-247
// Traces: src/core/Queue.ts:279-308
// Traces: src/core/Queue.ts:329-385

interface QueueRestoreClearState {
	lifecycle: 'running' | 'stopped' | 'aborted' | 'destroyed'
	terminal: 'no' | 'yes'
	generation: 0 | 1 | 2
	epoch: 0 | 1 | 2
	restorePhase: 'idle' | 'loading' | 'looping' | 'done' | 'dropped'
	capturedGeneration: 0 | 1 | 2
	capturedEpoch: 0 | 1 | 2
	remaining: 0 | 1 | 2
	clearedSinceRestore: 'no' | 'yes'
	stoppedSinceRestore: 'no' | 'yes'
	staleClearAccepted: 'no' | 'yes'
	staleStopAccepted: 'no' | 'yes'
	revivedTerminal: 'no' | 'yes'
}

const state: QueueRestoreClearState = {
	lifecycle: 'running',
	terminal: 'no',
	generation: 0,
	epoch: 0,
	restorePhase: 'idle',
	capturedGeneration: 0,
	capturedEpoch: 0,
	remaining: 0,
	clearedSinceRestore: 'no',
	stoppedSinceRestore: 'no',
	staleClearAccepted: 'no',
	staleStopAccepted: 'no',
	revivedTerminal: 'no',
}

export function startRestore(): void {
	if (state.restorePhase !== 'idle' || state.lifecycle !== 'running') return
	state.capturedGeneration = state.generation
	state.capturedEpoch = state.epoch
	state.restorePhase = 'loading'
}

export function finishLoad(): void {
	if (state.restorePhase !== 'loading') return
	if (state.epoch !== state.capturedEpoch) {
		state.restorePhase = 'dropped'
		return
	}
	if (state.generation !== state.capturedGeneration || state.lifecycle !== 'running') {
		state.restorePhase = 'dropped'
		return
	}
	state.restorePhase = 'looping'
	state.remaining = 2
}

export function acceptRow(): void {
	if (state.restorePhase !== 'looping') return
	if (state.epoch !== state.capturedEpoch) {
		state.restorePhase = 'dropped'
		return
	}
	if (state.generation !== state.capturedGeneration || state.lifecycle !== 'running') {
		state.restorePhase = 'dropped'
		return
	}
	state.staleClearAccepted = state.clearedSinceRestore
	state.staleStopAccepted = state.stoppedSinceRestore
	if (state.remaining === 2) {
		state.remaining = 1
		return
	}
	state.remaining = 0
	state.restorePhase = 'done'
}

export function callClear(): void {
	if (state.lifecycle === 'destroyed' || state.epoch === 2) return
	state.epoch = state.epoch === 0 ? 1 : 2
	if (state.restorePhase === 'loading' || state.restorePhase === 'looping') {
		state.clearedSinceRestore = 'yes'
	}
}

export function callStop(): void {
	if (state.lifecycle !== 'running' || state.generation === 2) return
	state.lifecycle = 'stopped'
	state.generation = state.generation === 0 ? 1 : 2
	if (state.restorePhase === 'loading' || state.restorePhase === 'looping') {
		state.stoppedSinceRestore = 'yes'
	}
}

export function callStart(): void {
	if (state.lifecycle === 'aborted' || state.lifecycle === 'destroyed') return
	state.revivedTerminal = state.terminal
	state.lifecycle = 'running'
}

export function callAbort(): void {
	if (state.lifecycle === 'aborted' || state.lifecycle === 'destroyed') return
	state.lifecycle = 'aborted'
	state.terminal = 'yes'
	if (state.generation < 2) state.generation = state.generation === 0 ? 1 : 2
	if (state.restorePhase === 'loading' || state.restorePhase === 'looping') {
		state.stoppedSinceRestore = 'yes'
	}
}

export function callDestroy(): void {
	if (state.lifecycle === 'destroyed') return
	state.lifecycle = 'destroyed'
	state.terminal = 'yes'
	if (state.generation < 2) state.generation = state.generation === 0 ? 1 : 2
	if (state.restorePhase === 'loading' || state.restorePhase === 'looping') {
		state.stoppedSinceRestore = 'yes'
	}
}

export function noStaleRestoreAfterClear(): boolean {
	return state.staleClearAccepted !== 'yes'
}

export function noStaleRestoreAfterStop(): boolean {
	return state.staleStopAccepted !== 'yes'
}

export function noReviveTerminal(): boolean {
	return state.revivedTerminal !== 'yes'
}
