import { Injectable } from '@nestjs/common';
import { Runnable } from '@langchain/core/runnables';
import { BaseCheckpointSaver } from '@langchain/langgraph';
import { LoggerService } from 'src/logger/logger.service';
import { SupervisorAgentService } from '../hierarchical/supervisor/supervisor-agent.service';
import { ApplicationCoordinatorService } from '../hierarchical/coordinators/application-coordinator/application-coordinator.service';
import { ProfilingCoordinatorService } from '../hierarchical/coordinators/profiling-coordinator/profiling-coordinator.service';
import { DesignCoordinatorService } from '../hierarchical/coordinators/design-coordinator/design-coordinator.service';
import { JobAnalystService } from '../hierarchical/specialists/application-domain/job-analyst/job-analyst.service';
import { ContentTailorService } from '../hierarchical/specialists/application-domain/content-tailor/content-tailor.service';
import { CvAssemblerService } from '../hierarchical/specialists/application-domain/cv-assembler/cv-assembler.service';
import { FactExtractorService } from '../hierarchical/specialists/profile-domain/fact-extractor/fact-extractor.service';
import { ProfileCuratorService } from '../hierarchical/specialists/profile-domain/profile-curator/profile-curator.service';
import { ProfileGathererService } from '../hierarchical/specialists/profile-domain/profile-gatherer/profile-gatherer.service';
import { ProfileTailorService } from '../hierarchical/specialists/profile-domain/profile-tailor/profile-tailor.service';
import { ProfileCoachService } from '../hierarchical/specialists/profile-domain/profile-coach/profile-coach.service';
import { DesignDirectorService } from '../hierarchical/specialists/design-domain/design-director/design-director.service';
import { TemplateEngineerService } from '../hierarchical/specialists/design-domain/template-engineer/template-engineer.service';

/**
 * Interface for agent services that can create graphs
 */
export interface AgentServiceInterface {
  createGraph(
    authUserId: string,
    sessionId: string,
    modelGroup?: 'quality' | 'fast',
    provider?: string,
    checkpointer?: BaseCheckpointSaver,
  ): Runnable | Promise<Runnable>;
}

/**
 * Agent metadata for frontend display
 */
export interface AgentMetadata {
  id: string;
  name: string;
  description: string;
  tier: 'supervisor' | 'coordinator' | 'specialist';
  domain?: 'application' | 'profile' | 'design';
  icon?: string;
}

/**
 * Agent Registry Service
 *
 * Central registry for all agents in the hierarchical system.
 * Enables direct invocation of any agent (supervisor, coordinator, or specialist)
 * for poweruser features.
 */
@Injectable()
export class AgentRegistryService {
  private readonly agents = new Map<string, AgentServiceInterface>();
  private readonly metadata = new Map<string, AgentMetadata>();

  constructor(
    private readonly supervisorService: SupervisorAgentService,
    private readonly applicationCoordinatorService: ApplicationCoordinatorService,
    private readonly profilingCoordinatorService: ProfilingCoordinatorService,
    private readonly designCoordinatorService: DesignCoordinatorService,
    private readonly jobAnalystService: JobAnalystService,
    private readonly contentTailorService: ContentTailorService,
    private readonly cvAssemblerService: CvAssemblerService,
    private readonly factExtractorService: FactExtractorService,
    private readonly profileCuratorService: ProfileCuratorService,
    private readonly profileInterviewerService: ProfileGathererService,
    private readonly profileTailorService: ProfileTailorService,
    private readonly profileCoachService: ProfileCoachService,
    private readonly designDirectorService: DesignDirectorService,
    private readonly templateEngineerService: TemplateEngineerService,
    private readonly logger: LoggerService,
  ) {
    this.registerAgents();
    this.logger.log(
      `Agent Registry initialized with ${this.agents.size} agents`,
    );
  }

  /**
   * Register all available agents with their metadata
   */
  private registerAgents(): void {
    // Supervisor
    this.register('supervisor', this.supervisorService, {
      id: 'supervisor',
      name: 'Supervisor',
      description:
        'Top-level orchestrator that analyzes intent and routes to coordinators',
      tier: 'supervisor',
      icon: '🤖',
    });

    // Coordinators
    this.register(
      'application_coordinator',
      this.applicationCoordinatorService,
      {
        id: 'application_coordinator',
        name: 'Application Coordinator',
        description: 'Orchestrates CV creation and job application workflows',
        tier: 'coordinator',
        domain: 'application',
        icon: '📝',
      },
    );

    this.register('profiling_coordinator', this.profilingCoordinatorService, {
      id: 'profiling_coordinator',
      name: 'Profiling Coordinator',
      description: 'Manages profile building and data import workflows',
      tier: 'coordinator',
      domain: 'profile',
      icon: '👤',
    });

    this.register('design_coordinator', this.designCoordinatorService, {
      id: 'design_coordinator',
      name: 'Design Coordinator',
      description: 'Handles template design and style customization',
      tier: 'coordinator',
      domain: 'design',
      icon: '🎨',
    });

    // Application Domain Specialists
    this.register('job_analyst', this.jobAnalystService, {
      id: 'job_analyst',
      name: 'Job Analyst',
      description: 'Analyzes job descriptions and extracts requirements',
      tier: 'specialist',
      domain: 'application',
      icon: '🔍',
    });

    this.register('content_tailor', this.contentTailorService, {
      id: 'content_tailor',
      name: 'Content Tailor',
      description: 'Tailors profile content to match job requirements',
      tier: 'specialist',
      domain: 'application',
      icon: '✂️',
    });

    this.register('cv_assembler', this.cvAssemblerService, {
      id: 'cv_assembler',
      name: 'CV Assembler',
      description: 'Assembles and generates CV documents',
      tier: 'specialist',
      domain: 'application',
      icon: '📄',
    });

    // Profile Domain Specialists
    this.register('fact_extractor', this.factExtractorService, {
      id: 'fact_extractor',
      name: 'Fact Extractor',
      description: 'Extracts structured facts from unstructured text',
      tier: 'specialist',
      domain: 'profile',
      icon: '📊',
    });

    this.register('profile_curator', this.profileCuratorService, {
      id: 'profile_curator',
      name: 'Profile Curator',
      description: 'Stores and manages profile data in database',
      tier: 'specialist',
      domain: 'profile',
      icon: '💾',
    });

    this.register('profile_gatherer', this.profileInterviewerService, {
      id: 'profile_gatherer',
      name: 'Profile Gatherer',
      description: 'Asks you questions to gather your career details',
      tier: 'specialist',
      domain: 'profile',
      icon: '💬',
    });

    this.register('profile_tailor', this.profileTailorService, {
      id: 'profile_tailor',
      name: 'Profile Tailor',
      description: 'Refines and optimizes profile content for impact',
      tier: 'specialist',
      domain: 'profile',
      icon: '✨',
    });

    this.register('profile_coach', this.profileCoachService, {
      id: 'profile_coach',
      name: 'Profile Coach',
      description: 'Provides guidance and feedback on profile development',
      tier: 'specialist',
      domain: 'profile',
      icon: '🎯',
    });

    // Design Domain Specialists
    this.register('design_director', this.designDirectorService, {
      id: 'design_director',
      name: 'Design Director',
      description: 'Oversees template design and layout decisions',
      tier: 'specialist',
      domain: 'design',
      icon: '🎨',
    });

    this.register('template_engineer', this.templateEngineerService, {
      id: 'template_engineer',
      name: 'Template Engineer',
      description: 'Implements and modifies CV template structures',
      tier: 'specialist',
      domain: 'design',
      icon: '📐',
    });
  }

  /**
   * Register an agent with its service and metadata
   */
  private register(
    id: string,
    service: AgentServiceInterface,
    metadata: AgentMetadata,
  ): void {
    this.agents.set(id, service);
    this.metadata.set(id, metadata);
  }

  /**
   * Get an agent service by ID
   */
  getAgent(agentId: string): AgentServiceInterface | undefined {
    return this.agents.get(agentId);
  }

  /**
   * Get an agent service by ID or throw if not found
   * @throws {Error} If agent ID is invalid
   */
  getAgentOrThrow(agentId: string): AgentServiceInterface {
    const agent = this.agents.get(agentId);
    if (!agent) {
      const availableAgents = this.getAllAgentIds().join(', ');
      throw new Error(
        `Invalid agent ID: "${agentId}". Available agents: ${availableAgents}`,
      );
    }
    return agent;
  }

  /**
   * Get agent metadata by ID
   */
  getMetadata(agentId: string): AgentMetadata | undefined {
    return this.metadata.get(agentId);
  }

  /**
   * Get all registered agent IDs
   */
  getAllAgentIds(): string[] {
    return Array.from(this.agents.keys());
  }

  /**
   * Get all agent metadata (for frontend)
   */
  getAllMetadata(): AgentMetadata[] {
    return Array.from(this.metadata.values());
  }

  /**
   * Check if an agent ID is valid
   */
  isValidAgent(agentId: string): boolean {
    return this.agents.has(agentId);
  }

  /**
   * Get agents by tier
   */
  getAgentsByTier(
    tier: 'supervisor' | 'coordinator' | 'specialist',
  ): AgentMetadata[] {
    return Array.from(this.metadata.values()).filter(
      (meta) => meta.tier === tier,
    );
  }

  /**
   * Get agents by domain
   */
  getAgentsByDomain(
    domain: 'application' | 'profile' | 'design',
  ): AgentMetadata[] {
    return Array.from(this.metadata.values()).filter(
      (meta) => meta.domain === domain,
    );
  }
}
