# Class and effort for a task

## Classes
- **low-level**: simple naming, sorting, extraction, short summaries of given text. No judgement, no multi-step work, no unattended tools.
- **mid-tier**: bounded work that is checked: documents, web research, mechanical edits, collecting for another agent.
- **SOTA**: hidden difficulty, code that has to work, science, review, long unattended work, anything costly to get wrong. Wasted where mid-tier does the same.

## Effort
- **low**: lookups, simple app calls, one-line edits. Skips checks.
- **medium**: normal for clear, bounded work.
- **high**: adds verification and edge cases. Default for hard work.
- **xhigh**: long chains of reasoning, unknown causes. Often clearly slower for a small gain.
- **max**: one hard open problem, or a cause that survived xhigh. Gains vary and can reverse.

## Rules, in order
1. Judge the hardest work that is really asked for, also in a short prompt or for a helper, and take its table row. "Up when" beats "down when".
2. Add the signs below, but only those that the row does not cover already. Each raises the class one step, or at SOTA the effort one step, never above xhigh.
3. Floors come last and beat every "down when": what they name gets at least SOTA, high. They add no steps.
4. Instead of mid-tier with xhigh or max: SOTA, high. Instead of low-level above high: mid-tier, medium.
5. Tie: the higher class, then the higher effort, but never max.
6. Higher is NOT better, so do not raise: routine review of a small change above medium (more false alarms); collecting sources above high; simple, structured or mechanical work, however long (drifts from the instruction); conversation above medium; unattended runs to max.

## Table
E = measurements support the class. J = judgement. Exact efforts are judgement.

| Kind of work | Class, effort | Up when | Down when | |
|---|---|---|---|---|
| Small code change, clear spec, tests | SOTA, medium | shared state, permissions, security: high | text or style only: mid-tier, medium | J |
| Feature across several files | SOTA, high | 10+ dependent files, concurrency, security: xhigh | - | E |
| Bug, outage, slowness, leak | SOTA, high | cause unknown, intermittent, concurrency: xhigh | cause known and local, with a test: as a small change | E |
| Science: design, derive, analyse, check a claim | SOTA, xhigh | one hard open problem: max | only rerun or plot what is prescribed: mid-tier, medium | E |
| Review: paper, code, security | SOTA, high | a miss is costly: xhigh | routine review of a small, low-risk change: mid-tier, medium | J |
| Scientific writing; claims across documents | SOTA, high | numbers must agree across documents: xhigh | cutting, style, formatting: mid-tier, high | J |
| Unattended run of hours to days | SOTA, high | must diagnose and decide, not only watch: xhigh | - | J |
| Web research, many sources | mid-tier, high | sources conflict, or it feeds a decision: SOTA, high | one item, few sources: medium | J |
| Operations: machines, disks, backups, jobs | SOTA, high | - | read-only checks, easily undone installs: mid-tier, medium | J |
| Documents, summaries, organising | mid-tier, medium | technical content must be right: high | one short summary: low-level, medium | E |
| Question or lookup | mid-tier, low | advice with trade-offs: medium; thinking an idea through: SOTA, medium | - | J |
| App call: name, sort, tag | low-level, low | must judge importance: mid-tier, medium | - | J |
| Helper for another agent | as its own work | - | only collects: mid-tier, medium | J |

## Floors: at least SOTA, high
- Risky deletes, overwrites, migrations; backups, credentials, production.
- Published, or acted on, without another check.
- Hours without a person; handover to a successor.

## Signs that raise
- Parts that depend on each other; concurrency.
- Vague goals that hide design decisions: "make robust", "clean up".
- Nothing can check the result.

## Signs that do NOT raise
- Long but mechanical, or many items handled alike.
- Scientific words around a lookup, a conversion or a plot of given data.
- Urgency without a concrete risk. A large codebase when the change is local.

## Examples
- Rename a config key in 60 YAML files -> mid-tier, medium. Mechanical; length is not difficulty.
- Add a copy button like the one next to it, with a test -> SOTA, medium. Small, clear, tested.
- Checkout double-charges under load, why? -> SOTA, xhigh. Unknown cause, concurrency, money.
- Delete old database snapshots -> SOTA, high. Irreversible; must check before acting.
- Year Hubble launched, with source -> mid-tier, low. A lookup, though it sounds scientific.
- Compare five e-bikes from German and Japanese reviews -> mid-tier, high. Many sources.
- Watch a 30-hour labelling pipeline, score by a fixed rubric -> SOTA, high. Unattended, but nothing to decide.
- Tag a note with one of eight labels -> low-level, low. Tiny classification.
- Prove or refute a bound in a draft lemma -> SOTA, max. One hard open problem.
