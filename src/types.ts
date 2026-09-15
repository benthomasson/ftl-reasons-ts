export interface NodeData {
  id: string;
  text: string;
  truthValue: string;
  source: string;
  sourceUrl: string;
  sourceHash: string;
  date: string;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  reviewedAt: string;
  verifiedAt: string;
  retractedAt: string;
}

export function createNode(id: string, text: string): NodeData {
  const now = new Date().toISOString();
  return {
    id,
    text,
    truthValue: "IN",
    source: "",
    sourceUrl: "",
    sourceHash: "",
    date: "",
    metadata: {},
    createdAt: now,
    updatedAt: now,
    reviewedAt: "",
    verifiedAt: "",
    retractedAt: "",
  };
}

export function isPremise(justificationCount: number): boolean {
  return justificationCount === 0;
}

export function beliefsType(
  node: NodeData,
  justificationCount: number,
): string {
  const bt = node.metadata.beliefs_type;
  if (typeof bt === "string") return bt;
  return justificationCount > 0 ? "DERIVED" : "OBSERVATION";
}

export interface Justification {
  rowid: number;
  nodeId: string;
  jtype: string;
  antecedents: string[];
  outlist: string[];
  label: string;
}

export function createSLJustification(
  nodeId: string,
  antecedents: string[],
  outlist: string[],
  label: string,
): Justification {
  return {
    rowid: 0,
    nodeId,
    jtype: "SL",
    antecedents,
    outlist,
    label,
  };
}

export interface Nogood {
  id: string;
  nodes: string[];
  discovered: string;
  resolution: string;
}
