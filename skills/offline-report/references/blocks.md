---
title: Block reference
subtitle: One working example of every block. This file is itself a report.
---

<!-- Build this file to see the examples: offline-report build references/blocks.md -o /tmp/blocks.html -->

# Graph {icon=network}

Nodes, edges and nested groups. `layout.direction` is `auto`, `LR` or `TB`; `layout.type` is `layered`, `force` or `manual`.

```block:graph
{
  "id": "graph-example",
  "title": "A request crosses two subnets",
  "groups": [
    { "id": "vpc", "label": "VPC", "kind": "cloud" },
    { "id": "public", "label": "Public subnet", "parent": "vpc" },
    { "id": "private", "label": "Private subnet", "parent": "vpc", "kind": "lock" }
  ],
  "nodes": [
    { "id": "user", "label": "User", "kind": "user" },
    { "id": "lb", "label": "Load balancer", "kind": "loadbalancer", "group": "public" },
    { "id": "app", "label": "App", "sublabel": "3 tasks", "kind": "container", "group": "private", "description": "Shown when the node is **selected**." },
    { "id": "db", "label": "Orders", "sublabel": "PostgreSQL", "kind": "database", "group": "private", "badge": "primary" }
  ],
  "edges": [
    { "from": "user", "to": "lb", "label": "HTTPS" },
    { "from": "lb", "to": "app" },
    { "id": "query", "from": "app", "to": "db", "label": "SQL", "payloads": ["snippets#query"] }
  ],
  "steps": [
    { "title": "Enter through the load balancer", "focus": ["user-lb"] },
    { "title": "Read the order", "focus": ["query"], "payloads": [{ "ref": "snippets#query", "lines": "2" }] },
    { "title": "The database fails", "focus": ["db"], "set": { "db": { "status": "danger", "badge": "down" } } }
  ]
}
```

`force` suits knowledge graphs without groups:

```block:graph
{
  "id": "force-example",
  "title": "How the ideas relate",
  "layout": { "type": "force" },
  "nodes": [
    { "id": "consensus", "label": "Consensus", "kind": "concept" },
    { "id": "raft", "label": "Raft", "kind": "concept" },
    { "id": "paxos", "label": "Paxos", "kind": "concept" },
    { "id": "log", "label": "Replicated log", "kind": "concept" },
    { "id": "quorum", "label": "Quorum", "kind": "concept" }
  ],
  "edges": [
    { "from": "raft", "to": "consensus", "label": "solves" },
    { "from": "paxos", "to": "consensus", "label": "solves" },
    { "from": "raft", "to": "log", "label": "keeps" },
    { "from": "raft", "to": "quorum", "label": "needs" },
    { "from": "paxos", "to": "quorum", "label": "needs" }
  ]
}
```

# Sequence {icon=stream}

Items are `message`, `state`, `note`, `divider` and `fragment` (`loop`, `alt`, `opt`, `par`, `critical`). Each message becomes a step unless you give `steps`.

```block:sequence
{
  "id": "sequence-example",
  "title": "A login with one retry",
  "actors": [
    { "id": "client", "label": "Client", "kind": "browser" },
    { "id": "api", "label": "API", "kind": "service" },
    { "id": "idp", "label": "Identity provider", "kind": "identity" }
  ],
  "items": [
    { "type": "message", "id": "login", "from": "client", "to": "api", "label": "POST /login", "payloads": ["snippets#login"] },
    { "type": "fragment", "kind": "loop", "label": "up to 2 times", "items": [
      { "type": "message", "id": "verify", "from": "api", "to": "idp", "label": "Verify token", "time": "0 ms" },
      { "type": "message", "id": "verified", "from": "idp", "to": "api", "label": "valid", "style": "return", "status": "success", "time": "42 ms" }
    ] },
    { "type": "state", "actor": "api", "label": "Session open", "status": "success" },
    { "type": "divider", "label": "Afterwards" },
    { "type": "message", "id": "audit", "from": "api", "to": "api", "label": "Write audit log", "style": "async" },
    { "type": "note", "over": ["client", "api"], "text": "The session lasts 15 minutes." }
  ]
}
```

# Timeline {icon=schedule}

Give `events`, or `data` with rows of the same shape.

```block:timeline
{
  "id": "timeline-example",
  "title": "Twenty minutes from alert to fix",
  "events": [
    { "id": "alert", "time": "2025-03-11T02:14:09Z", "title": "Alert fires", "phase": "Detection", "tag": "Monitoring", "status": "warning" },
    { "id": "page", "time": "2025-03-11T02:16:40Z", "title": "Engineer responds", "phase": "Detection" },
    { "id": "fix", "time": "2025-03-11T02:34:02Z", "title": "Rollback complete", "phase": "Recovery", "status": "success", "payloads": [{ "text": "kubectl rollout undo deploy/api", "lang": "bash", "title": "Command" }] }
  ]
}
```

# Chart {icon=metric}

`type` is `bar`, `line`, `combo` or `pie`. Series can have `area`, `opacity`, `band`, `dashed`, `stack`, `color` (1 to 8) and `axis`.

```block:chart
{
  "id": "combo-example",
  "title": "Errors followed the traffic peak",
  "type": "combo",
  "data": "traffic",
  "x": "month",
  "series": [
    { "field": "requests", "type": "bar", "label": "Requests", "format": "compact" },
    { "field": "errors", "type": "line", "axis": "right", "label": "Error rate", "format": "percent:1" }
  ],
  "axes": { "left": { "label": "Requests", "format": "compact" }, "right": { "label": "Errors", "format": "percent", "min": 0 } },
  "annotations": [{ "x": "Mar", "label": "Campaign" }],
  "steps": [
    { "title": "A quiet start", "focus": ["x:Jan..Feb"] },
    { "title": "The campaign month", "focus": ["errors@Mar"] }
  ]
}
```

```block:chart
{
  "id": "band-example",
  "title": "Latency with its spread",
  "type": "line",
  "data": "traffic",
  "x": "month",
  "series": [
    { "field": "p50", "label": "Median", "band": ["p10", "p90"], "format": "ms" },
    { "field": "target", "label": "Target", "dashed": true, "format": "ms" }
  ],
  "axes": { "left": { "format": "ms", "min": 0 } },
  "height": 240
}
```

```block:chart
{ "id": "pie-example", "title": "Requests by month", "type": "pie", "data": "traffic", "label": "month", "value": "requests", "valueFormat": "compact", "height": 220 }
```

# Table {icon=log}

Column types are `text`, `code`, `badge` and `bar`. `detail` makes rows expandable.

```block:table
{
  "id": "table-example",
  "title": "Traffic by month",
  "data": "traffic",
  "columns": [
    { "field": "month", "label": "Month" },
    { "field": "requests", "label": "Requests", "format": "integer", "type": "bar" },
    { "field": "errors", "label": "Errors", "format": "percent:1" },
    { "field": "state", "label": "State", "type": "badge", "statuses": { "ok": "success", "breach": "danger" } },
    { "field": "p50", "label": "Median", "format": "ms", "hidden": true }
  ],
  "sort": { "field": "requests", "dir": "desc" },
  "detail": [{ "field": "month", "title": "Raw value" }]
}
```

# Tree {icon=folder}

Nest `nodes`, or give `data` and `path` to build the tree from rows.

```block:tree
{
  "id": "tree-example",
  "title": "Service layout",
  "nodes": [
    { "name": "api", "children": [
      { "name": "routes.js", "tag": "entry", "metrics": { "lines": 210 }, "status": "warning", "description": "Needs tests." },
      { "name": "auth.js", "metrics": { "lines": 95 }, "payloads": ["snippets#login"] }
    ] },
    { "name": "README.md", "metrics": { "lines": 40 } }
  ],
  "metrics": [{ "field": "lines", "label": "Lines", "bar": true }]
}
```

# Stats and payloads {icon=terminal}

```block:stats
{
  "id": "stats-example",
  "items": [
    { "label": "Requests", "value": "=traffic | sum:requests", "format": "compact", "note": "January to April", "trend": [120, 135, 240, 180] },
    { "label": "Worst month", "value": "=traffic | max:errors", "format": "percent:1", "status": "danger", "delta": "+2.9 points" }
  ]
}
```

```block:payload
{ "id": "payload-example", "items": ["snippets#login", { "ref": "snippets#query", "lines": "2" }] }
```

# Playthrough {icon=idea}

Combines up to four blocks. `layout` is `focus` (one at a time, with tabs) or `split` (stacked). Blocks with `"hidden": true` appear only here.

```block:playthrough
{
  "id": "playthrough-example",
  "title": "The peak, seen twice",
  "stage": ["combo-example", "table-example"],
  "layout": "split",
  "steps": [
    { "title": "March stands out", "description": "The same month in both views.", "focus": { "combo-example": ["x:Mar"], "table-example": ["Mar"] } },
    { "title": "April recovers", "focus": { "combo-example": ["x:Apr"], "table-example": ["Apr"] } }
  ]
}
```

```dataset id=traffic key=month format=csv
month,requests,errors,state,p10,p50,p90,target
Jan,120000,0.4,ok,80,120,210,150
Feb,135000,0.5,ok,82,125,220,150
Mar,240000,3.3,breach,110,190,420,150
Apr,180000,0.6,ok,85,130,230,150
```

```dataset id=snippets format=snippets
=== login http POST /login
POST /login HTTP/1.1
Host: app.example
Authorization: Bearer [redacted]

=== query sql Order lookup
SELECT id, total
FROM orders WHERE id = $1;
```
