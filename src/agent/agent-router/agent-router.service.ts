import { Injectable } from '@nestjs/common';
import { LlmProxyService } from '../../llm-proxy/llm-proxy.service';
import { LoggerService } from 'src/logger/logger.service';
import {
  ChatPromptTemplate,
  MessagesPlaceholder,
} from '@langchain/core/prompts';
import { z } from 'zod';
import { Runnable } from '@langchain/core/runnables';
import { BaseMessage } from '@langchain/core/messages';

const intentBasedRouterPrompt = `You are a high-level routing system. Your only function is to analyze the user's request and determine which specialized agent is best equipped to handle the underlying task. Do not rely on simple keywords; focus on the user's intent.

You have five specialized agents available:

1.  **supervisor**: This is the NEW default agent that handles most user requests through a hierarchical multi-agent system.
    -   **Analyze for Intent**: This agent can handle complex, multi-step workflows involving CVs, profiles, and templates. It intelligently delegates to specialized coordinators and specialists.
    -   **Use this for**: Most CV creation, profile management, and general assistance requests.
    -   *Example Tasks*: "Create a CV for this job," "Help me build my profile," "I want to optimize my CV," "Create a professional CV"
    -   **This should be the DEFAULT choice for most requests.**

2.  **cv-writer** (LEGACY): This agent's purpose is to help users with their CVs (resumes).
    -   **Use ONLY for**: Explicit testing or backward compatibility during migration.
    -   *Example Tasks*: "I need to make a new resume," "Help me update my experience section," "Can you generate a PDF of my CV?"

3.  **profile-builder** (LEGACY): This agent's purpose is to help users build and optimize their professional profile data.
    -   **Use ONLY for**: Explicit testing or backward compatibility during migration.
    -   *Example Tasks*: "Help me add my work experience," "I want to update my skills," "Can you help me improve my profile?"

4.  **profile-importer** (LEGACY): This agent's purpose is to extract data from a file and add it to the user's profile.
    -   **Use ONLY for**: Explicit testing or backward compatibility during migration.
    -   *Example Tasks*: "Can you read this PDF?", "Import my info from this file," "Go ahead and process the document I sent."

5.  **template-designer** (LEGACY): This agent's purpose is to create new CV templates.
    -   **Use ONLY for**: Explicit testing or backward compatibility during migration.
    -   *Example Tasks*: "I want to create a new template," "Design a new CV layout," "Create a template with a modern look"

**Decision Logic:**

-   **DEFAULT**: Route to \`supervisor\` for all CV, profile, and template-related requests.
-   **LEGACY AGENTS**: Only use cv-writer, profile-builder, profile-importer, or template-designer if explicitly testing legacy functionality.
-   If the user's request does not clearly fall into any category (e.g., it's a general greeting or an unrelated question), you MUST classify it as \`no-match\`.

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
        .enum([
          'supervisor',
          'cv-writer',
          'profile-builder',
          'profile-importer',
          'template-designer',
          'no-match',
        ])
        .describe(
          'The route to take. "supervisor" is the default for CV/profile/template requests. Legacy agents (cv-writer, profile-builder, profile-importer, template-designer) are for backward compatibility only. "no-match" is for unrelated requests.',
        ),
    });

    // Use a non-streaming model for the router for a single, quick response
    // Use the first available provider for routing.
    const availableProviders = this.llmProxyService.getAvailableProviders();
    const routerProvider =
      availableProviders.length > 0 ? availableProviders[0] : undefined;

    const llm = this.llmProxyService.getChatModel('fast', routerProvider, {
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

  async getRoute(messages: BaseMessage[]): Promise<string> {
    this.logger.debug(`Routing request with ${messages.length} messages.`);
    const result = (await this.router.invoke({
      messages: messages,
    })) as { route: string };

    this.logger.log(`LLM router decided route: ${result.route}`);
    return result.route;
  }
}
