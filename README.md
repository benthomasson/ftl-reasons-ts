# ftl-reasons-ts

TypeScript port of the [ftl-reasons](https://github.com/benthomasson/ftl-reasons) Truth Maintenance System (TMS) engine.

This is the third port of the TMS engine, after [Rust](https://github.com/benthomasson/reasons-rust) and [Scheme](https://github.com/benthomasson/reasons-scheme). The primary goal is to enable a Cloudflare Workers-based deployment of [reasons-service](https://github.com/benthomasson/reasons-service), where the TMS engine runs at the edge without a Python runtime.

## Why This Exists

The reasons-service currently runs as a Python/FastAPI application backed by PostgreSQL. We're designing a Cloudflare-native alternative (`reasons-service-edge`) using Workers + R2 + D1 that eliminates traditional infrastructure entirely. This requires the TMS engine in JavaScript/TypeScript.

The architecture:
- **R2**: stores `reasons.db` SQLite files (one per domain)
- **Workers**: serves the query API, runs TMS operations at the edge
- **D1**: coordination layer (users, proposals, domain registry)
- **ftl-reasons-ts**: the TMS engine that Workers import

With the TMS in TypeScript, Workers can handle not just reads but also small mutations (retract, assert, challenge/defend) directly at the edge, writing updated `reasons.db` files back to R2. Bulk operations (derive, review, import) stay on the deployment machine via the admin client.

## What to Port

The Rust port (`reasons-rust`) is the reference implementation. It distills the 22,000-line Python original down to ~4,900 lines covering the core TMS, SQLite storage, CLI, and MCP server. For this TypeScript port, focus on the **library** (TMS + storage), not the CLI or MCP server.

### Source files to port (from `reasons-rust/src/`)

| Rust file | Lines | What it does | TS target |
|-----------|-------|-------------|-----------|
| `types.rs` | 147 | `Node`, `Justification`, `Nogood` data structures | `src/types.ts` |
| `tms.rs` | 728 | `Network` — propagate, retract, assert, explain, trace, nogood backtracking | `src/tms.ts` |
| `db.rs` | 625 | SQLite schema, load/save nodes/justifications/nogoods, FTS, migrations | `src/db.ts` |

**Estimated size:** ~1,500–2,000 lines of TypeScript (library only, excluding tests).

### What NOT to port (stays in Python or goes in reasons-service-edge)

- `main.rs` / `commands/` — CLI interface (not needed for Workers)
- `mcp.rs` — MCP server (goes in reasons-service-edge, not the library)
- `format.rs` — terminal formatting (CLI-only)
- Everything in the Python original related to: derive, review, LLM, import-agent, propose-update, check-stale, build-wiki, cluster, compact, repair

## Core Concepts

The TMS tracks **beliefs** (nodes) connected by **justifications** (dependency edges). Each node is either IN (believed) or OUT (not believed). Truth values propagate automatically through the network.

### Key types

**Node**: A belief with an ID, text, truth value (IN/OUT), optional source provenance, and metadata.

**Justification** (SL type): A support-list justification. A node is IN if ALL antecedents are IN AND ALL outlist nodes are OUT. A node can have multiple justifications — it stays IN if ANY is valid.

**Nogood**: A set of nodes that cannot all be IN simultaneously. When detected, dependency-directed backtracking finds the least-entrenched premise to retract.

### Key operations

- **propagate(changed_id)**: BFS from changed node, recomputing truth values for all dependents. Returns list of nodes that changed. This is the core algorithm.
- **retract(node_id)**: Set node to OUT, mark as retracted in metadata, propagate cascade.
- **assert_node(node_id)**: Set node to IN, clear retraction metadata, propagate restoration.
- **add_justification(node_id, justification)**: Add a new justification, recompute truth, propagate.
- **remove_justification(node_id, index)**: Remove a justification, rebuild dependents, recompute.
- **recompute_all()**: Fixed-point iteration over all non-premise, non-retracted nodes.
- **find_premises(node_id)**: Trace backward through justification chains to find all premises.
- **find_culprits(nogood_ids)**: For a nogood, find all premises and rank by entrenchment (least entrenched first — that's the one to retract).
- **entrenchment(node_id)**: Score a node's importance: premises > derived, sourced > unsourced, many dependents > few.

### Non-monotonic reasoning (outlist)

A justification's outlist enables default reasoning: "believe X unless Y." If Y is IN, the justification is invalid and X goes OUT. If Y goes OUT later, X is restored. This is what makes it a TMS, not just a dependency graph.

## SQLite Schema

The `reasons.db` file uses this schema (must be compatible with existing Python and Rust implementations):

```sql
CREATE TABLE nodes (
    id TEXT PRIMARY KEY,
    text TEXT NOT NULL,
    truth_value TEXT NOT NULL DEFAULT 'IN',
    source TEXT DEFAULT '',
    source_url TEXT DEFAULT '',
    source_hash TEXT DEFAULT '',
    date TEXT DEFAULT '',
    metadata_json TEXT DEFAULT '{}',
    created_at TEXT DEFAULT '',
    updated_at TEXT DEFAULT '',
    reviewed_at TEXT DEFAULT '',
    verified_at TEXT DEFAULT '',
    retracted_at TEXT DEFAULT ''
);

CREATE TABLE justifications (
    rowid INTEGER PRIMARY KEY AUTOINCREMENT,
    node_id TEXT NOT NULL REFERENCES nodes(id),
    type TEXT NOT NULL,
    antecedents_json TEXT NOT NULL DEFAULT '[]',
    outlist_json TEXT NOT NULL DEFAULT '[]',
    label TEXT DEFAULT ''
);

CREATE TABLE nogoods (
    id TEXT PRIMARY KEY,
    nodes_json TEXT NOT NULL DEFAULT '[]',
    discovered TEXT DEFAULT '',
    resolution TEXT DEFAULT ''
);

CREATE TABLE repos (
    name TEXT PRIMARY KEY,
    path TEXT NOT NULL
);

CREATE TABLE propagation_log (
    rowid INTEGER PRIMARY KEY AUTOINCREMENT,
    timestamp TEXT NOT NULL,
    action TEXT NOT NULL,
    target TEXT NOT NULL,
    value TEXT NOT NULL
);

CREATE TABLE network_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

-- Full-text search
CREATE VIRTUAL TABLE nodes_fts USING fts5(
    id, text, tokenize="porter unicode61"
);
```

## SQLite Library Choice

For SQLite in TypeScript, evaluate these options:

- **[better-sqlite3](https://www.npmjs.com/package/better-sqlite3)**: Synchronous, fast, Node.js native. Good for CLI or server use.
- **[sql.js](https://www.npmjs.com/package/sql.js)**: SQLite compiled to WebAssembly. Runs in Workers, browsers, Node.js. In-memory by default (load/save as ArrayBuffer).
- **[@cloudflare/d1](https://developers.cloudflare.com/d1/)**: Cloudflare's edge SQLite. Only available inside Workers.

Recommendation: use `better-sqlite3` for development and testing, with an adapter interface so `sql.js` or D1 can be swapped in for Workers deployment.

## Testing Strategy

The Rust port has comprehensive tests in both `tms.rs` and `db.rs`. Port these tests directly — they define the expected behavior:

### TMS tests (from `tms.rs`, ~400 lines of tests)
- `justification_valid`: all-in antecedents, one-out antecedent, missing antecedent, outlist-in, outlist-out, missing outlist
- `compute_truth`: premise keeps value, derived with valid/invalid justification, unknown node
- `propagate`: single-level cascade, multi-level cascade, skips retracted nodes
- `retract` + `assert`: round-trip, cascade to dependents, restore cascade
- `add_justification`: flips OUT to IN, invalid justification keeps OUT
- `remove_justification`: last justification makes premise, multiple justifications
- `recompute_all`: reaches fixpoint, no changes when correct
- `entrenchment`: premise baseline, with source, with hash, with dependents, beliefs type, nonexistent node
- `find_premises`: of premise, through chain, handles cycles
- `find_culprits`: returns least entrenched first
- `rebuild_dependents`: indexes antecedents and outlist

### DB tests (from `db.rs`, ~220 lines of tests)
- Round-trip save/load for nodes, justifications, nogoods, metadata, repos
- FTS search, substring search
- Node count tracking (total, IN)
- Propagation log
- Delete node removes justifications
- Migrations for missing columns

### Cross-compatibility test

The most important test: open a `reasons.db` created by the Python or Rust version, run operations, verify the file is still readable by the other implementations. The SQLite schema is the contract between all three ports.

## Repo Structure

```
ftl-reasons-ts/
├── src/
│   ├── types.ts        # Node, Justification, Nogood interfaces
│   ├── tms.ts          # Network class — propagate, retract, assert, explain, trace, nogood
│   ├── db.ts           # SQLite storage — load, save, search, migrations
│   └── index.ts        # Public API re-exports
├── test/
│   ├── tms.test.ts     # Port of reasons-rust tms.rs tests
│   ├── db.test.ts      # Port of reasons-rust db.rs tests
│   └── compat.test.ts  # Cross-compatibility with Python/Rust reasons.db files
├── package.json
├── tsconfig.json
└── README.md
```

## Reference Implementations

- **Python** (canonical): `~/git/ftl-reasons/reasons/` — 22,399 lines. Full system including derive, review, LLM integration.
- **Rust**: `~/git/reasons-rust/src/` — 4,886 lines. Core TMS + SQLite + CLI + MCP. **Use this as the porting template.**
- **Scheme**: `~/git/reasons-scheme/lib/ftl/` — 1,954 lines. Core TMS + SQLite + merkle tree.

## License

MIT
