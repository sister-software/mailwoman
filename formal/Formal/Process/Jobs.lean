/-
  SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
  SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

  Formal state machine specification for background dev-mcp child-process jobs
  (`lib/dev-mcp/process/jobs.ts`).
-/

namespace Formal.Process

/-- Background dev-mcp job states (`JobState` in `lib/dev-mcp/process/jobs.ts`). -/
inductive JobState where
  | running
  | succeeded
  | failed
  | cancelled
  deriving DecidableEq, Repr

/-- Events observed on a dev-mcp child process (`JobEvent` in `lib/dev-mcp/process/jobs.ts`). -/
inductive JobEvent where
  | close (code : Option Int) (signal : Option String)
  | error
  | cancel
  deriving DecidableEq, Repr

/-- Pure model of `jobMachine.transition` in `lib/dev-mcp/process/jobs.ts`. -/
def jobMachineTransition (state : JobState) (event : JobEvent) : JobState :=
  match state with
  | .running =>
      match event with
      | .cancel => .cancelled
      | .error => .failed
      | .close code signal =>
          match signal with
          | some s => if !s.isEmpty then .cancelled else if code == some 0 then .succeeded else .failed
          | none => if code == some 0 then .succeeded else .failed
  | other => other

def runJobTrace (initial : JobState) (events : List JobEvent) : JobState :=
  events.foldl jobMachineTransition initial

/-- Every non-`running` job state (`succeeded`, `failed`, `cancelled`) is absorbing. -/
theorem jobMachine_terminal_absorbing (s : JobState) (hs : s ≠ .running) (event : JobEvent) :
    jobMachineTransition s event = s := by
  cases s with
  | running => exact absurd rfl hs
  | succeeded => rfl
  | failed => rfl
  | cancelled => rfl

/-- Multi-step absorption: once a job leaves `running`, no subsequent events change its state. -/
theorem jobMachine_terminal_trace_absorbing (s : JobState) (hs : s ≠ .running) (events : List JobEvent) :
    runJobTrace s events = s := by
  unfold runJobTrace
  induction events with
  | nil => rfl
  | cons e rest ih =>
      simp only [List.foldl_cons, jobMachine_terminal_absorbing s hs e]
      exact ih

/-- A cancelled job stays `cancelled` through any subsequent `close` or `error` sequence,
    so a killed run never reads as `succeeded` or `failed`. -/
theorem jobMachine_cancel_then_any_stays_cancelled (s : JobState) (hs : s = .running)
    (after : List JobEvent) :
    runJobTrace s (.cancel :: after) = .cancelled := by
  subst hs
  simp only [runJobTrace, List.foldl_cons, jobMachineTransition]
  exact jobMachine_terminal_trace_absorbing .cancelled (by decide) after

end Formal.Process
