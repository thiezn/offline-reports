---
name: offline-report
description: Builds a polished, interactive, single-file HTML report that works offline. Use it for security breach post-mortems, infrastructure or cloud design reviews, codebase and architecture walkthroughs, AI or data pipeline evaluations, and explainers of technical concepts, or whenever someone wants architecture diagrams, sequence diagrams, step-by-step playthroughs, charts, timelines or searchable tables in one shareable file.
---

# Offline report

You write a Markdown file with JSON blocks. A compiler checks it strictly and produces one `.html` file with no external requests. It needs Node 20 or newer and nothing else.

`offline-report` below stands for `node <this skill's directory>/bin/offline-report.mjs`.

## Workflow

1. **Collect the facts.** Use the logs, code, configuration and numbers you were given. Put raw evidence and figures in dataset files next to the report; let blocks point to them. Never invent evidence. Label illustrative data as such in the report.
2. **Decide the story.** Write one sentence the reader should remember, then choose chapters that support it. `references/recipes.md` has an outline per type of report.
3. **Create the file**: `offline-report init <directory>` writes a small starter.
4. **Write it.** See the block table below. For every property of a block, run `offline-report schema <type>`. `references/blocks.md` has a working example of each.
5. **Check it**: `offline-report validate report.md`. Errors name the line, the property and the likely fix. Repair them all; none can be ignored.
6. **Build it**: `offline-report build report.md` writes `report.html`.
7. **Look at it.** If a browser is available, open every chapter, play every walkthrough and check one narrow and one dark view. Fix crowded diagrams and steps that do not explain themselves.

## A minimal report

````markdown
---
title: Checkout latency review
subtitle: Why the 95th percentile doubled, and what brings it back.
date: 2025-03-28
---

# Summary {icon=document}

The worst week reached **{{latency | max:p95 | ms}}**.

```block:chart
{
  "id": "latency-chart",
  "title": "Latency doubled in week 12",
  "type": "line",
  "data": "latency",
  "x": "week",
  "series": [{ "field": "p95", "label": "p95", "format": "ms" }]
}
```

```dataset id=latency format=csv key=week
week,p95
W11,410
W12,830
```
````

Each `#` heading is a chapter with its own page; `##` headings appear under it in the sidebar. `references/authoring.md` covers Markdown, datasets, references, computed values, tabs, themes and links.

## Blocks

| Block | Use it for |
|---|---|
| `block:graph` | Infrastructure, flowcharts, pipelines, dependencies, state machines |
| `block:sequence` | Who sends what to whom, in order |
| `block:timeline` | Events with exact times |
| `block:chart` | Bar, line, combo and pie charts |
| `block:table` | Anything the reader may want to sort, search or export |
| `block:tree` | File trees and other hierarchies, with metrics |
| `block:stats` | Three to five headline figures |
| `block:payload` | Code, requests, logs and configuration |
| `block:playthrough` | One walkthrough across several of the blocks above |

Every diagram, chart, table, tree and timeline accepts `steps`. A step has a `title`, a `description`, the ids to `focus`, and `payloads` with the raw evidence. Plain Markdown tables also become searchable, sortable tables.

## What makes a report good

- **Lead with the conclusion.** The first chapter gives the outcome, its size and the decision needed.
- **Write titles that state the finding**: "Latency doubled in week 12", not "Latency chart".
- **Give each step one idea.** Say what happens and why it matters, and attach the request, log line or code that proves it. Five to eight steps suit most walkthroughs.
- **Compute numbers from data** with `{{dataset | sum:field}}` instead of typing them, so that text, chart and table always agree.
- **Keep diagrams under about 15 nodes.** Split larger ones, or show detail in a second diagram.
- **Define nodes in reading order** and group them by account, network or package. Layout is automatic; change `direction` before reaching for `"type": "manual"`.
- **Use `status` for meaning only**: danger for compromised, success for fixed.
- **Prefer one value axis.** Use a right-hand axis only when two units must be compared over the same period.

## Before sharing

Every dataset that a block, link or payload refers to is embedded **whole**, including rows and columns that are not displayed. Anyone with the file can read them. Remove secrets, tokens and personal data from the dataset itself; hiding a column is not enough.
