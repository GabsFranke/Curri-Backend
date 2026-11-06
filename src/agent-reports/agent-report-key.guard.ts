import { Injectable } from '@nestjs/common';
import { agentKeyGuard } from '../common/guards/agent-key.guard';

/**
 * Lets a request through only with `Authorization: Bearer
 * <AGENT_REPORT_API_KEY>`; see `agentKeyGuard`. This key can email the
 * owner and do nothing else.
 */
@Injectable()
export class AgentReportKeyGuard extends agentKeyGuard(
  'AGENT_REPORT_API_KEY',
) {}
