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

## What is built (0.3)

The core (`src/core`): ledger, reply contract, truth gate, gap tracker, bench, turn engine.
One door (`src/doors/site`): chat, a receipt per reply, fact approvals, the bench view,
the machine view. Tests include replies a jailbroken model might produce.

Three of Tim's rules are enforced in code (ADR-010):

- He may say something is not built yet. He may never say or imply Tim can't.
- Every ask he cannot answer from the ledger is written down.
- Nothing is built because somebody asked. A not-yet ask gets a size and an estimate
  from the evaluator and a claim ticket. Only when the visitor books a time to come back
  does it become a work order, and large ones wait for Tim. A scheduled worker
  (`bench/WORKER.md`) builds a demo from each work order and stops for Tim's approval.

## What is not built yet

His own voice and face, the switch-sides act, the agent door's protocols, and a public
page. The scheduled worker has not completed a real build yet. See the blueprint, phase 5.

## Editing what he may say

- `seed/ledger.draft.json`: the facts. Every one needs evidence.
- `seed/rulebook.json`: door rules, every fixed line (opening, not-yet lines, booking lines,
  fallback) and the bench settings (estimate days by size, sizes held for Tim, daily cap).
- `seed/character.json`: voice rules and registers.
