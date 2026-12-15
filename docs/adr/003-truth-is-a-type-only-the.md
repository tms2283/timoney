# ADR-003: Truth is a type: only the gate can make a reply, with rules first and a second reader after

**Status:** Accepted
**Date:** 2026-12-15
**Deciders:** Master Builder (Claude); Tim to review
**Confidence:** Medium. The structure is sound; the pattern lists and the second reader are heuristics that need red-team data.
**Reversibility:** Moderate

## Context
A door must be unable to show unchecked text, and the check must hold when the model is jailbroken. Rules cannot judge every sentence; humour about Tim is part of the character.

## Decision
`GatedReply` can only be constructed in `core/gate.ts` (unexported brand plus a runtime registry). Hard rules always reject. Soft flags go to a second reader, a quick model that compares free text with the cited facts. With no second reader the soft flags reject. If the second reader cannot be reached the reply is rejected. One retry, then the fixed fallback line.

## Alternatives considered
- Rules only: blocks most jokes about Tim or lets vague claims through.
- Second reader only: no deterministic floor, and a model checking a model.
- No gate, strong prompt: instruction is not structure.

## Consequences
- **Positive:** A deterministic floor that holds whatever the model does; strictness rises when judgment is missing.
- **Negative:** Two model calls per turn; some honest replies are rejected and retried.
- **Risks:** False confidence in the heuristics. The receipt names which layer passed each reply.

## Traceability
- **Planner element(s):** Integrity rules 2, 3, 5; act 2
- **Affected modules:** core/gate.ts, core/session.ts
- **Affected contracts:** GatedReply, Violation, Receipt
- **Related ADRs:** 002, 004
