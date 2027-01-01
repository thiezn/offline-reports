---
title: Ticketing platform, two-region design
subtitle: Proposal to survive the loss of a whole AWS region within five minutes.
author: Cloud architecture
date: 2025-06-03
version: draft 3
classification: INTERNAL
tags: ["Design review", "Illustrative data"]
---

# Decision {icon=decision}

We propose **active-passive across two regions**: Frankfurt serves all traffic, Ireland runs warm at reduced size. It meets the five-minute recovery target for {{cost#jun/total | usd}} a month, compared with an estimated {{options#active-active/monthly | usd}} for active-active.

```block:stats
{
  "id": "targets",
  "items": [
    { "label": "Recovery time", "value": "4 min", "note": "target 5 min", "status": "success" },
    { "label": "Data loss window", "value": "1 s", "note": "typical replication lag" },
    { "label": "Monthly cost", "value": "=cost#jun/total", "format": "usd", "note": "with both regions" },
    { "label": "Open findings", "value": "=findings | where:state=open | count", "note": "see Review", "status": "warning" }
  ]
}
```

```block:table
{
  "id": "options-table",
  "title": "Options considered",
  "data": "options",
  "columns": [
    { "field": "name", "label": "Option" },
    { "field": "rto", "label": "Recovery time" },
    { "field": "rpo", "label": "Data loss" },
    { "field": "monthly", "label": "Per month", "format": "usd", "type": "bar" },
    { "field": "complexity", "label": "Complexity", "type": "badge", "statuses": { "low": "success", "medium": "info", "high": "warning" } },
    { "field": "verdict", "label": "Verdict", "wrap": true }
  ]
}
```

> [!NOTE] Illustrative data
> The platform, its costs and its findings are invented to demonstrate the report format.

# Architecture {icon=cloud}

Select any component to inspect it, or play the request path and the failover.

:::tabs
== Request path

```block:graph
{
  "id": "topology",
  "title": "A ticket purchase through Frankfurt",
  "groups": [
    { "id": "edge", "label": "Global edge", "kind": "cdn" },
    { "id": "fra", "label": "eu-central-1, Frankfurt (active)", "kind": "region" },
    { "id": "fra-public", "label": "Public subnets", "parent": "fra", "kind": "network" },
    { "id": "fra-private", "label": "Private subnets", "parent": "fra", "kind": "lock" },
    { "id": "dub", "label": "eu-west-1, Ireland (warm standby)", "kind": "region" }
  ],
  "nodes": [
    { "id": "users", "label": "Buyers", "kind": "user" },
    { "id": "dns", "label": "Route 53", "sublabel": "failover records", "kind": "dns", "group": "edge", "payloads": ["iac#dns"] },
    { "id": "cf", "label": "CloudFront + WAF", "sublabel": "static assets, bot rules", "kind": "cdn", "group": "edge" },
    { "id": "alb", "label": "Load balancer", "kind": "loadbalancer", "group": "fra-public" },
    { "id": "api", "label": "Ticket API", "sublabel": "ECS, 12 tasks", "kind": "container", "group": "fra-private", "payloads": ["iac#service"] },
    { "id": "redis", "label": "Seat holds", "sublabel": "ElastiCache", "kind": "cache", "group": "fra-private" },
    { "id": "db", "label": "Orders", "sublabel": "Aurora writer", "kind": "database", "group": "fra-private", "payloads": [{ "ref": "iac#aurora", "lines": "9-11" }] },
    { "id": "alb2", "label": "Load balancer", "kind": "loadbalancer", "group": "dub" },
    { "id": "api2", "label": "Ticket API", "sublabel": "ECS, 2 tasks", "kind": "container", "group": "dub" },
    { "id": "db2", "label": "Orders replica", "sublabel": "Aurora global database", "kind": "database", "group": "dub" }
  ],
  "edges": [
    { "from": "users", "to": "dns", "label": "resolve", "style": "dashed" },
    { "from": "users", "to": "cf", "label": "HTTPS" },
    { "from": "cf", "to": "alb", "label": "origin" },
    { "from": "alb", "to": "api" },
    { "from": "api", "to": "redis", "label": "hold seat" },
    { "from": "api", "to": "db", "label": "write order" },
    { "from": "cf", "to": "alb2", "label": "failover origin", "style": "dashed", "status": "inactive" },
    { "from": "alb2", "to": "api2" },
    { "from": "api2", "to": "db2" },
    { "from": "db", "to": "db2", "label": "replicate, about 1 s", "style": "dashed" }
  ],
  "steps": [
    { "title": "Resolve and connect at the edge", "focus": ["users-dns", "users-cf"], "description": "Route 53 health checks watch both regions every 10 seconds.", "payloads": [{ "ref": "iac#dns", "lines": "5-7" }] },
    { "title": "Forward to Frankfurt", "focus": ["cf-alb", "alb-api"], "description": "Only CloudFront can reach the load balancer.", "payloads": ["traffic#purchase"] },
    { "title": "Hold the seat", "focus": ["api-redis"], "description": "`SET NX` guarantees that one buyer wins a seat. The hold expires after eight minutes.", "payloads": ["traffic#hold"] },
    { "title": "Write the order", "focus": ["api-db"], "description": "The order commits in Frankfurt before the buyer sees a confirmation." },
    { "title": "Replicate to Ireland", "focus": ["db-db2"], "description": "Storage-level replication, normally about one second behind." }
  ]
}
```

== Region failover

```block:playthrough
{
  "id": "failover",
  "title": "Frankfurt is lost",
  "stage": ["topology", "failover-sequence"],
  "labels": { "topology": "Infrastructure", "failover-sequence": "Runbook" },
  "steps": [
    { "title": "Health checks fail", "description": "Three misses in a row, so detection takes 30 seconds.", "focus": { "topology": ["fra"], "failover-sequence": ["miss"] }, "set": { "topology": { "alb": { "status": "danger" }, "api": { "status": "danger" }, "db": { "status": "danger" }, "redis": { "status": "danger" }, "cf-alb": { "status": "danger", "label": "timeout" } } } },
    { "title": "Promote the replica", "description": "An engineer confirms, then Ireland becomes the writer. This step stays manual to avoid a split brain on a brief network fault.", "focus": { "topology": ["db2"], "failover-sequence": ["page", "promote"] }, "set": { "topology": { "db2": { "label": "Orders", "sublabel": "Aurora writer", "status": "success" }, "db-db2": { "hidden": true } } }, "payloads": ["iac#promote"] },
    { "title": "Scale the standby", "description": "Two warm tasks carry reads at once; ten more start in about 90 seconds.", "focus": { "topology": ["api2"], "failover-sequence": ["scale"] }, "set": { "topology": { "api2": { "sublabel": "ECS, 12 tasks", "status": "success" } } } },
    { "title": "Traffic moves", "description": "CloudFront switches origin. Seat holds are lost, so buyers with an open basket must choose again.", "focus": { "topology": ["cf-alb2", "alb2-api2", "api2-db2"], "failover-sequence": ["switch"] }, "set": { "topology": { "cf-alb2": { "status": "success", "label": "active origin" }, "cf-alb": { "status": "inactive", "label": "disabled" }, "alb2": { "status": "success" } } } }
  ]
}
```

```block:sequence
{
  "id": "failover-sequence",
  "title": "Failover runbook",
  "hidden": true,
  "actors": [
    { "id": "r53", "label": "Route 53", "kind": "dns" },
    { "id": "oncall", "label": "On-call", "kind": "user" },
    { "id": "ireland", "label": "Ireland", "kind": "region" },
    { "id": "cdn", "label": "CloudFront", "kind": "cdn" }
  ],
  "items": [
    { "type": "message", "id": "miss", "from": "r53", "to": "r53", "label": "3 health checks missed", "status": "danger", "time": "0:30" },
    { "type": "message", "id": "page", "from": "r53", "to": "oncall", "label": "Page", "style": "async", "time": "0:31" },
    { "type": "message", "id": "promote", "from": "oncall", "to": "ireland", "label": "Promote Aurora", "time": "1:45" },
    { "type": "state", "actor": "ireland", "label": "Writer", "status": "success" },
    { "type": "message", "id": "scale", "from": "oncall", "to": "ireland", "label": "Scale to 12 tasks", "time": "2:00" },
    { "type": "message", "id": "switch", "from": "oncall", "to": "cdn", "label": "Switch origin", "status": "success", "time": "3:40" }
  ]
}
```
:::

# Cost {icon=metric}

```block:chart
{
  "id": "cost-trend",
  "title": "The second region adds cost while orders grow on their own",
  "description": "April to June include the standby. June is a forecast.",
  "type": "combo",
  "data": "cost",
  "x": "month",
  "series": [
    { "field": "compute", "type": "bar", "stack": "cost", "label": "Compute" },
    { "field": "database", "type": "bar", "stack": "cost", "label": "Database" },
    { "field": "network", "type": "bar", "stack": "cost", "label": "Network and edge" },
    { "field": "orders", "type": "line", "axis": "right", "label": "Orders", "format": "compact" }
  ],
  "axes": { "left": { "label": "Monthly cost", "format": "usd" }, "right": { "label": "Orders", "format": "compact", "min": 0 } },
  "annotations": [{ "x": "Apr", "label": "Standby added" }]
}
```

:::columns
==

```block:chart
{
  "id": "cost-share",
  "title": "Where June's money goes",
  "type": "pie",
  "data": "services",
  "label": "service",
  "value": "monthly",
  "valueFormat": "usd",
  "height": 240
}
```

==

```block:chart
{
  "id": "cost-services",
  "title": "Aurora is the largest lever",
  "type": "bar",
  "horizontal": true,
  "data": "services",
  "x": "service",
  "series": [{ "field": "monthly", "label": "June forecast", "format": "usd" }],
  "height": 240
}
```
:::

# Review {icon=shield}

```block:table
{
  "id": "findings-table",
  "title": "Findings from the design review",
  "data": "findings",
  "columns": [
    { "field": "id", "label": "Finding", "type": "code" },
    { "field": "severity", "label": "Severity", "type": "badge", "statuses": { "high": "danger", "medium": "warning", "low": "info" } },
    { "field": "area", "label": "Area" },
    { "field": "text", "label": "Finding", "wrap": true },
    { "field": "action", "label": "Action", "wrap": true },
    { "field": "state", "label": "State", "type": "badge", "statuses": { "open": "warning", "accepted": "neutral", "fixed": "success" } }
  ]
}
```

- [x] Recovery targets agreed with the business
- [x] Cost approved up to $25,000 a month
- [ ] Failover rehearsed end to end
- [ ] Seat-hold behaviour explained in the app

```dataset id=options
[
  { "id": "backup", "name": "Backup and restore", "rto": "6 h", "rpo": "24 h", "monthly": 15300, "complexity": "low", "verdict": "Rejected: a sales day would be lost" },
  { "id": "active-passive", "name": "Active-passive", "rto": "4 min", "rpo": "1 s", "monthly": 21800, "complexity": "medium", "verdict": "Proposed" },
  { "id": "active-active", "name": "Active-active", "rto": "0", "rpo": "0", "monthly": 34900, "complexity": "high", "verdict": "Rejected: seat holds would need cross-region consensus" }
]
```

```dataset id=cost format=csv
id,month,compute,database,network,total,orders
jan,Jan,6100,4900,2700,13700,182000
feb,Feb,6250,4950,2800,14000,191000
mar,Mar,6400,5100,2950,14450,207000
apr,Apr,8200,8300,3900,20400,214000
may,May,8450,8500,4050,21000,229000
jun,Jun,8750,8800,4250,21800,241000
```

```dataset id=services key=service format=csv
service,monthly
Aurora,7600
ECS Fargate,6900
CloudFront + WAF,2450
ElastiCache,1200
Data transfer,1800
Load balancers,1100
Other,750
```

```dataset id=findings
[
  { "id": "F-1", "severity": "high", "area": "Resilience", "text": "Failover has never been rehearsed with real traffic", "action": "Game day in week 26, then every quarter", "state": "open" },
  { "id": "F-2", "severity": "medium", "area": "Data", "text": "Seat holds are not replicated", "action": "Accept the loss and tell buyers to choose again", "state": "accepted" },
  { "id": "F-3", "severity": "high", "area": "Security", "text": "Load balancers accepted traffic that bypassed the WAF", "action": "Restrict the security group to the CloudFront prefix list", "state": "fixed" },
  { "id": "F-4", "severity": "medium", "area": "Capacity", "text": "The Fargate quota in Ireland is below 12 tasks", "action": "Request an increase before go-live", "state": "open" },
  { "id": "F-5", "severity": "low", "area": "Cost", "text": "No commitment discounts yet", "action": "Buy savings plans after three stable months", "state": "open" }
]
```

```dataset id=iac format=snippets
=== dns hcl dns.tf
resource "aws_route53_health_check" "frankfurt" {
  fqdn              = "fra.tickets.example"
  type              = "HTTPS"
  resource_path     = "/health/deep"
  failure_threshold = 3
  request_interval  = 10
  regions           = ["eu-west-1", "us-east-1", "ap-southeast-1"]
}

=== service hcl service.tf
resource "aws_ecs_service" "api" {
  name          = "ticket-api"
  cluster       = aws_ecs_cluster.main.id
  desired_count = var.is_active ? 12 : 2
  launch_type   = "FARGATE"
}

=== aurora hcl aurora.tf
resource "aws_rds_global_cluster" "orders" {
  global_cluster_identifier = "orders"
  engine                    = "aurora-postgresql"
}

resource "aws_rds_cluster" "ireland" {
  provider                  = aws.ireland
  cluster_identifier        = "orders-ireland"
  global_cluster_identifier = aws_rds_global_cluster.orders.id
  storage_encrypted         = true
  kms_key_id                = aws_kms_key.ireland.arn
}

=== promote bash Runbook step 3
aws rds failover-global-cluster \
  --global-cluster-identifier orders \
  --target-db-cluster-identifier "$IRELAND_CLUSTER_ARN" \
  --allow-data-loss
```

```dataset id=traffic format=snippets
=== purchase http POST /orders
POST /orders HTTP/1.1
Host: tickets.example
Content-Type: application/json
Idempotency-Key: 5b1f6c0e

{
  "event": "ev_2031",
  "seats": ["B12", "B13"]
}

=== hold text Redis command
SET hold:ev_2031:B12 buyer_881 NX EX 480
```
