---
title: Evolving a bin-packing heuristic
subtitle: Forty generations of model-written mutations, from textbook best fit to a shorter-tailed rule.
author: Applied optimisation
date: 2025-05-16
version: run 0147
tags: ["Illustrative data", "AI pipeline"]
theme: forest
---

# Result {icon=metric}

The search cut wasted capacity on unseen instances from **{{candidates#c0000/holdout}}%** to **{{candidates#c0846/holdout}}%**. Four of the {{candidates | count}} candidates examined here explain nearly all of the gain. Two others scored better in training but had memorised the instances, and the holdout set caught them.

```block:stats
{
  "id": "result-stats",
  "items": [
    { "label": "Seed, holdout excess", "value": "=candidates#c0000/holdout", "format": "percent:2", "note": "best fit" },
    { "label": "Winner, holdout excess", "value": "=candidates#c0846/holdout", "format": "percent:2", "note": "c0846", "status": "success" },
    { "label": "Model spend", "value": "=generations | sum:cost", "format": "usd", "note": "40 generations" },
    { "label": "Valid programs", "value": "=generations#40/valid", "format": "percent", "note": "last generation" }
  ]
}
```

*Excess* is the number of bins used above the theoretical minimum, in percent. Lower is better.

> [!NOTE] Illustrative data
> The run, its scores and its costs are invented to demonstrate the report format.

# How the loop works {icon=agent}

```block:graph
{
  "id": "loop",
  "title": "Each generation proposes, tests and selects",
  "layout": { "direction": "LR" },
  "groups": [
    { "id": "propose", "label": "Propose", "kind": "idea" },
    { "id": "evaluate", "label": "Evaluate in a sandbox", "kind": "shield" }
  ],
  "nodes": [
    { "id": "archive", "label": "Program archive", "sublabel": "3 islands", "kind": "database", "description": "Keeps diverse programs, not only the best, so that the search does not stall." },
    { "id": "sampler", "label": "Prompt sampler", "sublabel": "1 parent, 2 inspirations", "kind": "prompt", "group": "propose" },
    { "id": "llm", "label": "Mutation model", "sublabel": "returns a diff", "kind": "model", "group": "propose" },
    { "id": "checks", "label": "Static checks", "sublabel": "parse, imports, time", "kind": "decision", "group": "evaluate" },
    { "id": "train", "label": "Training score", "sublabel": "200 instances", "kind": "metric", "group": "evaluate" },
    { "id": "holdout", "label": "Holdout score", "sublabel": "50 unseen", "kind": "metric", "group": "evaluate" },
    { "id": "reject", "label": "Discard", "kind": "end" }
  ],
  "edges": [
    { "from": "archive", "to": "sampler", "label": "parents" },
    { "from": "sampler", "to": "llm", "label": "prompt" },
    { "from": "llm", "to": "checks", "label": "diff" },
    { "from": "checks", "to": "train", "label": "valid" },
    { "from": "checks", "to": "reject", "label": "invalid" },
    { "from": "train", "to": "holdout", "label": "top 10%" },
    { "from": "holdout", "to": "archive", "label": "insert" }
  ],
  "steps": [
    { "title": "Pick a parent and two inspirations", "focus": ["archive-sampler"], "description": "Parents come from one island; inspirations may come from any." },
    { "title": "Ask for a small diff", "focus": ["sampler-llm"], "description": "The prompt holds the parent, its score and the reasons earlier children failed.", "payloads": ["artifacts#prompt"] },
    { "title": "Receive a mutation", "focus": ["llm-checks"], "description": "The reply is a diff, which keeps changes local and cheap to review.", "payloads": [{ "ref": "artifacts#diff", "lines": "5-8" }] },
    { "title": "Reject programs that do not run", "focus": ["checks-reject", "checks-train"], "description": "Early on, four in ten mutations fail here. By the end it is fewer than one in ten." },
    { "title": "Score, then verify on unseen instances", "focus": ["train-holdout"], "description": "Selection uses the training score, but nothing enters the archive without a holdout score.", "payloads": ["artifacts#eval"] },
    { "title": "Store the survivor", "focus": ["holdout-archive"], "description": "A candidate replaces the weakest program on its island." }
  ]
}
```

# Progress {icon=metric}

```block:chart
{
  "id": "progress",
  "title": "Gains arrive in jumps, then the population follows",
  "description": "The shaded band holds the 10th to 90th percentile of valid candidates. The blue line counts only programs that passed the holdout check.",
  "type": "line",
  "data": "generations",
  "x": "generation",
  "xType": "linear",
  "xLabel": "Generation",
  "series": [
    { "field": "best", "label": "Best so far" },
    { "field": "median", "label": "Median", "band": ["p10", "p90"], "opacity": 0.16, "dashed": true }
  ],
  "axes": { "left": { "label": "Excess bins (%)", "format": "percent:1", "min": 2 } },
  "annotations": [{ "y": 4.2, "label": "Best fit" }]
}
```

```block:chart
{
  "id": "spend",
  "title": "Later generations cost more but waste less",
  "description": "Programs grow, so prompts get longer. The share of valid programs grows faster.",
  "type": "combo",
  "data": "generations",
  "x": "generation",
  "xLabel": "Generation",
  "series": [
    { "field": "cost", "type": "bar", "label": "Model cost", "opacity": 0.75 },
    { "field": "valid", "type": "line", "axis": "right", "label": "Valid programs" }
  ],
  "axes": { "left": { "label": "Cost per generation", "format": "usd" }, "right": { "label": "Valid programs", "format": "percent", "min": 0, "max": 100 } },
  "height": 260
}
```

# Lineage {icon=git}

## How the winner came about

```block:playthrough
{
  "id": "lineage-walk",
  "stage": ["lineage", "progress"],
  "labels": { "lineage": "Family tree", "progress": "Score" },
  "steps": [
    { "title": "The seed: best fit", "description": "Put the item in the fullest bin that still has room.", "focus": { "lineage": ["c0000"], "progress": ["x:0"] }, "payloads": ["programs#c0000"] },
    { "title": "Generation 6: avoid useless gaps", "description": "A bin left with a sliver of space is as good as wasted. The first mutation that matters penalises such leftovers.", "focus": { "lineage": ["c0000-c0147"], "progress": ["best@6"] }, "payloads": [{ "ref": "programs#c0147", "lines": "4-5" }] },
    { "title": "Generation 14: reward exact fits", "description": "Closing a bin completely can never be wrong, so it now wins outright.", "focus": { "lineage": ["c0147-c0341"], "progress": ["best@14"] }, "payloads": [{ "ref": "programs#c0341", "lines": "3-4" }] },
    { "title": "A shortcut that did not generalise", "description": "Island C produced a lookup table of training item sizes. It scored {{candidates#c0358/train}}% in training and **{{candidates#c0358/holdout}}%** on unseen instances, worse than the seed.", "focus": { "lineage": ["c0358", "c0561"], "progress": [] }, "payloads": [{ "ref": "programs#c0358", "lines": "2" }] },
    { "title": "Generation 33: learn the item mix", "description": "The program keeps a running mean of item sizes and uses it to decide which gap is still useful.", "focus": { "lineage": ["c0533-c0754"], "progress": ["best@33"] }, "payloads": [{ "ref": "programs#c0754", "lines": "4-6" }] },
    { "title": "Generation 37: the winner", "description": "A simplification removed a branch that was never taken. It is shorter than its parent and slightly better.", "focus": { "lineage": ["c0754-c0846"], "progress": ["best@37"] }, "payloads": ["programs#c0846"] }
  ]
}
```

```block:graph
{
  "id": "lineage",
  "title": "Family tree of the winner",
  "hidden": true,
  "layout": { "direction": "TB" },
  "nodes": [
    { "id": "c0000", "label": "c0000", "sublabel": "best fit", "kind": "code", "badge": "4.24" },
    { "id": "c0147", "label": "c0147", "sublabel": "penalise leftovers", "kind": "code", "badge": "3.66" },
    { "id": "c0233", "label": "c0233", "sublabel": "tune weight", "kind": "code", "badge": "3.63" },
    { "id": "c0341", "label": "c0341", "sublabel": "reward exact fits", "kind": "code", "badge": "3.12" },
    { "id": "c0358", "label": "c0358", "sublabel": "lookup table", "kind": "code", "status": "danger", "badge": "4.87" },
    { "id": "c0561", "label": "c0561", "sublabel": "larger table", "kind": "code", "status": "danger", "badge": "4.95" },
    { "id": "c0533", "label": "c0533", "sublabel": "crossover", "kind": "code", "badge": "2.84" },
    { "id": "c0754", "label": "c0754", "sublabel": "item distribution", "kind": "code", "badge": "2.62" },
    { "id": "c0846", "label": "c0846", "sublabel": "simplified", "kind": "code", "status": "success", "badge": "2.60" }
  ],
  "edges": [
    { "from": "c0000", "to": "c0147" }, { "from": "c0147", "to": "c0233" }, { "from": "c0147", "to": "c0341" },
    { "from": "c0233", "to": "c0358" }, { "from": "c0358", "to": "c0561" }, { "from": "c0341", "to": "c0533" },
    { "from": "c0533", "to": "c0754" }, { "from": "c0754", "to": "c0846" }
  ]
}
```

## All examined candidates

```block:table
{
  "id": "candidate-table",
  "title": "From generation 14 to 32, the best training score belonged to an overfit program",
  "data": "candidates",
  "columns": [
    { "field": "id", "label": "Candidate", "type": "code" },
    { "field": "generation", "label": "Gen.", "format": "integer" },
    { "field": "mutation", "label": "Change" },
    { "field": "island", "label": "Island" },
    { "field": "train", "label": "Training", "format": "percent:2" },
    { "field": "holdout", "label": "Holdout", "format": "percent:2", "type": "bar" },
    { "field": "lines", "label": "Lines", "format": "integer", "hidden": true },
    { "field": "outcome", "label": "Outcome", "type": "badge", "statuses": { "winner": "success", "milestone": "info", "overfit": "danger", "archived": "neutral", "seed": "neutral" } }
  ],
  "sort": { "field": "holdout" },
  "pageSize": 15
}
```

```dataset id=generations src=data/generations.csv key=generation
```

```dataset id=candidates src=data/candidates.csv
```

```dataset id=programs format=snippets
=== c0000 python c0000, seed
def score(item, free, capacity):
    """Higher is better; the item goes to the bin with the highest score."""
    return -(free - item)

=== c0147 python c0147, generation 6
def score(item, free, capacity):
    left = free - item
    value = -left
    if 0 < left < 0.08 * capacity:
        value -= 0.4 * capacity
    return value

=== c0341 python c0341, generation 14
def score(item, free, capacity):
    left = free - item
    if left == 0:
        return capacity
    value = -left
    if left < 0.08 * capacity:
        value -= 0.4 * capacity
    return value

=== c0358 python c0358, overfit
def score(item, free, capacity):
    best_bin = {37: 63, 41: 59, 44: 56, 52: 48, 58: 42, 61: 39}  # 31 more
    return 1000 if best_bin.get(item) == free else -(free - item)

=== c0754 python c0754, generation 33
def score(item, free, capacity, state):
    left = free - item
    if left == 0:
        return capacity
    state.count += 1
    state.mean += (item - state.mean) / state.count
    useful = left / max(state.mean, 1)
    if useful < 0.5:
        return -left - 0.5 * capacity
    if useful < 0:
        return -capacity
    return -left + 0.1 * state.mean * min(useful, 2)

=== c0846 python c0846, winner
def score(item, free, capacity, state):
    left = free - item
    if left == 0:
        return capacity
    state.count += 1
    state.mean += (item - state.mean) / state.count
    useful = left / max(state.mean, 1)
    if useful < 0.5:
        return -left - 0.5 * capacity
    return -left + 0.1 * state.mean * min(useful, 2)
```

```dataset id=artifacts format=snippets
=== prompt text Prompt
You improve a scoring function for online bin packing.
Parent c0147 wastes 3.61% of bins (lower is better).

What its rejected children did wrong:
- c0162: random tie-breaks add noise and no signal
- c0198: raised ZeroDivisionError when the bin was empty

Reply with one unified diff. Keep the signature. No imports.

=== diff diff Model reply
--- a/score.py
+++ b/score.py
@@ -1,6 +1,8 @@
     left = free - item
+    if left == 0:
+        return capacity
     value = -left
-    if 0 < left < 0.08 * capacity:
+    if left < 0.08 * capacity:
         value -= 0.4 * capacity

=== eval json Evaluation
{
  "candidate": "c0341",
  "train": { "instances": 200, "excess_pct": 3.08 },
  "holdout": { "instances": 50, "excess_pct": 3.12 },
  "runtime_ms": 412,
  "accepted": true
}
```
