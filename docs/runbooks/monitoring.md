# Scripture Challenge monitoring

Use a private Better Stack dashboard for game activity, AI usage and errors. Use
[Healthchecks.io](https://healthchecks.io/docs/) to detect missed posts even if the bot is completely offline. Both
features are optional and independent.

## Connect a source

1. In Better Stack Telemetry, create an HTTP/JSON source named **Scripture Challenge**.
   Copy its source token and ingesting host. Keep the token out of chat, Git and screenshots.
2. In the bot's runtime environment set `BETTER_STACK_SOURCE_TOKEN` and
   `BETTER_STACK_INGESTING_HOST`. Use the exact bare hostname from the source, such as
   `s123.eu-nbg-2.betterstackdata.com`. The sender accepts regional hosts in this format
   and `in.logs.betterstack.com`. It rejects schemes, paths, ports and redirects.
   Leave either field blank to disable sending. GitHub Actions does not copy these values
   from the example file to the server.
3. For testing, use a separate source and simulator copy with disposable game data.
   Keep production credentials out of the simulator. For production, have the operator
   restart the bot between games after configuring the runtime settings.
4. Open **Live tail**, select the source and wait for a regular guess. Check for a
   `message` event within a few seconds. A command like `!today` bypasses guess processing.
   An AI call should also produce `ai_request` and `ai_function`. Bookmark the private
   dashboard on your phone once configured.

The bot sends selected event fields directly over HTTPS. Do **not** forward all PM2
logs or install a file collector for them. Local logs can contain snippets and sender
hashes. The hosted records exclude both, along with player names, IDs, prompts,
raw errors and credentials. Timestamps and game activity can still be sensitive
in a small group. Restrict workspace access and avoid public sharing links.

## Build the dashboard

Under **Sources → Scripture Challenge → Configure → Extract metrics**, create
the following labels and metrics using the JSON field paths. Use the label names
exactly as shown. Configure extraction before generating sample traffic.

| Kind | Name | JSON field | Aggregation |
| --- | --- | --- | --- |
| Label | event | event | |
| Label | verdict | verdict | |
| Label | path | path | |
| Label | outcome | outcome | |
| Label | fn | fn | |
| Label | rejected | rejectedAiWin | |
| Label | slot | slot | |
| Metric | latency_ms | latencyMs | Avg, Max |
| Metric | cost_usd | estimatedCostUsd | Sum |
| Metric | input_tokens | inputTokens | Sum |
| Metric | output_tokens | outputTokens | Sum |

In **Dashboards → Create dashboard**, name it **Scripture Challenge**. Select the
source for each chart. Set the time zone to the bot's `TZ_NAME` (default
`America/New_York`). Use these SQL queries in separate time series charts.

### Game activity by result

```sql
SELECT {{time}} AS time, sum(logs_count) AS value, label('verdict') AS series
FROM {{source}}
WHERE time BETWEEN {{start_time}} AND {{end_time}}
  AND label('event') = 'message'
GROUP BY time, series
```

Each message handled by the game contributes once. `chatter` counts everyday chat
that the filter kept from an AI judge during an open riddle or emoji game; other
messages that need no reply are `ignored`. This chart cannot measure unique players
or guess accuracy.

To estimate what the filter saves, multiply the `chatter` count by the average
`ai_function` cost for `judgeRiddleGuess` and `judgeStoryGuess` over the same period.
Messages before December 31, 2026 have no `chatter` path.

### AI approvals that did not award points

```sql
SELECT {{time}} AS time, sum(logs_count) AS value, label('path') AS series
FROM {{source}}
WHERE time BETWEEN {{start_time}} AND {{end_time}}
  AND label('event') = 'message' AND label('rejected') IN ('true', '1')
GROUP BY time, series
```

These are unverified answers, not evidence of cheating. For all judge decisions,
duplicate the activity chart, change the event to `ai_function`, group by
`label('outcome')` and add `AND label('fn') IN ('judgeRiddleGuess', 'judgeStoryGuess')`.

### AI requests and failures

```sql
SELECT {{time}} AS time, sum(logs_count) AS value, label('outcome') AS series
FROM {{source}}
WHERE time BETWEEN {{start_time}} AND {{end_time}}
  AND label('event') = 'ai_request'
GROUP BY time, series
```

For a dedicated alert chart add `AND label('outcome') = 'error'` before GROUP BY.
Try a threshold above zero in a five-minute window and choose a notification recipient.
For failed heartbeat HTTP calls use the same count query with event `healthcheck`
and series `label('slot')`. Successful pings appear in Healthchecks.io.

### Processing time

```sql
SELECT {{time}} AS time, avgMerge(value_avg) AS value, label('event') AS series
FROM {{source}}
WHERE time BETWEEN {{start_time}} AND {{end_time}}
  AND name = 'latency_ms' AND label('event') IN ('message', 'ai_request')
GROUP BY time, series
```

Message latency includes queue time and any AI calls. Do not add the series.
Duplicate with `maxMerge(value_max)` to show slow requests.

### AI cost and token totals

Use the chart builder with the **Sum** aggregation for `cost_usd`, filtered
to `event = ai_request`. Use a single-value chart for the selected period.
Save views for today and month to date. Duplicate for `input_tokens` and
`output_tokens`. Never add function and request usage together.

To check a total against raw events, use **Events → Create query** with the same
source and date range. Raw events have no `time` column, so filter on `dt`.

```sql
SELECT sum(JSONExtractFloat(raw, 'estimatedCostUsd')) AS cost_usd
FROM {{source}}
WHERE dt BETWEEN {{start_time}} AND {{end_time}}
  AND JSONExtractString(raw, 'event') = 'ai_request'
```

Raw events are kept for only 3 days. For older periods, query the metrics table, as
the charts above do: `sum(logs_count)` for counts, `sumMergeIf(value_sum, name =
'cost_usd')` for cost, and `label('event')`, `label('fn')` or `label('path')` to filter.

Use the provider's billing console for authoritative charges. Monitoring is best
effort. The sender waits one second to batch events, allows one request and
one waiting batch of up to 50 events each, and times out after three seconds.
Overflow, restarts and failed sends can lose events. A failed send drops the
waiting batch too. The next event starts a fresh batch. PM2 shows one generic
warning per outage. For missing data check the source settings, quota and Live tail
before debugging chart labels.

## Alert on missed games

In Healthchecks.io, create one check per game. Choose a
[cron schedule](https://healthchecks.io/docs/cron/) and set the time zone to
the bot's `TZ_NAME` (default `America/New_York`). Set a 10-minute grace period
and verify the next run against the local game time. Enable the notification
integrations you want for each check. Copy each private ping URL into the
matching runtime variable and restart the bot between games.

| Check | Local cron schedule | Variable |
| --- | --- | --- |
| Morning puzzle | `0 7 * * *` | `HEALTHCHECK_MORNING_URL` |
| Bible Riddle | `0 10 * * *` | `HEALTHCHECK_RIDDLE_URL` |
| Midday Review | `0 14 * * *` | `HEALTHCHECK_REVIEW_URL` |
| Emoji Bible | `0 19 * * *` | `HEALTHCHECK_EMOJI_URL` |

Monitoring starts after the first ping. Only successful scheduled sends ping.
Manual commands do not. A review skipped because there are too few eligible
verses also produces no ping. Check the group before treating a missed ping
as a failed post. Avoid blindly reposting a puzzle.

To see what the scheduler did, run this on the server. `failed` means the send failed or was cut short and
won't be tried again; `skipped` means the game was already posted.

```sh
sqlite3 data/scripture.db "SELECT * FROM scheduled_jobs ORDER BY ran_at DESC LIMIT 10"
```

## Litestream backup

`scripts/check-litestream.sh` restores the Litestream copy to a private temporary folder, compares it
with the live database and pings Healthchecks.io. It alerts if the backup is damaged, missing, behind
the live scores or not running. If the server or cron stops, the missing ping alerts you instead.

1. In Healthchecks.io, create a check with a **period of 1 hour** and a **grace time of 15 minutes**.
   Enable its notifications.
2. On the server, add its ping URL to `/etc/litestream.env` (not the bot's `.env`). No restart is needed:

   ```
   HEALTHCHECK_LITESTREAM_URL=https://hc-ping.com/your-check-id
   ```
3. Run it once by hand. It should print `BACKUP_OK`, and the check should turn green:

   ```bash
   cd /root/scripture-challenge && ./scripts/check-litestream.sh
   ```
4. Add it with `crontab -e`, as root:

   ```cron
   17 * * * * cd /root/scripture-challenge && ./scripts/check-litestream.sh >> /var/log/litestream-check.log 2>&1
   ```

After an alert, run `tail /var/log/litestream-check.log` and `journalctl -u litestream -n 20`.
To turn it off, remove the cron line and pause the check.

## Verify and disable

- Run `npm test -- test/monitoring.test.ts test/core-observability.test.ts test/healthcheck.test.ts` offline.
- On a test source confirm that a deterministic guess and an AI guess both omit
  `snippet`, `hashedSenderId` and player details in Live tail.
- Check that one successful AI request contributes its cost exactly once.
- Use a disposable Healthchecks.io check to test notification delivery.
- To disable, pause the affected Healthchecks.io checks or Better Stack alerts, unset the corresponding runtime variables
  and restart between games. Revoke unused tokens in Better Stack. Local PM2
  logging continues independently.

## Better Stack references

- [HTTP ingestion](https://betterstack.com/docs/logs/ingesting-data/http/logs/)
- [Extract metrics](https://betterstack.com/docs/logs/dashboards/logs-to-metrics/)
- [Dashboard SQL](https://betterstack.com/docs/logs/dashboards/sql-queries/) and [Events SQL](https://betterstack.com/docs/logs/using-logtail/explore-logs/)
- [Chart alerts](https://betterstack.com/docs/logs/dashboards/alerts/)

## Descriptive answers

In the Riddles and Stories tabs, add an optional column named `Evidence`.
Keep comma-separated names and titles in `Answers`. Put complete, distinctive descriptions
in `Evidence`, separated by semicolons. Each phrase independently authorizes a description
of the same answer. Avoid generic fragments, guesses with multiple meanings and mere emoji lists.

| Answers | Evidence |
|---|---|
| Noah | built the ark; gathered animals before the flood |
| Peter, Simon Peter | denied Jesus three times; walked on water toward Jesus |
| Jonah | spent three days in the fish; fled from the call to Nineveh |

Many descriptions don't need Evidence if the row has a `Reference`, such as `Matthew 14:13-21; Mark 6:30-44`.
The AI says which verses a guess describes, and code compares them with the `Reference` and checks the player's
words against those verses. **Give the verses of the story, not just the chapter.** For `John 2`, code has to work
out which part of the chapter is the wedding, and can only do that if words of the listed answer, such as "Cana",
are in the verses the AI gives. A wrong `Reference` makes good descriptions miss.

The game copies these fields at posting time. Direct guesses still work without evidence.
For unmatched guesses the interpreter receives only the game and the guess, never the clue or the answer.
To win by Evidence, the candidate must match a listed identity and the original guess must match an entire
evidence phrase after limited normalization. Common introductions, articles, punctuation,
some number spellings and a few synonyms are handled. Each phrase needs at least two
words after normalization. An ambiguous interpretation, disabled judge or API failure cannot award a descriptive win.
Set `AI_JUDGING=off` to keep only direct matches.

A judged guess gets 👀 instead of 🤔 when it's right but too broad ("Joseph" for a story in Genesis 40, "sinew"
for the sinew of the thigh), or when the AI found the right story but the player's words don't prove it. It earns nothing, and is logged as `close`. To let one word win, add it
to that row's `Answers`. A message holding the whole answer among other names never gets 👀, so
listing names can't be used to find the answer.

## Evaluating changes

Run `npm run eval` offline. The CLI compares direct matches with the verifier when a simulated
model supplies the expected identity even on hostile inputs. The Vitest suites exercise the
game queue, score changes, false approvals, missing evidence and API failures. These results
measure the verifier under controlled inputs. They cannot estimate Claude accuracy.

For a billable run, explicitly supply an Anthropic key through the process environment and run
`npm run eval:live`. The CLI skips local dotenv loading and hosted monitoring. It sends synthetic
unmatched evidence cases four at a time, reports request latency, estimated cost, errors and
missed case numbers, and stops after three errors. Case numbers are one-based across
`test/riddle-answers.jsonl` followed by `test/semantic.jsonl`. The CLI fails on any false
positive, API/parse error or recall below 98%. The direct baseline uses today's matcher.
Keep synthetic descriptions and rejection examples together when extending coverage.

After changing `src/ai.ts` or a prompt, also run `npm run eval:golden` with the key supplied the
same way. It scores verse reading, both judges and hints on the made-up cases in
`evals/golden.jsonl`. It fails if accuracy on guesses is below 98%, or on any false positive, hint
leak or API error. Hint fallbacks (the clue's first word, used after two rejected hints) are
reported but don't fail the run. Every AI log event carries `promptVersion`.

An `ai_function` outcome of `capped` means the daily limit (`MAX_DAILY_AI_CALLS`) was reached.
The bot also logs one `ai_cap` warning that day.

For hosted metrics add a message label named `verification` from the field of the same name.
Count wins with verification `verified` separately from direct wins. Track `close`, `ambiguous`,
`unverified`, `wrong` and `not_a_guess` by path. Count cost from ai_request only.
A rising unverified rate warrants reviewing coverage. These counts cannot identify actual
false negatives without independent labels. Recreate reported misses as synthetic fixtures
without names, identifiers or chat transcripts. Run the suite before changing evidence.
