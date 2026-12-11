/**
 * The graph — three layers, wired together.
 *
 *            START
 *              |
 *          [ route ]      INTELLIGENCE  which booking system is this?
 *              |                        -> typed decision + confidence
 *          [ reason ]     INTELLIGENCE  with ONLY that system's tools,
 *              |                        what is the next action?
 *              |
 *       afterReasoner()   DETERMINISTIC pure routing rules, no model
 *             /|\
 *    tools?  / | \  no
 *           /  |  \
 *    [ tools ] |   END
 *       |      |
 *       |  checkToolCall()  DETERMINISTIC guardrails gate every call
 *       |      |            (domain scope, prerequisites, confirmation,
 *       |      |             argument validity, duplicate commits)
 *       |      |
 *       |   EXECUTION       the tool actually runs — or is blocked and
 *       |                   told why, so the model can correct itself
 *       \______|
 *              |
 *         [ finalize ] -> END   budget blown: close open calls honestly
 *
 * `tools` loops back into `reason`, which is what makes this an agent rather
 * than a single call: it can look something up, read the result, and decide
 * again, until it has what it needs.
 */

import { END, MemorySaver, START, StateGraph } from "@langchain/langgraph";
import type { BaseCheckpointSaver } from "@langchain/langgraph";
import { executeTools } from "./execution/runTools.js";
import { afterReasoner } from "./deterministic/policy.js";
import { finalizeNode, reasonNode } from "./intelligence/reasoner.js";
import { routeNode } from "./intelligence/router.js";
import { AgentState } from "./state.js";

/**
 * `tools` is our own guarded executor, not LangGraph's prebuilt ToolNode, so
 * every proposed call passes the deterministic guardrails before it runs.
 */
export function buildAgent(checkpointer: BaseCheckpointSaver = new MemorySaver()) {
  return new StateGraph(AgentState)
    .addNode("route", routeNode)
    .addNode("reason", reasonNode)
    .addNode("tools", executeTools)
    .addNode("finalize", finalizeNode)
    .addEdge(START, "route")
    .addEdge("route", "reason")
    .addConditionalEdges("reason", afterReasoner, ["tools", "finalize", END])
    .addEdge("tools", "reason")
    .addEdge("finalize", END)
    .compile({ checkpointer });
}

export type BookingAgent = ReturnType<typeof buildAgent>;
