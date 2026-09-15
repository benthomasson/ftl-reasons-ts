import { describe, it, expect } from "vitest";
import {
  createNode,
  createSLJustification,
  isPremise,
  beliefsType,
} from "../src/types.js";

describe("Node", () => {
  it("new defaults", () => {
    const n = createNode("test", "text");
    expect(n.id).toBe("test");
    expect(n.text).toBe("text");
    expect(n.truthValue).toBe("IN");
    expect(n.createdAt).toBeTruthy();
    expect(n.updatedAt).toBeTruthy();
  });

  it("isPremise true when zero", () => {
    expect(isPremise(0)).toBe(true);
  });

  it("isPremise false when nonzero", () => {
    expect(isPremise(1)).toBe(false);
  });

  it("beliefsType from metadata", () => {
    const n = createNode("x", "t");
    n.metadata.beliefs_type = "AXIOM";
    expect(beliefsType(n, 0)).toBe("AXIOM");
  });

  it("beliefsType derived when has justifications", () => {
    const n = createNode("x", "t");
    expect(beliefsType(n, 3)).toBe("DERIVED");
  });

  it("beliefsType observation when premise", () => {
    const n = createNode("x", "t");
    expect(beliefsType(n, 0)).toBe("OBSERVATION");
  });
});

describe("Justification", () => {
  it("new_sl", () => {
    const j = createSLJustification("node", ["a"], ["b"], "label");
    expect(j.jtype).toBe("SL");
    expect(j.rowid).toBe(0);
    expect(j.nodeId).toBe("node");
    expect(j.antecedents).toEqual(["a"]);
    expect(j.outlist).toEqual(["b"]);
    expect(j.label).toBe("label");
  });
});
