import { DynamicStructuredTool } from '@langchain/core/tools';
import { agentOutputSchema } from '../schemas/suggestions.schema';
import { zodToJsonSchema } from 'zod-to-json-schema';
import { Logger } from '@nestjs/common';

export class SubmitProfileSuggestionsTool extends DynamicStructuredTool {
  private readonly logger = new Logger('SubmitProfileSuggestionsTool');
  constructor() {
    const jsonSchema = zodToJsonSchema(agentOutputSchema, {
      $refStrategy: 'none',
    });

    super({
      name: 'submit_profile_suggestions',
      description:
        "Submits the structured list of new and updated profile items extracted from a user's resume. This tool should be called after analyzing the resume and comparing it against the user's existing profile.",
      schema: jsonSchema,
      func: async (data) => {
        // The "tool" just returns the validated data. The agent service will process it.
        return Promise.resolve(JSON.stringify(data));
      },
    });
    this.logger.log(jsonSchema);
  }
}
