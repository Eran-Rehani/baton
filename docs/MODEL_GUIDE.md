# Model class and effort level: what the measurements say

Research done on 2026-12-28. Written by Claude Fable 5.2 on xhigh and checked by GPT-6.3-Astra on xhigh, see [section 10](#10-independent-check-and-what-it-changed). Companion files: `core/guide/GUIDE.md` (text for the suggesting model) and `core/guide/models.json` (classes and effort words per provider).

## 1. Method and limits

- Sources were read on 2026-12-28: vendor documentation and system cards, and independent measurement sites. Source keys such as [I1] refer to section 9.
- Pages were read through a fetch tool that extracts text with a small model, so each number could be misread. The Artificial Analysis (AA) figures were cross-checked against the Anthropic system card and launch page, which quote the same index; the index scores agreed everywhere they overlapped. The Opus 5.6 / Sonnet 5.6 system card was read directly as text.
- "Vendor" below means the company measured its own model. "Independent" means a third party ran it. Where both exist, the independent number is used.
- Nearly all same-model effort sweeps come from two places: the AA Intelligence Index (independent, one composite index) and Anthropic's own documentation (vendor, often single runs, previous model generation). OpenAI and Google publish almost no per-effort numbers.
- I am a Claude model. Wherever an independent number exists, the placement follows it, also where it goes against Claude models (for example Fable 5.2 behind Opus 5.6, Opus 5.6 behind older models on office work).

## 2. What the effort words do

**Anthropic** [A1][A5]. Five levels on all current models. Effort changes thinking, the number of tool calls and how much is verified, not only thinking time. Low: "fewer and terser tool calls"; the model "checks its work less" and is likelier to skip a search or stop early. Defaults: medium for Opus 5.6, Sonnet 5.6, Haiku 5.5; high for Fable 5.2 on the API. Anthropic's own advice: Fable 5.2 "most of the gain in capability is already present at high"; max "often for only a small gain"; Sonnet 5.6 at max "can use many more tokens for no gain"; Claude Code documentation: max "may show diminishing returns and is prone to overthinking".

**OpenAI** [O1][O2][O3]. low, medium, high, xhigh, max; default medium. xhigh: "only use when your evals show a clear benefit". "Most tasks do not need Max or Ultra."
- **ultra**: maximum reasoning plus subagents that handle separate parts in parallel; to be chosen when work "can be divided into meaningful parts". No measurement of ultra was found anywhere.
- **persistent**: OpenAI's documentation calls it a mode, not an effort level, although the Codex CLI lists it with the levels. The model keeps working toward a goal for hours, rests between checks without using tokens, and the effort is fixed while it is on. It "can use substantially more tokens on some tasks".

**Google** [G1][G2]. Neon, Helium, Hydrogen: low to xhigh, default high. Carbon: low to high, default medium. No max. Google warns that xhigh "increases latency and token use and can cause overthinking" on simple prompts such as extraction, and advises "the lowest thinking_level that meets your quality bar".

**Local**. Only gpt-oss:20b has levels (low, medium, high) [O5].

## 3. Measurements

### Table 1. Same model, different effort: AA Intelligence Index v5.1.1

Independent [I1], read 2026-12-28. The index averages knowledge work, coding, science and general knowledge. Time and tokens are per index task, lowest to highest level.

| Model | low | medium | high | xhigh | max | Minutes per task | Output tokens per task |
|---|---|---|---|---|---|---|---|
| Claude Opus 5.6 | 59 | 59 | 61 | 62 | 65 | 4.5 / 4.9 / 6.4 / 9.8 / 27.5 | 31k / 34k / 45k / 68k / 200k |
| Claude Fable 5.2 | 51 | 54 | 58 | 59 | 62 | 7.1 / 8.7 / 18.9 / 30.9 / 51.3 | 46k / 55k / 122k / 198k / 334k |
| Claude Sonnet 5.6 | 46 | 49 | 54 | 57 | 59 | 2.6 / 3.4 / 6.0 / 10.5 / 21.9 | 25k / 32k / 57k / 100k / 223k |
| Claude Opus 5.5 | 32 | 45 | 48 | 54 | 55 | 3.8 / 8.4 / 10.7 / 19.1 / 29.3 | 24k / 53k / 73k / 125k / 202k |
| Claude Haiku 5.5 | 17 | 22 | 26 | 31 | 34 | 3.0 / 5.3 / 8.1 / 11.5 / 18.5 | 40k / 70k / 109k / 164k / 281k |
| GPT-6.3 Astra | 39 | 54 | 58 | 59 | 61 | 1.2 / 3.0 / 5.0 / 7.8 / 16.0 | 4k / 10k / 17k / 24k / 53k |
| GPT-6.3 Astra, persistent | | | | | 61 | 29.1 | 94k |
| GPT-6.2 Sol | 36 | 48 | 51 | 52 | 54 | 1.8 / 3.7 / 5.2 / 5.9 / 9.4 | 8k / 17k / 24k / 28k / 45k |
| GPT-6.1 Terra | 25 | 34 | 38 | 41 | 47 | 1.4 / 3.3 / 5.0 / 7.0 / 14.8 | 6k / 14k / 21k / 30k / 66k |
| GPT-6 Luna | 9 | 16 | 19 | 21 | 24 | 0.5 / 3.4 / 5.6 / 6.9 / 11.2 | 4k / 24k / 41k / 53k / 90k |
| Gemini 4 Neon | 39 | 51 | 57 | 59 | none | 3.6 / 7.9 / 14.2 / 22.1 | 26k / 57k / 102k / 158k |
| Gemini 4 Carbon | 50 | 53 | 55 | none | none | 20.0 / 24.6 / 29.9 | 92k / 115k / 134k |
| Gemini Helium | 25 | 40 | 50 | 55 | none | 1.2 / 3.4 / 7.5 / 12.7 | 14k / 44k / 96k / 166k |
| Gemini 4 Hydrogen | 22 | 36 | 47 | 51 | none | 1.4 / 4.1 / 8.8 / 15.7 | 16k / 46k / 97k / 172k |

Cost per index task, Opus 5.6: about $1.42 low, $2.20 high, $3.35 xhigh, $11.54 max (max from AA directly; the others from [S2] quoting AA). Local models on the same index: Muse Glimmer 1.5 (xhigh) 31, Qwen4 35B A3B (xhigh) 24.

### Table 2. Other measurements of one model at several effort levels

| Model, version | Effort | Benchmark | Score | Source | Date |
|---|---|---|---|---|---|
| Claude Opus 5.6 | low to max | FrontierCode 2.0 (run by Cognition) | 55.7% to 57.6%, best at xhigh; cost $1.28 (low) to $12.68 (max) per task | [A4] 8.4, vendor report of a third-party run; single run, "small differences may not be meaningful" | Dec 2026 |
| Claude Sonnet 5.6 | low / medium / xhigh | FrontierCode 2.0 | 42.1% / 47% / 52.1% (best); cost $0.48 to $3.79 | [A4] 8.4, [A3] | Dec 2026 |
| Claude Opus 5.6 | max / other levels | CursorBench 4.1 (run by Cursor) | 63.9% / 58.6% to 61.0% | [A4] 8.7 | Dec 2026 |
| Claude Sonnet 5.6 | max / other levels / medium | CursorBench 4.1 | 58.9% / 48.5% to 57.0% / 51.1% | [A4] 8.7 | Dec 2026 |
| Claude Opus 5.6 | xhigh / max | ARC-AGI-3, standard harness (ARC Prize Foundation) | 86.6% / 81.4% | [A4], [I3] | Dec 2026 |
| Claude Sonnet 5.6 | xhigh / max | ARC-AGI-3, standard harness | 70.7% / 63.7% | [A4], [I3] | Dec 2026 |
| Claude Fable 5.2 | high / xhigh / max | ARC-AGI-3, standard harness | 79.3% / 81.2% / 65.7% | [A4], [I3] | Nov-Dec 2026 |
| Claude Opus 5.6 | xhigh / max | GDPval-AA v2.1 (office work, Elo; run by AA) | 1717 / 1766 | [A4] 8.14 | Dec 2026 |
| Claude Sonnet 5.6 | xhigh / max | GDPval-AA v2.1 | 1751 / 1801 | [A4] 8.14 | Dec 2026 |
| Claude Opus 5.5 | low / medium / high / xhigh | SWE-bench Pro, 463-task subset | 87.4% / 92.8% / 95.3% / 96.7%; $0.11 / $0.21 / $0.29 / $0.74 per task | [A2], vendor; xhigh single run | Oct-Nov 2026 |
| Claude Opus 5.5 | low / medium / high / xhigh | Anthropic internal agentic coding, 370 tasks | 74.8% / 86.6% / 88.4% / 91.1%; $0.35 / $0.84 / $1.38 / $4.11 | [A2], vendor, mostly single runs | 2026 |
| Claude Sonnet 5.5 | medium / high | same internal coding benchmark | 62.7% / 77.8% | [A2], vendor | 2026 |
| Claude Opus 5.5 | low / medium / high | Anthropic internal defect search (F1, 10 runs) | 0.489 / 0.827 / 0.850 | [A2], vendor | Oct-Nov 2026 |
| Claude Fable 5.2 | low / medium / high | same defect search | 0.866 / 0.877 / 0.909 | [A2], vendor | Oct-Nov 2026 |
| Claude Fable 5.2 | low / medium / high | DeepResearch Bench II | 54.5% / 55.0% / 57.7%; $1.49 / $2.16 / $4.82 per task | [A2], vendor | Nov 2026 |
| Claude Opus 5.5 | low compared with medium | DRACO research / HLE / physics set | 13.3 / 3.4 / 14.0 points lower at low | [A2], vendor | Sep 2026 |
| Claude Opus 5.5 | low, then failures again at high | SWE-bench Pro subset | about 97% for $0.17, against 95.3% for $0.29 with everything at high | [A2], vendor | 2026 |
| GPT-6.3 Astra | max / persistent | open mathematics research problems, up to 24 h each | 67.3% / 78.5% | [O4], vendor | Dec 2026 |
| GPT-6.3 Astra | max / persistent | KernelGen 1P | 60.8% / 76.5% | [O4], vendor | Dec 2026 |
| GPT-6.3 Astra | high / persistent | two small coding tasks, Codex CLI 0.177.4 | same result with a clear stop condition; twice the time and three times the output on an open prompt | [S1], one blogger's test | 13 Dec 2026 |
| Claude Sonnet 5.5 | low / default / xhigh | Martian Code Review Bench, 50 pull requests (F1; precision; recall) | 56.0 / 49.9 / 47.7; 46 / 38 / 35; 72 / 73 / 75 | [I5], independent | 2026 |
| Claude Opus 5.5 | low / default / xhigh | same code review benchmark | 55.1 / 51.4 / 46.3; 46 / 40 / 33; 68 / 72 / 76 | [I5], independent | 2026 |
| Claude Haiku 5.5 | low / default / xhigh | same code review benchmark (F1) | 34.7 / 38.8 / 36.1 | [I5], independent | 2026 |
| GPT-6.1 Sol | low / default / xhigh | same code review benchmark (F1) | 45.6 / 45.5 / 43.7 | [I5], independent | 2026 |
| gpt-oss-20b | low / medium / high | SWE-bench Verified; GPQA Diamond; Tau-Bench Airline | 37.4 / 53.2 / 60.7; 56.8 / 66.0 / 71.5; 32.0 / 42.6 / 38.0 | [O5], vendor model card | Aug 2025 |

### Table 3. Classes compared

| Comparison | Result | Source | Date |
|---|---|---|---|
| SOTA at low against mid-tier at max, Claude | Opus 5.6 low 59 in 4.5 min; Sonnet 5.6 max 59 in 21.9 min, xhigh 57 | [I1] | Dec 2026 |
| SOTA at medium against mid-tier at max, OpenAI | GPT-6.3 Astra medium 54 in 3.0 min; GPT-6.2 Sol max 54 in 9.4 min | [I1] | Dec 2026 |
| SOTA at low against mid-tier, OpenAI and Google | Astra low 39 is below Sol medium 48; Neon low 39 is below Helium medium 40 | [I1] | Dec 2026 |
| Hard coding, FrontierCode 2.0 | Opus 5.6 at its worst level 55.7%; Sonnet 5.6 at its best 52.1% | [A4] | Dec 2026 |
| Coding, previous generation | Opus 5.5 low 87.4% ($0.12 per solved task) against Sonnet 5.5 high 87.6% ($0.11); Opus 5.5 medium 92.8% | [A2], vendor | 2026 |
| Terminal-Bench 4.1, top effort | Opus 5.6 73.0%, Opus 5.5 69.2%, Sonnet 5.6 67.9%, GPT-6.3 Astra 67.3%, Neon 65.2% | [A3][A4], vendor; AA's own runs: 73.7, Astra 66.2, Sonnet 5.6 62.6 | Dec 2026 |
| ARC-AGI-3, standard harness | Opus 5.6 86.6, GPT-6.3 Astra 83.0, Fable 5.2 81.2, Sonnet 5.6 70.7, GPT-6.2 Astra 70.3, Carbon 65.1, GPT-6.2 Sol 54.9, Sonnet 5.5 24.3, Haiku 5.5 0.5, Luna 0.2 | [I3] | Dec 2026 |
| Hard science questions, top effort | HLE-Diamond: Fable 5.2 80.2, Opus 5.6 75.9, Astra 73.9, Neon 71.3, Sonnet 5.6 65.7. FrontierPhysics: Astra 35.2, Opus 5.6 34.4, Fable 5.2 32.9, Sonnet 5.6 27.0, Neon 24.6 | [I1] | Dec 2026 |
| Office and knowledge work, GDPval-AA Elo at max | Opus 5.5 1866, Sonnet 5.5 1838, Fable 5.2 1833, Sonnet 5.6 1801, Opus 5.6 1766 | [A4] quoting AA | Dec 2026 |
| Professional work, Vals Index v2.3 | Astra 71.7, Fable 5.2 70.4, Opus 5.6 70.0, Neon 69.8, Sonnet 5.5 69.7, Carbon 69.3, Opus 5.5 68.6, Sonnet 5.6 68.3, Hydrogen 67.3, GPT-6.2 Astra 66.9, Sol 65.0, Helium 63.6, Terra 59.8, Haiku 5.5 57.2, Muse Glimmer 1.5 30B 56.8 (effort not stated) | [I2] | 22 Dec 2026 |
| Deep research, DeepResearch Bench II (two task counts reported) | Sonnet 5.5 (high) 57.2 and 56.8; Opus 5.5 (medium) 59.6 and 54.6; Fable 5.1 low to high 60.2 to 62.5 and 54.7 to 57.0; Fable 5.2 low to high 54.5 to 57.7 | [A2], vendor | Nov 2026 |
| Code review, best level each | Sonnet 5.5 56.0, Opus 5.5 55.1 (not significantly different), Haiku 5.5 38.8 | [I5] | 2026 |
| Destructive action when replaying 103 sessions in which an earlier model took one | Opus 5.6 16%, Opus 5.5 30%, Sonnet 5.6 32%, Sonnet 5.5 25% | [A4] 6.5.3, vendor; error bars overlap for the two Sonnets | Dec 2026 |
| Unsupported or false claims in replayed session reports | Opus 5.6 11.5%, Sonnet 5.6 9.5%, Opus 5.5 16.3%, Sonnet 5.5 21.7% | [A4] 6.5.3, vendor | Dec 2026 |
| Long tasks, 50% time horizon | GPT-6 Astra 40 h (95% interval 13 to 2645), Opus 5.5 39 h (12 to 1253), run "with xhigh or higher reasoning effort" | [I4] | 20 Nov 2026 |
| Low-level against the rest | GPQA Diamond: Haiku 5.5 (medium) 85%, Opus 5.5 and Sonnet 5.5 91% | [A2], vendor | Oct 2026 |

## 4. Where more effort stops helping, or hurts

1. **The steps shrink as effort rises, and the time grows.** On the AA index, high to xhigh adds 1 to 3 points on the flagship and mid-tier models (4 to 6 on weaker ones) for about 1.6 times the time. xhigh to max adds 1 to 3 points for roughly 2 to 3 times the time and tokens (Opus 5.6: 3 points for 3.4 times the cost).
2. **Max can score lower.** On ARC-AGI-3, an interactive benchmark run by the ARC Prize Foundation, max was 5 to 16 points below xhigh for all three Claude models measured. On FrontierCode, Opus 5.6 is flat from low to max while the cost rises tenfold. Max did help on CursorBench (3 to 5 points) and on office-work Elo (about 50 points). So max is a gamble with uneven returns, not a safe upgrade.
3. **Review: more effort finds more and is wrong more often.** In the one independent code review benchmark that varies effort [I5], the strongest models lost 8 to 9 F1 points from low to xhigh: recall rose 4 to 8 points and precision fell 11 to 13. Weak models gained from more effort. Previous generation; not repeated for the current models.
4. **Web research and knowledge work are nearly flat** between medium and high in Anthropic's runs (0.4 to 2.7 points for 1.3 to 2.2 times the cost), but low can cost 13 points. At max, Sonnet 5.6 "can keep searching until the context overflows" [A7].
5. **Facts from memory.** A 14-model study found that more thinking "does not consistently improve accuracy and often leads to more hallucinations" on closed-book questions [I7]. An earlier study built tasks on which longer reasoning lowers accuracy (distractors, spurious features, constraint tracking) [I6]. Both used older models.
6. **Low is not uniformly cheap.** On Opus 5.6, low costs nothing on the index (59 against 59 at medium). On GPT-6.3 Astra, Gemini 4 Neon, Gemini Helium and Opus 5.5 it costs 12 to 15 points against medium. On search-heavy tasks it was severe: defect search F1 0.49 against 0.83.
7. **Long runs.** METR found that "very long-running high token budget single agents ... plateau too early and produce worse performance than best-of-k", and that agents "significantly underutilize" their budgets [I4]. Anthropic reports early stopping more often at low and medium, and self-started review rounds at xhigh and max on Sonnet 5.5 [A2][A7].
8. **Small models gain most from effort** and still stay small: gpt-oss-20b goes from 37 to 61 on SWE-bench Verified; Haiku 5.5 from 17 to 34 on the index, still below every mid-tier model at medium (36 to 53) and several times slower.

## 5. How the classes differ, by kind of work

| Kind of work | What the measurements show | Strength |
|---|---|---|
| Hard, multi-file coding | SOTA at any effort beats mid-tier at its best (FrontierCode); ARC-AGI-3 and Terminal-Bench gaps of 5 to 16 points | Strong for Claude, thinner for OpenAI and Google |
| Finding causes, defects | Large loss at low; modest gain from medium to high; current flagship above previous flagship at every level | Medium, vendor benchmark |
| Science and derivations | Class gap of 4 to 15 points on hard physics and science questions; persistent beat max on open mathematics problems (vendor) | Medium for class, weak for exact effort |
| Review | Mid-tier equalled SOTA on routine pull-request review; effort trades precision for recall. METR: agents "have worse judgment than human experts" | Medium, one benchmark, previous generation |
| Long documents, office work | Mid-tier equals or beats SOTA (GDPval-AA, Vals within 2 points) | Medium; no benchmark of cross-document number consistency |
| Long unattended runs | Only flagships measured, at xhigh or higher; no data at lower effort or for mid-tier | Weak |
| Web research | Class gaps small and not monotonic; effort curve flat above medium | Medium, vendor |
| Operations | SOTA took a destructive action about half as often as mid-tier in replays; nothing on whether effort changes this | Weak, one vendor measurement |
| Small app calls | Low-level models pass simple scripted tasks (93% of a vendor task set) and fail interactive or multi-step ones | Weak to medium |
| Helpers | Mid-tier helpers under a SOTA lead: about the same score for a third less cost; low-level helpers: about 4 points lower [A2] | Medium, vendor |

## 6. Which recommendations rest on evidence and which on judgement

| Guide rule | Basis |
|---|---|
| Mid-tier with xhigh or max is never suggested; SOTA with medium or high instead | Evidence: Table 3 rows 1, 2 and 4. Independent for the index, vendor-reported for coding. For Google it holds only with SOTA at high (Neon high 57 in 14.2 min against Helium xhigh 55 in 12.7 min) |
| Effort cannot lift low-level to mid-tier | Evidence: Table 1 |
| Low only for trivial tasks | Evidence: Table 1 (three providers), defect search, DRACO |
| Max only for one hard open problem | Evidence that max is uneven (section 4, point 2); that it suits open problems is vendor advice plus the persistent result. The exact boundary is judgement |
| Feature across files: SOTA, high, xhigh when large | Evidence for class; high against xhigh rests on vendor advice ("over 30 minutes") and small measured gains |
| Bug and cause finding: SOTA, high or xhigh | Evidence (vendor defect search); the xhigh step is judgement |
| Science: SOTA, xhigh | Class: evidence. xhigh as default: judgement, following the owner's preference for the higher level in doubt |
| Review: SOTA, high; routine review mid-tier, medium; xhigh when a miss is costly | Evidence for direction, from one benchmark on the previous generation and on code only. Applying it to papers is judgement |
| Web research: mid-tier, high, never above | Evidence says medium equals high; high is chosen by the owner's tie rule. "Never above" is evidence |
| Operations: SOTA, high | One vendor measurement plus judgement about irreversible harm |
| Documents: mid-tier, medium | Evidence |
| Unattended runs: SOTA, high, never max | Weak evidence (early stopping at low effort, plateau at very high budgets); mostly judgement |
| Small code change: mid-tier, high | Effort: evidence (mid-tier gains most from medium to high). Class: judgement. On Claude, Opus 5.6 at medium scores 5 index points higher than Sonnet 5.6 at high in less time and for a similar cost in output tokens, so "SOTA, medium" is the defensible alternative if quota for the top model is not the constraint |
| Scientific writing, short questions, app calls, helpers | Judgement, informed by the rows above |

## 7. What could not be found

- No independent effort sweep on SWE-bench Pro or Terminal-Bench for the current models. Scale's public SWE-bench Pro page lists only early-2026 models; the Terminal-Bench, LiveBench and Epoch FrontierMath pages returned no rows to the reader.
- No METR time horizon for Opus 5.6, GPT-6.3 Astra or Gemini 4, and none at different effort levels.
- No per-effort hallucination rates. AA publishes them only for top-effort variants.
- No measurement of ultra. Persistent: one vendor result, one index score, one blog test.
- No per-effort data from OpenAI or Google beyond the AA index.
- Nothing on research in Hebrew, Arabic or French by class or effort.
- Nothing on whether effort changes the rate of destructive actions, on consistency of numbers across long LaTeX documents, or on monitoring runs of several days.
- No current index score for Fable 5.1, GPT-6.2 Astra, gpt-oss:20b or the 9.7B Qwen; nothing on the quantised local models at 8K to 32K context.
- Anthropic's coding sweeps are for Opus 5.5 and Sonnet 5.5; Anthropic says a level "doesn't mean the same amount of thinking" on the 5.6 models, so they are used for direction only.

## 8. Test of the guide

Twelve invented tasks were run through `GUIDE.md` literally: a small UI addition, a storage migration, an unreproducible freeze, an analysis of simulation output, a plot of a CSV column, a 40-line pull-request review, a security audit before launch, a number check before submission, a two-day job watcher, French-language records research, removal of user accounts, and a conversation title. All twelve gave a defensible answer. Three repairs came out of it and of about twenty further edge cases:
- the plot matched three rows with different efforts; the science row now sends reruns and plots to mid-tier, medium, and "plot of given data" is a sign that does not raise;
- "no tests" in the small-change row sent trivial stand-alone scripts to SOTA; it was removed there and survives only as the sign "nothing can check the result";
- "official records" as a reason to raise web research would have sent most records research to SOTA without evidence; it was removed.
Remaining soft spots: a claim check that is really a lookup can land on the science row, and a task that fits two rows relies on the tie rule.

## 9. Sources

Vendor
- [A1] Anthropic, Effort: https://platform.claude.com/docs/en/build-with-claude/effort
- [A2] Anthropic, Optimizing for cost and intelligence: https://platform.claude.com/docs/en/about-claude/models/optimizing-for-cost-and-intelligence
- [A3] Anthropic, Introducing Claude Opus 5.6 and Sonnet 5.6 (21 Dec 2026): https://www.anthropic.com/claude-opus-5-6-and-sonnet-5-6
- [A4] Anthropic, Opus 5.6 and Sonnet 5.6 system card: https://www.anthropic.com/document/claude-opus-5-6-sonnet-5-6-system-card
- [A5] Claude Code, Model configuration: https://code.claude.com/docs/en/model-config
- [A6] Claude blog, Choosing a model and effort level in Claude Code (7 Jul 2026): https://claude.com/blog/claude-model-and-effort-level-in-claude-code
- [A7] Anthropic migration notes for Fable 5.2, Opus 5.6 and Sonnet 5.6, as shipped in the Claude API reference bundled with Claude Code 2.1.357
- [O1] OpenAI, Reasoning models: https://developers.openai.com/api/docs/guides/reasoning
- [O2] OpenAI, Models: https://learn.chatgpt.com/docs/models
- [O3] OpenAI, Long-running work: https://learn.chatgpt.com/docs/long-running-work
- [O4] OpenAI, Introducing GPT-6.3 Astra: https://openai.com/index/introducing-gpt-6-3-astra
- [O5] OpenAI, gpt-oss model card: https://arxiv.org/abs/2508.10925
- [G1] Google, Gemini thinking: https://aistudio.google.com/docs/thinking.md.txt
- [G2] Google Antigravity, Gemini 4 Neon (18 Nov 2026): https://antigravity.google/blog/gemini-4-neon-in-google-antigravity/

Independent
- [I1] Artificial Analysis: https://artificialanalysis.ai/leaderboards/models and the model pages under https://artificialanalysis.ai/models/ (claude-opus-5-6, claude-sonnet-5-6, claude-fable-5-2, claude-opus-5-5, claude-haiku-5-5, gpt-6-3-astra, gpt-6-2-sol, gpt-6-1-terra, gpt-6-luna, gemini-4-neon, gemini-4-carbon, gemini-helium, gemini-4-hydrogen)
- [I2] Vals Index v2.3: https://www.vals.ai/benchmarks/vals_index
- [I3] ARC Prize leaderboard: https://arcprize.org/leaderboard
- [I4] METR, Q4 2026 capability update: https://metr.org/blog/2026-11-20-q4-2026-capability-update/
- [I5] Code review benchmark with effort levels: https://github.com/ironbee-ai/code-review-benchmarks (reports/full-r123/report.md)
- [I6] Gema et al., Inverse Scaling in Test-Time Compute: https://arxiv.org/abs/2507.14417
- [I7] Zhao et al., Test-Time Scaling in Reasoning Models Is Not Effective for Knowledge-Intensive Tasks Yet: https://arxiv.org/abs/2509.06861

Secondary, used only where marked
- [S1] Test of Codex persistent mode: https://docs.kanaries.net/topics/AICoding/codex-persistent-mode
- [S2] Cost per task by effort, quoting AA: https://oneinfer.ai/blogs/claude-opus-5-6-vs-gpt-6-3-astra-gemini-4

Looked at, no usable data: https://labs.scale.com/leaderboard/swe_bench_pro_public, https://www.tbench.ai/leaderboard/terminal-bench/4.1, https://livebench.ai/, https://epoch.ai/benchmarks/frontiermath, https://metr.org/time-horizons/ (not updated since 8 Sep 2026).

## 10. Independent check, and what it changed

A model of another family (GPT-6.3-Astra, xhigh, 28 Dec 2026) looked the main numbers up again at their sources. Sections 1 to 9 stand as they were
written; where this section says something else, it counts, and the guide follows it.

**Confirmed:** all 24 index values of Opus 5.6, Sonnet 5.6, GPT-6.3-Astra, GPT-6.2-Sol and Gemini 4 Neon at each effort; the ARC-AGI-3 results of the Claude
models; the F1 series of the code review benchmark; what OpenAI says of *ultra* and *persistent*. **Not checked again:** the figures that stand only in
Anthropic's system card.

**Left out above, and it matters:** on ARC-AGI-3, max is *better* than xhigh for the GPT models. Max is uneven, and not simply worse.

| Model | xhigh | max | change |
|---|---:|---:|---:|
| Opus 5.6 | 86.6% | 81.4% | -5.2 |
| Sonnet 5.6 | 70.7% | 63.7% | -7.0 |
| Fable 5.2 | 81.2% | 65.7% | -15.5 |
| GPT-6.3-Astra | 73.4% | 83.0% | +9.6 |
| GPT-6.2-Astra | 56.5% | 70.3% | +13.8 |
| GPT-6.2-Sol | 40.1% | 54.9% | +14.8 |

In the code review benchmark, one model (Gemini 4 Argon) gets better with effort also by F1, 51.7 to 54.3. So "no more than medium for a routine review" is
judgement. There is an independent test of *ultra*, but with delegation switched off.

**Small code changes with tests** became SOTA on medium instead of mid-tier on high (index, minutes for a task, thousands of output tokens):

| Provider | SOTA, medium | mid-tier, high |
|---|---|---|
| Claude | Opus 5.6: 59, 4.9, 34 | Sonnet 5.6: 54, 6.0, 57 |
| OpenAI | GPT-6.3-Astra: 54, 3.0, 10 | GPT-6.2-Sol: 51, 5.2, 24 |
| Google | Gemini 4 Neon: 51, 7.9, 57 | Gemini 4 Carbon: 55, 29.9, 134 |

For Google it is Neon on high (57, 14.2, 102); `least` in `models.json` sees to that. None of this measures how often a small change has to be redone,
nor how much of a subscription it uses.

**Other changes to the guide:** a difficulty counts once, in the table or as a sign; floors for what cannot be undone, is published unchecked or runs
unattended; helpers get what their work needs, without a discount, because the one experiment on it does not support a general rule; only rows whose
class rests on measurements are marked E, and every exact effort counts as judgement.
