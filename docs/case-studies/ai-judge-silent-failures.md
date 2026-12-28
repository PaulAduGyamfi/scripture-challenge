# Case study: finding a silent AI failure in a live game

- **Status:** Draft
- **Evidence window:** 22–27 December 2026
- **Sources:** Better Stack dashboard (last 7 days, read 28 December), merged PRs, deploy runs and the code at `d6bb4db`
- **Times:** US Eastern

## Summary

Scripture Challenge is a WhatsApp Bible game run for one church group. On 22 December a new AI
judge went live to interpret descriptive answers such as "the man who built the ark". For the next
59 hours, most of its replies couldn't be read by the bot. Players got silence, while the
request-level error chart showed nothing wrong.

The logs showed 44 unreadable replies. The fix made the model return a fixed JSON shape and clarified the
prompt. The dashboard shows no judge errors since, across the 14 decisions visible on 26 and
27 December. No points were wrongly awarded by the failure, because the AI is never allowed to award them.

One gap remains: the documented alert still watches the layer that looked healthy.

## 1. Customer and context

A church leader ran a weekly memory-verse game by hand: posting the puzzle, giving hints and
checking answers. The work became too much and the game stopped. The bot took over in October 2026.

| | |
|---|---|
| **Users** | 44 people had posted in an early snapshot, with 6–18 participants on a typical day |
| **Volume** | About 40 player messages per game day, 112 on the busiest |
| **Where they work** | An existing WhatsApp group. Nothing to install or learn |
| **What they need** | Fair scoring, quick reactions and posts that arrive on time |

## 2. Constraints

- **Live scores.** A mistake can corrupt real standings or spam the group.
- **Messy, untrusted input.** Players type slang, typos and descriptions, and could try to steer the AI.
- **One maintainer, one server.** The design has to stay small and easy to roll back.
- **Private conversations.** Hosted logs leave out message text, names and sender IDs, which also
  limits what the dashboard can explain.

## 3. Approach

The main design decision is recorded in [ADR 0002](../adr/0002-ai-proposes-deterministic-code-decides.md):
**AI proposes, deterministic code decides.**

1. Exact answers are matched in code, without the AI.
2. For a description, the AI only names who or what the player means.
3. Code checks that name against the accepted answers, and the player's own words against approved
   evidence from the sheet. Both must match to win.
4. If the AI fails, the message counts as "not a guess". It can't award points.

Deploys need manual approval, and `AI_JUDGING=off` disables the judges without a code change.

## 4. What happened

| When | Event |
|---|---|
| 22 Dec, 2:43 AM | Hosted monitoring deployed ([#63](https://github.com/PaulAduGyamfi/scripture-challenge/pull/63)) |
| 22 Dec, 5:41 PM | New descriptive judge deployed ([#69](https://github.com/PaulAduGyamfi/scripture-challenge/pull/69)). The PR notes that live Claude accuracy was unknown, because no API key was available |
| 22 Dec, 7 PM game | First judge errors appear |
| 24 Dec, 7 PM game | Worst point: 18 of 20 judge calls fail |
| 25 Dec, 4:24 AM | Fix deployed ([#76](https://github.com/PaulAduGyamfi/scripture-challenge/pull/76)) |
| 26–27 Dec, 7 PM games | 14 judge decisions, no errors |

Judge decisions by game:

| Game | Errors | All judge calls |
|---|---:|---:|
| 22 Dec, 7 PM | 4 | about 5 |
| 23 Dec, 10 AM | 10 | 14 |
| 23 Dec, 7 PM | 11 | 14 |
| 24 Dec, 10 AM | 1 | 1 |
| 24 Dec, 7 PM | 18 | 20 |
| **Before the fix** | **44** | **about 54** |
| 26 Dec, 7 PM | 0 | 4 |
| 27 Dec, 7 PM | 0 | 10 |

The 44 errors on the dashboard match the 44 `SyntaxError`s counted from the logs in #76.

## 5. Diagnosis

**Cause.** The prompt asked for JSON but nothing enforced it, and the bot failed to parse most replies.
The raw replies weren't kept, so the exact formatting problem isn't confirmed. Markdown code fences are a
likely candidate: the verse reader strips them before parsing, and the judge didn't.

**Why it was hard to see.** Each AI call is logged at two layers:

| Layer | Event | What it recorded |
|---|---|---|
| API request | `ai_request` | `success`, because Claude replied |
| Judge function | `ai_function` | `error`, because the reply was unusable |

"AI request errors" watches only the first layer, so it stayed empty. The errors were visible in
"AI judge decisions", but the [monitoring guide](../runbooks/monitoring.md) doesn't alert on it.

**Why it got through.** The offline tests used simulated replies in the expected format. They proved the
scoring rules were safe, but couldn't show how the real model would respond.

**Player impact.** Judged wrong guesses got no 🤔, and descriptions that matched approved evidence
could miss a win. How many players were affected can't be known from the hosted data.

## 6. Solution

- **Fixed reply format:** the API now enforces a JSON schema, and the bot still validates every reply.
- **Clearer prompt:** once replies were readable, the first live evaluation exposed a second problem.
  The judge accepted only 84.3% of correct answers, calling clear descriptions "ambiguous".
- **Live evaluation:** 54 new cases that the prompt wasn't tuned on.

Follow-up work on 26 December:

- [#81](https://github.com/PaulAduGyamfi/scripture-challenge/pull/81) hid the clue from the judges, fenced
  player text, checked AI hints and added a daily call limit and a 119-case evaluation.
- [#83](https://github.com/PaulAduGyamfi/scripture-challenge/pull/83) moved AI calls out of the scoring
  queue, where one slow call could hold up scoring and posts for about 45 seconds.
- [#84](https://github.com/PaulAduGyamfi/scripture-challenge/pull/84) added catch-up for posts missed during a restart.

## 7. Results

| Measure | Before | After |
|---|---|---|
| Unreadable judge replies in production | 44 of about 54 | 0 of 14 |
| Correct answers accepted, live evaluation | 84.3% (182/216) | 98.7% (234/237) after #76, 100% after #81 |
| False wins in those evaluations | 0 | 0 |

The before and after evaluations aren't the same set: 525 cases before, 579 after. All are made up, so
they don't measure accuracy on real player messages. The production sample after the fix is also small.

**Cost.** Estimated AI spend on the 7-day dashboard was $0.037, for 20.3K input and 3.43K output tokens.
This covers bot traffic only, not evaluation runs.

## 8. Lessons

1. **A successful API call isn't a successful outcome.** Alert on whether the reply was usable.
2. **Run the real model before release.** Simulated replies can't reveal format or judgment problems.
3. **Fail closed, but not silently.** The safe fallback protected the scores and also hid the fault.
4. **Limit what the AI can do.** Because code makes the final decision, an 80% failure rate became a
   quality problem and not a scoring incident.

## 9. Open items

For later investigation. Nothing here has been changed.

| Item | What we know | Next check |
|---|---|---|
| Judge errors have no documented alert | The guide's alert covers `ai_request` errors only | Alert on `ai_function` events with outcome `error` |
| AI approvals without points | 4 riddle approvals on 22 Dec, 10 AM came before #69, when unlisted descriptions couldn't win. Single emoji cases continue through 27 Dec | Review the emoji cases for missing `Evidence` phrases |
| More wrong answers on 27 Dec | About 6 in the latest game. #76 and #81 both expected more 🤔 reactions | Check whether ordinary chat is being marked wrong |
| 7.7-second message on 24 Dec | It came during the 20-call burst, before #83. A link is plausible but unproven | Compare the next busy game |
| Empty heartbeat chart | No failed calls recorded. This doesn't prove delivery is working | Confirm successful pings in Healthchecks.io |
| Unchecked AI text | Cheers are posted unchecked and emoji clues are only partly checked (ADR 0002) | Schedule the remaining exceptions |
| Outdated architecture page | [architecture.md](../architecture.md) still says a judge verdict can win outright and that there is no database | Update it to match ADRs 0002 and 0006 |

## 10. Still needed from the owner

- TODO(owner): how the fault was first noticed, and by whom
- TODO(owner): a player or church leader's view of the game, shared with permission
- TODO(owner): current participation, to replace the early snapshot

## Evidence notes

- Dashboard counts are best effort. Failed uploads, restarts and overflow can lose events.
- Figures marked "about" were read from a chart line, not an exact tooltip.
- Deploy times are when the workflow run finished.
