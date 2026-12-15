# ADR-004: Lines that make a commitment come from the rulebook, not the model

**Status:** Accepted
**Date:** 2026-12-15
**Deciders:** Master Builder (Claude); Tim to review
**Confidence:** High
**Reversibility:** Easy

## Context
Rule 1 needs the AI disclosure in the first sentence. Rule 3 forbids promises he cannot keep. A model asked to say these will sometimes vary them.

## Decision
The opening line, the three check-back promises, the could-not-log line and the fallback lines are fixed strings in `seed/rulebook.json`. The gate adds them. The promise line is chosen after the outbox write returns.

## Alternatives considered
- Ask the model to include them: unverifiable wording.
- Hard-code them in the gate: Tim could not edit the copy without a code change.

## Consequences
- **Positive:** The lines that carry legal and trust weight are exactly what Tim approved.
- **Negative:** Slightly stiffer joins between model text and fixed text.
- **Risks:** Copy going stale; it is one file.

## Traceability
- **Planner element(s):** Integrity rules 1 and 3; the bench
- **Affected modules:** core/gate.ts, seed/rulebook.json
- **Affected contracts:** Rulebook.lines
- **Related ADRs:** 003, 005
