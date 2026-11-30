/-
  SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
  SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

  Formal specification and state-precedence / terminal-absorption proofs for:
  - `licenseMachine`, `declarationMachine`, `emailMachine`
    (`packages/license-worker/lib/ledger/machines.ts` and `packages/license-worker/lib/policy.ts`)
  - `jobMachine` (`lib/dev-mcp/process/jobs.ts`)
-/

namespace Formal.License

/-- Commercial and declared license states (`LicenseState` in `ledger/schema.ts`). -/
inductive LicenseState where
  | active
  | lapsed
  | revoked
  | review
  deriving DecidableEq, Repr

/-- Public response states (`PublicLicenseStatus` in `policy.ts`). -/
inductive PublicLicenseStatus where
  | active
  | lapsed
  | revoked
  deriving DecidableEq, Repr

/-- Payment column values (`PaymentState` in `ledger/machines.ts`). -/
inductive PaymentState where
  | past_due
  | disputed
  | dispute_won
  | refunded
  deriving DecidableEq, Repr

/-- `publicLicenseStatus` in `packages/license-worker/lib/policy.ts`. -/
def publicLicenseStatus : LicenseState → PublicLicenseStatus
  | .active => .active
  | .lapsed => .lapsed
  | .revoked => .revoked
  | .review => .active

theorem publicLicenseStatus_review_is_active :
    publicLicenseStatus .review = .active := rfl

/-- `licenseStateAfterSubscription` in `packages/license-worker/lib/policy.ts`. -/
def licenseStateAfterSubscription (current : LicenseState) (status : String)
    (deleted : Bool) (graceUntil : Option String) (today : String) : LicenseState :=
  match current with
  | .revoked => .revoked
  | .review => .review
  | _ =>
      let ended := deleted || status == "canceled" || status == "unpaid"
      if !ended then
        .active
      else
        match graceUntil with
        | some g => if !g.isEmpty && today ≤ g then .active else .lapsed
        | none => .lapsed

/-- `licenseStateAfterRefund` in `packages/license-worker/lib/policy.ts`. -/
def licenseStateAfterRefund (current : LicenseState) (amount amountRefunded : Int) : LicenseState :=
  if amount > 0 && amountRefunded ≥ amount then
    .revoked
  else if current == .revoked then
    .revoked
  else
    .review

/-- `licenseStateAfterDispute` in `packages/license-worker/lib/policy.ts`. -/
def licenseStateAfterDispute : LicenseState := .revoked

/-- Events accepted by `licenseMachine` (`LicenseEvent` in `ledger/machines.ts`). -/
inductive LicenseEvent where
  | subscription (status : String) (deleted : Bool) (graceUntil : Option String) (today : String)
  | paymentFailed
  | disputeOpened
  | refund (amount : Int) (amountRefunded : Int)
  | correction (to : LicenseState) (paymentState : Option PaymentState)
  deriving DecidableEq, Repr

/-- Partial column update written by a `licenseMachine` step (`Partial<LicenseRecord>`). -/
structure LicenseRecordUpdate where
  subscriptionState : Option String := none
  paymentState : Option PaymentState := none
  deriving DecidableEq, Repr

structure LicenseStep where
  next : LicenseState
  record : LicenseRecordUpdate
  deriving DecidableEq, Repr

/-- Pure model of `licenseMachine.transition` in `packages/license-worker/lib/ledger/machines.ts`. -/
def licenseMachineTransition (state : LicenseState) (event : LicenseEvent) : LicenseStep :=
  match event with
  | .subscription status deleted graceUntil today =>
      {
        next := licenseStateAfterSubscription state status deleted graceUntil today
        record := { subscriptionState := some status }
      }
  | .paymentFailed =>
      { next := state, record := { paymentState := some .past_due } }
  | .disputeOpened =>
      { next := licenseStateAfterDispute, record := { paymentState := some .disputed } }
  | .refund amount amountRefunded =>
      let next := licenseStateAfterRefund state amount amountRefunded
      if next == state && amountRefunded < amount then
        { next := next, record := {} }
      else
        { next := next, record := { paymentState := some .refunded } }
  | .correction to paymentState =>
      { next := to, record := { paymentState := paymentState } }

def LicenseEvent.isCorrection : LicenseEvent → Bool
  | .correction _ _ => true
  | _ => false

/-- Multi-step execution of `licenseMachineTransition`. -/
def runLicenseTrace (initial : LicenseState) (events : List LicenseEvent) : LicenseState :=
  events.foldl (fun s e => (licenseMachineTransition s e).next) initial

theorem licenseStateAfterSubscription_preserves_revoked (status : String) (deleted : Bool)
    (graceUntil : Option String) (today : String) :
    licenseStateAfterSubscription .revoked status deleted graceUntil today = .revoked := rfl

theorem licenseStateAfterSubscription_preserves_review (status : String) (deleted : Bool)
    (graceUntil : Option String) (today : String) :
    licenseStateAfterSubscription .review status deleted graceUntil today = .review := rfl

theorem licenseStateAfterRefund_preserves_revoked (amount amountRefunded : Int) :
    licenseStateAfterRefund .revoked amount amountRefunded = .revoked := by
  unfold licenseStateAfterRefund
  split <;> simp

theorem licenseStateAfterRefund_full_revokes (s : LicenseState) (amount amountRefunded : Int)
    (hpos : amount > 0) (hfull : amountRefunded ≥ amount) :
    licenseStateAfterRefund s amount amountRefunded = .revoked := by
  unfold licenseStateAfterRefund
  have hcond : (decide (amount > 0) && decide (amountRefunded ≥ amount)) = true := by
    simp [hpos, hfull]
  simp [hcond]

theorem licenseStateAfterRefund_never_active_or_lapsed (s : LicenseState) (amount amountRefunded : Int) :
    licenseStateAfterRefund s amount amountRefunded = .revoked ∨
      licenseStateAfterRefund s amount amountRefunded = .review := by
  unfold licenseStateAfterRefund
  split
  · exact Or.inl rfl
  · split
    · exact Or.inl rfl
    · exact Or.inr rfl

/-- Precedence theorem: from `revoked`, every non-`correction` event keeps the license `revoked`. -/
theorem licenseMachine_revoked_precedence (event : LicenseEvent)
    (hnot : event.isCorrection = false) :
    (licenseMachineTransition .revoked event).next = .revoked := by
  cases event with
  | subscription status deleted graceUntil today =>
      rfl
  | paymentFailed =>
      rfl
  | disputeOpened =>
      rfl
  | refund amount amountRefunded =>
      simp only [licenseMachineTransition]
      have href := licenseStateAfterRefund_preserves_revoked amount amountRefunded
      split <;> exact href
  | correction to paymentState =>
      simp [LicenseEvent.isCorrection] at hnot

/-- Multi-step precedence: no trace without a `correction` event can un-revoke a `revoked` license. -/
theorem licenseMachine_revoked_trace_requires_correction (events : List LicenseEvent)
    (hno : ∀ e ∈ events, e.isCorrection = false) :
    runLicenseTrace .revoked events = .revoked := by
  unfold runLicenseTrace
  induction events with
  | nil => rfl
  | cons e rest ih =>
      simp only [List.foldl_cons]
      have he : (licenseMachineTransition .revoked e).next = .revoked :=
        licenseMachine_revoked_precedence e (hno e (by simp))
      rw [he]
      exact ih (fun x hx => hno x (by simp [hx]))

/-- Subscription and payment-failed events never overwrite `review`. -/
theorem licenseMachine_review_survives_subscription (status : String) (deleted : Bool)
    (graceUntil : Option String) (today : String) :
    (licenseMachineTransition .review (.subscription status deleted graceUntil today)).next = .review :=
  rfl

theorem licenseMachine_review_survives_paymentFailed :
    (licenseMachineTransition .review .paymentFailed).next = .review :=
  rfl

/-- Partial refund on an already-`revoked` license preserves its existing `payment_state`
    (so `disputed` stays intact for reconciliation when Stripe rules a dispute won). -/
theorem licenseMachine_partial_refund_preserves_revoked_payment (amount amountRefunded : Int)
    (hpartial : amountRefunded < amount) :
    licenseMachineTransition .revoked (.refund amount amountRefunded) =
      { next := .revoked, record := {} } := by
  simp only [licenseMachineTransition]
  have href := licenseStateAfterRefund_preserves_revoked amount amountRefunded
  simp [href, hpartial]

/-- A zero-amount or negative-amount refund on a non-`revoked` license enters `review`, not `revoked`. -/
theorem licenseMachine_nonpositive_amount_refund_enters_review (s : LicenseState)
    (amount amountRefunded : Int) (hne : s ≠ .revoked) (hnonpos : ¬ amount > 0) :
    (licenseMachineTransition s (.refund amount amountRefunded)).next = .review := by
  have href : licenseStateAfterRefund s amount amountRefunded = .review := by
    unfold licenseStateAfterRefund
    simp [hnonpos, hne]
  simp only [licenseMachineTransition]
  split <;> exact href

/-- Email delivery states (`EmailState` in `ledger/schema.ts`). -/
inductive EmailState where
  | pending
  | sent
  | failed
  deriving DecidableEq, Repr

/-- Email events (`EmailEvent` in `ledger/machines.ts`). -/
inductive EmailEvent where
  | sent (messageID : String)
  | failed
  deriving DecidableEq, Repr

structure EmailStep where
  next : EmailState
  messageID : Option String
  deriving DecidableEq, Repr

/-- Pure model of `emailMachine.transition` in `packages/license-worker/lib/ledger/machines.ts`. -/
def emailMachineTransition (state : EmailState) (event : EmailEvent) : EmailStep :=
  match state with
  | .sent => { next := .sent, messageID := none }
  | _ =>
      match event with
      | .sent messageID => { next := .sent, messageID := some messageID }
      | .failed => { next := .failed, messageID := none }

def runEmailTrace (initial : EmailState) (events : List EmailEvent) : EmailState :=
  events.foldl (fun s e => (emailMachineTransition s e).next) initial

/-- Once `sent`, every email event is absorbed with an empty record (`messageID = none`). -/
theorem emailMachine_sent_absorbing (event : EmailEvent) :
    emailMachineTransition .sent event = { next := .sent, messageID := none } :=
  rfl

/-- Multi-step absorption: a `sent` email stays `sent` across any event sequence. -/
theorem emailMachine_sent_trace_absorbing (events : List EmailEvent) :
    runEmailTrace .sent events = .sent := by
  unfold runEmailTrace
  induction events with
  | nil => rfl
  | cons e rest ih =>
      simp only [List.foldl_cons, emailMachine_sent_absorbing]
      exact ih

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

end Formal.License
