import initSqlJs, { type Database as SqlJsDatabase } from "sql.js";
import { NodeData, Justification, Nogood } from "./types.js";

export type { SqlJsDatabase as Database };

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS nodes (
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

CREATE TABLE IF NOT EXISTS justifications (
    rowid INTEGER PRIMARY KEY AUTOINCREMENT,
    node_id TEXT NOT NULL REFERENCES nodes(id),
    type TEXT NOT NULL,
    antecedents_json TEXT NOT NULL DEFAULT '[]',
    outlist_json TEXT NOT NULL DEFAULT '[]',
    label TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS nogoods (
    id TEXT PRIMARY KEY,
    nodes_json TEXT NOT NULL DEFAULT '[]',
    discovered TEXT DEFAULT '',
    resolution TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS repos (
    name TEXT PRIMARY KEY,
    path TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS propagation_log (
    rowid INTEGER PRIMARY KEY AUTOINCREMENT,
    timestamp TEXT NOT NULL,
    action TEXT NOT NULL,
    target TEXT NOT NULL,
    value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS network_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
`;

const FTS_SQL = `
CREATE VIRTUAL TABLE IF NOT EXISTS nodes_fts USING fts5(
    id, text, tokenize="porter unicode61 tokenchars '-_'"
);
`;

let SQL: Awaited<ReturnType<typeof initSqlJs>> | null = null;

export async function getSqlJs(
  config?: Parameters<typeof initSqlJs>[0],
): Promise<Awaited<ReturnType<typeof initSqlJs>>> {
  if (!SQL) {
    SQL = await initSqlJs(config);
  }
  return SQL;
}

function tryCreateFts(db: SqlJsDatabase): boolean {
  try {
    db.run(FTS_SQL);
    return true;
  } catch {
    return false;
  }
}

function hasFtsTable(db: SqlJsDatabase): boolean {
  const result = db.exec(
    "SELECT name FROM sqlite_master WHERE type='table' AND name='nodes_fts'",
  );
  return result.length > 0 && result[0].values.length > 0;
}

function setPragmas(db: SqlJsDatabase): void {
  db.run("PRAGMA journal_mode=WAL");
  db.run("PRAGMA foreign_keys=ON");
}

function getColumnNames(db: SqlJsDatabase, table: string): string[] {
  const result = db.exec(`PRAGMA table_info(${table})`);
  if (result.length === 0) return [];
  return result[0].values.map((row) => row[1] as string);
}

function runMigrations(db: SqlJsDatabase): void {
  const columns = getColumnNames(db, "nodes");

  const migrations: Array<[string, string]> = [
    ["source_url", "ALTER TABLE nodes ADD COLUMN source_url TEXT DEFAULT ''"],
    [
      "source_hash",
      "ALTER TABLE nodes ADD COLUMN source_hash TEXT DEFAULT ''",
    ],
    ["created_at", "ALTER TABLE nodes ADD COLUMN created_at TEXT DEFAULT ''"],
    ["updated_at", "ALTER TABLE nodes ADD COLUMN updated_at TEXT DEFAULT ''"],
    [
      "reviewed_at",
      "ALTER TABLE nodes ADD COLUMN reviewed_at TEXT DEFAULT ''",
    ],
    [
      "verified_at",
      "ALTER TABLE nodes ADD COLUMN verified_at TEXT DEFAULT ''",
    ],
    [
      "retracted_at",
      "ALTER TABLE nodes ADD COLUMN retracted_at TEXT DEFAULT ''",
    ],
  ];

  for (const [col, sql] of migrations) {
    if (!columns.includes(col)) {
      db.run(sql);
    }
  }

  const justColumns = getColumnNames(db, "justifications");
  if (!justColumns.includes("label")) {
    db.run("ALTER TABLE justifications ADD COLUMN label TEXT DEFAULT ''");
  }
}

export async function openDb(
  data?: ArrayLike<number>,
  sqlJsConfig?: Parameters<typeof initSqlJs>[0],
): Promise<SqlJsDatabase> {
  const SqlJs = await getSqlJs(sqlJsConfig);
  const db = data ? new SqlJs.Database(data) : new SqlJs.Database();
  setPragmas(db);
  runMigrations(db);
  return db;
}

export async function initDb(
  data?: ArrayLike<number>,
  sqlJsConfig?: Parameters<typeof initSqlJs>[0],
): Promise<SqlJsDatabase> {
  const SqlJs = await getSqlJs(sqlJsConfig);
  const db = data ? new SqlJs.Database(data) : new SqlJs.Database();
  setPragmas(db);
  db.run(SCHEMA_SQL);
  runMigrations(db);
  tryCreateFts(db);

  const now = new Date().toISOString();
  db.run(
    "INSERT OR IGNORE INTO network_meta (key, value) VALUES (?, ?)",
    ["schema_version", "1.0"],
  );
  db.run(
    "INSERT OR IGNORE INTO network_meta (key, value) VALUES (?, ?)",
    ["created_at", now],
  );
  db.run(
    "INSERT OR REPLACE INTO network_meta (key, value) VALUES (?, ?)",
    ["updated_at", now],
  );

  return db;
}

function queryAll(
  db: SqlJsDatabase,
  sql: string,
  params: unknown[] = [],
): Record<string, unknown>[] {
  const stmt = db.prepare(sql);
  stmt.bind(params as (string | number | Uint8Array | null)[]);
  const rows: Record<string, unknown>[] = [];
  while (stmt.step()) {
    const row = stmt.getAsObject();
    rows.push(row as Record<string, unknown>);
  }
  stmt.free();
  return rows;
}

function queryOne(
  db: SqlJsDatabase,
  sql: string,
  params: unknown[] = [],
): Record<string, unknown> | undefined {
  const rows = queryAll(db, sql, params);
  return rows[0];
}

function rowToNode(row: Record<string, unknown>): NodeData {
  let metadata: Record<string, unknown>;
  try {
    metadata = JSON.parse((row.metadata_json as string) || "{}");
  } catch {
    metadata = {};
  }
  return {
    id: row.id as string,
    text: row.text as string,
    truthValue: row.truth_value as string,
    source: (row.source as string) ?? "",
    sourceUrl: (row.source_url as string) ?? "",
    sourceHash: (row.source_hash as string) ?? "",
    date: (row.date as string) ?? "",
    metadata,
    createdAt: (row.created_at as string) ?? "",
    updatedAt: (row.updated_at as string) ?? "",
    reviewedAt: (row.reviewed_at as string) ?? "",
    verifiedAt: (row.verified_at as string) ?? "",
    retractedAt: (row.retracted_at as string) ?? "",
  };
}

const NODE_COLUMNS =
  "id, text, truth_value, source, source_url, source_hash, date, metadata_json, created_at, updated_at, reviewed_at, verified_at, retracted_at";

export function loadNode(
  db: SqlJsDatabase,
  id: string,
): NodeData | undefined {
  const row = queryOne(
    db,
    `SELECT ${NODE_COLUMNS} FROM nodes WHERE id = ?`,
    [id],
  );
  return row ? rowToNode(row) : undefined;
}

export function loadAllNodes(db: SqlJsDatabase): NodeData[] {
  const rows = queryAll(db, `SELECT ${NODE_COLUMNS} FROM nodes`);
  return rows.map(rowToNode);
}

export function loadNodesPaginated(
  db: SqlJsDatabase,
  limit: number,
  offset: number,
  status?: string | null,
): NodeData[] {
  if (status) {
    const rows = queryAll(
      db,
      `SELECT ${NODE_COLUMNS} FROM nodes WHERE truth_value = ? LIMIT ? OFFSET ?`,
      [status, limit, offset],
    );
    return rows.map(rowToNode);
  }
  const rows = queryAll(
    db,
    `SELECT ${NODE_COLUMNS} FROM nodes LIMIT ? OFFSET ?`,
    [limit, offset],
  );
  return rows.map(rowToNode);
}

export function countNodes(
  db: SqlJsDatabase,
  status?: string | null,
): number {
  if (status) {
    const row = queryOne(
      db,
      "SELECT COUNT(*) as count FROM nodes WHERE truth_value = ?",
      [status],
    );
    return (row?.count as number) ?? 0;
  }
  const row = queryOne(db, "SELECT COUNT(*) as count FROM nodes");
  return (row?.count as number) ?? 0;
}

export function justificationCountMap(
  db: SqlJsDatabase,
): Map<string, number> {
  const rows = queryAll(
    db,
    "SELECT node_id, COUNT(*) as cnt FROM justifications GROUP BY node_id",
  );
  const map = new Map<string, number>();
  for (const row of rows) {
    map.set(row.node_id as string, row.cnt as number);
  }
  return map;
}

function rowToJustification(row: Record<string, unknown>): Justification {
  let antecedents: string[];
  let outlist: string[];
  try {
    antecedents = JSON.parse((row.antecedents_json as string) || "[]");
  } catch {
    antecedents = [];
  }
  try {
    outlist = JSON.parse((row.outlist_json as string) || "[]");
  } catch {
    outlist = [];
  }
  return {
    rowid: row.rowid as number,
    nodeId: row.node_id as string,
    jtype: row.type as string,
    antecedents,
    outlist,
    label: (row.label as string) ?? "",
  };
}

export function loadJustifications(
  db: SqlJsDatabase,
  nodeId: string,
): Justification[] {
  const rows = queryAll(
    db,
    "SELECT rowid, node_id, type, antecedents_json, outlist_json, label FROM justifications WHERE node_id = ?",
    [nodeId],
  );
  return rows.map(rowToJustification);
}

export function loadAllJustifications(db: SqlJsDatabase): Justification[] {
  const rows = queryAll(
    db,
    "SELECT rowid, node_id, type, antecedents_json, outlist_json, label FROM justifications",
  );
  return rows.map(rowToJustification);
}

export function loadNogoods(db: SqlJsDatabase): Nogood[] {
  const rows = queryAll(
    db,
    "SELECT id, nodes_json, discovered, resolution FROM nogoods",
  );
  return rows.map((row) => {
    let nodes: string[];
    try {
      nodes = JSON.parse((row.nodes_json as string) || "[]");
    } catch {
      nodes = [];
    }
    return {
      id: row.id as string,
      nodes,
      discovered: (row.discovered as string) ?? "",
      resolution: (row.resolution as string) ?? "",
    };
  });
}

export function loadMeta(
  db: SqlJsDatabase,
  key: string,
): string | undefined {
  const row = queryOne(
    db,
    "SELECT value FROM network_meta WHERE key = ?",
    [key],
  );
  return row ? (row.value as string) : undefined;
}

export function loadRepos(db: SqlJsDatabase): Record<string, string> {
  const rows = queryAll(db, "SELECT name, path FROM repos");
  const map: Record<string, string> = {};
  for (const row of rows) {
    map[row.name as string] = row.path as string;
  }
  return map;
}

export function saveNode(db: SqlJsDatabase, node: NodeData): void {
  const metadataStr = JSON.stringify(node.metadata);
  db.run(
    `INSERT OR REPLACE INTO nodes (id, text, truth_value, source, source_url, source_hash,
     date, metadata_json, created_at, updated_at, reviewed_at, verified_at, retracted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      node.id,
      node.text,
      node.truthValue,
      node.source,
      node.sourceUrl,
      node.sourceHash,
      node.date,
      metadataStr,
      node.createdAt,
      node.updatedAt,
      node.reviewedAt,
      node.verifiedAt,
      node.retractedAt,
    ],
  );
}

export function saveJustification(
  db: SqlJsDatabase,
  j: Justification,
): number {
  const antStr = JSON.stringify(j.antecedents);
  const outStr = JSON.stringify(j.outlist);
  db.run(
    "INSERT INTO justifications (node_id, type, antecedents_json, outlist_json, label) VALUES (?, ?, ?, ?, ?)",
    [j.nodeId, j.jtype, antStr, outStr, j.label],
  );
  const result = queryOne(db, "SELECT last_insert_rowid() as id");
  return (result?.id as number) ?? 0;
}

export function deleteJustification(
  db: SqlJsDatabase,
  rowid: number,
): void {
  db.run("DELETE FROM justifications WHERE rowid = ?", [rowid]);
}

export function updateNodeTruth(
  db: SqlJsDatabase,
  id: string,
  truthValue: string,
): void {
  db.run("UPDATE nodes SET truth_value = ? WHERE id = ?", [truthValue, id]);
}

export function updateNodeMetadata(
  db: SqlJsDatabase,
  id: string,
  metadata: Record<string, unknown>,
): void {
  const metadataStr = JSON.stringify(metadata);
  db.run("UPDATE nodes SET metadata_json = ? WHERE id = ?", [metadataStr, id]);
}

export function updateNodeField(
  db: SqlJsDatabase,
  id: string,
  field: string,
  value: string,
): void {
  const allowed = [
    "text",
    "truth_value",
    "source",
    "source_url",
    "source_hash",
    "date",
    "created_at",
    "updated_at",
    "reviewed_at",
    "verified_at",
    "retracted_at",
  ];
  if (!allowed.includes(field)) {
    throw new Error(`Invalid field name: ${field}`);
  }
  db.run(`UPDATE nodes SET ${field} = ? WHERE id = ?`, [value, id]);
}

export function saveNogood(db: SqlJsDatabase, nogood: Nogood): void {
  const nodesStr = JSON.stringify(nogood.nodes);
  db.run(
    "INSERT OR REPLACE INTO nogoods (id, nodes_json, discovered, resolution) VALUES (?, ?, ?, ?)",
    [nogood.id, nodesStr, nogood.discovered, nogood.resolution],
  );
}

export function logPropagation(
  db: SqlJsDatabase,
  action: string,
  target: string,
  value: string,
): void {
  const now = new Date().toISOString();
  db.run(
    "INSERT INTO propagation_log (timestamp, action, target, value) VALUES (?, ?, ?, ?)",
    [now, action, target, value],
  );
}

export function loadPropagationLog(
  db: SqlJsDatabase,
  limit: number,
): Array<[string, string, string, string]> {
  const rows = queryAll(
    db,
    "SELECT timestamp, action, target, value FROM propagation_log ORDER BY rowid DESC LIMIT ?",
    [limit],
  );
  return rows.map(
    (r) =>
      [
        r.timestamp as string,
        r.action as string,
        r.target as string,
        r.value as string,
      ] as [string, string, string, string],
  );
}

export function setMeta(
  db: SqlJsDatabase,
  key: string,
  value: string,
): void {
  db.run(
    "INSERT OR REPLACE INTO network_meta (key, value) VALUES (?, ?)",
    [key, value],
  );
}

export function rebuildFts(db: SqlJsDatabase): void {
  db.run("DROP TABLE IF EXISTS nodes_fts");
  if (!tryCreateFts(db)) return;
  db.run("INSERT INTO nodes_fts (id, text) SELECT id, text FROM nodes");
}

export function ftsSearch(
  db: SqlJsDatabase,
  query: string,
  limit: number,
): string[] {
  if (!hasFtsTable(db)) return [];
  const rows = queryAll(
    db,
    "SELECT id FROM nodes_fts WHERE nodes_fts MATCH ? ORDER BY rank LIMIT ?",
    [query, limit],
  );
  return rows.map((r) => r.id as string);
}

export function substringSearch(
  db: SqlJsDatabase,
  query: string,
  limit: number,
): string[] {
  const pattern = `%${query}%`;
  const rows = queryAll(
    db,
    "SELECT id FROM nodes WHERE text LIKE ? OR id LIKE ? LIMIT ?",
    [pattern, pattern, limit],
  );
  return rows.map((r) => r.id as string);
}

function ftsEscape(term: string): string {
  return term.replace(/"/g, '""');
}

export function smartSearch(
  db: SqlJsDatabase,
  query: string,
  limit: number,
): string[] {
  const terms = query.split(/\s+/).filter(Boolean);

  if (hasFtsTable(db)) {
    // FTS5 AND with prefix matching — all terms must match
    const ftsAndQuery = terms.map((t) => `"${ftsEscape(t)}" *`).join(" ");
    try {
      const rows = queryAll(
        db,
        "SELECT id FROM nodes_fts WHERE nodes_fts MATCH ? ORDER BY rank LIMIT ?",
        [ftsAndQuery, limit],
      );
      if (rows.length > 0) return rows.map((r) => r.id as string);
    } catch { /* malformed query — fall through */ }

    // FTS5 OR with prefix matching — rank by how many terms match
    if (terms.length > 1) {
      const ftsOrQuery = terms.map((t) => `"${ftsEscape(t)}" *`).join(" OR ");
      try {
        const rows = queryAll(
          db,
          "SELECT id FROM nodes_fts WHERE nodes_fts MATCH ? ORDER BY rank LIMIT ?",
          [ftsOrQuery, limit],
        );
        if (rows.length > 0) return rows.map((r) => r.id as string);
      } catch { /* fall through */ }
    }

    // Progressive term dropping — try subsets, keeping longest terms first
    if (terms.length > 2) {
      const sorted = [...terms].sort((a, b) => b.length - a.length);
      for (let size = terms.length - 1; size >= 2; size--) {
        const subset = sorted.slice(0, size);
        const ftsSubsetQuery = subset.map((t) => `"${ftsEscape(t)}" *`).join(" OR ");
        try {
          const rows = queryAll(
            db,
            "SELECT id FROM nodes_fts WHERE nodes_fts MATCH ? ORDER BY rank LIMIT ?",
            [ftsSubsetQuery, limit],
          );
          if (rows.length > 0) return rows.map((r) => r.id as string);
        } catch { /* fall through */ }
      }
    }

    // Single best term — longest term as prefix match
    if (terms.length > 1) {
      const best = [...terms].sort((a, b) => b.length - a.length)[0];
      const ftsSingleQuery = `"${ftsEscape(best)}" *`;
      try {
        const rows = queryAll(
          db,
          "SELECT id FROM nodes_fts WHERE nodes_fts MATCH ? ORDER BY rank LIMIT ?",
          [ftsSingleQuery, limit],
        );
        if (rows.length > 0) return rows.map((r) => r.id as string);
      } catch { /* fall through */ }
    }
  }

  // Multi-term substring fallback: AND logic
  if (terms.length > 1) {
    const conditions = terms.map(() => "(text LIKE ? OR id LIKE ?)").join(" AND ");
    const params: unknown[] = [];
    for (const t of terms) {
      const p = `%${t}%`;
      params.push(p, p);
    }
    params.push(limit);
    const rows = queryAll(
      db,
      `SELECT id FROM nodes WHERE ${conditions} LIMIT ?`,
      params,
    );
    if (rows.length > 0) return rows.map((r) => r.id as string);
  }

  // Single-term substring
  const pattern = `%${query}%`;
  const rows = queryAll(
    db,
    "SELECT id FROM nodes WHERE text LIKE ? OR id LIKE ? LIMIT ?",
    [pattern, pattern, limit],
  );
  return rows.map((r) => r.id as string);
}

export function nodeCount(db: SqlJsDatabase): [number, number] {
  const totalRow = queryOne(db, "SELECT COUNT(*) as count FROM nodes");
  const inRow = queryOne(
    db,
    "SELECT COUNT(*) as count FROM nodes WHERE truth_value = 'IN'",
  );
  return [
    (totalRow?.count as number) ?? 0,
    (inRow?.count as number) ?? 0,
  ];
}

export function justificationCountForNode(
  db: SqlJsDatabase,
  nodeId: string,
): number {
  const row = queryOne(
    db,
    "SELECT COUNT(*) as count FROM justifications WHERE node_id = ?",
    [nodeId],
  );
  return (row?.count as number) ?? 0;
}

export function nogoodCount(db: SqlJsDatabase): number {
  const row = queryOne(db, "SELECT COUNT(*) as count FROM nogoods");
  return (row?.count as number) ?? 0;
}

export function deleteNode(db: SqlJsDatabase, id: string): void {
  db.run("DELETE FROM justifications WHERE node_id = ?", [id]);
  db.run("DELETE FROM nodes WHERE id = ?", [id]);
}
