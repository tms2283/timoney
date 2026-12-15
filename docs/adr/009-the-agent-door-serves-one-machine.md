# ADR-009: The agent door serves one machine view over MCP and an agent card

**Status:** Proposed
**Date:** 2026-12-15
**Deciders:** Master Builder (Claude); Tim to review
**Confidence:** Low. Protocol choice is cheap to revisit and nothing is built beyond the view.
**Reversibility:** Easy

## Context
Rule 4: one truth for people and machines. Visiting agents need structured, complete, cited answers with no personality.

## Decision
`Ledger.machineView(door)` returns the speakable facts with grades, status, evidence and limits. v0.1 shows it in the door. Slice S4 serves the same object through an MCP server and an A2A agent card.

## Alternatives considered
- A separate agent knowledge base: two truths.
- A2A only or MCP only: both are in use; the view is the same.

## Consequences
- **Positive:** Nothing to keep in sync.
- **Negative:** None yet.
- **Risks:** Identity of visiting agents is unsolved.

## Traceability
- **Planner element(s):** Selling to AI agents; rule 4
- **Affected modules:** core/ledger.ts
- **Affected contracts:** MachineView
- **Related ADRs:** 001
