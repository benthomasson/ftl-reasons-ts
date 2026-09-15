import { NodeData, Justification } from "./types.js";

export class Network {
  nodes: Map<string, NodeData> = new Map();
  justifications: Map<string, Justification[]> = new Map();
  dependents: Map<string, Set<string>> = new Map();

  static load(nodes: NodeData[], justifications: Justification[]): Network {
    const net = new Network();
    for (const node of nodes) {
      net.nodes.set(node.id, node);
    }
    for (const j of justifications) {
      const list = net.justifications.get(j.nodeId) ?? [];
      list.push(j);
      net.justifications.set(j.nodeId, list);
    }
    net.rebuildDependents();
    return net;
  }

  rebuildDependents(): void {
    this.dependents.clear();
    for (const justs of this.justifications.values()) {
      for (const j of justs) {
        for (const antId of j.antecedents) {
          let set = this.dependents.get(antId);
          if (!set) {
            set = new Set();
            this.dependents.set(antId, set);
          }
          set.add(j.nodeId);
        }
        for (const outId of j.outlist) {
          let set = this.dependents.get(outId);
          if (!set) {
            set = new Set();
            this.dependents.set(outId, set);
          }
          set.add(j.nodeId);
        }
      }
    }
  }

  justificationValid(j: Justification): boolean {
    const inlistOk = j.antecedents.every((a) => {
      const n = this.nodes.get(a);
      return n !== undefined && n.truthValue === "IN";
    });
    const outlistOk = j.outlist.every((o) => {
      const n = this.nodes.get(o);
      return n === undefined || n.truthValue === "OUT";
    });
    return inlistOk && outlistOk;
  }

  computeTruth(nodeId: string): string {
    const justs = this.justifications.get(nodeId);
    if (!justs || justs.length === 0) {
      const node = this.nodes.get(nodeId);
      return node ? node.truthValue : "OUT";
    }
    return justs.some((j) => this.justificationValid(j)) ? "IN" : "OUT";
  }

  propagate(changedId: string): string[] {
    const changed: string[] = [];
    const queue: string[] = [changedId];

    while (queue.length > 0) {
      const current = queue.shift()!;
      const deps = this.dependents.get(current);
      if (!deps) continue;

      for (const depId of deps) {
        const node = this.nodes.get(depId);
        if (!node) continue;

        if (node.metadata._retracted === true) continue;

        const newTruth = this.computeTruth(depId);
        if (node.truthValue !== newTruth) {
          node.truthValue = newTruth;
          changed.push(depId);
          queue.push(depId);
        }
      }
    }
    return changed;
  }

  retract(nodeId: string, reason?: string): string[] {
    const node = this.nodes.get(nodeId);
    if (node) {
      node.truthValue = "OUT";
      node.metadata._retracted = true;
      if (reason !== undefined) {
        node.metadata.retract_reason = reason;
      }
      node.retractedAt = new Date().toISOString();
    }
    return this.propagate(nodeId);
  }

  assertNode(nodeId: string): string[] {
    const node = this.nodes.get(nodeId);
    if (node) {
      node.truthValue = "IN";
      delete node.metadata._retracted;
      delete node.metadata.retract_reason;
      node.retractedAt = "";
    }
    return this.propagate(nodeId);
  }

  addJustification(nodeId: string, j: Justification): string[] {
    for (const antId of j.antecedents) {
      let set = this.dependents.get(antId);
      if (!set) {
        set = new Set();
        this.dependents.set(antId, set);
      }
      set.add(nodeId);
    }
    for (const outId of j.outlist) {
      let set = this.dependents.get(outId);
      if (!set) {
        set = new Set();
        this.dependents.set(outId, set);
      }
      set.add(nodeId);
    }

    const list = this.justifications.get(nodeId) ?? [];
    list.push(j);
    this.justifications.set(nodeId, list);

    const newTruth = this.computeTruth(nodeId);
    const changed: string[] = [];
    const node = this.nodes.get(nodeId);
    if (node && node.truthValue !== newTruth) {
      node.truthValue = newTruth;
      changed.push(nodeId);
      changed.push(...this.propagate(nodeId));
    }
    return changed;
  }

  removeJustification(nodeId: string, index: number): string[] {
    const justs = this.justifications.get(nodeId);
    if (justs && index < justs.length) {
      justs.splice(index, 1);
    }
    this.rebuildDependents();

    const newTruth = this.computeTruth(nodeId);
    const changed: string[] = [];
    const node = this.nodes.get(nodeId);
    if (node && node.truthValue !== newTruth) {
      node.truthValue = newTruth;
      changed.push(nodeId);
      changed.push(...this.propagate(nodeId));
    }
    return changed;
  }

  recomputeAll(): string[] {
    const maxIters = this.nodes.size + 1;
    const allChanged: string[] = [];

    for (let i = 0; i < maxIters; i++) {
      let changedThisPass = false;

      for (const nodeId of this.nodes.keys()) {
        const justs = this.justifications.get(nodeId);
        const isPremise = !justs || justs.length === 0;
        if (isPremise) continue;

        const node = this.nodes.get(nodeId)!;
        if (node.metadata._retracted === true) continue;

        const newTruth = this.computeTruth(nodeId);
        if (node.truthValue !== newTruth) {
          node.truthValue = newTruth;
          allChanged.push(nodeId);
          changedThisPass = true;
        }
      }

      if (!changedThisPass) break;
    }
    return allChanged;
  }

  entrenchment(nodeId: string): number {
    const node = this.nodes.get(nodeId);
    if (!node) return 0;

    let score = 0;

    const justs = this.justifications.get(nodeId);
    const isPremise = !justs || justs.length === 0;
    if (isPremise) score += 100;

    if (node.source) score += 50;
    if (node.sourceHash) score += 25;

    const depCount = this.dependents.get(nodeId)?.size ?? 0;
    score += depCount * 10;

    const bt =
      typeof node.metadata.beliefs_type === "string"
        ? node.metadata.beliefs_type
        : "";
    switch (bt) {
      case "AXIOM":
      case "WARNING":
        score += 90;
        break;
      case "OBSERVATION":
        score += 80;
        break;
      case "DERIVED":
        score += 40;
        break;
      case "PREDICTED":
        score += 30;
        break;
      case "NOTE":
        score += 10;
        break;
      default:
        score += 20;
        break;
    }

    return score;
  }

  findPremises(nodeId: string): string[] {
    const premises: string[] = [];
    const visited = new Set<string>();
    this.tracePremises(nodeId, premises, visited);
    return premises;
  }

  private tracePremises(
    nodeId: string,
    premises: string[],
    visited: Set<string>,
  ): void {
    if (visited.has(nodeId)) return;
    visited.add(nodeId);

    const justs = this.justifications.get(nodeId);
    const isPremise = !justs || justs.length === 0;
    if (isPremise) {
      premises.push(nodeId);
      return;
    }
    for (const j of justs) {
      for (const antId of j.antecedents) {
        this.tracePremises(antId, premises, visited);
      }
    }
  }

  findCulprits(nogoodIds: string[]): Array<[string, number]> {
    const allPremises = new Set<string>();
    for (const nid of nogoodIds) {
      const node = this.nodes.get(nid);
      if (node && node.truthValue === "IN") {
        for (const p of this.findPremises(nid)) {
          allPremises.add(p);
        }
      }
    }

    const candidates: Array<[string, number]> = [];
    for (const p of allPremises) {
      candidates.push([p, this.entrenchment(p)]);
    }
    candidates.sort((a, b) => a[1] - b[1]);
    return candidates;
  }
}
