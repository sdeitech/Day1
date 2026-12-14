import { END, START, StateGraph, type BaseCheckpointSaver } from '@langchain/langgraph';
import { checkMissingInformation, askClarification, applySelection, generateOptions, searchAvailability } from '../nodes/dialog.js';
import { detectIntent } from '../nodes/intent.js';
import { extractEntities, validateRequest, validateUser } from '../nodes/entities.js';
import { awaitConfirmation, requestConfirmation } from '../nodes/confirm.js';
import {
  ACTION_NODE, executeBooking, executeOrder, processCancellation, processRescheduling,
} from '../nodes/execute.js';
import {
  emergencyResponse, loadConversationState, receiveMessage, refuseInjection, saveConversation,
} from '../nodes/conversation.js';
import { generalQuery, generateResponse, humanEscalation, trackOrder } from '../nodes/terminals.js';
import type { Deps } from '../nodes/context.js';
import { AgentAnnotation, type AgentState } from '../state/state.js';

// ------------------------------------------------------------------ routing (pure functions of state)

export function routeAfterReceive(s: AgentState): 'emergency_response' | 'refuse_injection' | 'save_conversation' | 'load_conversation_state' {
  if (s.flags.emergency) return 'emergency_response';
  if (s.flags.injection === 'high') return 'refuse_injection';
  if (s.response.reply) return 'save_conversation';
  return 'load_conversation_state';
}

export function routeAfterLoad(s: AgentState): 'apply_selection' | 'detect_intent' {
  return s.selectionId ? 'apply_selection' : 'detect_intent';
}

export function routeAfterIntent(s: AgentState): 'extract_entities' | 'general_query' | 'human_escalation' | 'generate_response' | 'save_conversation' {
  if (s.response.reply) return 'save_conversation';
  switch (s.intent?.intent) {
    case 'GENERAL_QUERY': return 'general_query';
    case 'HUMAN_SUPPORT': return 'human_escalation';
    case 'UNKNOWN':
    case undefined: return 'generate_response';
    default: return 'extract_entities';
  }
}

export function routeAfterSelection(s: AgentState): 'validate_user' | 'save_conversation' {
  return s.nextStep === 'respond' ? 'save_conversation' : 'validate_user';
}

export function routeAfterValidateUser(s: AgentState): 'validate_request' | 'save_conversation' {
  return s.nextStep === 'respond' ? 'save_conversation' : 'validate_request';
}

export function routeAfterValidateRequest(s: AgentState): 'check_missing_information' | 'save_conversation' {
  return s.nextStep === 'respond' ? 'save_conversation' : 'check_missing_information';
}

export function routeAfterCheck(s: AgentState): 'ask_clarification' | 'search_availability' | 'request_confirmation' | 'track_order' | 'generate_response' {
  switch (s.nextStep) {
    case 'ask': return 'ask_clarification';
    case 'search': return 'search_availability';
    case 'confirm': return 'request_confirmation';
    case 'read': return 'track_order';
    default: return 'generate_response';
  }
}

export function routeAfterSearch(s: AgentState): 'generate_options' | 'save_conversation' {
  return s.nextStep === 'respond' ? 'save_conversation' : 'generate_options';
}

export function routeAfterRequest(s: AgentState): 'await_confirmation' | 'search_availability' | 'save_conversation' {
  if (s.nextStep === 'confirm') return 'await_confirmation';
  if (s.nextStep === 'search') return 'search_availability';
  return 'save_conversation';
}

export function routeAfterAwait(s: AgentState): 'execute_booking' | 'execute_order' | 'process_cancellation' | 'process_rescheduling' | 'generate_response' | 'receive_message' | 'await_confirmation' {
  const d = s.decision;
  if (!d) return 'generate_response';
  switch (d.kind) {
    case 'approved': return ACTION_NODE[(s.task.pendingKind ?? '').toUpperCase()] ?? 'generate_response';
    case 'superseded': return 'receive_message';
    case 'stale': return 'await_confirmation';
    default: return 'generate_response';
  }
}

export function routeAfterExecute(s: AgentState): 'search_availability' | 'save_conversation' {
  return s.nextStep === 'search' ? 'search_availability' : 'save_conversation';
}

// ------------------------------------------------------------------ graph

export function buildGraph(deps: Deps, checkpointer: BaseCheckpointSaver) {
  return new StateGraph(AgentAnnotation)
    .addNode('receive_message', receiveMessage(deps))
    .addNode('emergency_response', emergencyResponse(deps))
    .addNode('refuse_injection', refuseInjection())
    .addNode('load_conversation_state', loadConversationState(deps))
    .addNode('apply_selection', applySelection(deps))
    .addNode('detect_intent', detectIntent(deps))
    .addNode('extract_entities', extractEntities(deps))
    .addNode('validate_user', validateUser())
    .addNode('validate_request', validateRequest(deps))
    .addNode('check_missing_information', checkMissingInformation(deps))
    .addNode('ask_clarification', askClarification(deps))
    .addNode('search_availability', searchAvailability(deps))
    .addNode('generate_options', generateOptions())
    .addNode('request_confirmation', requestConfirmation(deps))
    .addNode('await_confirmation', awaitConfirmation())
    .addNode('execute_booking', executeBooking(deps))
    .addNode('execute_order', executeOrder(deps))
    .addNode('process_cancellation', processCancellation(deps))
    .addNode('process_rescheduling', processRescheduling(deps))
    .addNode('track_order', trackOrder(deps))
    .addNode('general_query', generalQuery(deps))
    .addNode('human_escalation', humanEscalation(deps))
    .addNode('generate_response', generateResponse())
    .addNode('save_conversation', saveConversation(deps))
    .addEdge(START, 'receive_message')
    .addConditionalEdges('receive_message', routeAfterReceive, ['emergency_response', 'refuse_injection', 'save_conversation', 'load_conversation_state'])
    .addEdge('emergency_response', 'save_conversation')
    .addEdge('refuse_injection', 'save_conversation')
    .addConditionalEdges('load_conversation_state', routeAfterLoad, ['apply_selection', 'detect_intent'])
    .addConditionalEdges('detect_intent', routeAfterIntent, ['extract_entities', 'general_query', 'human_escalation', 'generate_response', 'save_conversation'])
    .addEdge('extract_entities', 'validate_user')
    .addConditionalEdges('apply_selection', routeAfterSelection, ['validate_user', 'save_conversation'])
    .addConditionalEdges('validate_user', routeAfterValidateUser, ['validate_request', 'save_conversation'])
    .addConditionalEdges('validate_request', routeAfterValidateRequest, ['check_missing_information', 'save_conversation'])
    .addConditionalEdges('check_missing_information', routeAfterCheck, ['ask_clarification', 'search_availability', 'request_confirmation', 'track_order', 'generate_response'])
    .addEdge('ask_clarification', 'save_conversation')
    .addConditionalEdges('search_availability', routeAfterSearch, ['generate_options', 'save_conversation'])
    .addEdge('generate_options', 'save_conversation')
    .addConditionalEdges('request_confirmation', routeAfterRequest, ['await_confirmation', 'search_availability', 'save_conversation'])
    .addConditionalEdges('await_confirmation', routeAfterAwait, [
      'execute_booking', 'execute_order', 'process_cancellation', 'process_rescheduling', 'generate_response', 'receive_message', 'await_confirmation',
    ])
    .addConditionalEdges('execute_booking', routeAfterExecute, ['search_availability', 'save_conversation'])
    .addConditionalEdges('execute_order', routeAfterExecute, ['search_availability', 'save_conversation'])
    .addConditionalEdges('process_cancellation', routeAfterExecute, ['search_availability', 'save_conversation'])
    .addConditionalEdges('process_rescheduling', routeAfterExecute, ['search_availability', 'save_conversation'])
    .addEdge('track_order', 'save_conversation')
    .addEdge('general_query', 'save_conversation')
    .addEdge('human_escalation', 'save_conversation')
    .addEdge('generate_response', 'save_conversation')
    .addEdge('save_conversation', END)
    .compile({ checkpointer });
}

export type BookingGraph = ReturnType<typeof buildGraph>;
