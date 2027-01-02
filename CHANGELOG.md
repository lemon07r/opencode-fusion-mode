# Changelog

## 0.5.1

- Splitting a job: one subagent per part, and never one repository cut into halves. In three runs each of a three-repository job, this used about 16% fewer uncached input and output tokens with no loss in quality.
- When a part comes back incomplete, the lead is told to resume that subagent instead of redoing its work.

## 0.5.0

- **One mode.** The `strategy` option is gone. The lead now decides from the job: it does connected work itself, gives parts that don't share files to parallel `general` subagents, has `reviewer` check plans and large or risky changes, and sends `explore` one bounded question at a time.
- New: after two failed fixes for the same problem, the lead asks `reviewer` what it is missing.
- Removed the `sidekick`, `scout`, `worker`, and `verifier` lanes, the plugin's own light `general` (OpenCode's built-in one is used instead, on the lead's model), and the `light` and `medium` model tiers. Old configs still load: removed settings are ignored, and `models.medium` still sets the default model for `explore` and `reviewer`.
- `/fusion-model` takes only `explore` and `reviewer`. Saved tier overrides are ignored.
- The `fusion` skill is now about splitting a big job, and is always available.

## 0.4.2

- `review`: when a plan review finds that the plan leaves out part of the request, or picks one reading of it, the lead now covers that part or tells the user what it left out. Before, leads had their plan reviewed in 4 of 4 runs but acted on that finding in 1. With the new wording, 5 of 5 completed runs covered the whole request.

## 0.4.1

- `reviewer`: a plan can be reviewed without a diff. The reviewer prompt, including its rule for plans, is the same for every strategy.
- `review` with the reviewer disabled is now an error. It used to fall back to the `delegate` guidance.

## 0.4.0

- Add the `review` strategy: the lead does all the work and only the `reviewer` lane is added, with about 250 words of guidance and no skill. It checks large or risky changes, and plans for long or costly work. Other lanes can be turned on with `"disabled": false`. In a private benchmark with a strong lead, `cascade` called no helper on builds of 400 to 850 lines, while `review` got them all reviewed. Ten reviews in that benchmark led to 43 confirmed fixes and one clearly wrong finding. Given only the request and a flawed real plan, fresh reviewers caught an unrequested step in 5 to 7 of 8 tries and a missing part in 2 to 5; the lead caught neither in 8. Handing a 2,400-line build to a sidekick scored worse than the lead or the sidekick's model alone.

## 0.3.2

- `reviewer`: read requirements literally, look beyond the diff for missed items when the request asks for all of something, compare new tests with the request, and end with a `Not verified:` list. In 22 paired reviews of prepared changes with Sonnet 5.6 medium, it found 17 of 21 deliberately unfixed bugs (14 of 21 before) on "find every bug" requests and the same 5 of 6 defects on spec work. It cost the same on spec work and more on "find every bug" requests, where it reads more.

## 0.3.1

- `cascade`: restore the broader review trigger. The lead again asks for a review of any change that is large, risky, or has requirements its checks do not cover, which is the wording that was benchmarked.

## 0.3.0

- Add the `strategy` option. `delegate` (default) keeps handing decided builds to the sidekick. `cascade` has the lead build in its own warm context, with one bounded review for large or risky changes and the sidekick for parallel or stuck work. It suits setups where the lanes cost as much as the lead.
- Loosen the sidekick's scope rule. It may make small edits just outside its files when finishing needs them, and it reports `COMPLETE` with notes for failures that were there before or that depend on something external. About 20% of recorded sidekick reports were `BLOCKED`, many on nearly finished work.
- The `reviewer` first matches each requirement in the request to code or a check, then looks for defects, and stops once it has enough evidence.
- Shorten the `fusion` skill from about 970 to 590 words and rewrite the lead guidance around when a lane is worth its cold start.

## 0.2.0

- Add `/fusion-model` command for zero-LLM runtime tier and role model switching (`show`, `[set] <tier|role> <model[#variant]> [--save]`, `reset [tier|role]`), persisted in plugin storage with immediate `agent.reload()`.
- Raise default `explore` step limit from `30` to `45`.
- Tighten `sidekick`, `explore`, `worker`, `fusion` skill, and lead guidance prompts: batch edits before verifying once, diff self-check, explicit environment-blocked verification reporting, 5-trigger thrash guard with `Re-plan / BLOCKED if:`, disproving checks & negative-evidence discipline, quoted user constraints, frozen derived data, two-handoff shared DB rule, and grounding before low-level follow-ups.
- Update `skills/fusion/SKILL.md` for OpenCode 2.3+/2.4+ unconditional background subagents and bump `@opencode/plugin` devDependency to `2.4.6`.

## 0.1.7

- Add opt-in `readOnlyCommands` shell patterns and `readOnlySkills` skill IDs for `explore`, `reviewer`, and `scout`. Other commands and skills stay denied, including the `fusion` skill.
- Include configured shell patterns in lane prompts and lead guidance; defaults keep the existing prompts and no-shell guidance.

## 0.1.6

- Raise the `sidekick` default from 40 to 80 steps. Over 30 days of recorded sessions, 62 of about 350 sidekick reports (18%) stopped at the 40-step limit. Finishing the work took a median of 23 more steps (75th percentile 34) after the lead resumed it, and each resume cost an extra lead turn.

## 0.1.5

- The `fusion` skill now says how to redirect a background lane mid-run: call `subagent` again with its session ID. OpenCode steers the message into the running child, and the parent still gets a single report (checked live on OpenCode 2.1.4).
- Type-check and test against `@opencode/plugin` 2.1.4. The minimum supported OpenCode version is still 2.0.26.

## 0.1.4

- Add the lead guidance to session generation requests (`session.generate`) too. They replay the agent's request, so without the same system section they missed the session's prompt cache after the tool definitions. In a live test, a cache-reusing compaction read 4,806 of 22,874 input tokens from cache before this change and 22,104 of 23,596 after.

## 0.1.3

- Raise the `reviewer` default from 30 to 40 steps, the same as `sidekick`. In 63 recorded reviews, 7 hit the old 20-step limit, and the resumed ones needed about 26, 29, and 32 steps in total.

## 0.1.2

- Raise the `reviewer` default from 20 to 30 steps; reviews of large diffs were running out of steps before the write-up.
- `explore`, `reviewer`, and `scout` no longer stop when repository instructions require a tool they don't have, such as a shell-only search CLI; they use their own tools instead.
- Releases are published to npm from version tags with trusted publishing and provenance.

## 0.1.1

- Raise the `scout` default from 24 to 32 steps; multi-part research briefs were running out of steps before the write-up.

## 0.1.0

- First release: `sidekick`, `explore`, `reviewer`, `scout`, `general`, `worker`, and `verifier` lanes with light and medium model tiers, lead guidance for top-level sessions, the `fusion` skill, and the step-limit fix.
