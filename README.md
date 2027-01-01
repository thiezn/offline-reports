# offline-reports

Generate single HTML page reports for illustrating infrastructure, code designs, security breaches, and other system designs.

You, or an AI agent, write Markdown with JSON blocks. A compiler turns it into one `.html` file that works without a network: architecture diagrams, sequence diagrams, step-by-step playthroughs, charts, timelines, trees and searchable tables. Open it from disk, attach it to a ticket or archive it.

![A breach report, stepping through the attack](docs/breach.png)

It needs Node 20 or newer. There is nothing to install: no packages, no CDN, no bundler.

## Example reports

Each folder holds the Markdown, the data and the built report. Download a `report.html` and open it.

| Report | Shows |
|---|---|
| [`ssrf-breach`](examples/ssrf-breach) | A security post-mortem: timeline, exploit, blast radius, and one walkthrough across graph, chart and log |
| [`codebase-health`](examples/codebase-health) | This repository, measured: architecture, code map, coverage, delivery |
| [`multi-region-design`](examples/multi-region-design) | A cloud design review with request path, region failover and cost |
| [`evolution-run`](examples/evolution-run) | An evolutionary AI run: progress with spread, lineage, candidates |
| [`raft-consensus`](examples/raft-consensus) | A concept explainer: how Raft survives a network partition |

All but `codebase-health` use invented data.

## Use it as an agent skill

The skill is the self-contained folder [`skills/offline-report`](skills/offline-report). In this repository Claude Code finds it through `.claude/skills`. To use it elsewhere, copy the folder:

```sh
cp -r skills/offline-report ~/.claude/skills/
```

Then ask for what you need, for example: "Write an offline report about last night's outage from these logs."

## Use it by hand

```sh
node skills/offline-report/bin/offline-report.mjs init my-report
node skills/offline-report/bin/offline-report.mjs build my-report/report.md --watch
```

| Command | Does |
|---|---|
| `build <report.md> [-o file]` | Writes the HTML. Nothing is written if there are errors. |
| `validate <report.md> [--json]` | Checks only |
| `schema [type]` | Prints the JSON Schema of a block |
| `init <directory>` | Creates a starter report |

Mistakes are reported with their exact line and a suggestion:

```text
error  report.md:14  block "flow" at /edges/0/to: unknown node or group "databse". Did you mean "database"?
```

Documentation: [authoring](skills/offline-report/references/authoring.md), [a working example of every block](skills/offline-report/references/blocks.md), [outlines per type of report](skills/offline-report/references/recipes.md).

## Security

- Reports make no network requests. A content security policy blocks them and allows only the report's own script.
- HTML in Markdown and data is shown as text, never run, so hostile payloads are safe to include as evidence.
- Every dataset a report refers to is embedded whole, including columns that are not displayed. Redact the data before you build.

## Development

```sh
npm test                 # unit tests, plus browser tests if Playwright is available
npm run build:examples   # rebuild the example reports
```

The reports in `examples/` are committed, and a test fails when they are out of date. To refresh the figures of `codebase-health`, run `node examples/codebase-health/collect.mjs` first.
