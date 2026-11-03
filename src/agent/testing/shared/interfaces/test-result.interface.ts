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
 * Union type for all test results
 */
export type TestResult =
  | ToolTestResult
  | ToolkitTestResult
  | StateGraphTestResult
  | CheckpointerTestResult;
