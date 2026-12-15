# ADR-007: Seed facts are drafts, and Tim's approvals are an overlay

**Status:** Accepted
**Date:** 2026-12-15
**Deciders:** Master Builder (Claude); Tim to review
**Confidence:** High
**Reversibility:** Easy

## Context
Rule 7: Tim approves anything that changes what is true. The only verified source so far is his public Upwork profile.

## Decision
`seed/ledger.draft.json` ships every fact as `draft`. A door speaks drafts only if its rules set `allowDraftFacts`, and marks each one. Tim's approve, retire and grade choices are stored as an overlay keyed by fact id and applied by `Ledger.from`.

**Update, 2026-12-15.** Tim asked Claude to use its own judgement on the first review. The seed file now records those decisions (all facts approved; the Upwork rate limited to the Upwork-safe door). The overlay remains the way Tim changes any of them.

## Alternatives considered
- Ship facts as approved: breaks rule 7.
- Ship an empty ledger: nothing to try.

## Consequences
- **Positive:** Tim can review facts by talking to them; the seed file stays a reviewable diff.
- **Negative:** Two sources to merge.
- **Risks:** Draft mode left on for a public door; the public rulebook rows set it false.

## Traceability
- **Planner element(s):** Ledger; rule 7; approval queue
- **Affected modules:** core/ledger.ts, seed/ledger.draft.json
- **Affected contracts:** Fact, FactOverride
- **Related ADRs:** 003
