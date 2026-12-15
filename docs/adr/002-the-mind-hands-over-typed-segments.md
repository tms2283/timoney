# ADR-002: The mind hands over typed segments, and a fact can travel only as a ledger id

**Status:** Accepted
**Date:** 2026-12-15
**Deciders:** Master Builder (Claude); Tim to review
**Confidence:** High. It is the smallest contract that lets code check a claim.
**Reversibility:** Costly, since prompts, gate and tests all depend on it.

## Context
Free text cannot be verified by code. The plan requires that no fact is spoken without passing the ledger check, by structure and not by instruction.

## Decision
The model returns JSON: `say` segments for conversation and `claim` segments that each name one ledger fact by id. An optional `gap` classifies a no. The parser rejects anything else.

## Alternatives considered
- Free text with a fact-checking model afterwards: the checker becomes the only control and has no ids to check against.
- Templated facts only, with no paraphrase: safest, and lifeless; kept as the fallback behaviour.
- Tool calls per fact: same guarantee, slower, and not available in every runtime.

## Consequences
- **Positive:** Claims are checkable and citable; the receipt and the machine view fall out for free.
- **Negative:** The model must be coaxed into JSON; paraphrase can still overstate, so the number check and second reader exist.
- **Risks:** Parse failures; watch them in receipts.

## Traceability
- **Planner element(s):** No fact without evidence; the pitch is the proof
- **Affected modules:** core/reply.ts, core/prompt.ts
- **Affected contracts:** Draft
- **Related ADRs:** 003
