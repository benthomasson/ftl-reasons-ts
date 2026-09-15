import { describe, it, expect, beforeEach } from "vitest";
import initSqlJs, { type Database as SqlJsDatabase } from "sql.js";
import {
  createNode,
  createSLJustification,
  type NodeData,
  type Nogood,
} from "../src/types.js";
import {
  loadNode,
  loadAllNodes,
  loadJustifications,
  loadAllJustifications,
  loadNogoods,
  loadMeta,
  loadRepos,
  saveNode,
  saveJustification,
  deleteJustification,
  updateNodeTruth,
  updateNodeMetadata,
  saveNogood,
  logPropagation,
  loadPropagationLog,
  setMeta,
  rebuildFts,
  ftsSearch,
  substringSearch,
  nodeCount,
  nogoodCount,
  deleteNode,
} from "../src/db.js";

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

let SQL: Awaited<ReturnType<typeof initSqlJs>>;

async function testDb(): Promise<SqlJsDatabase> {
  if (!SQL) {
    SQL = await initSqlJs();
  }
  const db = new SQL.Database();
  db.run("PRAGMA foreign_keys=ON");
  db.run(SCHEMA_SQL);
  return db;
}

function sampleNode(id: string, text: string): NodeData {
  return createNode(id, text);
}

describe("db", () => {
  let db: SqlJsDatabase;

  beforeEach(async () => {
    db = await testDb();
  });

  it("empty db counts", () => {
    expect(nodeCount(db)).toEqual([0, 0]);
    expect(nogoodCount(db)).toBe(0);
    expect(loadAllNodes(db)).toEqual([]);
  });

  it("save and load node round trip", () => {
    const node = sampleNode("test-1", "Test belief");
    node.source = "doc.md";
    node.sourceUrl = "https://example.com";
    node.sourceHash = "abc123";

    saveNode(db, node);
    const loaded = loadNode(db, "test-1")!;

    expect(loaded.id).toBe("test-1");
    expect(loaded.text).toBe("Test belief");
    expect(loaded.truthValue).toBe("IN");
    expect(loaded.source).toBe("doc.md");
    expect(loaded.sourceUrl).toBe("https://example.com");
    expect(loaded.sourceHash).toBe("abc123");
  });

  it("load nonexistent node returns undefined", () => {
    expect(loadNode(db, "nope")).toBeUndefined();
  });

  it("save and load justification round trip", () => {
    saveNode(db, sampleNode("a", "A"));
    saveNode(db, sampleNode("b", "B"));
    saveNode(db, sampleNode("c", "C"));

    const j = createSLJustification(
      "c",
      ["a", "b"],
      ["blocker"],
      "my-label",
    );
    const rowid = saveJustification(db, j);
    expect(rowid).toBeGreaterThan(0);

    const loaded = loadJustifications(db, "c");
    expect(loaded.length).toBe(1);
    expect(loaded[0].jtype).toBe("SL");
    expect(loaded[0].antecedents).toEqual(["a", "b"]);
    expect(loaded[0].outlist).toEqual(["blocker"]);
    expect(loaded[0].label).toBe("my-label");
  });

  it("load all justifications", () => {
    saveNode(db, sampleNode("a", "A"));
    saveNode(db, sampleNode("b", "B"));

    saveJustification(db, createSLJustification("a", [], [], ""));
    saveJustification(db, createSLJustification("b", ["a"], [], ""));

    const all = loadAllJustifications(db);
    expect(all.length).toBe(2);
  });

  it("delete justification removes it", () => {
    saveNode(db, sampleNode("a", "A"));
    const rowid = saveJustification(
      db,
      createSLJustification("a", [], [], ""),
    );

    expect(loadJustifications(db, "a").length).toBe(1);
    deleteJustification(db, rowid);
    expect(loadJustifications(db, "a").length).toBe(0);
  });

  it("update node truth changes value", () => {
    saveNode(db, sampleNode("a", "A"));

    updateNodeTruth(db, "a", "OUT");
    const loaded = loadNode(db, "a")!;
    expect(loaded.truthValue).toBe("OUT");
  });

  it("update node metadata round trip", () => {
    saveNode(db, sampleNode("a", "A"));

    const meta = { key: "value", num: 42 };
    updateNodeMetadata(db, "a", meta);

    const loaded = loadNode(db, "a")!;
    expect(loaded.metadata.key).toBe("value");
    expect(loaded.metadata.num).toBe(42);
  });

  it("save and load nogood round trip", () => {
    const ng: Nogood = {
      id: "nogood-001",
      nodes: ["a", "b"],
      discovered: "2026-01-01",
      resolution: "retracted a",
    };
    saveNogood(db, ng);

    const loaded = loadNogoods(db);
    expect(loaded.length).toBe(1);
    expect(loaded[0].id).toBe("nogood-001");
    expect(loaded[0].nodes).toEqual(["a", "b"]);
    expect(loaded[0].resolution).toBe("retracted a");
  });

  it("set and load meta", () => {
    setMeta(db, "project_name", "test-project");
    expect(loadMeta(db, "project_name")).toBe("test-project");
    expect(loadMeta(db, "missing")).toBeUndefined();
  });

  it("substring search matches text and id", () => {
    saveNode(db, sampleNode("alpha-node", "Some text here"));
    saveNode(db, sampleNode("beta-node", "Alpha is mentioned"));

    const byId = substringSearch(db, "alpha", 10);
    expect(byId).toContain("alpha-node");

    const byText = substringSearch(db, "mentioned", 10);
    expect(byText).toContain("beta-node");
  });

  it("node count tracks in/out", () => {
    saveNode(db, sampleNode("a", "A"));
    const b = sampleNode("b", "B");
    b.truthValue = "OUT";
    saveNode(db, b);

    const [total, inCount] = nodeCount(db);
    expect(total).toBe(2);
    expect(inCount).toBe(1);
  });

  it("propagation log round trip", () => {
    logPropagation(db, "retract", "node-1", "OUT");
    logPropagation(db, "propagate", "node-2", "OUT");

    const entries = loadPropagationLog(db, 10);
    expect(entries.length).toBe(2);
    expect(entries[0][1]).toBe("propagate");
    expect(entries[1][1]).toBe("retract");
  });

  it("load repos round trip", () => {
    db.run("INSERT INTO repos (name, path) VALUES (?, ?)", [
      "myrepo",
      "/path/to/repo",
    ]);
    const repos = loadRepos(db);
    expect(repos.myrepo).toBe("/path/to/repo");
  });

  it("delete node removes node and justifications", () => {
    saveNode(db, sampleNode("a", "A"));
    saveJustification(db, createSLJustification("a", [], [], ""));

    deleteNode(db, "a");
    expect(loadNode(db, "a")).toBeUndefined();
    expect(loadJustifications(db, "a")).toEqual([]);
  });
});
