# Authoring reference

## Front matter

```yaml
---
title: Required
subtitle: One sentence under the title
author: Team or person
date: 2025-03-28
version: draft 2
classification: TLP:AMBER
theme: slate            # slate, forest, ember, violet, or a path to a theme .json
accent: "#2456c4"       # optional; darkened or lightened until it is readable
mode: auto              # auto, light, dark
tags: ["Incident", "AWS"]
---
```

The builder never adds the current date, so the same source always gives the same file.

A theme file extends a preset:

```json
{ "extends": "slate", "light": { "accent": "#0b6e4f" }, "dark": { "accent": "#5fd1a5" } }
```

## Markdown

Headings, paragraphs, lists, task lists, tables, block quotes, code fences, images, rules, `**bold**`, `*italic*`, `` `code` ``, `~~strike~~` and links work as usual. HTML is shown as text, never interpreted.

| Syntax | Result |
|---|---|
| `# Title {#id icon=shield}` | A chapter with a fixed id and a sidebar icon. Icons are the `kind` values in `schema graph`. |
| `## Title` | A section, listed in the sidebar |
| `> [!NOTE] Title` | Callout. Also `TIP`, `IMPORTANT`, `WARNING`, `CAUTION`. |
| `<!-- text -->` | A comment that is left out of the report |

Tabs and columns hold any content, blocks included. An empty `==` starts a column without a title.

```markdown
:::tabs
== Before
Text and blocks.
== After
Text and blocks.
:::

:::columns
==
Left
==
Right
:::
```

## Images

```markdown
![Error page shown at 14:02](images/error.webp "What customers saw for 40 minutes")
```

The file is inlined as base64, a third larger than it is, once for every use.

- PNG, JPEG, GIF, WebP, AVIF or SVG, as a local path relative to the report, or a `data:image/...` URI.
- The brackets describe the image for readers who cannot see it; leaving that out gives a warning. The optional quoted title is the caption.
- On a line of its own it gets a frame and can be enlarged. In a sentence it stays plain.
- `build` prints what images add, and warns above 300 KB each or 1 MB together. To shrink one: `ffmpeg -i shot.png -vf "scale='min(1600,iw)':-1" shot.webp`.
- No check reads text inside images, and photos can hold a location. Look before embedding.

## Datasets

````markdown
```dataset id=events src=data/events.csv key=event_id
```
````

| Attribute | Meaning |
|---|---|
| `id` | Required. Used in references. |
| `src` | A file relative to the report. Leave it out to write the data inline. Files outside the report's directory need `--root`. |
| `format` | `json`, `jsonl`, `csv`, `tsv`, `snippets` or `text`. Taken from the file extension, otherwise `json`. |
| `key` | The field that identifies a row. Default `id`. |
| `lang` | Highlighting for `text` datasets |

In CSV, plain numbers become numbers and empty cells become null. Values such as `0123` stay text.

`snippets` holds many named texts in one dataset, without JSON escaping. Prefer it for code, requests and logs:

```text
=== request http POST /login
POST /login HTTP/1.1
Host: app.example

=== handler python login.py
def login(request): ...
```

Each `===` line gives an id, a language and a title.

## References

A reference points into a dataset. It is checked at build time.

| Reference | Points to |
|---|---|
| `events` | The whole dataset |
| `events#evt-7` | The row whose key is `evt-7`, or the snippet with that id |
| `events#evt-7/request/headers` | A value inside that row |
| `events#/0/request` | A JSON pointer from the root |

In keys and paths, write `/` as `~1` and `~` as `~0`.

Use references in `data`, in `payloads`, and in links: `[the request](ref:http#request)` opens it in a dialog.

A payload is a reference, or an object such as `{ "ref": "http#request", "lines": "3-5", "title": "Forged request" }`, where `lines` emphasises lines. Use `{ "text": "...", "lang": "bash" }` for a short literal.

## Computed values

`{{reference | operation | format}}` works in all Markdown text. In `block:stats`, write `"value": "=reference | operation"`.

| Operation | Result |
|---|---|
| `where:field=value` | Only matching rows; can be repeated |
| `count` | Number of rows |
| `sum:field`, `avg:field`, `min:field`, `max:field` | Aggregate of a field |

Formats: `text`, `number`, `integer`, `compact`, `percent` (0 to 100), `ratio` (0 to 1), `bytes`, `usd`, `eur`, `gbp`, `ms`, `seconds`, `datetime`, `date`, `time`. Add decimals with a colon: `usd:2`. Times are shown in UTC.

## Links inside a report

`[text](#chapter-id)`, `[text](#block-id)` and `[text](#block-id@3)`, which opens step 3. The address bar follows the reader, so any step can be shared. Broken links are errors.

## Focus targets

What `focus` accepts depends on the block:

| Block | Targets |
|---|---|
| graph | Node, edge and group ids. An edge also highlights both its ends. Without an `id`, an edge is called `from-to`. |
| sequence | Item and actor ids |
| chart | `x:Mar`, `x:Jan..Mar`, `series:errors`, `errors@Mar`, `y:<annotation label>` |
| table | Row keys |
| tree | Node ids, or paths for trees built from data |
| timeline, stats | Event or item ids |

## Changing a graph over time

Steps of a graph can carry `set`. Changes stay in force in later steps and are undone when the reader steps back.

```json
{ "title": "The leader fails", "focus": ["s1"], "set": { "s1": { "status": "danger", "sublabel": "down" }, "s1-s2": { "hidden": true } } }
```

In `block:playthrough`, `focus` and `set` are keyed by block: `"focus": { "cluster": ["s1"], "log-table": ["row-4"] }`. The first block named is brought to the front.
