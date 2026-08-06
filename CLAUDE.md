# ScholarAgent — Agent Instructions

## Rule 1 — Always consult the knowledge graph

**Before reasoning about, modifying, running, or debugging any part of this
project, read [`KNOWLEDGE_GRAPH.md`](./KNOWLEDGE_GRAPH.md).**

It is the canonical structural map of the system:

- Runtime topology and the three processes that must be running
- Node index — every file, its role, and its exports
- Edge list — import graph, call graph, and which code writes which DB table
- The full 14-step job lifecycle and how state threads through it
- Database graph, status vocabularies, API surface, env vars
- **Invariants & tripwires** — the things that silently break when violated

Do not reconstruct the architecture by guesswork or by grepping around. Start
from the graph, then verify the specific code path you are changing.

## Rule 2 — Keep the graph true

If the code and the graph disagree, the code wins — then **update
`KNOWLEDGE_GRAPH.md` in the same change**.

Any change that adds or reorders a pipeline step, or adds an agent, route,
database table, or queue, MUST update the graph as part of that change.

## Orchestration

`backend/agents/pipeline.js` is the orchestrator — it determines how the app
runs and functions. The same directive is stated in its header comment.

## Related docs

| File | Scope |
|---|---|
| `KNOWLEDGE_GRAPH.md` | **Structure — read first** |
| `AGENT_GUIDE.md` | Product/ops reference, env setup, known bugs |
| `README.md` | Quick start |
