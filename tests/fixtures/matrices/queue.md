# Queue

How does `Queue` transition across `running`, `paused`, `stopped`, `stoppedPaused`, `aborted`, and `destroyed` lifecycle states across submission, restoration, execution control, clearing, cancellation, and disposal operations?

## Reading

- Each row matches the queue lifecycle state (`from`) and the incoming operation `event`.
- A blank condition cell imposes no restriction on that column; `|` matches any listed scalar value.
- `holds` rows describe implemented behavior verified against `'ruled'` and `'today'`.
- `destroyed` is terminal: after entry, every operation keeps the queue in `destroyed`.

## Axes

| column  | part      | from                                                                                                              |
| ------- | --------- | ----------------------------------------------------------------------------------------------------------------- |
| from    | condition | Queue lifecycle state before the event (`running`, `paused`, `stopped`, `stoppedPaused`, `aborted`, `destroyed`)  |
| event   | condition | Queue lifecycle operation (`enqueue`, `restore`, `start`, `stop`, `pause`, `resume`, `clear`, `abort`, `destroy`) |
| to      | outcome   | Queue lifecycle state after the event (`running`, `paused`, `stopped`, `stoppedPaused`, `aborted`, `destroyed`)   |
| outcome | outcome   | Operation result (`resolved`, `queued`, `noOp`, `rejectedStopped`, `rejectedAborted`, `rejectedDestroyed`)        |

## Transitions

| id       | from                                                     | event                               | to            | outcome           | why                                                                                                | state | today |
| -------- | -------------------------------------------------------- | ----------------------------------- | ------------- | ----------------- | -------------------------------------------------------------------------------------------------- | ----- | ----- |
| queue-1  | running                                                  | enqueue                             | running       | resolved          | While running, enqueue admits and executes the entry to completion.                                | holds |       |
| queue-2  | running                                                  | restore                             | running       | resolved          | While running, restore loads persisted entries and executes them to completion.                    | holds |       |
| queue-3  | running                                                  | start \| resume                     | running       | noOp              | While running, calling start or resume is a no-op with active workers already ready.               | holds |       |
| queue-4  | running                                                  | pause                               | paused        | resolved          | While running, pause suspends dequeuing and moves the queue to paused.                             | holds |       |
| queue-5  | running                                                  | clear                               | running       | resolved          | While running, clear drains non-active work and leaves the queue running.                          | holds |       |
| queue-6  | running                                                  | stop                                | stopped       | resolved          | While running, stop drains pending work and halts the queue in stopped.                            | holds |       |
| queue-7  | paused                                                   | enqueue                             | paused        | queued            | While paused, enqueue admits and holds the entry pending without running it.                       | holds |       |
| queue-8  | paused                                                   | restore                             | paused        | queued            | While paused, restore loads persisted entries into pending without running them.                   | holds |       |
| queue-9  | paused                                                   | start \| pause                      | paused        | noOp              | While paused, calling start or pause again leaves the queue paused.                                | holds |       |
| queue-10 | paused                                                   | resume                              | running       | resolved          | While paused, resume clears the pause flag, wakes workers, and moves to running.                   | holds |       |
| queue-11 | paused                                                   | clear                               | paused        | resolved          | While paused, clear drains pending entries and remains paused.                                     | holds |       |
| queue-12 | paused                                                   | stop                                | stoppedPaused | resolved          | While paused, stop sets stopped while retaining the paused flag and moves to stoppedPaused.        | holds |       |
| queue-13 | stopped                                                  | enqueue                             | stopped       | rejectedStopped   | While stopped, enqueue rejects immediately with a stopped QueueError.                              | holds |       |
| queue-14 | stopped                                                  | restore \| pause \| resume          | stopped       | noOp              | While stopped, restore, pause, and resume return without mutating queue state.                     | holds |       |
| queue-15 | stopped                                                  | start                               | running       | resolved          | While stopped, start clears the stopped flag and restarts workers in running.                      | holds |       |
| queue-16 | stopped                                                  | clear \| stop                       | stopped       | resolved          | While stopped, clear and repeated stop settle cleanly and stay stopped.                            | holds |       |
| queue-17 | stoppedPaused                                            | enqueue                             | stoppedPaused | rejectedStopped   | While stoppedPaused, enqueue rejects immediately with a stopped QueueError.                        | holds |       |
| queue-18 | stoppedPaused                                            | restore \| pause \| resume          | stoppedPaused | noOp              | While stoppedPaused, restore, pause, and resume return without mutating queue state.               | holds |       |
| queue-19 | stoppedPaused                                            | start                               | paused        | resolved          | While stoppedPaused, start clears stopped while preserving paused and moves to paused.             | holds |       |
| queue-20 | stoppedPaused                                            | clear \| stop                       | stoppedPaused | resolved          | While stoppedPaused, clear and repeated stop settle cleanly and stay stoppedPaused.                | holds |       |
| queue-21 | aborted                                                  | enqueue                             | aborted       | rejectedAborted   | While aborted, enqueue rejects immediately with an aborted QueueError.                             | holds |       |
| queue-22 | aborted                                                  | restore \| start \| pause \| resume | aborted       | noOp              | While aborted, restore, start, pause, and resume return as no-ops because abort is irreversible.   | holds |       |
| queue-23 | aborted                                                  | clear \| stop \| abort              | aborted       | resolved          | While aborted, clear, stop, and repeated abort settle cleanly and stay aborted.                    | holds |       |
| queue-24 | running \| paused \| stopped \| stoppedPaused            | abort                               | aborted       | resolved          | Before abort or destroy, calling abort cancels execution, sets stopped, and moves to aborted.      | holds |       |
| queue-25 | running \| paused \| stopped \| stoppedPaused \| aborted | destroy                             | destroyed     | resolved          | From any non-destroyed state, calling destroy aborts, destroys the emitter, and ends in destroyed. | holds |       |
| queue-26 | destroyed                                                | enqueue \| clear                    | destroyed     | rejectedDestroyed | After destroy, enqueue and clear reject immediately with a destroyed QueueError.                   | holds |       |
| queue-27 | destroyed                                                | restore \| start \| pause \| resume | destroyed     | noOp              | After destroy, restore, start, pause, and resume return without mutating state.                    | holds |       |
| queue-28 | destroyed                                                | stop \| abort \| destroy            | destroyed     | resolved          | After destroy, stop, abort, and repeated destroy return settled barriers and stay destroyed.       | holds |       |
