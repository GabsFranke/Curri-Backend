/**
 * Base interface for all test results
 */
export interface BaseTestResult {
  provider: string;
  modelGroup: 'fast' | 'quality';
  success: boolean;
  error?: string;
  errorType?: string;
  duration?: number;
  timestamp: string;
}

/**
 * Level 1: Tool Binding Test Result
 */
export interface ToolTestResult extends BaseTestResult {
  toolName: string;
  category: string;
  schemaValidation?: boolean;
  bindingSuccess?: boolean;
  invocationSuccess?: boolean;
  llmResponse?: string;
  toolCallAttempted?: boolean;
}

/**
 * Level 2: Toolkit Binding Test Result
 */
export interface ToolkitTestResult extends BaseTestResult {
  toolkitName: string;
  category: string;
  toolCount: number;
  llmResponse?: string;
}

/**
 * Level 3: StateGraph Test Result
 */
export interface StateGraphTestResult extends BaseTestResult {
  agentType: string;
  graphCompiled: boolean;
  stateValid: boolean;
  conditionalEdgesWork: boolean;
  llmResponse?: string;
}

/**
 * Level 4: Checkpointer Test Result
 */
export interface CheckpointerTestResult extends BaseTestResult {
  agentType: string;
  checkpointSaved: boolean;
  checkpointRestored: boolean;
  threadId: string;
}

/**
 * Level 5: Supervisor Test Result
 */
export interface SupervisorTestResult extends BaseTestResult {
  supervisorType: string;
  routingToolWorks: boolean;
  todoToolWorks: boolean;
  systemPromptAccepted: boolean;
  llmResponse?: string;
}

/**
 * Level 6: Coordinator Test Result
 */
export interface CoordinatorTestResult extends BaseTestResult {
  coordinatorType: string;
  sendCommandWorks: boolean;
  interruptWorks: boolean;
  llmResponse?: string;
}

/**
 * Level 7: Specialist Test Result
 */
export interface SpecialistTestResult extends BaseTestResult {
  specialistType: string;
  toolCount: number;
  toolNodeWorks: boolean;
  llmResponse?: string;
}

/**
 * Level 8: Full Hierarchy Test Result
 */
export interface HierarchyTestResult extends BaseTestResult {
  supervisorWorks: boolean;
  coordinatorWorks: boolean;
  specialistWorks: boolean;
  messagePassingWorks: boolean;
  llmResponse?: string;
}

/**
 * Union type for all test results
 */
export type TestResult =
  | ToolTestResult
  | ToolkitTestResult
  | StateGraphTestResult
  | CheckpointerTestResult
  | SupervisorTestResult
  | CoordinatorTestResult
  | SpecialistTestResult
  | HierarchyTestResult;
