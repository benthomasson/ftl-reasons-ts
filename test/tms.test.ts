import { describe, it, expect } from "vitest";
import { Network } from "../src/tms.js";
import {
  createNode,
  createSLJustification,
  type NodeData,
  type Justification,
} from "../src/types.js";

function premise(id: string, text: string): NodeData {
  return createNode(id, text);
}

function premiseOut(id: string, text: string): NodeData {
  const n = createNode(id, text);
  n.truthValue = "OUT";
  return n;
}

function sl(nodeId: string, ants: string[], outs: string[]): Justification {
  return createSLJustification(nodeId, ants, outs, "");
}

function build(nodes: NodeData[], justs: Justification[]): Network {
  return Network.load(nodes, justs);
}

describe("justificationValid", () => {
  it("all in antecedents", () => {
    const net = build([premise("a", "A"), premise("b", "B")], []);
    const j = sl("c", ["a", "b"], []);
    expect(net.justificationValid(j)).toBe(true);
  });

  it("one out antecedent", () => {
    const net = build([premise("a", "A"), premiseOut("b", "B")], []);
    const j = sl("c", ["a", "b"], []);
    expect(net.justificationValid(j)).toBe(false);
  });

  it("missing antecedent is invalid", () => {
    const net = build([premise("a", "A")], []);
    const j = sl("c", ["a", "missing"], []);
    expect(net.justificationValid(j)).toBe(false);
  });

  it("outlist in is invalid", () => {
    const net = build(
      [premise("a", "A"), premise("blocker", "B")],
      [],
    );
    const j = sl("c", ["a"], ["blocker"]);
    expect(net.justificationValid(j)).toBe(false);
  });

  it("outlist out is valid", () => {
    const net = build(
      [premise("a", "A"), premiseOut("blocker", "B")],
      [],
    );
    const j = sl("c", ["a"], ["blocker"]);
    expect(net.justificationValid(j)).toBe(true);
  });

  it("missing outlist is valid", () => {
    const net = build([premise("a", "A")], []);
    const j = sl("c", ["a"], ["nonexistent"]);
    expect(net.justificationValid(j)).toBe(true);
  });
});

describe("computeTruth", () => {
  it("premise keeps value", () => {
    let net = build([premise("a", "A")], []);
    expect(net.computeTruth("a")).toBe("IN");

    net = build([premiseOut("a", "A")], []);
    expect(net.computeTruth("a")).toBe("OUT");
  });

  it("derived with valid justification", () => {
    const net = build(
      [premise("a", "A"), premise("b", "B")],
      [sl("b", ["a"], [])],
    );
    expect(net.computeTruth("b")).toBe("IN");
  });

  it("derived with no valid justification", () => {
    const net = build(
      [premiseOut("a", "A"), premise("b", "B")],
      [sl("b", ["a"], [])],
    );
    expect(net.computeTruth("b")).toBe("OUT");
  });

  it("unknown node", () => {
    const net = build([], []);
    expect(net.computeTruth("nonexistent")).toBe("OUT");
  });
});

describe("propagate", () => {
  it("single level cascade", () => {
    const net = build(
      [premise("a", "A"), premise("b", "B")],
      [sl("b", ["a"], [])],
    );
    expect(net.nodes.get("b")!.truthValue).toBe("IN");

    net.nodes.get("a")!.truthValue = "OUT";
    const changed = net.propagate("a");
    expect(changed).toEqual(["b"]);
    expect(net.nodes.get("b")!.truthValue).toBe("OUT");
  });

  it("multi level cascade", () => {
    const net = build(
      [premise("a", "A"), premise("b", "B"), premise("c", "C")],
      [sl("b", ["a"], []), sl("c", ["b"], [])],
    );

    net.nodes.get("a")!.truthValue = "OUT";
    const changed = net.propagate("a");
    expect(changed).toContain("b");
    expect(changed).toContain("c");
    expect(net.nodes.get("c")!.truthValue).toBe("OUT");
  });

  it("skips retracted nodes", () => {
    const b = premise("b", "B");
    b.metadata._retracted = true;
    b.truthValue = "OUT";

    const net = build(
      [premise("a", "A"), b],
      [sl("b", ["a"], [])],
    );

    net.nodes.get("a")!.truthValue = "OUT";
    const changed = net.propagate("a");
    expect(changed).toEqual([]);
  });
});

describe("retract + assert round-trip", () => {
  it("retract sets out and metadata", () => {
    const net = build([premise("a", "A")], []);
    net.retract("a", "test reason");

    const a = net.nodes.get("a")!;
    expect(a.truthValue).toBe("OUT");
    expect(a.metadata._retracted).toBe(true);
    expect(a.metadata.retract_reason).toBe("test reason");
    expect(a.retractedAt).toBeTruthy();
  });

  it("retract cascades to dependents", () => {
    const net = build(
      [premise("a", "A"), premise("b", "B"), premise("c", "C")],
      [sl("b", ["a"], []), sl("c", ["b"], [])],
    );
    const cascaded = net.retract("a");
    expect(cascaded).toContain("b");
    expect(cascaded).toContain("c");
    expect(net.nodes.get("b")!.truthValue).toBe("OUT");
    expect(net.nodes.get("c")!.truthValue).toBe("OUT");
  });

  it("assert restores and cascades", () => {
    const net = build(
      [premise("a", "A"), premise("b", "B")],
      [sl("b", ["a"], [])],
    );
    net.retract("a");
    expect(net.nodes.get("b")!.truthValue).toBe("OUT");

    const cascaded = net.assertNode("a");
    expect(net.nodes.get("a")!.truthValue).toBe("IN");
    expect(net.nodes.get("a")!.metadata._retracted).toBeUndefined();
    expect(cascaded).toContain("b");
    expect(net.nodes.get("b")!.truthValue).toBe("IN");
  });
});

describe("addJustification", () => {
  it("flips out to in", () => {
    const net = build(
      [premise("a", "A"), premiseOut("b", "B")],
      [],
    );
    expect(net.nodes.get("b")!.truthValue).toBe("OUT");

    const changed = net.addJustification("b", sl("b", ["a"], []));
    expect(changed).toContain("b");
    expect(net.nodes.get("b")!.truthValue).toBe("IN");
  });

  it("invalid justification keeps out", () => {
    const net = build(
      [premiseOut("a", "A"), premiseOut("b", "B")],
      [],
    );
    const changed = net.addJustification("b", sl("b", ["a"], []));
    expect(changed).toEqual([]);
    expect(net.nodes.get("b")!.truthValue).toBe("OUT");
  });
});

describe("removeJustification", () => {
  it("remove last justification makes premise", () => {
    const net = build(
      [premise("a", "A"), premise("b", "B"), premise("c", "C")],
      [sl("b", ["a"], []), sl("c", ["b"], [])],
    );
    const changed = net.removeJustification("b", 0);
    expect(changed).toEqual([]);
    expect(net.nodes.get("b")!.truthValue).toBe("IN");
    expect(net.nodes.get("c")!.truthValue).toBe("IN");
  });

  it("when multiple justifications", () => {
    const net = build(
      [premise("a", "A"), premise("b", "B"), premise("c", "C")],
      [sl("c", ["a"], []), sl("c", ["b"], [])],
    );
    expect(net.nodes.get("c")!.truthValue).toBe("IN");

    const changed = net.removeJustification("c", 0);
    expect(changed).toEqual([]);
    expect(net.nodes.get("c")!.truthValue).toBe("IN");
  });
});

describe("recomputeAll", () => {
  it("reaches fixpoint", () => {
    const net = build(
      [premise("a", "A"), premise("b", "B"), premise("c", "C")],
      [sl("b", ["a"], []), sl("c", ["b"], [])],
    );
    net.nodes.get("b")!.truthValue = "OUT";
    net.nodes.get("c")!.truthValue = "OUT";

    const changed = net.recomputeAll();
    expect(changed).toContain("b");
    expect(changed).toContain("c");
    expect(net.nodes.get("b")!.truthValue).toBe("IN");
    expect(net.nodes.get("c")!.truthValue).toBe("IN");
  });

  it("no changes when correct", () => {
    const net = build(
      [premise("a", "A"), premise("b", "B")],
      [sl("b", ["a"], [])],
    );
    const changed = net.recomputeAll();
    expect(changed).toEqual([]);
  });
});

describe("entrenchment", () => {
  it("premise baseline", () => {
    const net = build([premise("a", "A")], []);
    expect(net.entrenchment("a")).toBe(120);
  });

  it("with source", () => {
    const a = premise("a", "A");
    a.source = "doc.md";
    const net = build([a], []);
    expect(net.entrenchment("a")).toBe(170);
  });

  it("with source hash", () => {
    const a = premise("a", "A");
    a.sourceHash = "abc123";
    const net = build([a], []);
    expect(net.entrenchment("a")).toBe(145);
  });

  it("with dependents", () => {
    const net = build(
      [premise("a", "A"), premise("b", "B")],
      [sl("b", ["a"], [])],
    );
    expect(net.entrenchment("a")).toBe(130);
  });

  it("beliefs type axiom", () => {
    const a = premise("a", "A");
    a.metadata.beliefs_type = "AXIOM";
    const net = build([a], []);
    expect(net.entrenchment("a")).toBe(190);
  });

  it("nonexistent node", () => {
    const net = build([], []);
    expect(net.entrenchment("missing")).toBe(0);
  });
});

describe("findPremises", () => {
  it("of premise", () => {
    const net = build([premise("a", "A")], []);
    expect(net.findPremises("a")).toEqual(["a"]);
  });

  it("through chain", () => {
    const net = build(
      [premise("a", "A"), premise("b", "B"), premise("c", "C")],
      [sl("b", ["a"], []), sl("c", ["b"], [])],
    );
    const premises = net.findPremises("c");
    expect(premises).toEqual(["a"]);
  });

  it("handles cycles", () => {
    const net = build(
      [premise("a", "A"), premise("b", "B")],
      [sl("a", ["b"], []), sl("b", ["a"], [])],
    );
    const premises = net.findPremises("a");
    expect(premises).toEqual([]);
  });
});

describe("findCulprits", () => {
  it("returns least entrenched first", () => {
    const a = premise("a", "A");
    a.source = "doc.md";
    const b = premise("b", "B");

    const net = build([a, b], []);
    const culprits = net.findCulprits(["a", "b"]);

    expect(culprits.length).toBe(2);
    expect(culprits[0][0]).toBe("b");
    expect(culprits[1][0]).toBe("a");
  });
});

describe("rebuildDependents", () => {
  it("indexes antecedents and outlist", () => {
    const net = build(
      [premise("a", "A"), premise("b", "B"), premise("c", "C")],
      [sl("c", ["a"], ["b"])],
    );
    expect(net.dependents.get("a")!.has("c")).toBe(true);
    expect(net.dependents.get("b")!.has("c")).toBe(true);
  });
});
