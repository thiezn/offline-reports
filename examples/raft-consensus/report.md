---
title: How Raft survives losing its leader
subtitle: Leader election, log replication and a network partition, step by step.
author: Distributed systems guild
date: 2025-04-02
tags: ["Concept explainer", "Consensus"]
theme: violet
---

# The idea {icon=idea}

Raft keeps a group of servers in agreement on one ordered log of commands. At any time one server is the **leader**: it accepts writes, copies them to the others, and calls an entry *committed* once a majority has stored it. If the leader goes silent, the others elect a new one.

Two rules carry the whole algorithm:

1. **A majority decides.** With five servers, three must agree. Two majorities always share a server, so they can never decide differently.
2. **Terms number the leaders.** Every election starts a new, higher term. A server that sees a higher term than its own steps down at once.

```block:chart
{
  "id": "tolerance-chart",
  "title": "Only odd cluster sizes buy extra fault tolerance",
  "description": "Going from five servers to six adds a machine to the majority, but no extra failure it can survive.",
  "type": "bar",
  "data": "sizes",
  "x": "servers",
  "xLabel": "Servers in the cluster",
  "series": [
    { "field": "majority", "label": "Needed for a majority" },
    { "field": "failures", "label": "Failures survived" }
  ],
  "height": 240
}
```

# Partition and failover {icon=network}

Five servers start healthy, then the network splits. Step through to see why the isolated leader can do no harm.

```block:graph
{
  "id": "cluster",
  "title": "A partition cuts the leader off from the majority",
  "layout": { "type": "manual" },
  "nodes": [
    { "id": "client", "label": "Client", "kind": "client", "at": [1, 0] },
    { "id": "s1", "label": "S1", "sublabel": "leader, term 1", "kind": "server", "status": "info", "badge": "log 1-4", "at": [0, 1], "description": "Leader at the start. Sends heartbeats to everyone." },
    { "id": "s2", "label": "S2", "sublabel": "follower, term 1", "kind": "server", "badge": "log 1-4", "at": [0, 2] },
    { "id": "s3", "label": "S3", "sublabel": "follower, term 1", "kind": "server", "badge": "log 1-4", "at": [2, 1] },
    { "id": "s4", "label": "S4", "sublabel": "follower, term 1", "kind": "server", "badge": "log 1-4", "at": [2, 2] },
    { "id": "s5", "label": "S5", "sublabel": "follower, term 1", "kind": "server", "badge": "log 1-4", "at": [1, 3] }
  ],
  "edges": [
    { "id": "write-old", "from": "client", "to": "s1", "label": "write" },
    { "id": "write-new", "from": "client", "to": "s3", "label": "write" },
    { "id": "s1-s2", "from": "s1", "to": "s2", "label": "heartbeat" },
    { "id": "s1-s3", "from": "s1", "to": "s3", "label": "heartbeat" },
    { "id": "s1-s4", "from": "s1", "to": "s4" },
    { "id": "s1-s5", "from": "s1", "to": "s5" },
    { "id": "s3-s4", "from": "s3", "to": "s4", "label": "request vote" },
    { "id": "s3-s5", "from": "s3", "to": "s5", "label": "request vote" }
  ],
  "steps": [
    { "title": "Normal operation", "focus": ["write-old", "s1-s2", "s1-s3", "s1-s4", "s1-s5"], "description": "S1 leads term 1. Its heartbeats reset every follower's election timer, so nobody starts an election.", "set": { "write-new": { "hidden": true }, "s3-s4": { "hidden": true }, "s3-s5": { "hidden": true } }, "payloads": [{ "ref": "rpc#heartbeat", "lines": "6" }] },
    { "title": "The network splits", "focus": ["s1", "s2"], "description": "S1 and S2 can still talk to each other. S3, S4 and S5 hear nothing from the leader.", "set": { "s1-s3": { "status": "danger", "label": "no route" }, "s1-s4": { "status": "danger" }, "s1-s5": { "status": "danger" } } },
    { "title": "The old leader accepts a write it cannot commit", "focus": ["write-old", "s1-s2"], "description": "Entry 5 reaches two of five servers. That is no majority, so S1 never confirms it. **The client waits; it is not told a lie.**", "set": { "s1": { "badge": "log 1-5", "status": "warning" }, "s2": { "badge": "log 1-5" }, "s1-s2": { "label": "append 5" } }, "payloads": ["state#minority"] },
    { "title": "A follower times out and asks for votes", "focus": ["s3-s4", "s3-s5"], "description": "S3's timer runs out first. It moves to term 2, votes for itself, and asks the servers it can reach.", "set": { "s3": { "sublabel": "candidate, term 2", "status": "warning" }, "s3-s4": { "hidden": false }, "s3-s5": { "hidden": false } }, "payloads": [{ "ref": "rpc#vote-request", "lines": "4,6,7" }, "rpc#vote-reply"] },
    { "title": "Three votes make a new leader", "focus": ["write-new", "s3-s4", "s3-s5"], "description": "S3 leads term 2 and can commit, because S3, S4 and S5 are a majority. There are now two servers that believe they lead, but only one that can commit.", "set": { "s3": { "sublabel": "leader, term 2", "status": "info", "badge": "log 1-6" }, "s4": { "sublabel": "follower, term 2", "badge": "log 1-6" }, "s5": { "sublabel": "follower, term 2", "badge": "log 1-6" }, "s3-s4": { "label": "append 5, 6" }, "s3-s5": { "label": "append 5, 6" }, "write-new": { "hidden": false } }, "payloads": ["state#majority"] },
    { "title": "The network heals and the old leader yields", "focus": ["s1-s3", "s1", "s2"], "description": "S1 sees term 2, which is higher than its own, and becomes a follower. Its uncommitted entry 5 is replaced by the committed one from term 2.", "set": { "write-old": { "hidden": true }, "s1": { "sublabel": "follower, term 2", "status": "neutral", "badge": "log 1-6" }, "s2": { "sublabel": "follower, term 2", "badge": "log 1-6" }, "s1-s2": { "hidden": true }, "s1-s3": { "status": "success", "label": "term 2" }, "s1-s4": { "hidden": true }, "s1-s5": { "hidden": true } }, "payloads": [{ "ref": "rpc#step-down", "lines": "3" }] }
  ]
}
```

> [!NOTE] Why no data was lost
> The client never received a confirmation for the entry that disappeared. Raft promises that *confirmed* writes survive, and only those.

# Message exchange {icon=stream}

The same election as a protocol trace. Each message opens the actual RPC fields.

```block:sequence
{
  "id": "election",
  "title": "Election and first replicated entry in term 2",
  "actors": [
    { "id": "s1", "label": "S1", "sublabel": "old leader", "kind": "server" },
    { "id": "s3", "label": "S3", "sublabel": "candidate", "kind": "server" },
    { "id": "s4", "label": "S4", "kind": "server" },
    { "id": "s5", "label": "S5", "kind": "server" }
  ],
  "items": [
    { "type": "message", "id": "lost", "from": "s1", "to": "s3", "label": "AppendEntries (lost)", "style": "async", "status": "danger", "description": "Heartbeats no longer cross the partition." },
    { "type": "message", "id": "timeout", "from": "s3", "to": "s3", "label": "election timeout, term := 2", "description": "Timeouts are random, typically 150 to 300 ms, so that two servers rarely start at the same moment.", "payloads": [{ "ref": "code#timeout" }] },
    { "type": "state", "actor": "s3", "label": "Candidate", "status": "warning" },
    { "type": "fragment", "kind": "par", "label": "every reachable server", "items": [
      { "type": "message", "id": "rv4", "from": "s3", "to": "s4", "label": "RequestVote(term 2)", "payloads": [{ "ref": "rpc#vote-request", "lines": "4,6,7" }] },
      { "type": "message", "id": "vr4", "from": "s4", "to": "s3", "label": "granted", "style": "return", "status": "success", "description": "S4 grants its vote because S3's log is at least as complete as its own.", "payloads": ["rpc#vote-reply", { "ref": "code#vote", "lines": "4-7" }] },
      { "type": "else", "label": "S5" },
      { "type": "message", "id": "rv5", "from": "s3", "to": "s5", "label": "RequestVote(term 2)", "payloads": ["rpc#vote-request"] },
      { "type": "message", "id": "vr5", "from": "s5", "to": "s3", "label": "granted", "style": "return", "status": "success", "payloads": ["rpc#vote-reply"] }
    ] },
    { "type": "state", "actor": "s3", "label": "Leader, term 2", "status": "info" },
    { "type": "message", "id": "ae4", "from": "s3", "to": "s4", "label": "AppendEntries(5, 6)", "payloads": [{ "ref": "rpc#append", "lines": "9-12" }] },
    { "type": "message", "id": "ok4", "from": "s4", "to": "s3", "label": "success", "style": "return", "status": "success" },
    { "type": "note", "over": ["s3", "s4"], "text": "S3 and S4 alone are two of five. S5 makes the majority.", "status": "info" },
    { "type": "message", "id": "ae5", "from": "s3", "to": "s5", "label": "AppendEntries(5, 6)", "payloads": ["rpc#append"] },
    { "type": "message", "id": "ok5", "from": "s5", "to": "s3", "label": "success", "style": "return", "status": "success", "description": "Third copy stored: entries 5 and 6 are committed." }
  ]
}
```

# Server states {icon=decision}

```block:graph
{
  "id": "states",
  "title": "A server is always in one of three roles",
  "layout": { "direction": "LR" },
  "nodes": [
    { "id": "boot", "label": "Start", "kind": "start" },
    { "id": "follower", "label": "Follower", "sublabel": "waits for heartbeats", "kind": "server" },
    { "id": "candidate", "label": "Candidate", "sublabel": "collects votes", "kind": "server", "status": "warning" },
    { "id": "leader", "label": "Leader", "sublabel": "replicates the log", "kind": "server", "status": "info" }
  ],
  "edges": [
    { "from": "boot", "to": "follower" },
    { "from": "follower", "to": "candidate", "label": "election timeout" },
    { "from": "candidate", "to": "leader", "label": "majority of votes" },
    { "from": "candidate", "to": "candidate", "label": "split vote" },
    { "from": "candidate", "to": "follower", "label": "another leader appears" },
    { "from": "leader", "to": "follower", "label": "sees a higher term" }
  ]
}
```

| Message | Sent by | Purpose | Key fields |
|---|---|---|---|
| `RequestVote` | Candidate | Ask for a vote | `term`, `lastLogIndex`, `lastLogTerm` |
| `AppendEntries` | Leader | Copy entries, or act as heartbeat when empty | `term`, `prevLogIndex`, `entries`, `leaderCommit` |
| `InstallSnapshot` | Leader | Bring a far-behind server up to date | `term`, `lastIncludedIndex`, `data` |

Further reading: Diego Ongaro and John Ousterhout, *In Search of an Understandable Consensus Algorithm* (2014).

```dataset id=sizes key=servers format=csv
servers,majority,failures
3,2,1
4,3,1
5,3,2
6,4,2
7,4,3
```

```dataset id=state
{
  "minority": {
    "S1": { "role": "leader", "term": 1, "log": [1, 1, 1, 1, 1], "commitIndex": 4, "matchIndex": { "S2": 5, "S3": 4, "S4": 4, "S5": 4 } },
    "S2": { "role": "follower", "term": 1, "log": [1, 1, 1, 1, 1], "commitIndex": 4 }
  },
  "majority": {
    "S3": { "role": "leader", "term": 2, "log": [1, 1, 1, 1, 2, 2], "commitIndex": 6, "matchIndex": { "S4": 6, "S5": 6 } },
    "S4": { "role": "follower", "term": 2, "log": [1, 1, 1, 1, 2, 2], "commitIndex": 5 },
    "S5": { "role": "follower", "term": 2, "log": [1, 1, 1, 1, 2, 2], "commitIndex": 5 }
  }
}
```

```dataset id=rpc format=snippets
=== heartbeat json AppendEntries (heartbeat)
{
  "term": 1,
  "leaderId": "S1",
  "prevLogIndex": 4,
  "prevLogTerm": 1,
  "entries": [],
  "leaderCommit": 4
}

=== vote-request json RequestVote
{
  "rpc": "RequestVote",
  "to": ["S4", "S5"],
  "term": 2,
  "candidateId": "S3",
  "lastLogIndex": 4,
  "lastLogTerm": 1
}

=== vote-reply json Reply
{
  "term": 2,
  "voteGranted": true
}

=== append json AppendEntries
{
  "term": 2,
  "leaderId": "S3",
  "prevLogIndex": 4,
  "prevLogTerm": 1,
  "leaderCommit": 4,

  "entries": [
    { "index": 5, "term": 2, "command": "no-op" },
    {
      "index": 6, "term": 2, "command": "set x = 7"
    }
  ]
}

=== step-down json Reply to S1
{
  "success": false,
  "term": 2
}
```

```dataset id=code format=snippets
=== timeout go Election timer
func (s *Server) resetElectionTimer() {
	// Random, so that one server usually wins before the next one starts.
	d := 150*time.Millisecond + time.Duration(rand.Int63n(150))*time.Millisecond
	s.electionTimer.Reset(d)
}

=== vote go Granting a vote
func (s *Server) RequestVote(req VoteRequest) VoteReply {
	s.stepDownIfStale(req.Term)

	upToDate := req.LastLogTerm > s.lastLogTerm() ||
		(req.LastLogTerm == s.lastLogTerm() && req.LastLogIndex >= s.lastLogIndex())
	free := s.votedFor == "" || s.votedFor == req.CandidateID
	if req.Term < s.term || !upToDate || !free {
		return VoteReply{Term: s.term, VoteGranted: false}
	}
	s.votedFor = req.CandidateID
	return VoteReply{Term: s.term, VoteGranted: true}
}
```
