# ADR-001: The core is pure and sits behind ports, in one package with tested boundaries

**Status:** Accepted
**Date:** 2026-12-15
**Deciders:** Master Builder (Claude); Tim to review
**Confidence:** High, because the same core already runs in tests and in the browser door.
**Reversibility:** Moderate

## Context
The plan needs one ledger, character and rulebook behind every door, and a mind, voice and face that can each be replaced. Doors will run in a browser, on a server and inside agent protocols.

## Decision
The core (`src/core`) does no I/O and imports nothing outside itself. Models and stores are reached through two narrow ports defined in `core/types.ts`. Everything lives in one TypeScript package; `test/arch.test.ts` enforces the boundaries.

## Alternatives considered
- A package per door with npm workspaces: more ceremony than a four-rule test, with no extra safety at this size.
- A Python core: cannot run in a browser door without a server.
- Framework-first (an agent framework owning the loop): hides the seam the whole design depends on.

## Consequences
- **Positive:** One small library to reason about; adapters are tiny.
- **Negative:** Boundaries are enforced by a test, not by the package manager.
- **Risks:** If the package grows several doors with different dependencies, split it then.

## Traceability
- **Planner element(s):** One core, many doors; mind, voice and face replaceable
- **Affected modules:** core/*, adapters/*
- **Affected contracts:** MindPort, StorePort
- **Related ADRs:** 003, 006
