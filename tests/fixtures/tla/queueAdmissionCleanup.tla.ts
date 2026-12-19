// Traces: src/core/Queue.ts:396-437
// Traces: src/core/Queue.ts:523-593

interface QueueAdmissionCleanupState {
	admitPhase: 'idle' | 'saving' | 'accepted' | 'discarding' | 'done'
	stored: 'no' | 'yes'
	removePhase: 'idle' | 'done'
	live: 'no' | 'yes'
	cleanup: 'idle' | 'active'
	inFlightCleanups: 0 | 1 | 2
	orphan: 'no' | 'yes'
	settled: 'no' | 'yes'
	releasedWhileStored: 'no' | 'yes'
	reusedWhileStored: 'no' | 'yes'
}

const state: QueueAdmissionCleanupState = {
	admitPhase: 'idle',
	stored: 'no',
	removePhase: 'idle',
	live: 'no',
	cleanup: 'idle',
	inFlightCleanups: 0,
	orphan: 'no',
	settled: 'no',
	releasedWhileStored: 'no',
	reusedWhileStored: 'no',
}

export function startAdmit(): void {
	if (state.live !== 'no' || state.admitPhase !== 'idle') return
	state.live = 'yes'
	state.admitPhase = 'saving'
}

export function finishSave(): void {
	if (state.admitPhase !== 'saving') return
	state.stored = 'yes'
	state.removePhase = 'idle'
	if (state.settled === 'yes') {
		state.admitPhase = 'discarding'
		return
	}
	state.admitPhase = 'accepted'
}

export function drainEntry(): void {
	if (state.admitPhase !== 'saving' && state.admitPhase !== 'accepted') return
	state.settled = 'yes'
	if (state.admitPhase === 'accepted') state.admitPhase = 'discarding'
}

export function startCleanup(): void {
	if (state.admitPhase !== 'discarding' && state.orphan !== 'yes') return
	if (state.cleanup === 'active') return
	state.cleanup = 'active'
	state.inFlightCleanups = state.inFlightCleanups === 0 ? 1 : 2
}

export function removeStored(): void {
	if (state.cleanup !== 'active' || state.removePhase !== 'idle') return
	state.stored = 'no'
	state.removePhase = 'done'
}

export function failCleanup(): void {
	if (state.cleanup !== 'active') return
	state.orphan = 'yes'
	state.cleanup = 'idle'
	state.inFlightCleanups = 0
}

export function finishCleanup(): void {
	if (state.cleanup !== 'active') return
	if (state.removePhase !== 'done') return
	state.releasedWhileStored = state.stored
	state.live = 'no'
	state.orphan = 'no'
	state.cleanup = 'idle'
	state.inFlightCleanups = 0
	state.admitPhase = 'done'
}

export function reuseId(): void {
	if (state.admitPhase === 'idle') return
	if (state.live === 'yes') return
	state.reusedWhileStored = state.stored
}

export function singleFlightCleanup(): boolean {
	return state.inFlightCleanups <= 1
}

export function noReleaseWhileStored(): boolean {
	return state.releasedWhileStored !== 'yes'
}

export function noReuseWhileStored(): boolean {
	return state.reusedWhileStored !== 'yes'
}
