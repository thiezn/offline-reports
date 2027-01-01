---
title: Checkout latency review
subtitle: Why the 95th percentile doubled in week 12, and what brings it back.
author: Platform team
date: 2025-03-28
---

<!-- Starter report. Every block type is documented by: offline-report schema <type> -->

# Summary {icon=document}

Checkout slowed down when the fraud check became synchronous. The worst week reached **{{latency | max:p95 | ms}}** at the 95th percentile. Moving the check to a queue removes it from the request path.

```block:stats
{
  "id": "headline",
  "items": [
    { "label": "Worst p95", "value": "=latency | max:p95", "format": "ms", "note": "week 12", "status": "danger" },
    { "label": "Orders affected", "value": "=latency | where:week=W12 | sum:orders", "format": "number", "note": "in week 12" }
  ]
}
```

```block:chart
{
  "id": "latency-chart",
  "title": "Latency doubled while order volume stayed flat",
  "type": "combo",
  "data": "latency",
  "x": "week",
  "series": [
    { "field": "orders", "type": "bar", "label": "Orders", "format": "compact" },
    { "field": "p95", "type": "line", "axis": "right", "label": "p95 latency", "format": "ms" }
  ],
  "axes": { "left": { "label": "Orders" }, "right": { "label": "Latency" } },
  "steps": [
    { "title": "Stable until week 11", "focus": ["x:W09..W11"] },
    { "title": "The fraud check goes synchronous", "description": "Same volume, twice the latency.", "focus": ["x:W12"] }
  ]
}
```

# Request path {icon=network}

```block:sequence
{
  "id": "checkout-sequence",
  "title": "One slow dependency holds the whole request",
  "actors": [
    { "id": "browser", "label": "Browser", "kind": "browser" },
    { "id": "api", "label": "Checkout API", "kind": "service" },
    { "id": "fraud", "label": "Fraud check", "kind": "external", "status": "warning" }
  ],
  "items": [
    { "type": "message", "id": "submit", "from": "browser", "to": "api", "label": "POST /checkout", "payloads": ["http#submit"] },
    { "type": "message", "id": "score", "from": "api", "to": "fraud", "label": "Score order", "status": "warning", "description": "The API waits for the answer." },
    { "type": "message", "id": "scored", "from": "fraud", "to": "api", "label": "score: 12", "style": "return" },
    { "type": "message", "id": "done", "from": "api", "to": "browser", "label": "201 Created", "style": "return" }
  ]
}
```

# Data {icon=database}

```block:table
{ "id": "latency-table", "title": "Weekly measurements", "data": "latency" }
```

```dataset id=latency key=week format=csv
week,orders,p95
W09,48200,410
W10,47900,420
W11,49100,415
W12,48800,870
```

```dataset id=http format=snippets
=== submit http POST /checkout
POST /checkout HTTP/1.1
Host: shop.example
Content-Type: application/json

{"cart": "c-1042", "currency": "EUR"}
```
