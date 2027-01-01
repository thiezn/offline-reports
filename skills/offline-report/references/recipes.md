# Recipes

Chapter outlines that work. Drop what the material does not support. Complete versions are in the `examples/` directory of this skill's repository.

## Security breach post-mortem

1. **Summary**: what was lost, for how long, from which cause. Four figures in `block:stats`.
2. **Timeline**: `block:timeline` with exact UTC times, phases from entry to containment, and the log record as payload.
3. **Entry point**: `block:sequence` of the exploit, with the real requests and the vulnerable code, `lines` on the flaw.
4. **Spread and theft**: `block:graph` of accounts and networks. Use `set` to turn each resource red as it falls. Add a chart of the traffic.
5. **The whole attack**: `block:playthrough` over the graph, the chart and the log table.
6. **Evidence**: the full log in `block:table`, with `detail` for the raw record.
7. **Remediation**: a table with owner, state and due date, and the corrected configuration in tabs.

State what is known, what is inferred and what is missing. Redact real credentials in the data, not only on screen: `offline-report redact <file> -o <copy>`.

## Codebase review

1. **Overview**: size, languages, the main judgement.
2. **Architecture**: `block:graph` with one group per layer; `block:sequence` for the most important request.
3. **Code map**: `block:tree` from a CSV with one row per file, with size, complexity and coverage as `metrics`.
4. **Health**: a table of every file, and a short ordered list of what to improve.
5. **Delivery**: the pipeline as `block:graph`.

Measure with a script and keep it beside the report, so the figures can be refreshed.

## Cloud design review

1. **Decision**: the proposal and its cost, then a table of the options considered.
2. **Architecture**: `block:graph` with groups for accounts, regions and subnets. Steps follow one request.
3. **Failure**: a second walkthrough over the same graph, using `set` to fail and promote components.
4. **Cost**: stacked bars per month with the volume on a right-hand axis, and a table or pie per service.
5. **Review**: findings with severity and state.

## AI or data pipeline evaluation

1. **Result**: the metric before and after, on held-out data, with cost.
2. **How it works**: the loop as `block:graph`, with a real prompt and reply as payloads.
3. **Progress**: a line with `band` for the spread, and `annotations` for the baseline.
4. **Lineage**: the winner's ancestors as `block:graph`, tied to the progress chart in `block:playthrough`, with the code of each.
5. **All candidates**: a table with outcome as `badge`. Include the failures.

## Concept explainer

1. **The idea** in two paragraphs, without jargon.
2. **Watch it happen**: one `block:graph` with six or so steps and `set`. Use `"type": "manual"` if the positions carry meaning.
3. **On the wire**: the same scenario as `block:sequence`, with message contents.
4. **The rules**: a state diagram and a small table.
