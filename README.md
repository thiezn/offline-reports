# offline-reports

Generate single HTML page reports for illustrating infrastructure, code designs, security breaches, and other system designs.

You, or an AI agent, write Markdown with data blocks. `offline-report` turns it into one `.html` file that works without a network: architecture diagrams, sequence diagrams, step-by-step playthroughs, charts, timelines, trees and searchable tables. Open it from disk, attach it to a ticket or archive it.

![A breach report, stepping through the attack](docs/breach.png)

[Watch the 30-second demo](docs/offline-report-demo.mp4)

## Install

You need Git and [Node.js](https://nodejs.org) 20 or newer. There are no packages to install.

1. Go to the folder where you keep your projects or tools, and clone the repository there:

   ```sh
   git clone https://github.com/thiezn/offline-reports.git
   cd offline-reports
   ```

2. Run the setup from inside the clone:

   ```sh
   node bin/offline-report.mjs setup
   ```

3. Open a new terminal. The command now works from any folder:

   ```sh
   offline-report --help
   ```

`setup` puts a link named `offline-report` in `~/.local/bin`, which it creates if needed, and adds that folder to your PATH in your shell's startup file. The tool itself stays in your clone, so keep the clone. If you move it, run the setup again from its new place.

Use `setup --dry-run` to see what it would change, or `setup --no-modify-path` to edit PATH yourself. On Windows, `setup` creates the command and shows the folder to add to PATH.

### Add the skill to your AI agent

```sh
offline-report install-skill                          # all projects: ~/.agents/skills
offline-report install-skill --project path/to/repo   # one project: path/to/repo/.agents/skills
offline-report install-skill --dir path/to/skills     # any other skills folder
```

Many agents share the `.agents/skills` folder. Claude Code only reads `.claude/skills`, so if you use Claude Code, the first two commands also add a link there that points to the skill. A copy that an older version put in `.claude/skills` is replaced by that link.

Start a new agent session and ask for what you need, for example: "Write an offline report about last night's outage from these logs."

### Update

```sh
offline-report update
```

You can run this from any folder. It pulls the newest version into your clone and refreshes the skill if it is installed for all projects. For skills installed with `--project` or `--dir`, run the same `install-skill` command again. A skill you have edited is never overwritten unless you add `--force`.

### Uninstall

```sh
offline-report uninstall
```

This removes the command, its PATH lines and the skill. Delete the clone yourself.

## Write a report by hand

```sh
offline-report init my-report                     # creates my-report/report.md
offline-report build my-report/report.md --watch  # builds my-report/report.html on every save
```

| Command | Does |
|---|---|
| `init <directory>` | Creates a small starter report |
| `build <report.md>` | Writes the HTML file, or nothing if there are errors. Warns about credentials |
| `validate <report.md>` | Checks the report only |
| `redact <file>...` | Replaces secrets in files with markers, [see below](#redact-secrets) |
| `example <type>` | Prints a working example of a block, such as `graph` or `chart` |
| `schema <type>` | Lists every property of a block |

`offline-report <command> --help` explains all options. Mistakes are reported with their line and a suggestion:

```text
error  report.md:7  block "flow" at /edges/0/to: unknown node or group "databse". Did you mean "database"?
```

Further reading: [authoring guide](skills/offline-report/references/authoring.md), [an example of every block](skills/offline-report/references/blocks.md), [outlines per kind of report](skills/offline-report/references/recipes.md).

## Redact secrets

Logs, configuration and captured requests often contain live credentials. `redact` replaces the ones it recognises with a marker that says what was there:

```sh
offline-report redact data/access.log --dry-run               # list what it finds, change nothing
offline-report redact data/access.log -o data/redacted.log    # write a redacted copy
offline-report redact report.md data/*.json                   # change the files themselves
```

```text
before  Authorization: Bearer eyJhbGciOi...   aws_access_key_id=AKIA...
after   Authorization: Bearer [REDACTED_JWT_TOKEN]   aws_access_key_id=[REDACTED_AWS_ACCESS_KEY]
```

**It only runs when you ask for it.** `build` and `validate` never redact, because a report may show dummy credentials on purpose, for example to explain an attack. `build` does warn about what it finds, per file and type, in the report and in every data file it embeds:

```text
warning  my-report/report.md  possible credentials: 6 AWS_ACCESS_KEY, 1 JWT_TOKEN
warning  my-report/data/access.log  possible credentials: 214 HTTP_BEARER_TOKEN
```

These warnings do not fail the build, not even with `--strict`. To see the lines, use `redact <file> --dry-run`. Redact the Markdown and data files before you build; a built HTML report is refused.

| Area | Recognised |
|---|---|
| HTTP | Basic, Bearer, DPoP, Digest, Negotiate, NTLM, OAuth 1 and other `Authorization` schemes; API key headers; session cookies; JSON Web Tokens; SAML messages; passwords in URLs and `curl -u` |
| AWS | Access key IDs, secret keys, session tokens, request and presigned URL signatures, Bedrock API keys |
| Google Cloud | API keys, OAuth client secrets, access and refresh tokens, service account keys, HMAC keys, signed URL signatures |
| Azure | Storage, Cosmos DB, Service Bus, Event Hubs, IoT, Redis, Search, Functions, API Management and Container Registry keys; Entra client secrets and refresh tokens; SAS signatures; DevOps tokens |
| Other services | GitHub, GitLab, Slack, Discord, Telegram, Stripe, OpenAI, Anthropic, Hugging Face, npm, PyPI, NuGet, Docker, Vault, Terraform, Atlassian, Databricks, DigitalOcean, Grafana, New Relic, SendGrid, Twilio, Shopify |
| Anything | Private keys, and values named `password`, `secret`, `token`, `api_key` and the like |

Know its limits:

- **Changing a file in place cannot be undone.** Start with `--dry-run`, or keep the original with `-o`.
- **It can miss secrets**: unknown formats without a telling name, passwords that contain spaces, and CSV columns where only the header says `password`. Read the result before you share it.
- It does not remove personal data, account numbers, host names or IP addresses.
- If a real secret was exposed, revoke it. Redacting a copy does not make it safe again.

The formats come from the vendors' documentation, Microsoft's [security-utilities](https://github.com/microsoft/security-utilities) for Azure, and the rules of [gitleaks](https://github.com/gitleaks/gitleaks).

## Examples

Each folder holds the Markdown, the data and the built report. Download a `report.html` and open it.

| Report | Shows |
|---|---|
| [`ssrf-breach`](examples/ssrf-breach) | A security post-mortem: timeline, exploit, blast radius, and one walkthrough across graph, chart and log |
| [`codebase-health`](examples/codebase-health) | This repository, measured: architecture, code map, coverage, delivery, and an embedded screenshot |
| [`multi-region-design`](examples/multi-region-design) | A cloud design review with request path, region failover and cost |
| [`evolution-run`](examples/evolution-run) | An evolutionary AI run: progress with spread, lineage, candidates |
| [`raft-consensus`](examples/raft-consensus) | A concept explainer: how Raft survives a network partition |

All but `codebase-health` use invented data.

## Keep in mind

- **Redact before you build.** Every dataset a report refers to is embedded whole, including columns that are not displayed. [`redact`](#redact-secrets) helps with credentials.
- Reports make no network requests; a content security policy blocks them. HTML in Markdown and data is shown as text and never run, so hostile payloads are safe to include as evidence.
- **Use images sparingly.** `![Description](shot.webp "Caption")` embeds a local image in the file as base64. That adds about a third more than the image's own size, so a few large screenshots can make a report many times bigger. `build` warns above 300 KB per image or 1 MB in total. Secrets visible in an image are not detected.
- Diagrams read best with fewer than about 15 nodes.

## Test and evaluate

One script runs everything: unit tests, browser tests, a check that the example reports are current, and the evals.

```sh
node scripts/check.mjs           # the full suite, under a minute
node scripts/check.mjs --quick   # without the evals
```

The browser tests and page timings need Chromium through Playwright, which is used for testing only. Without it they are skipped, and the script says so. To add it:

```sh
npm install --no-save playwright && npx playwright install chromium
```

### Evals

Evals build ten reports (the five examples, the block reference, and four generated ones, such as a 5,000-row table and a 72-node graph) and measure:

| Column | Meaning |
|---|---|
| build, command | Time to compile, and time for the whole command |
| file, gzip | Size of the HTML file, plain and compressed |
| crossings | Lines that cross in diagrams; fewer is clearer |
| open, switch | Time to open the page, and to move to its slowest chapter |
| skill text | How much an agent has to read |

Every run is compared with the last saved one. A clear rise is a regression and makes the script fail. Times are compared only with runs from the same kind of machine.

```sh
node scripts/eval.mjs                          # measure and compare
node scripts/eval.mjs --save                   # also store the run
node scripts/eval.mjs --label before-refactor  # store it under a name
node scripts/eval.mjs list
node scripts/eval.mjs compare before-refactor last
```

Runs are stored in [`evals/history.json`](evals/history.json). Saving keeps the newest 30, plus every labelled run. To delete more:

```sh
node scripts/eval.mjs prune --keep 10
node scripts/eval.mjs prune --before 2026-01-01
node scripts/eval.mjs delete before-refactor
```

### Changing the code

- After a change to the compiler, run `npm run build:examples`; the built examples are committed.
- `node docs/video/build.mjs` records the demo video again from the built examples. It needs Playwright and ffmpeg.
- To refresh the figures in `codebase-health`, run `node examples/codebase-health/collect.mjs` first.
- After an intended change in size or speed, save a run and commit `evals/history.json`.

## License

[MIT](LICENSE)
