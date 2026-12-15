# ADR-010: Asking is not enough: a booking opens the pipeline, and he never says "can't"

**Status:** Accepted
**Date:** 2026-12-15
**Deciders:** Tim (the rules, in his words), Master Builder (the mechanism)
**Confidence:** High for the rules, which are tested. Medium for the scheduled worker, which has not yet completed a real build.
**Reversibility:** Easy. The policy is `bench` in `seed/rulebook.json`; `pipelineOn: false` turns the offer off.

## Context
Tim, 2026-12-15: he is fine with Timoney saying something has not been built yet, but does not want him implying that Tim can't. He asked for the pipeline evaluator to give an ETA on a demo prototype and offer a time for the visitor to come back and view it. Then: "put a strict filter on what gets passed to the Prototype Pipeline. I don't want to build anything anybody asks for automatically, only if they are willing to come back and take a look", and "Still keep track of everything asked for though". This supersedes the "check back next week" line of ADR-004 and narrows ADR-005.

## Decision
1. **No "can't".** The gate rejects, always, any segment that says or implies Tim cannot do something (`implies-cant`), in a `say` or a `claim`, with or without a gap. Fixed lines are tested against the same pattern.
2. **Two stores.** Every ask goes to `gaps` (tracked). A separate `pipeline` collection holds work orders. The worker reads only `pipeline`.
3. **The estimate.** After the gate approves a not-yet ask, a quick-tier evaluator returns a size and a one-sentence demo. Code maps size to days (`bench.etaDays`) and writes the date into a fixed line. The model never states the estimate.
4. **The filter.** `pipelineVerdict` admits an ask only if the pipeline is on, the kind is not-yet, the evaluator sized it, a visitor booked a time to come back for that ask, and the size is not in `bench.holdForTim`. `makeWorkOrder` throws without a sizing and a matching viewing. Held asks wait for Tim, who can send them through from the Bench drawer.
5. **He says only what was saved.** The booked line is spoken after both writes succeed. Otherwise he says the booking did not save, or that Tim decides first.
6. **Tim approves before anything is shown.** The worker stops at `awaiting-tim`. Only Tim sets `ready`.

## Alternatives Considered
- **Build everything asked for** (the first reading of ADR-005): rejected by Tim. It spends work on visitors who will never look.
- **One collection with a status field:** the worker would see every ask, so one bad query would build unbooked work. Two collections make the filter physical.
- **Let the model state the estimate:** a number in free text is exactly what the gate exists to stop.
- **Collect an email to notify the visitor:** breaks the Upwork-safe door and adds personal data. A ticket and a time need neither.

## Consequences
- **Positive:** Tim's three rules are enforced by code and tests, not by a prompt. The booking is a small commitment that filters idle asks.
- **Negative:** One more model call on a not-yet turn. Booked time slots are fixed (10:00, 14:00, 19:00 in the visitor's clock).
- **Risks:** The scheduled worker is new. If it is down, tickets show "running late" rather than a demo. The preview remembers tickets per database, not per visitor; a public door needs per-visitor tickets (slice S2).

## Traceability
- **Planner element(s):** integrity rule 3 (no promises he cannot keep), the bench.
- **Affected modules:** `core/bench.ts`, `core/gate.ts`, `core/session.ts`, `core/prompt.ts`, `core/phrases.ts`, both store adapters, the site door, `bench/WORKER.md`.
- **Affected contracts:** `GapEvent` (ticket, sizing, readyAt), `Viewing`, `WorkOrder`, `BenchPolicy`, `StorePort`, `FixedLines.gap`, `FixedLines.viewing`.
- **Related ADRs:** 003, 004, 005.
