# ADR-005: The bench is an outbox that a sealed worker pulls from

**Status:** Accepted
**Date:** 2026-12-15
**Deciders:** Master Builder (Claude); Tim to review
**Confidence:** High for the outbox; medium for the worker, which is not built.
**Reversibility:** Moderate

## Context
Tim wants every gap forwarded to Claude at once and built to a prototype. The plan requires that a visitor's ask is information, never an instruction, and that the workshop can touch nothing live.

## Decision
The engine appends a `GapEvent` to an outbox. Nothing a visitor does starts a session. A scheduled bench worker (slice S3) reads new events, merges similar ones, wraps each as quoted data with `benchBrief`, and runs /MasterPlan to a prototype in a fresh session with no access to the ledger, the site or Tim's accounts. Its packet goes to Tim's approval queue.

## Alternatives considered
- The website fires a Claude session directly: a public trigger that strangers can pull, with their text in the prompt.
- Email Tim each gap: not automatic, and no prototype.
- Queue service now: needed in S2, premature in a private preview.

## Consequences
- **Positive:** The trust boundary is a data table; forwarding can be minutes, not instant, without changing the promise.
- **Negative:** 'At once' becomes 'at the next pull'.
- **Risks:** A flood of asks; the worker merges and caps builds per day.

## Traceability
- **Planner element(s):** The bench; rule 7
- **Affected modules:** core/gaps.ts, core/session.ts
- **Affected contracts:** GapEvent, GapEntry, benchBrief
- **Related ADRs:** 004
