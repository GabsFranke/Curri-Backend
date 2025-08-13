import { Injectable } from '@nestjs/common';
import { LlmProxyService } from '../../llm-proxy/llm-proxy.service';
import { LoggerService } from 'src/logger/logger.service';
import {
  ChatPromptTemplate,
  MessagesPlaceholder,
} from '@langchain/core/prompts';
import { AgentState } from '../dto/agent-state.dto';
import { z } from 'zod';
import { Runnable } from '@langchain/core/runnables';

const intentBasedRouterPrompt = `You are a high-level routing system. Your only function is to analyze the user's request and determine which specialized agent is best equipped to handle the underlying task. Do not rely on simple keywords; focus on the user's intent.

You have three specialized agents available:

1.  **cv-writer**: This agent's purpose is to help users with their CVs (resumes).
    -   **Analyze for Intent**: Does the user want to create, edit, update, or generate a document for job applications? Are they talking about their work experience, skills, or education in the context of a professional profile? If so, route to \`cv-writer\`.
    -   *Example Tasks*: "I need to make a new resume," "Help me update my experience section," "Can you generate a PDF of my CV?"

2.  **profile-builder**: This agent's purpose is to help users build and optimize their professional profile data.
    -   **Analyze for Intent**: Does the user want to add, update, or improve their profile information? Are they asking about their work experience, skills, education, or personal details in the context of building their professional profile? Are they asking for career advice or profile optimization suggestions?
    -   *Example Tasks*: "Help me add my work experience," "I want to update my skills," "Can you help me improve my profile?", "What's missing from my profile?", "Add my education background"

3.  **profile-importer**: This agent's purpose is to extract data from a file and add it to the user's profile.
    -   **Analyze for Intent**: Is the user asking to process a file they have just uploaded? Do they want to transfer information from a document into the system? This route is only possible if a file has been provided.
    -   *Example Tasks*: "Can you read this PDF?", "Import my info from this file," "Go ahead and process the document I sent."

**Decision Logic:**

-   Your primary goal is to correctly identify the user's task.
-   If the user's request does not clearly fall into one of the specialized categories (e.g., it's a general greeting or an unrelated question), you MUST classify it as \`no-match\`. This is the default, safe option.

You MUST respond with a JSON object that specifies the chosen route.`;

@Injectable()
export class AgentRouterService {
  private router: Runnable;

  constructor(
    private readonly llmProxyService: LlmProxyService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('agent/agent-router');
    this.router = this.createRouter();
  }

  private createRouter(): Runnable {
    const routeSchema = z.object({
      route: z
        .enum(['cv-writer', 'profile-builder', 'profile-importer', 'no-match'])
        .describe(
          'The route to take. "no-match" is the default for any non-specialized request.',
        ),
    });

    // Use a non-streaming model for the router for a single, quick response
    const llm = this.llmProxyService.getChatModel('fast', undefined, {
      temperature: 0,
      streaming: false,
    });

    const routerLlm = llm.withStructuredOutput(routeSchema, {
      name: 'route',
    });

    const prompt = ChatPromptTemplate.fromMessages([
      ['system', intentBasedRouterPrompt],
      new MessagesPlaceholder('messages'),
    ]);

    return prompt.pipe(routerLlm);
  }

  async getRoute(state: AgentState): Promise<string> {
    this.logger.debug(
      `Routing request with ${state.messages.length} messages in state.`,
    );
    const result = (await this.router.invoke({
      messages: state.messages,
    })) as { route: string };

    this.logger.log(`LLM router decided route: ${result.route}`);
    return result.route;
  }
}
