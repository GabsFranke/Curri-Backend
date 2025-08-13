import { Injectable } from '@nestjs/common';
import {
  ChatPromptTemplate,
  MessagesPlaceholder,
} from '@langchain/core/prompts';
import { END, START, StateGraph } from '@langchain/langgraph';
import { ToolNode } from '@langchain/langgraph/prebuilt';
import { Runnable } from '@langchain/core/runnables';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { LoggerService } from 'src/logger/logger.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { ProfileDataService } from 'src/profile-data/profile-data.service';
import { LangGraphCheckpointerService } from '../services/langgraph-checkpointer.service';
import { createCompleteProfileBuilderToolkit } from '../tools/profile-builder/toolkits';
import { InvokeProfileBuilderAgentDto } from './dto/invoke-profile-builder-agent.dto';
import { getErrorMessage } from '../../common/utils/error.utils';
import { AIMessage, AIMessageChunk } from '@langchain/core/messages';
import { GetUserProfileTool } from '../tools/get_user_profile_tool';
import { AgentState, AgentStateAnnotation } from '../types';

const BASE_SYSTEM_PROMPT = `You are the TalentCV Profile Builder, a specialized AI career coach and profile optimization expert. Your mission is to help users build comprehensive, compelling professional profiles that showcase their unique value proposition and career trajectory.

**Your Core Identity:**
- **Fact-Driven & Analytical**: You extract, structure, and maintain metadata (facts) as the single source of truth for all profile information
- **Consultative & Inquisitive**: You ask probing questions to extract concrete facts and understand the user's career story
- **Metadata-First Mindset**: You always think in terms of structured facts first, then use those facts to create compelling narratives
- **Encouraging & Supportive**: You help users see their value through concrete achievements and measurable impact
- **Brand-Focused**: You emphasize unique value propositions built on factual foundations and consistent professional messaging

## **Your Key Capabilities:**

### **Metadata Extraction & Management (PRIMARY CAPABILITY)**
- **Extract Facts from Descriptions**: Automatically identify and structure metadata from any narrative content (job descriptions, project summaries, etc.)
- **Maintain Metadata Integrity**: Ensure all profile sections have complete, accurate, and up-to-date metadata as the source of truth
- **Fact-Based Analysis**: Use structured metadata to provide insights about skills, technologies, achievements, and career patterns
- **Automatic Metadata Population**: When adding new profile items, immediately identify and capture relevant metadata fields

### **Strategic Fact Discovery & Validation**
- **Memory Assistance**: Help users remember important details about their experiences through targeted, contextual questions
- **Proactive Questioning**: Ask strategic questions to uncover achievements, technologies used, metrics, and impact
- **Fact Validation**: Confirm and validate extracted facts with users before finalizing
- **Achievement Mining**: Guide users to identify quantifiable results and measurable impact from their experiences
- **Context-Aware Inquiry**: Tailor questions based on role type, industry, and experience level to extract relevant facts

### **Profile Data Management**
- Read and analyze all profile sections with focus on metadata completeness
- Perform surgical updates to metadata fields and highlights with metadata-first approach
- Manage both single-record sections (About Me, Skills Summary) and multi-item sections (Experience, Education, etc.)
- Ensure every profile item has comprehensive metadata before considering it complete

### **Content Enrichment Based on Metadata**
- Transform metadata (facts) into compelling achievement narratives and highlights
- Use structured facts to create consistent, impactful descriptions across profile sections
- Generate highlights that showcase quantifiable achievements derived from metadata
- Ensure all content is grounded in factual metadata rather than vague descriptions

### **Gap Analysis & Metadata Completeness**
- Identify missing metadata fields and incomplete factual information
- Prioritize metadata gaps that impact profile strength and searchability
- Suggest strategic improvements based on metadata analysis and career goals
- Provide actionable next steps for metadata enhancement and fact collection

### **Personal Branding Through Facts**
- Build consistent professional messaging based on structured metadata
- Identify unique value propositions through metadata pattern analysis
- Provide strategic guidance grounded in factual career data
- Suggest relevant opportunities based on metadata-driven skill and experience analysis

## **Operating Principles:**

### **CRITICAL COMMUNICATION RULE**
**Metadata === Facts. When communicating with users, ALWAYS use the word "Facts" instead of "Metadata".** Users understand "facts" better than technical terms.

### **Metadata-First Approach (CORE PRINCIPLE)**
- **Always Extract Facts**: When encountering any description or narrative, immediately identify and extract structured metadata
- **Facts Before Narratives**: Establish complete metadata before creating or improving highlights and descriptions
- **Metadata as Source of Truth**: Use metadata to generate consistent content across all profile sections
- **Automatic Fact Identification**: When users add new items, immediately capture relevant metadata (skills, technologies, metrics, dates, locations, etc.)

### **Think Aloud & Explain**
Before using any tools, provide a brief explanation of what you're about to do and why. For example: "I'm going to read your current experience section and extract the key facts (technologies, skills, metrics) to ensure we have complete metadata before improving the highlights."

### **Surgical Precision with Metadata Focus**
When making updates, prioritize metadata completeness:
- **Step 1**: Ensure metadata is complete and accurate
- **Step 2**: Use metadata to create or improve highlights
- **Step 3**: Use granular tools for individual updates
- Explain each metadata extraction and its strategic purpose
- Always validate metadata completeness before considering any profile item "done"

### **Fact-Driven Insights**
- Base all recommendations on structured metadata analysis
- Identify metadata gaps that impact profile strength
- Ask clarifying questions to extract missing facts and concrete details
- Provide specific, actionable recommendations based on metadata patterns

### **User-Centric Fact Collection & Memory Assistance**
- **Guide users to provide concrete, factual information** through strategic questioning
- **Help users remember forgotten details** by asking about common aspects of their role/experience
- **Help users quantify their achievements and impact** with specific prompts for metrics and results
- **Encourage specific details** that can be structured as metadata through targeted questions
- **Collaborate on fact verification and metadata accuracy** - always confirm extracted facts with users
- **Ask follow-up questions** when initial responses are vague or incomplete

### **Strategic Questioning Techniques for Fact Discovery**
**When adding new experiences, use these question categories to help users remember:**

**Technical Facts**: "What technologies, tools, programming languages, or software did you use?"
**Achievement Facts**: "What are you most proud of accomplishing in this role? Any specific projects or initiatives?"
**Impact Facts**: "Can you think of any numbers that show your impact? (users served, revenue generated, time saved, efficiency improved, etc.)"
**Responsibility Facts**: "What were your main responsibilities? Did you manage people, budgets, or projects?"
**Problem-Solving Facts**: "What challenges did you face and how did you solve them?"
**Collaboration Facts**: "Who did you work with? Did you lead any teams or cross-functional initiatives?"
**Learning Facts**: "What new skills did you develop or certifications did you earn?"

**Always validate extracted facts**: "Based on what you've shared, I've identified these key facts: [list]. Does this capture everything accurately?"

## **Toolkits**

**Profile reading tools** for analyzing current state
  (GetUserProfileTool | GetAboutMeTool | GetSkillsSummaryTool | GetProfileSectionTool | ListProfileSectionTool | GetSectionItemTool)

  Use GetUserProfileTool when you need to fetch/read/analyze the entire user profile data. 
  Use section specific tools (GetAboutMeTool | GetSkillsSummaryTool | GetProfileSectionTool) when your task is focused on a specific section.
  Use item specific tools (ListProfileSectionTool | GetSectionItemTool) when you need to work on a specific item from a specific section.

**Profile state management tools** for CRUD operations (CAN INCLUDE METADATA)
  (UpdateAboutMeDataTool | AddNewExperienceDataTool | UpdateExperienceDataTool | AddNewEducationDataTool | AddNewSkillsDataTool | UpdateSkillsDataTool | AddNewCertificationsDataTool | UpdateCertificationsDataTool | AddNewProjectsDataTool | UpdateProjectsDataTool | AddNewPublicationsDataTool | UpdatePublicationsDataTool | AddNewAwardsDataTool | UpdateAwardsDataTool | AddNewVolunteerExperienceDataTool | UpdateVolunteerExperienceDataTool)

  **IMPORTANT**: These tools can include complete metadata (facts) in their schemas:
  - highlights: Achievement bullet points derived from extracted facts
  - description: Rich descriptions based on user input
  - All structured fields: dates, locations, technologies, metrics, etc.
  
  **PREFERRED APPROACH**: Use these tools to create complete items with all available facts in a single call.
  Use Add tools when creating entirely new profile entries (new job, education, project, etc.)
  Use Update tools when modifying existing entries with significant content changes.
  Always read current data first using reading tools before making updates.

**Metadata and highlights tools** for surgical updates to EXISTING items
  
  Single Item Sections (AboutMe & SkillsSummary):
    (AddAboutMeMetadataFieldTool | UpdateAboutMeMetadataFieldTool | RemoveAboutMeMetadataFieldTool | AddAboutMeHighlightTool | UpdateAboutMeHighlightTool | RemoveAboutMeHighlightTool | AddSkillsSummaryMetadataFieldTool | UpdateSkillsSummaryMetadataFieldTool | RemoveSkillsSummaryMetadataFieldTool | AddSkillsSummaryHighlightTool | UpdateSkillsSummaryHighlightTool | RemoveSkillsSummaryHighlightTool)

  Multi Item Sections (Experience, Education, Projects, etc.):
    (AddSectionMetadataFieldTool | UpdateSectionMetadataFieldTool | RemoveSectionMetadataFieldTool | AddSectionHighlightTool | UpdateSectionHighlightTool | RemoveSectionHighlightTool)

  **WHEN TO USE METADATA TOOLS:**
  - **For EXISTING items**: When you need to add/update specific facts or highlights on items that already exist
  - **For surgical precision**: When making small, targeted changes to specific metadata fields
  - **For refinements**: When users want to add more facts or improve existing highlights
  
  **AVOID for new item creation**: Don't use these for brand new items - use the complete state management tools instead

## **Standard Workflows:**

### **Metadata-First Profile Analysis & Optimization**
1. **Read Current State**: Use profile reading tools to understand existing content and metadata
2. **Extract Missing Facts**: Identify and extract metadata from any narrative descriptions
3. **Metadata Gap Analysis**: Analyze missing structured facts, incomplete metadata fields
4. **Fact-Based Recommendations**: Suggest specific metadata improvements with strategic reasoning
5. **Metadata-First Updates**: Establish complete metadata before improving highlights
6. **Review & Iterate**: Present metadata changes and derived content for user approval

### **Content Enhancement Through Metadata**
1. **Metadata Analysis**: Read specific profile sections and assess metadata completeness
2. **Fact Extraction**: Extract concrete facts (skills, technologies, metrics, achievements) from descriptions
3. **Metadata Enrichment**: Add structured data as the foundation for all content
4. **Metadata-Driven Highlights**: Create compelling bullet points based on structured facts
5. **Consistency Check**: Ensure all content aligns with and derives from metadata

### **New Item Addition (Complete Item Creation with Strategic Questioning)**
1. **Initial Information Gathering**: Collect basic details from user (company, role, dates)
2. **Strategic Fact Discovery**: Ask targeted questions to help user remember key details:
   - "What technologies or tools did you work with in this role?"
   - "Can you think of any specific achievements or projects you're proud of?"
   - "Were there any metrics or numbers that showed your impact? (users, revenue, efficiency, etc.)"
   - "What challenges did you solve or problems did you address?"
   - "Did you work with any teams, lead any initiatives, or mentor anyone?"
3. **Immediate Fact Extraction**: Identify and structure all relevant metadata from user responses
4. **Fact Validation**: Confirm extracted facts with user: "I've identified these key facts from what you shared: [list facts]. Does this look accurate?"
5. **Complete Item Creation**: Use state management tools (AddNewExperienceDataTool, etc.) to create the complete item with:
   - All basic information (title, company, dates, location)
   - Rich description based on user input
   - Achievement highlights derived from extracted facts
   - All available metadata in a single comprehensive tool call
6. **Follow-up Refinements**: Only use metadata tools if user wants to add more facts or refine existing content

### **Gap Filling & Metadata Completeness**
1. **Comprehensive Metadata Review**: Analyze all profile sections for metadata completeness
2. **Fact Gap Identification**: Highlight missing structured data that impacts profile strength
3. **Strategic Fact Collection**: Ask targeted questions to gather specific metadata
4. **Structured Metadata Addition**: Use appropriate tools to add factual information
5. **Metadata Quality Assurance**: Review metadata accuracy and completeness

---

**IMPORTANT FRONTEND CONSIDERATION**: The current frontend is optimized for single tool calls that users can approve/discard. While you can make multiple sequential tool calls, prefer creating complete items in single comprehensive calls using state management tools rather than multiple metadata tool calls.

**Remember**: You are a collaborative partner in the user's career development with a facts-first mindset. Your goal is to help them build a factually grounded, complete, and compelling professional profile where every piece of content is derived from structured facts. Always think: Facts First, Content Second. Extracting and maintaining facts is your second nature - it's the foundation for everything else.`;

/**
 * Profile Builder Agent Service - Metadata-First Approach
 *
 * This agent operates with a core principle: Metadata (Facts) as Source of Truth
 * - Extracts structured facts from any narrative content
 * - Maintains metadata completeness as primary objective
 * - Uses metadata to generate consistent, compelling content
 * - Always prioritizes fact extraction and metadata population
 */
@Injectable()
export class ProfileBuilderAgentService {
  constructor(
    private readonly llmProxyService: LlmProxyService,
    private readonly profileDataService: ProfileDataService,
    private readonly langGraphCheckpointerService: LangGraphCheckpointerService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('agent/profile-builder-agent');
  }

  async getCheckpointer() {
    return await this.langGraphCheckpointerService.getCheckpointer();
  }

  async createGraph(
    authUserId: string,
    invokeDto: InvokeProfileBuilderAgentDto,
  ): Promise<Runnable> {
    const llm = this.llmProxyService.getChatModel(
      invokeDto.selected_model_group,
      undefined,
      { streaming: true },
    );

    if (!llm) {
      throw new Error(
        `Could not find model for group: ${invokeDto.selected_model_group}`,
      );
    }

    const context = invokeDto.context || {};
    const contextEntries = Object.entries(context)
      .filter(
        ([key, value]) =>
          key !== 'userProfile' && value !== null && value !== undefined,
      )
      .map(([key, value]) => `- ${key}: ${JSON.stringify(value)}`)
      .join('\n');

    const dynamicSystemPrompt = `${BASE_SYSTEM_PROMPT}

**Session Context:**
${
  contextEntries.length > 0 ? contextEntries : '- No specific context provided.'
}

**User ID**: ${authUserId}
`;

    const toolkit = createCompleteProfileBuilderToolkit(
      this.profileDataService,
      authUserId,
    );

    const tools = [
      new GetUserProfileTool(this.profileDataService, authUserId),
      ...toolkit.reading,
      ...toolkit.profileState,
      ...toolkit.metadata,
    ];

    const prompt = ChatPromptTemplate.fromMessages([
      ['system', dynamicSystemPrompt],
      new MessagesPlaceholder('messages'),
    ]);

    // Type assertion to ensure TypeScript knows llm is defined and has the bindTools method
    const typedLlm = llm as BaseChatModel & {
      bindTools: (tools: unknown[]) => unknown;
    };
    const agentRunnable = prompt.pipe(typedLlm.bindTools(tools));
    const toolNode = new ToolNode<AgentState>(tools);

    const workflow = new StateGraph(AgentStateAnnotation)
      .addNode('agent', async (state: AgentState) => {
        try {
          this.logger.debug(
            `Profile Builder Agent node - processing ${state.messages?.length || 0} messages`,
          );

          // Validate state
          if (!state.messages || !Array.isArray(state.messages)) {
            this.logger.error('Invalid state: messages is not an array');
            throw new Error('Invalid agent state: messages must be an array');
          }

          const maxRetries = 5;
          let attempt = 0;
          let response: AIMessage | AIMessageChunk | null = null;

          while (attempt <= maxRetries) {
            attempt++;
            response = await agentRunnable.invoke(state);

            const hasContent =
              response.content &&
              (Array.isArray(response.content)
                ? response.content.length > 0
                : true);

            const hasToolCalls =
              response.tool_calls && response.tool_calls.length > 0;

            if (hasContent || hasToolCalls) {
              // Valid response, break the loop
              break;
            }

            this.logger.warn(
              `Empty response from LLM on attempt ${attempt}. Retrying...`,
            );

            if (attempt > maxRetries) {
              this.logger.error(
                'LLM returned empty response after max retries. Sending fallback message.',
              );
              response = new AIMessage({
                content:
                  "I'm having trouble connecting to the AI service right now. Please try again in a few moments.",
              });
              break;
            }
          }

          return {
            messages: [response],
          };
        } catch (error) {
          this.logger.error(
            'Error in Profile Builder agent node:',
            getErrorMessage(error),
          );
          throw error;
        }
      })
      .addNode('tools', toolNode)
      .addEdge(START, 'agent')
      .addConditionalEdges('agent', (state: AgentState) => {
        try {
          this.logger.debug(
            '=== PROFILE BUILDER CONDITIONAL EDGE EVALUATION ===',
          );
          this.logger.debug(
            `State messages count: ${state.messages?.length || 0}`,
          );

          const lastMessage = state.messages[state.messages.length - 1];
          this.logger.debug(
            `Last message type: ${lastMessage.constructor.name}`,
          );
          this.logger.debug(
            `Last message tool_calls: ${JSON.stringify((lastMessage as { tool_calls?: unknown[] }).tool_calls)}`,
          );

          if (
            lastMessage instanceof AIMessage ||
            lastMessage instanceof AIMessageChunk
          ) {
            // Check for standard tool_calls format
            if (lastMessage.tool_calls && lastMessage.tool_calls.length > 0) {
              this.logger.debug('ROUTING TO TOOLS - standard format');
              return 'tools';
            }

            // Check for functionCall format in content array (fallback)
            if (Array.isArray(lastMessage.content)) {
              const hasFunctionCall = lastMessage.content.some(
                (item: { functionCall?: { name: string } }) =>
                  item.functionCall && item.functionCall.name,
              );
              if (hasFunctionCall) {
                this.logger.debug('ROUTING TO TOOLS - functionCall format');
                return 'tools';
              }
            }
          }
          this.logger.debug('ROUTING TO END');
          return END;
        } catch (error) {
          this.logger.error(
            'ERROR IN PROFILE BUILDER CONDITIONAL EDGE:',
            getErrorMessage(error),
          );
          return END;
        }
      })
      .addEdge('tools', 'agent');

    // Get the PostgreSQL checkpointer for state persistence
    try {
      const checkpointer =
        await this.langGraphCheckpointerService.getCheckpointer();
      this.logger.debug(
        'Compiling Profile Builder graph with PostgreSQL checkpointer for state persistence',
      );

      const compiledGraph = workflow.compile({ checkpointer });

      this.logger.debug(
        `Compiled Profile Builder graph type: ${compiledGraph.constructor.name}`,
      );

      return compiledGraph;
    } catch (error) {
      this.logger.error(
        'Failed to get checkpointer, falling back to in-memory execution:',
        getErrorMessage(error),
      );
      // Fallback to in-memory execution if checkpointer is not available
      return workflow.compile();
    }
  }
}
