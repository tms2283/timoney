# Timoney

Timoney (said "Tih-muh-nee") is the public persona agent for Tim Schmoyer's AI engineering
business: an AI salesman who can state a fact about Tim only by citing a ledger of facts
with evidence. Code checks every reply before a visitor sees or hears it.

- Design plan: https://claude.ai/artifact/4DJZbrzrJ9MHDQhzjoR4iw
- Build blueprint: [docs/blueprint.md](docs/blueprint.md)
- Decisions: [docs/adr/](docs/adr/)

## Run it

```
npm install
npm run check        # type check, tests, build the door
```

`dist/index.html` is the company-site door as one file. It is published as a private
Claude artifact, which supplies the model, storage and a stand-in voice.

## What is built (0.1)

The core (`src/core`): ledger, reply contract, truth gate, gap tracker, turn engine.
One door (`src/doors/site`): chat, a receipt per reply, fact approvals, the bench list,
the machine view. Tests include replies a jailbroken model might produce.

## What is not built yet

His own voice and face, the switch-sides act, the agent door's protocols, the bench
worker that turns gaps into prototypes, and a public page. See the blueprint, phase 5.

## Editing what he may say

- `seed/ledger.draft.json`: the facts. Every one needs evidence.
- `seed/rulebook.json`: door rules and every fixed line (opening, promises, fallback).
- `seed/character.json`: voice rules and registers.
