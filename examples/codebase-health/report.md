---
title: Inside offline-report
subtitle: How the report compiler in this repository is built, and where its code needs attention.
author: Maintainers
version: 1.5.0
tags: ["Codebase review", "Measured data"]
---

<!-- Every figure comes from collect.mjs, which measures the source in this repository. -->

# Overview {icon=module}

The compiler turns Markdown into one HTML file with no dependencies to install. It has {{files | count}} modules and {{files | sum:lines | integer}} lines of code, split between a part that runs in Node and a part that runs in the reader's browser.

```block:stats
{
  "id": "overview-stats",
  "items": [
    { "label": "Modules", "value": "=files | count" },
    { "label": "Lines of code", "value": "=files | sum:lines", "format": "integer", "note": "without comments and blanks" },
    { "label": "Runtime dependencies", "value": 0, "status": "success", "note": "checked by a test" },
    { "label": "Lowest coverage", "value": "=files | min:coverage", "format": "percent:0", "note": "of any Node module" }
  ]
}
```

The core, which includes the command line, and the browser runtime are the largest areas. Shared code has the most branching for its size, because it holds the syntax highlighter.

:::columns
==
```block:chart
{
  "id": "area-lines",
  "title": "Lines of code by area",
  "type": "bar",
  "horizontal": true,
  "data": "areas",
  "x": "id",
  "series": [{ "field": "lines", "label": "Lines", "format": "integer" }],
  "height": 240
}
```
==
```block:chart
{
  "id": "area-density",
  "title": "Branch points per 100 lines",
  "type": "bar",
  "horizontal": true,
  "data": "areas",
  "x": "id",
  "series": [{ "field": "density", "label": "Per 100 lines", "format": "number:1", "color": 2 }],
  "height": 240
}
```
:::

# Architecture {icon=network}

Code under `shared/` runs on both sides. That is why a number looks the same in a sentence, a table and a tooltip.

```block:graph
{
  "id": "modules",
  "title": "Source flows through Node once; the browser only reads the result",
  "groups": [
    { "id": "node", "label": "Node, at build time", "kind": "terminal" },
    { "id": "browser", "label": "Browser, at reading time", "kind": "browser" }
  ],
  "nodes": [
    { "id": "source", "label": "report.md", "sublabel": "text, blocks, data", "kind": "document" },
    { "id": "core", "label": "core", "sublabel": "parse, resolve, render", "kind": "package", "group": "node", "description": "Front matter, Markdown, datasets, diagnostics and the page template.", "payloads": ["code#build"] },
    { "id": "schema", "label": "schema", "sublabel": "block definitions", "kind": "package", "group": "node", "description": "One JSON Schema per block type, plus the validator.", "payloads": ["code#validate"] },
    { "id": "compile", "label": "compile", "sublabel": "one compiler per block", "kind": "package", "group": "node", "description": "Checks what a schema cannot: that references, fields and focus targets exist." },
    { "id": "layout", "label": "layout", "sublabel": "placement and routing", "kind": "package", "group": "node", "description": "Computes diagram geometry ahead of time, so reports open instantly.", "payloads": ["code#layout"] },
    { "id": "html", "label": "report.html", "sublabel": "one file", "kind": "file", "status": "success" },
    { "id": "runtime", "label": "runtime", "sublabel": "tables, charts, player", "kind": "package", "group": "browser" },
    { "id": "shared", "label": "shared", "sublabel": "formats, highlighting", "kind": "library", "description": "Imported in Node and bundled for the browser.", "payloads": ["code#resolve"] }
  ],
  "edges": [
    { "from": "source", "to": "core" },
    { "from": "core", "to": "schema", "label": "validate" },
    { "from": "core", "to": "compile", "label": "compile" },
    { "from": "compile", "to": "layout", "label": "place" },
    { "from": "core", "to": "html", "label": "write" },
    { "from": "html", "to": "runtime", "label": "open" },
    { "from": "shared", "to": "compile", "style": "dashed" },
    { "from": "shared", "to": "runtime", "style": "dashed" }
  ]
}
```

## What happens during a build

```block:sequence
{
  "id": "build-sequence",
  "title": "One build, from command to file",
  "actors": [
    { "id": "cli", "label": "cli", "kind": "terminal" },
    { "id": "core", "label": "build", "kind": "package" },
    { "id": "schema", "label": "schema", "kind": "package" },
    { "id": "compile", "label": "compile", "kind": "package" },
    { "id": "layout", "label": "layout", "kind": "package" },
    { "id": "page", "label": "page", "kind": "package" }
  ],
  "items": [
    { "type": "message", "id": "start", "from": "cli", "to": "core", "label": "buildReport(source)", "payloads": ["code#build"] },
    { "type": "message", "id": "parse", "from": "core", "to": "core", "label": "parse Markdown, load datasets" },
    { "type": "fragment", "kind": "loop", "label": "every block", "items": [
      { "type": "message", "id": "check", "from": "core", "to": "schema", "label": "validate(spec)", "description": "Problems are collected, not thrown, so an author sees all of them at once.", "payloads": ["code#validate"] },
      { "type": "message", "id": "checked", "from": "schema", "to": "core", "label": "problems", "style": "return" },
      { "type": "message", "id": "comp", "from": "core", "to": "compile", "label": "compile(spec)" },
      { "type": "message", "id": "ref", "from": "compile", "to": "compile", "label": "resolve references", "payloads": ["code#resolve"] },
      { "type": "message", "id": "place", "from": "compile", "to": "layout", "label": "place and route", "description": "Least-squares placement keeps connected boxes aligned.", "payloads": ["code#layout"] },
      { "type": "message", "id": "geo", "from": "layout", "to": "compile", "label": "geometry", "style": "return" },
      { "type": "message", "id": "model", "from": "compile", "to": "core", "label": "model", "style": "return" }
    ] },
    { "type": "message", "id": "render", "from": "core", "to": "page", "label": "renderPage(models)", "description": "Data is embedded as JSON that cannot close its own script element.", "payloads": ["code#embed", "code#bundle"] },
    { "type": "message", "id": "html", "from": "page", "to": "core", "label": "HTML", "style": "return" },
    { "type": "message", "id": "done", "from": "core", "to": "cli", "label": "html, diagnostics", "style": "return", "status": "success", "description": "With any error, `html` is null and nothing is written." }
  ]
}
```

## What comes out

![A built report in the browser: a diagram of a cloud breach with the stolen role and the exposed database highlighted, above the log of the commands used](images/built-report.webp "One step of the breach example. Diagram, explanation and evidence sit in the same file.")

# Code map {icon=folder}

```block:tree
{
  "id": "code-tree",
  "title": "Size, branching and coverage by module",
  "description": "Coverage counts Node tests only. Browser modules run in a separate Chromium test and show no figure.",
  "data": "files",
  "path": "path",
  "statusField": "status",
  "metrics": [
    { "field": "lines", "label": "Lines", "format": "integer", "bar": true },
    { "field": "branches", "label": "Branch points", "format": "integer" },
    { "field": "coverage", "label": "Coverage", "format": "percent:0", "aggregate": "min" }
  ],
  "expand": 2
}
```

# Health {icon=monitor}

## Every module

```block:table
{
  "id": "files-table",
  "title": "Sort by any measure to find what to work on",
  "data": "files",
  "rowKey": "path",
  "columns": [
    { "field": "path", "label": "Module", "type": "code" },
    { "field": "area", "label": "Area" },
    { "field": "lines", "label": "Lines", "format": "integer", "type": "bar" },
    { "field": "branches", "label": "Branch points", "format": "integer" },
    { "field": "coverage", "label": "Coverage", "format": "percent:0" },
    { "field": "used_by", "label": "Used by", "format": "integer" },
    { "field": "uses", "label": "Uses", "format": "integer", "hidden": true }
  ],
  "sort": { "field": "branches", "dir": "desc" }
}
```

## What to improve

1. **`core` and `compile` depend on each other.** `build.mjs` calls the compilers, and the compilers import `diagnostics.mjs` and `json-source.mjs` back. Moving those two into `shared/` would make the flow one-way.
2. **`runtime/chart.mjs` is the largest module**, with {{files#src~1runtime~1chart.mjs/lines}} lines. Pie and cartesian charts share little and could be split.
3. **The bundler joins modules into one scope.** It is short, but two browser modules can never use the same top-level name. A test fails when they do.

# Delivery {icon=deploy}

```block:graph
{
  "id": "ci",
  "title": "Every push is tested on two Node versions",
  "layout": { "direction": "LR" },
  "nodes": [
    { "id": "push", "label": "Push or pull request", "kind": "git" },
    { "id": "n20", "label": "Node 20", "sublabel": "unit and browser", "kind": "test" },
    { "id": "n22", "label": "Node 22", "sublabel": "unit and browser", "kind": "test" },
    { "id": "stale", "label": "Examples current?", "kind": "decision" },
    { "id": "ok", "label": "Ready to merge", "kind": "end", "status": "success" },
    { "id": "fail", "label": "Rebuild examples", "kind": "build", "status": "warning" },
    { "id": "evals", "label": "Evals", "sublabel": "size, speed, layout", "kind": "metric" }
  ],
  "edges": [
    { "from": "push", "to": "n20" },
    { "from": "push", "to": "n22" },
    { "from": "n20", "to": "stale" },
    { "from": "n22", "to": "stale" },
    { "from": "stale", "to": "evals", "label": "yes" },
    { "from": "evals", "to": "ok", "label": "no regressions" },
    { "from": "stale", "to": "fail", "label": "no" }
  ],
  "steps": [
    { "title": "Run the same tests on both versions", "focus": ["n20", "n22"], "payloads": [{ "ref": "code#ci", "lines": "13,21" }] },
    { "title": "Check the committed reports", "focus": ["stale-evals", "stale-fail"], "description": "Builds are reproducible, so a rebuilt example must equal the committed file byte for byte.", "payloads": [{ "ref": "code#ci", "lines": "21" }] },
    { "title": "Compare with earlier runs", "focus": ["evals-ok"], "description": "Each report is measured again. A clearly larger file or a diagram with more crossing lines fails the run." }
  ]
}
```

```dataset id=files src=data/files.csv key=path
```

```dataset id=areas src=data/areas.csv
```

```dataset id=code src=data/code.snippets
```
