---
name: fusion
description: Procedure for splitting work across Fusion lanes - writing briefs, running lanes concurrently, reviewing results, and recovering blocked ones. Load before running several lanes at once or when a lane comes back blocked.
---

# Fusion

Your Fusion guidance says who builds by default and which lanes exist. This covers how to brief, run, and recover them.

## Is a lane worth it?

A lane starts cold and pays again for context you already hold. It earns that back when it runs in parallel with other work, keeps bulky output out of your context, costs less than you do for the same work, or brings fresh eyes. Otherwise do the work yourself.

Settle the consequential choices first. Lanes carry out what you wrote, so an unverified assumption in a brief costs a whole round. Don't start a lane on preliminaries while you are still designing.

## Briefs

Include what applies, and skip what a resumed lane already knows:

```text
Repo: <absolute path>
Goal: <one deliverable, and why>
User constraints: <quoted, including what not to do>
Known: <verified facts, decisions, files holding data you derived, running servers to reuse; mark assumptions>
Scope: <files it owns, plus callers and tests the checks will touch>
Leave alone: <files another lane owns, generated output>
Checks: <exact commands, the narrowest that cover the change>
```

- Give a settled interface or tricky edit as a short snippet with its location; use prose for the reasons and edge cases.
- Name the design decisions you want back rather than leaving alternatives for the lane to pick.
- Pass results you already derived as files or values to use, not as something to recompute.
- For queries on shared or production data, have the lane fetch the schema, then write the exact query yourself.
- Work judged by how it renders stays with whoever can see it.

Lane prompts already cover the `RESULT:` line, evidence format, and step limits. Each lane has a step limit, so split large sweeps.

## Running lanes

- One writer per file. Two or three file-disjoint edit lanes is usually plenty; run repository-wide builds once, after they join.
- `subagent` runs in the background and wakes you when it finishes. Do independent work or end your turn; don't poll, and don't assume a result before it arrives.
- Resume the same lane by session ID for follow-ups. Calling a lane that is still running steers it, and one report still arrives.
- When the user writes while a lane runs, decide first whether it changes the lane's work, and steer the lane if so.
- After compaction, check which lanes finished and what is on disk before starting anything.

## Reviewing

- Read the whole diff, then send one consolidated correction to the same session.
- Trust checks a lane reports with output, unless the inputs changed or something looks wrong.
- Ranked causes and unproven root causes are hypotheses until the failing path is shown to run.
- Give a reviewer the request and the diff, not your opinion of the code; being told code is safe hides bugs. One reviewer is enough: more add false positives.

## Recovering

- **Blocked on a decision:** decide, then resume the same session.
- **Blocked twice, or going in circles:** take the work back, or hand it to a stronger lane with the evidence.
- **Lanes disagree:** check the disputed fact yourself.
- **Upstream errors:** retry once with fewer lanes running. Authentication and quota errors don't clear on retry.
