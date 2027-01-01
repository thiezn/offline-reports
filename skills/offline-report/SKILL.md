---
name: offline-report
description: Builds one self-contained, interactive HTML report from Markdown and data, with architecture and sequence diagrams, step-by-step playthroughs, timelines, charts, trees and searchable tables. Use it for incident and breach post-mortems, architecture, cloud or codebase reviews, pipeline and benchmark evaluations, and technical explainers, and whenever someone wants to visualise a system, walk others through an event, or share findings as a single file, even if they do not say "report" or "offline". Not for Word, PDF or slide files, or for live dashboards.
license: MIT
---

# Offline report

Write `report.md` with JSON blocks; the compiler validates it and writes one HTML file. It needs Node 20+, no packages and no network.

Run every command as `node <directory of this SKILL.md>/bin/offline-report.mjs <command>`, shortened to `offline-report` below.

## Workflow

1. **Collect facts** from the material you were given. Save logs, code and figures as dataset files beside the report and point blocks at them: the reader can then check the evidence, and the numbers cannot drift from the text. Never invent evidence; label illustrative data as such.
2. **Plan**: write the one sentence the reader should remember, then only the chapters that support it. Outlines per kind of report: [references/recipes.md](references/recipes.md).
3. **Start** with `offline-report init <directory>`.
4. **Write.** Before the first use of a block type, run `offline-report example <type>`; for all its properties, `offline-report schema <type>`. Do not guess properties: unknown ones are errors.
5. **Validate** with `offline-report validate report.md` and fix everything it lists. Each message gives the line and often the fix. Repeat until it is clean.
6. **Build** with `offline-report build report.md`.
7. **Look at it.** If you have a browser, screenshot every chapter and a few steps, also at 390 px wide. Validation cannot see a crowded diagram or a step that explains nothing. Without a browser, say that you did not check the look.

## Shape of a report

````markdown
---
title: Checkout latency review
subtitle: Why the 95th percentile doubled, and what brings it back.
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

- `#` starts a chapter with its own page; `##` is a section in the sidebar.
- `"data": "latency"` names a dataset. `latency#W12` is one row, `latency#W12/p95` one value.
- `{{...}}` computes from data, so text, chart and table agree.

Read [references/authoring.md](references/authoring.md) when you need dataset files and formats, payload references, tabs and columns, callouts, links to steps, themes, or what `focus` and `set` accept.

## Choose a block

| Block | For |
|---|---|
| `graph` | Infrastructure, flows, dependencies, state machines |
| `sequence` | Who sends what to whom, in order |
| `timeline` | Events with exact times |
| `chart` | Bar, line, combo, pie |
| `table` | Rows to sort, search or export |
| `tree` | Files and other hierarchies, with metrics |
| `stats` | Three to five headline figures |
| `payload` | Code, requests, logs, configuration |
| `playthrough` | One walkthrough across several blocks above |

All but `stats` and `payload` take `steps`: each has a `title`, a `description`, the ids to `focus`, and `payloads` with the raw evidence.

## Judgement

- Put the outcome, its size and the decision needed in the first chapter.
- Let titles state the finding: "Latency doubled in week 12", not "Latency chart".
- Give a step one idea: what happens, why it matters, and the log line, request or code that proves it. Five to eight steps suit most walkthroughs.
- Keep a graph under about 15 nodes; split it otherwise. Define nodes in reading order, because the automatic layout follows it.
- Embed an image only when the picture itself is the evidence, such as a screenshot or photo: `![What it shows](shot.webp "Caption")` on a line of its own. It is inlined as base64, so it adds a third more than its file size, each time it is used, and a few screenshots can outweigh the whole report. Crop it, keep it under about 1600 px wide, prefer WebP, and draw diagrams and charts as blocks.
- Use `status` only for meaning, such as danger for compromised.
- Avoid a second value axis unless two units must be compared over the same period.

## Before handing it over

Every dataset that anything in the report refers to is embedded **whole**, including rows and columns that are not displayed. Remove personal data and secrets from the dataset itself.

`build` warns about possible credentials per file and type. Follow up every such warning: `offline-report redact <file>... --dry-run` lists the lines; without `--dry-run` it replaces them in place with markers such as `[REDACTED_JWT_TOKEN]`, which cannot be undone. Use `-o <file>` to keep the original. Nothing redacts by default, because reports may show dummy credentials on purpose. So look at each finding: redact real ones, keep deliberate dummies, and ask the user when you cannot tell. Work on copies of the user's evidence, never the originals. Unknown formats and text inside images are missed, so check the data and images as well.

Tell the user where the HTML file is, which data is illustrative or inferred, and what was redacted.
