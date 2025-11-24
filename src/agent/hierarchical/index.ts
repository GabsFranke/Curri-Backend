/**
 * Hierarchical Multi-Agent Architecture
 *
 * This module implements a 4-tier agent architecture:
 * - Tier 1: Supervisor (intent analysis and coordination)
 * - Tier 2: Coordinators (domain workflow orchestration)
 * - Tier 3: Specialists (focused task execution)
 * - Tier 4: Domain Tools (actual operations)
 *
 * Each tier is implemented as a LangGraph agent and wrapped as a tool
 * for the tier above, following the agent-as-tool pattern.
 */

// Types
export * from './types';

// Errors
export * from './errors';

// Utilities
export * from './utils';

// Specialists
export * from './specialists/cv-content';
export * from './specialists/template-composition';
export * from './specialists/cv-review';
export * from './specialists/profile-section';

// Coordinators
export { ApplicationCoordinatorService as DocumentCoordinatorService } from './coordinators/application-coordinator/application-coordinator.service';
export { DocumentCoordinatorModule } from './coordinators/application-coordinator/application-coordinator.module';
export { ProfilingCoordinatorService } from './coordinators/profiling-coordinator/profiling-coordinator.service';
export { ProfilingCoordinatorModule } from './coordinators/profiling-coordinator/profiling-coordinator.module';

// Supervisor
export * from './supervisor/supervisor-agent.service';
export * from './supervisor/supervisor-agent.module';
