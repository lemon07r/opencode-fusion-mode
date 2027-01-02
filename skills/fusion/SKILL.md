---
name: fusion
description: How to split a big job across subagents - choosing the parts, writing briefs, running them at once, checking and joining results, and recovering a blocked one. Load before starting several general subagents or when a helper comes back blocked.
---

# Splitting a job

## Choosing the parts

A subagent pays again for context you already hold. It earns that back when it runs beside other work, keeps bulky output out of your context, or brings fresh eyes. Otherwise do the work yourself.

- Settle the design and any shared interface first. Subagents carry out what you wrote, so a wrong assumption in a brief costs a whole round.
- Give each part its own files, and its own repository or worktree when two parts would otherwise build or commit in the same place.
- One subagent per part. Don't cut one repository or module into halves, because a problem that crosses the cut is missed by both.
- Two to four at once is usually plenty. Keep the part that needs the most judgment, and don't hand that one out.
- If the plan needs a review, get it before you start anything.

## Briefs

Include what applies, and skip what a resumed subagent already knows:

```text
Repo: <absolute path>
Goal: <one deliverable, and why>
User's request and limits: <quoted, including what not to do>
Known: <verified facts, decisions, files with data you derived, running servers to reuse; mark assumptions>
Owns: <files it may change>
Leave alone: <files another subagent owns, generated output>
Checks: <exact commands, the narrowest that cover the change>
Limits: <do the work yourself, no subagents; stop and report after two failed fixes for the same problem>
Report: <changes with path:line, check results, what is unfinished or uncertain>
```

- Give a settled interface or tricky edit as a short snippet with its location.
- Name the decisions you want back, so the subagent doesn't pick for you.
- Write queries on shared or production data yourself.

## While they run

- `subagent` runs in the background and wakes you when it finishes. Work on your own part, or end your turn and tell the user what you are waiting for. Don't poll, and don't assume a result before it arrives.
- Resume the same subagent by session ID for follow-ups and corrections. Calling one that is still running steers it.
- When the user writes meanwhile, decide first whether it changes a running part, and steer that one if so.
- After compaction, check which ones finished and what is on disk before starting anything.

## Joining the results

- Read each whole diff against the request, then send one consolidated correction to the same session. If something is missing, such as 13 of 14 bugs found, send that back too. Reading the whole part again yourself costs more than the subagent did.
- Trust checks reported with output unless the inputs changed or something looks wrong. Run the checks that cover all parts once, after they join.
- A named root cause is a guess until its code path is shown to run in the failing case.

## Recovering

- **Blocked on a decision:** decide, then resume the same session.
- **Blocked twice, or going in circles:** take the part back.
- **Two reports disagree:** check the disputed fact yourself.
- **Upstream errors:** retry once with fewer running. Authentication and quota errors don't clear on retry.
