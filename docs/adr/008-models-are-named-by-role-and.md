# ADR-008: Models are named by role and tier; voice is a wrapper around gated text

**Status:** Accepted
**Date:** 2026-12-15
**Deciders:** Master Builder (Claude); Tim to review
**Confidence:** Medium, pending the bake-off.
**Reversibility:** Easy

## Context
The plan wants the best model per layer and expects them to change. A voice that improvises its own words would bypass the gate.

## Decision
The core asks for `quick`, `default` or `complex`. v0.1 drafts on `default` and runs the second reader on `quick`. Adapters map tiers to models. Voice in is speech to text into the engine; voice out is text to speech of gated lines. v0.1 uses the artifact's stand-in voice, labelled as such.

## Alternatives considered
- Hard-code model ids in the core: every model change becomes a core change.
- Speech-to-speech model as the mind: no pre-speech check today.

## Consequences
- **Positive:** Swapping a model or a voice is one adapter.
- **Negative:** Turn-based voice, not full duplex.
- **Risks:** The bake-off may show full duplex is worth a different gate design; that would be a new ADR.

## Traceability
- **Planner element(s):** Mind, voice and face replaceable; truth is a gate, lifelikeness is the score
- **Affected modules:** adapters/*
- **Affected contracts:** MindPort.tier
- **Related ADRs:** 006
