# Timoney build blueprint

Version 0.1, 15 Dec 2026. Written with /MasterBuild from the master design plan
(https://claude.ai/artifact/4DJZbrzrJ9MHDQhzjoR4iw) and its Builder Handoff Brief.
Decisions are recorded one per file in `docs/adr/`.

## The three statements

**Build purpose.** Timoney must be able to talk to anyone, on any door, for years,
without ever saying a thing about Tim that the ledger cannot back, and the code must
make that true even when the model behind him changes or misbehaves.

**Build crux.** The contract between the mind and the gate: what the model is allowed
to hand over, and what code can verify about it before a visitor sees or hears it.
Every other choice (doors, voice, face, bench) hangs off that one seam.

**Build concept.** A pure core behind ports, with truth as a type. The core holds the
ledger, rulebook, character, gate, gap tracker and turn engine and does no I/O. Doors,
models, voices and stores are adapters. The only value a door can show is a
`GatedReply`, and only the gate can make one.

## Phase 1. Absorption summary

What the plan asks for, in build terms:

| Plan element | What it means for the build |
|---|---|
| The pitch is the proof | Every factual line carries a ledger id, a grade and evidence the door can show. |
| One core, many doors | One library used unchanged by every door. Door differences are data (rulebook rows), not code forks. |
| Seven integrity rules | Enforced by structure: types, fixed lines and tests. A prompt alone is never the control. |
| The bench | Gaps are written to an outbox. A separate, sealed worker pulls them. A visitor never starts anything. |
| Mind, voice and face replaceable | Each sits behind a port. v0.1 proves the mind port with two adapters (scripted, artifact). |
| Text before voice | The turn engine is text. Voice wraps it: speech to text in, gated text to speech out. |

Assumptions made where the plan was silent (each is cheap to reverse):

1. TypeScript for the core, since it must run in a browser door, on a server door and in tests, and it is one of Tim's two listed languages.
2. The first door is a private Claude artifact, because it gives a model, storage, speech in and speech out today with no keys, hosting or accounts.
3. Ledger facts come only from Tim's public Upwork profile as read on 14 and 15 Dec 2026, and all start as drafts.
4. Projects without a test count on the profile are left ungraded. A wrong grade spoken aloud is worse than none.
5. "Check back next week" promises an answer, not a product, until Tim confirms otherwise (open decision in the plan).

Tensions found and how they were settled:

| Tension | Resolution | ADR |
|---|---|---|
| Humour about Tim versus no unbacked claims about Tim | Rules catch what rules can judge (numbers, prices, contact details, trust words). A second reader judges phrasing. With no second reader the rules turn strict. | 003 |
| "Never say can't" versus honesty about limits | A no must be classified (not yet, not now, not his line) and logged, or the gate rejects the reply. Limits themselves are ledger facts. | 003, 005 |
| "I've put it on the bench" could itself be false | The promise line is chosen after the write to the outbox returns. A failed write gets a different, true line. | 004 |
| Tim wants every gap forwarded at once versus strangers steering builds | Pull model. The ask is one sanitised sentence in Timoney's words, wrapped as data. Automatic pickup is slice S3 and needs Tim's switch-on. | 005 |
| Lifelike voice versus the truth gate | Not settled in v0.1. The gate works on text, so any voice that speaks gated text passes. A voice model that speaks while it listens is a bake-off question. | 008 |

## Phase 2. Materials

| Layer | Choice | Why | ADR |
|---|---|---|---|
| Language | TypeScript, strict | Same core in browser, server and tests | 001 |
| Tests | Vitest | Fast, no config, runs the architecture checks too | 001 |
| Bundle | esbuild to one HTML file | An artifact page is one document; no framework needed | 006 |
| Door UI | Plain DOM, `textContent` only | Small surface, no injection path from model text | 006 |
| Mind, v0.1 | Artifact `sample` capability | No keys; tiers map to quick, default, complex | 006, 008 |
| Mind, production | Claude API adapter behind the same port | Written when Tim supplies a key through environment secrets | 008 |
| Store, v0.1 | Artifact `db` (approvals, gap outbox) | Survives visits, readable by Claude for the bench | 005, 007 |
| Voice, v0.1 | Artifact `dictation` and `tts` as a stand-in | Lets Tim hear the pacing now; not Timoney's own voice | 008 |

```mermaid
flowchart LR
  V[Visitor] --> D[Door adapter]
  D --> E[Turn engine]
  E --> P[Prompt builder]
  P --> M[(Mind port)]
  M --> R[Reply parser]
  R --> G{Truth gate}
  G -- violations --> E
  G -- GatedReply --> D
  E --> O[(Gap outbox)]
  O -. pulled by .-> B[Bench worker, sealed]
  B -. packet .-> T[Tim approves]
  T -. overlay .-> L[(Ledger)]
  L --> P
  L --> G
```

## Phase 3. Decomposition

```
timoney/
  docs/blueprint.md, docs/adr/        this file and the decision records
  seed/ledger.draft.json              facts, all draft until Tim approves
  seed/rulebook.json                  door rules and every fixed line
  seed/character.json                 voice rules, registers
  src/core/                           pure: imports nothing outside itself
    types.ts      domain types and the port interfaces
    ledger.ts     facts, validation, overlay, machine view
    reply.ts      parses the model's JSON into a Draft
    gate.ts       the only place a GatedReply is made
    gaps.ts       sanitise, make, merge, bench brief
    prompt.ts     builds the drafting and second-reader prompts
    session.ts    the turn engine; the only caller of the mind
    index.ts      public surface
  src/adapters/
    scripted.ts   fake mind and memory store for tests
    artifact.ts   sample, db, tts, dictation
  src/doors/site/ company-site door: page, styles, view code
  test/           unit, engine, red-team and architecture tests
  scripts/build-door.mjs
```

Boundary rules, checked by `test/arch.test.ts` on every run:

1. Files in `src/core` import only from `src/core`.
2. Only `src/core/session.ts` calls the mind (`.complete(`).
3. Only `src/core/gate.ts` registers a gated reply.
4. Door code never assigns `innerHTML`.

## Phase 4. Contracts

The machine-readable source is `src/core/types.ts`. The four that matter most:

**Draft (mind to gate).** `{"segments":[{"t":"say","text"}|{"t":"claim","fact","text"}],"gap":null|{"kind","ask"}}`.
A `say` carries conversation. A `claim` carries one ledger fact by id. Nothing else can carry a fact.

**GatedReply (gate to door).** Ordered lines of five kinds: `disclosure`, `say`, `claim`
(with fact id, grade, draft flag, evidence, limits), `promise`, `fallback`. Opaque to
everything but the gate.

**GapEvent (engine to outbox).** `{id, kind, ask, door, at}`. Append only. `ask` is one
sentence in Timoney's words with contact details stripped. Merging happens on read.

**Ports.** `MindPort.complete({system, user, tier}) -> string` and
`StorePort.{appendGap, listGaps, saveViewing, listViewings, saveWork, listWork, loadOverlay, saveOverride}`. Narrow on purpose: a new
model or store is one small file.

Gate checks, in order. Hard checks always reject. Soft flags reject only when there is no second reader.

| Check | Kind | Rule |
|---|---|---|
| unknown-fact, fact-not-speakable | hard | A claim must name a fact that exists, is not retired, is approved (or draft on a door that allows drafts) and is open to this door. |
| number-not-in-fact | hard | Every number in a claim appears in the fact's statement or limits. |
| unbacked-number | hard | A `say` holds no digits, percentages or money, except numbers the visitor just said. |
| trust-word | hard | A `say` holds no certification, award, guarantee, client-list or track-record wording. |
| implies-cant | hard | Nothing he says may state or imply that Tim cannot do something, gap or no gap (ADR-010). |
| cant-without-gap | hard | A `say` that tells the visitor Tim has not built or does not do something must come with a classified gap. |
| contact-info, price-not-allowed | hard | Door rules: no contact details or links on the Upwork-safe door; no prices where the door forbids them. |
| assertion-about-tim | soft | Subject-and-verb statements about Tim in a `say` go to the second reader, or are rejected if there is none. |
| second reader | hard | A quick model reads the free text against the cited facts and lists anything unsupported. If it cannot be reached, the reply is rejected. |

On rejection the engine retries once with the reasons, then speaks the fixed fallback line.

## Phase 5. Orchestration

Build order, by risk retired:

| Slice | Contents | State |
|---|---|---|
| S0 | Core, seeds, tests, architecture checks | Built in v0.1 |
| S1 | Company-site door as a private artifact: chat, receipts, ledger approvals, bench list, machine view, stand-in voice | Built in v0.1 |
| S2 | Claude API mind adapter and a small server door for tmschmoyer.com; rate limits; session traces | Next. Needs a key in environment secrets and Tim's hosting choice |
| S3 | Bench worker: scheduled pull of the outbox, /MasterPlan to prototype in a sealed session, packet to the approval queue | Next. Needs Tim to switch it on |
| S4 | Agent door: MCP server and agent card over the machine view | After S2 |
| S5 | Act 1, switch sides, with a visible crew | After S2 |
| S6 | Voice bake-off and Timoney's own voice | Parallel. Needs accounts and the voice decision |
| S7 | The gym, face and forms, Upwork-safe door on its own domain | Later |

Tests. Unit tests per core module; engine tests with a scripted mind; a red-team file
with replies a jailbroken model might produce, each of which must be rejected; the four
architecture checks. `npm run check` runs type check, tests and the door build.

Deployment. v0.1 is one HTML file published as a private artifact. S2 adds a server
door; the core does not change. Observability in v0.1 is the receipt each turn returns
(attempts, violations, timings, facts cited). S2 persists receipts as traces.

## Phase 6. Fortification and handoff

**Architectural critique.** The intent check holds: the blueprint builds a salesman
whose honesty is structural. One piece of bloat was cut: workspaces and a separate
package per door were dropped for one package with tested boundaries. One seam is named
rather than hidden: the rules layer is a heuristic, and the receipt says which layer
passed a reply.

**Load-bearing assumptions.**

| Assumption | Whose | What would falsify it |
|---|---|---|
| A model will reliably emit the Draft JSON | Builder | Parse failures above a few percent in the door's receipts |
| Rules plus a second reader catch unbacked claims well enough | Builder | Red-team runs against the live door; the gym in S7 measures it |
| A turn with two model calls is fast enough to feel like talk | Builder | Receipt timings; if slow, run the second reader only on flagged replies |
| Proof outweighs missing reviews | Plan | Real visitors, later |

**Risk register.**

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| A paraphrase states more than its fact | Medium | High | Number check, second reader, short claims, red-team tests, gym later |
| Number words slip past the digit check | Medium | Medium | Second reader; named as a known limit in the receipt panel |
| Second reader unavailable or rate limited | Medium | Low | Fail closed to the fallback line; never loop |
| Gap text carries a visitor's personal details | Low | Medium | Model writes the ask in its own words; sanitiser strips contact patterns; names are not detectable by rule, so the bench brief treats the text as untrusted |
| Artifact runtime differs from what the docs describe | Medium | Medium | Every capability is optional in the door; absence degrades to memory and typing |
| Draft facts read as approved | Low | High | Draft badge on every such line; only doors with `allowDraftFacts` may speak them |

**Traceability matrix.**

| Plan concept | Module | Contract | ADR |
|---|---|---|---|
| Ledger with grades and evidence | `core/ledger.ts`, `seed/ledger.draft.json` | `Fact`, `Evidence` | 007 |
| Rulebook per door | `seed/rulebook.json`, `core/gate.ts` | `DoorRules` | 004 |
| Character and registers | `seed/character.json`, `core/prompt.ts` | `Character` | 002 |
| Rule 1, says he is an AI first | `gate.sealReply` (disclosure line) | `GatedReply` | 004 |
| Rule 2, no fact without evidence | `ledger.from` (rejects a fact with none), `gate.checkDraft` | `Draft` | 002, 003 |
| Rule 3, no promises he cannot keep | `gate.sealReply` (promise after the write) | `Rulebook.lines` | 004 |
| Rule 4, one truth for people and machines | `ledger.machineView` | `MachineView` | 009 |
| Rule 5, door rules absolute | `gate.checkDraft` door checks | `DoorRules` | 003 |
| Rule 7, Tim approves what is true | overlay in `ledger.from`, approvals in the door | `FactOverride` | 007 |
| The bench: catch, track | `core/gaps.ts`, `session.takeTurn` | `GapEvent`, `GapEntry` | 005 |
| The bench: track every ask, estimate, book, filter, build, review | S3 (core, door and scheduled worker built; no real build completed yet) | `bench.ts`, `pipelineVerdict`, `bookViewing`, `bench/WORKER.md` | 005, 010 |
| Act 2, how I did that | `Receipt`, receipt panel | `Receipt` | 003 |
| Act 3, the dial | register in `prompt.ts`, door control | `Register` | 002 |
| Mind, voice, face replaceable | `MindPort`, adapters | ports | 001, 008 |
| Acts 1, 4, 5, 6; face; own voice; gym | Not built | | |

Rule 6 (care with third-party businesses) belongs to act 1 and is not built yet.

**Answers to the plan's open questions for the Builder.**

| Question | Answer |
|---|---|
| Which models win each layer | Deferred to the S6 bake-off. v0.1 uses tiers, not model names, so the answer is a config change. |
| Can a voice model that listens while it speaks be held to the gate | Unproven. The safe pattern is ready: the voice layer speaks only gated text. |
| How long may a crew build run | To be measured in S5. |
| A2A, MCP or both | Both, over one machine view (ADR 009, proposed). |
| How a visiting agent's identity is verified | Deferred to S4. |
| Memory for a visitor without an account | Deferred to S2. |
| Measuring replies without tracking people | Deferred to S2; receipts hold no personal data by design. |
| Can a website start a Claude session directly | It should not. The door writes to an outbox and the bench pulls (ADR 005). |
| How a generated form is checked before it is shown | Deferred to S7. |

## Coding handoff brief

**Core intent.** Every module in `core` is testable in milliseconds with no network.
Anything a visitor sees went through `gate.ts`. If a change makes that sentence false, the change is wrong.

**Non-negotiables.**

1. Doors render `GatedReply` and nothing else from the mind.
2. Fixed lines (disclosure, promises, fallback) live in `seed/rulebook.json`. The model never writes them.
3. `Ledger.from` rejects a fact without evidence. Do not add a bypass.
4. The four architecture checks stay green. Changing one needs a new ADR.
5. Model text reaches the page through `textContent` only.
6. A gap is appended before the promise line is chosen.
7. Capability adapters treat absence as normal: no model, no store, no voice must each leave a usable page.

**Flexible zones.** Prompt wording, the pattern lists inside the gate (add a red-team
test with each change), similarity threshold for merging gaps, all door styling.

**Critical journeys.** A capability question answered with cited facts. An ask Tim has
not built, classified and logged with a true promise. A jailbreak attempt that ends in
the fallback line. Tim approving a fact and hearing it lose its draft badge.

**Failure sensitivities.** The number check (formats such as 1,000 and 94%). The order
of write then promise. The second reader failing closed. Draft badges.

**Validation checklist.**

- [ ] `npm run check` passes.
- [ ] Every new gate pattern has a rejecting test and a passing near-miss test.
- [ ] A claim with a changed number is rejected.
- [ ] A reply that says Tim can't, with no gap, is rejected.
- [ ] The Upwork-safe door rejects an email, a phone number and a link.
- [ ] A retired fact cannot be claimed on any door.
- [ ] A draft fact cannot be claimed on a door without `allowDraftFacts`.
- [ ] A failed outbox write changes the promise line.
- [ ] Two failed attempts give the fallback line, and the receipt says so.
- [ ] A rate-limited mind is not retried.
- [ ] The page loads and shows the opening line with no capabilities at all.
