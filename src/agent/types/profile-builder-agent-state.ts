import { Annotation } from '@langchain/langgraph';
import { BaseMessage } from '@langchain/core/messages';

/**
 * State interface for the Profile Builder Agent
 * Manages conversation state and context for profile optimization workflows
 */
export interface ProfileBuilderAgentState {
  /**
   * Array of messages in the conversation
   */
  messages: BaseMessage[];

  /**
   * Optional context for the profile building session
   * Can include user preferences, career goals, target roles, etc.
   */
  context?: Record<string, unknown>;

  /**
   * Optional metadata about the current profile building session
   */
  sessionMetadata?: {
    /**
     * Current focus area (e.g., 'experience', 'skills', 'about-me')
     */
    focusArea?: string;

    /**
     * Profile completeness score (0-100)
     */
    completenessScore?: number;

    /**
     * List of identified gaps or improvement areas
     */
    identifiedGaps?: string[];

    /**
     * User's stated career goals or target roles
     */
    careerGoals?: string[];

    /**
     * Timestamp of session start
     */
    sessionStarted?: string;
  };
}

/**
 * LangGraph state annotation for the Profile Builder Agent
 * Defines how state is managed and updated during agent execution
 */
export const ProfileBuilderAgentStateAnnotation = Annotation.Root({
  /**
   * Messages are appended to maintain conversation history
   */
  messages: Annotation<BaseMessage[]>({
    reducer: (x, y) => x.concat(y),
    default: () => [],
  }),

  /**
   * Context is merged to preserve and update session information
   */
  context: Annotation<Record<string, unknown>>({
    reducer: (x, y) => ({ ...x, ...y }),
    default: () => ({}),
  }),

  /**
   * Session metadata is merged to track profile building progress
   */
  sessionMetadata: Annotation<{
    focusArea?: string;
    completenessScore?: number;
    identifiedGaps?: string[];
    careerGoals?: string[];
    sessionStarted?: string;
  }>({
    reducer: (x, y) => ({ ...x, ...y }),
    default: () => ({}),
  }),
});
