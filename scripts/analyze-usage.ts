#!/usr/bin/env ts-node
import 'dotenv/config';
/**
 * Usage Analysis Script v2
 * 
 * Analyzes costs and usage using TRANSACTIONS table (source of truth).
 * All costs in transactions already include the markup that was applied when charged.
 * 
 * Usage: npm run analyze:usage -- [options]
 * 
 * Options:
 *   --days <number>       Days to analyze (default: 30)
 *   --user <auth0_id>     Filter by specific user
 *   --markup <number>     Original markup % used when charging (default: from .env)
 *   --show-markup <number> Show what costs would be with different markup
 *   --format <json|table> Output format (default: table)
 */

import { PrismaClient } from '@prisma/client';
import { prismaAdapter } from '../src/database/prisma-adapter';

const prisma = new PrismaClient({ adapter: prismaAdapter() });

interface AgentStats {
  agentName: string;
  operations: number;
  totalCostCents: number;
  baseCostCents: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  avgCostPerOp: number;
  avgTokensPerOp: number;
  costPerMillionTokens: number;
}

interface ModelStats {
  model: string;
  totalCostCents: number;
  baseCostCents: number;
  markupCents: number;
  totalTokens: number;
  promptTokens: number;
  completionTokens: number;
  operations: number;
  avgTokensPerOp: number;
  costPerMillionTokens: number;
  agents: AgentStats[];
}

interface WorkflowStats {
  workflowName: string;
  agentSequence: string[];
  occurrences: number;
  totalCostCents: number;
  baseCostCents: number;
  avgCostPerWorkflow: number;
  avgBaseCostPerWorkflow: number;
  byModel: Map<string, {
    occurrences: number;
    totalCostCents: number;
    baseCostCents: number;
    avgCostPerWorkflow: number;
    avgBaseCostPerWorkflow: number;
  }>;
}

interface Summary {
  totalCostCents: number;
  totalBaseCostCents: number;
  totalMarkupCents: number;
  totalSessions: number;
  avgCostPerSession: number;
  totalTokens: number;
  totalOperations: number;
  avgTokensPerOp: number;
  originalMarkupPercent: number;
  showMarkupPercent?: number;
  models: ModelStats[];
  workflows: WorkflowStats[];
  topAgents: {
    byOperations: AgentStats[];
    byCost: AgentStats[];
    byEfficiency: AgentStats[];
  };
}

async function analyzeUsage(
  days: number = 30,
  userId?: string,
  originalMarkup?: number,
  showMarkup?: number
): Promise<Summary> {
  const startDate = new Date();
  startDate.setDate(startDate.getDate() - days);

  // Get the markup that was actually used when charging
  const appliedMarkup = originalMarkup ?? parseInt(process.env.BILLING_MARKUP_PERCENTAGE || '50', 10);

  console.log(`\n📊 Usage Analysis - Last ${days} days (since ${startDate.toISOString().split('T')[0]})`);
  console.log(`💰 Markup used when charged: ${appliedMarkup}%`);
  if (showMarkup !== undefined && showMarkup !== appliedMarkup) {
    console.log(`📈 Showing costs with ${showMarkup}% markup for comparison`);
  }
  console.log('');

  if (userId) {
    console.log(`🔍 Filtering by user: ${userId}\n`);
  }

  // Get all transactions with their session_id
  let txQuery = `
    SELECT 
      t.amount_cents,
      t.metadata,
      t.session_id,
      t.created_at
    FROM identity_billing.transactions t
    WHERE t.created_at >= $1
      AND t.type = 'DEDUCTION'
      AND t.session_id IS NOT NULL
  `;

  const params: any[] = [startDate];

  if (userId) {
    txQuery += ` AND t.auth0_user_id = $2`;
    params.push(userId);
  }

  const transactions = await prisma.$queryRawUnsafe<
    Array<{
      amount_cents: number;
      metadata: any;
      session_id: string;
      created_at: Date;
    }>
  >(txQuery, ...params);

  // Get agent names from chat_history for these sessions
  const sessionIds = [...new Set(transactions.map(t => t.session_id))];
  
  // Map transaction timestamp to agent name via chat_history
  const agentMap = new Map<string, string>(); // key: session_id + timestamp, value: agent_name
  
  if (sessionIds.length > 0) {
    // Build IN clause for session IDs
    const sessionIdPlaceholders = sessionIds.map((_, i) => `$${i + 2}`).join(', ');
    const chatQuery = `
      SELECT 
        session_id,
        metadata->>'agentName' as agent_name,
        timestamp
      FROM user_content.chat_history
      WHERE session_id IN (${sessionIdPlaceholders})
        AND metadata->>'agentName' IS NOT NULL
        AND role = 'AGENT'
      ORDER BY session_id, timestamp
    `;
    
    const chatResults = await prisma.$queryRawUnsafe<
      Array<{
        session_id: string;
        agent_name: string;
        timestamp: Date;
      }>
    >(chatQuery, startDate, ...sessionIds);
    
    // Build a map of session -> list of agents with timestamps
    const sessionAgents = new Map<string, Array<{agent: string, time: Date}>>();
    for (const row of chatResults) {
      if (!sessionAgents.has(row.session_id)) {
        sessionAgents.set(row.session_id, []);
      }
      sessionAgents.get(row.session_id)!.push({
        agent: row.agent_name,
        time: row.timestamp,
      });
    }
    
    // Match each transaction to the closest agent by timestamp
    for (const tx of transactions) {
      const agents = sessionAgents.get(tx.session_id);
      if (agents && agents.length > 0) {
        // Find the agent whose timestamp is closest to (but before or equal) the transaction
        let closestAgent = agents[0].agent;
        let minDiff = Math.abs(tx.created_at.getTime() - agents[0].time.getTime());
        
        for (const {agent, time} of agents) {
          const diff = Math.abs(tx.created_at.getTime() - time.getTime());
          if (diff < minDiff) {
            minDiff = diff;
            closestAgent = agent;
          }
        }
        
        const key = `${tx.session_id}-${tx.created_at.getTime()}`;
        agentMap.set(key, closestAgent);
      }
    }
  }

  // Group by model and agent with token tracking
  const modelMap = new Map<string, {
    totalCost: number;
    totalTokens: number;
    promptTokens: number;
    completionTokens: number;
    operations: number;
    agents: Map<string, {
      cost: number;
      operations: number;
      promptTokens: number;
      completionTokens: number;
    }>;
  }>();

  for (const tx of transactions) {
    const cost = Math.abs(Number(tx.amount_cents));
    const modelName = tx.metadata?.modelName || 'unknown';
    const key = `${tx.session_id}-${tx.created_at.getTime()}`;
    const agentName = agentMap.get(key) || 'unknown';
    const promptTokens = Number(tx.metadata?.promptTokens || 0);
    const completionTokens = Number(tx.metadata?.completionTokens || 0);

    if (!modelMap.has(modelName)) {
      modelMap.set(modelName, {
        totalCost: 0,
        totalTokens: 0,
        promptTokens: 0,
        completionTokens: 0,
        operations: 0,
        agents: new Map(),
      });
    }

    const model = modelMap.get(modelName)!;
    model.totalCost += cost;
    model.totalTokens += promptTokens + completionTokens;
    model.promptTokens += promptTokens;
    model.completionTokens += completionTokens;
    model.operations++;

    if (!model.agents.has(agentName)) {
      model.agents.set(agentName, {
        cost: 0,
        operations: 0,
        promptTokens: 0,
        completionTokens: 0,
      });
    }

    const agent = model.agents.get(agentName)!;
    agent.cost += cost;
    agent.operations++;
    agent.promptTokens += promptTokens;
    agent.completionTokens += completionTokens;
  }

  // Build model stats
  const models: ModelStats[] = [];
  const allAgents = new Map<string, AgentStats>();
  
  for (const [modelName, data] of modelMap.entries()) {
    const totalCostCents = data.totalCost;
    const baseCostCents = totalCostCents / (1 + appliedMarkup / 100);
    const markupCents = totalCostCents - baseCostCents;
    const avgTokensPerOp = data.operations > 0 ? data.totalTokens / data.operations : 0;
    const costPerMillionTokens = data.totalTokens > 0 ? (totalCostCents / data.totalTokens) * 1000000 : 0;

    const agents: AgentStats[] = [];
    for (const [agentName, agentData] of data.agents.entries()) {
      const agentBaseCost = agentData.cost / (1 + appliedMarkup / 100);
      const agentTotalTokens = agentData.promptTokens + agentData.completionTokens;
      const agentAvgTokensPerOp = agentData.operations > 0 ? agentTotalTokens / agentData.operations : 0;
      const agentCostPerMillionTokens = agentTotalTokens > 0 ? (agentData.cost / agentTotalTokens) * 1000000 : 0;

      const agentStats: AgentStats = {
        agentName,
        operations: agentData.operations,
        totalCostCents: agentData.cost,
        baseCostCents: agentBaseCost,
        promptTokens: agentData.promptTokens,
        completionTokens: agentData.completionTokens,
        totalTokens: agentTotalTokens,
        avgCostPerOp: agentData.operations > 0 ? agentData.cost / agentData.operations : 0,
        avgTokensPerOp: agentAvgTokensPerOp,
        costPerMillionTokens: agentCostPerMillionTokens,
      };

      agents.push(agentStats);

      // Track globally for top agents
      if (!allAgents.has(agentName)) {
        allAgents.set(agentName, agentStats);
      } else {
        const existing = allAgents.get(agentName)!;
        existing.operations += agentStats.operations;
        existing.totalCostCents += agentStats.totalCostCents;
        existing.baseCostCents += agentStats.baseCostCents;
        existing.promptTokens += agentStats.promptTokens;
        existing.completionTokens += agentStats.completionTokens;
        existing.totalTokens += agentStats.totalTokens;
        existing.avgCostPerOp = existing.totalCostCents / existing.operations;
        existing.avgTokensPerOp = existing.totalTokens / existing.operations;
        existing.costPerMillionTokens = existing.totalTokens > 0 ? (existing.totalCostCents / existing.totalTokens) * 1000000 : 0;
      }
    }

    // Sort agents by cost
    agents.sort((a, b) => b.totalCostCents - a.totalCostCents);

    models.push({
      model: modelName,
      totalCostCents,
      baseCostCents,
      markupCents,
      totalTokens: data.totalTokens,
      promptTokens: data.promptTokens,
      completionTokens: data.completionTokens,
      operations: data.operations,
      avgTokensPerOp,
      costPerMillionTokens,
      agents,
    });
  }

  // Sort models by cost
  models.sort((a, b) => b.totalCostCents - a.totalCostCents);

  // Get unique session count
  const uniqueSessions = new Set(transactions.map(t => t.session_id)).size;

  // Calculate top agents
  const allAgentsList = Array.from(allAgents.values());
  const topByOperations = [...allAgentsList].sort((a, b) => b.operations - a.operations).slice(0, 5);
  const topByCost = [...allAgentsList].sort((a, b) => b.totalCostCents - a.totalCostCents).slice(0, 5);
  const topByEfficiency = [...allAgentsList]
    .filter(a => a.totalTokens > 0)
    .sort((a, b) => a.costPerMillionTokens - b.costPerMillionTokens)
    .slice(0, 5);

  const totalTokens = models.reduce((sum, m) => sum + m.totalTokens, 0);
  const totalOperations = models.reduce((sum, m) => sum + m.operations, 0);
  const totalCostCents = models.reduce((sum, m) => sum + m.totalCostCents, 0);
  const totalBaseCostCents = models.reduce((sum, m) => sum + m.baseCostCents, 0);

  const summary: Summary = {
    totalCostCents,
    totalBaseCostCents,
    totalMarkupCents: totalCostCents - totalBaseCostCents,
    totalSessions: uniqueSessions,
    avgCostPerSession: uniqueSessions > 0 ? totalCostCents / uniqueSessions : 0,
    totalTokens,
    totalOperations,
    avgTokensPerOp: totalOperations > 0 ? totalTokens / totalOperations : 0,
    originalMarkupPercent: appliedMarkup,
    showMarkupPercent: showMarkup,
    models,
    workflows: [],
    topAgents: {
      byOperations: topByOperations,
      byCost: topByCost,
      byEfficiency: topByEfficiency,
    },
  };

  return summary;
}

async function analyzeWorkflows(
  days: number = 30,
  userId?: string,
  originalMarkup?: number
): Promise<WorkflowStats[]> {
  const startDate = new Date();
  startDate.setDate(startDate.getDate() - days);

  const appliedMarkup = originalMarkup ?? parseInt(process.env.BILLING_MARKUP_PERCENTAGE || '50', 10);

  // Get session data from chat_history (for agent sequences and models)
  let chatQuery = `
    SELECT 
      session_id,
      metadata->>'agentName' as agent_name,
      metadata->>'modelName' as model_name,
      timestamp
    FROM user_content.chat_history
    WHERE timestamp >= $1
      AND metadata->>'agentName' IS NOT NULL
      AND role = 'AGENT'
  `;

  const params: any[] = [startDate];

  if (userId) {
    chatQuery += ` AND auth0_user_id = $2`;
    params.push(userId);
  }

  chatQuery += ` ORDER BY session_id, timestamp`;

  const chatResults = await prisma.$queryRawUnsafe<
    Array<{
      session_id: string;
      agent_name: string;
      model_name: string | null;
      timestamp: Date;
    }>
  >(chatQuery, ...params);

  // Get transaction totals per session
  let txQuery = `
    SELECT 
      session_id,
      SUM(ABS(amount_cents)) as total_cost_cents
    FROM identity_billing.transactions
    WHERE created_at >= $1
      AND session_id IS NOT NULL
      AND type = 'DEDUCTION'
  `;

  const txParams: any[] = [startDate];

  if (userId) {
    txQuery += ` AND auth0_user_id = $2`;
    txParams.push(userId);
  }

  txQuery += ` GROUP BY session_id`;

  const txResults = await prisma.$queryRawUnsafe<
    Array<{
      session_id: string;
      total_cost_cents: number;
    }>
  >(txQuery, ...txParams);

  // Build session map with costs
  const sessionCosts = new Map<string, number>();
  for (const tx of txResults) {
    sessionCosts.set(tx.session_id, Number(tx.total_cost_cents));
  }

  // Group chat data by session
  const sessionData = new Map<string, { 
    agents: string[]; 
    models: string[]; 
    totalCost: number;
  }>();

  for (const row of chatResults) {
    if (!sessionData.has(row.session_id)) {
      sessionData.set(row.session_id, {
        agents: [],
        models: [],
        totalCost: sessionCosts.get(row.session_id) || 0,
      });
    }
    
    const session = sessionData.get(row.session_id)!;
    
    // Track agents and models (preserve order, no duplicates)
    if (!session.agents.includes(row.agent_name)) {
      session.agents.push(row.agent_name);
    }
    if (row.model_name && !session.models.includes(row.model_name)) {
      session.models.push(row.model_name);
    }
  }

  // Convert to workflow stats (one entry per unique agent sequence)
  const workflowMap = new Map<string, WorkflowStats>();
  
  for (const [, data] of sessionData.entries()) {
    const agentSequence = data.agents.join(' → ');
    const primaryModel = data.models.length > 0 ? data.models[0] : 'unknown';
    
    if (!workflowMap.has(agentSequence)) {
      workflowMap.set(agentSequence, {
        workflowName: agentSequence,
        agentSequence: data.agents,
        occurrences: 0,
        totalCostCents: 0,
        baseCostCents: 0,
        avgCostPerWorkflow: 0,
        avgBaseCostPerWorkflow: 0,
        byModel: new Map(),
      });
    }
    
    const workflow = workflowMap.get(agentSequence)!;
    workflow.occurrences++;
    workflow.totalCostCents += data.totalCost;
    workflow.baseCostCents = workflow.totalCostCents / (1 + appliedMarkup / 100);
    workflow.avgCostPerWorkflow = workflow.totalCostCents / workflow.occurrences;
    workflow.avgBaseCostPerWorkflow = workflow.baseCostCents / workflow.occurrences;
    
    // Track by model
    if (!workflow.byModel.has(primaryModel)) {
      workflow.byModel.set(primaryModel, {
        occurrences: 0,
        totalCostCents: 0,
        baseCostCents: 0,
        avgCostPerWorkflow: 0,
        avgBaseCostPerWorkflow: 0,
      });
    }
    
    const modelStats = workflow.byModel.get(primaryModel)!;
    modelStats.occurrences++;
    modelStats.totalCostCents += data.totalCost;
    modelStats.baseCostCents = modelStats.totalCostCents / (1 + appliedMarkup / 100);
    modelStats.avgCostPerWorkflow = modelStats.totalCostCents / modelStats.occurrences;
    modelStats.avgBaseCostPerWorkflow = modelStats.baseCostCents / modelStats.occurrences;
  }

  // Convert to array and sort by occurrences
  return Array.from(workflowMap.values()).sort((a, b) => b.occurrences - a.occurrences);
}

async function analyzeUsageWithWorkflows(
  days: number = 30,
  userId?: string,
  originalMarkup?: number,
  showMarkup?: number
): Promise<Summary> {
  const summary = await analyzeUsage(days, userId, originalMarkup, showMarkup);
  const workflows = await analyzeWorkflows(days, userId, originalMarkup);
  summary.workflows = workflows;
  return summary;
}

function printSummary(summary: Summary) {
  const showMarkup = summary.showMarkupPercent ?? summary.originalMarkupPercent;

  console.log('═══════════════════════════════════════════════════════════════');
  console.log('                      COST SUMMARY');
  console.log('═══════════════════════════════════════════════════════════════');
  console.log(`Total Charged (${summary.originalMarkupPercent}% markup): $${(summary.totalCostCents / 100).toFixed(4)}`);
  console.log(`Base Cost (no markup):        $${(summary.totalBaseCostCents / 100).toFixed(4)}`);
  console.log(`Markup Amount:                $${(summary.totalMarkupCents / 100).toFixed(4)}`);
  console.log('');
  console.log(`Total Sessions:               ${summary.totalSessions}`);
  console.log(`Avg Cost/Session:             $${(summary.avgCostPerSession / 100).toFixed(4)}`);
  console.log('');
  console.log(`Total LLM Calls:              ${summary.totalOperations.toLocaleString()}`);
  console.log(`Total Tokens:                 ${summary.totalTokens.toLocaleString()}`);
  console.log(`Avg Tokens/Call:              ${Math.round(summary.avgTokensPerOp).toLocaleString()}`);
  console.log(`Avg Cost/Call:                $${(summary.totalCostCents / summary.totalOperations / 100).toFixed(4)}`);
  
  if (showMarkup !== summary.originalMarkupPercent) {
    const newTotal = summary.totalBaseCostCents * (1 + showMarkup / 100);
    const newMarkup = newTotal - summary.totalBaseCostCents;
    const newAvgPerSession = newTotal / summary.totalSessions;
    console.log('');
    console.log(`With ${showMarkup}% markup instead:`);
    console.log(`  Total:                      $${(newTotal / 100).toFixed(4)}`);
    console.log(`  Markup:                     $${(newMarkup / 100).toFixed(4)}`);
    console.log(`  Avg/Session:                $${(newAvgPerSession / 100).toFixed(4)}`);
    console.log(`  Difference:                 $${((newTotal - summary.totalCostCents) / 100).toFixed(4)}`);
  }
  console.log('');

  console.log('═══════════════════════════════════════════════════════════════');
  console.log('                   TOP AGENTS');
  console.log('═══════════════════════════════════════════════════════════════');
  
  console.log('\n🔥 Most Expensive Agents:\n');
  summary.topAgents.byCost.forEach((agent, idx) => {
    console.log(`   ${idx + 1}. ${agent.agentName.padEnd(25)} $${(agent.totalCostCents / 100).toFixed(4)} total (${agent.operations} calls)`);
  });

  console.log('\n📊 Most Frequently Used:\n');
  summary.topAgents.byOperations.forEach((agent, idx) => {
    console.log(`   ${idx + 1}. ${agent.agentName.padEnd(25)} ${agent.operations} calls ($${(agent.totalCostCents / 100).toFixed(4)} total)`);
  });

  console.log('\n⚡ Most Efficient (lowest cost/token):\n');
  summary.topAgents.byEfficiency.forEach((agent, idx) => {
    console.log(`   ${idx + 1}. ${agent.agentName.padEnd(25)} $${(agent.costPerMillionTokens / 100).toFixed(2)}/1M tokens`);
  });

  console.log('\n📈 Average Per Agent Call:\n');
  summary.topAgents.byCost.forEach((agent, idx) => {
    const avgCost = agent.avgCostPerOp / 100;
    const avgTokens = Math.round(agent.avgTokensPerOp);
    console.log(`   ${idx + 1}. ${agent.agentName.padEnd(25)} $${avgCost.toFixed(4)}/call, ${avgTokens.toLocaleString()} tokens/call`);
  });
  console.log('');

  console.log('═══════════════════════════════════════════════════════════════');
  console.log('                   ANALYSIS BY MODEL');
  console.log('═══════════════════════════════════════════════════════════════');

  summary.models.forEach((model) => {
    console.log(`\n📦 ${model.model}`);
    console.log('─────────────────────────────────────────────────────────────');
    console.log(`  LLM Calls:            ${model.operations.toLocaleString()}`);
    console.log(`  Tokens:               ${model.totalTokens.toLocaleString()} (${model.promptTokens.toLocaleString()} prompt + ${model.completionTokens.toLocaleString()} completion)`);
    console.log(`  Avg Tokens/Call:      ${Math.round(model.avgTokensPerOp).toLocaleString()}`);
    console.log(`  Cost/1M Tokens:       $${(model.costPerMillionTokens / 100).toFixed(2)}`);
    console.log('');
    console.log(`  💰 Costs:`);
    console.log(`     Total (${summary.originalMarkupPercent}% markup):  $${(model.totalCostCents / 100).toFixed(4)}`);
    console.log(`     Base (no markup):    $${(model.baseCostCents / 100).toFixed(4)}`);
    console.log(`     Avg/Call:            $${(model.totalCostCents / model.operations / 100).toFixed(4)}`);
    
    if (showMarkup !== summary.originalMarkupPercent) {
      const newTotal = model.baseCostCents * (1 + showMarkup / 100);
      const newAvgCall = newTotal / model.operations;
      console.log(`     With ${showMarkup}% markup:    $${(newTotal / 100).toFixed(4)} total, $${(newAvgCall / 100).toFixed(4)}/call`);
    }
    console.log('');
    
    if (showMarkup !== summary.originalMarkupPercent) {
      const newTotal = model.baseCostCents * (1 + showMarkup / 100);
      console.log(`     With ${showMarkup}% markup:   $${(newTotal / 100).toFixed(4)}`);
    }
    console.log('');

    // Show breakdown by agent if data exists
    if (model.agents.length > 0) {
      console.log(`  🤖 Breakdown by Agent:`);
      console.log('');
      
      model.agents.forEach((agent, idx) => {
        const percentage = (agent.baseCostCents / model.baseCostCents) * 100;
        const baseAvgCall = agent.avgCostPerOp / (1 + summary.originalMarkupPercent / 100);
        
        console.log(`     ${idx + 1}. ${agent.agentName}`);
        console.log(`        Calls:        ${agent.operations}`);
        console.log(`        Tokens/Call:  ${Math.round(agent.avgTokensPerOp).toLocaleString()} avg`);
        console.log(`        Cost/1M tok:  $${(agent.costPerMillionTokens / 100).toFixed(2)}`);
        console.log(`        Avg/Call:     $${(agent.avgCostPerOp / 100).toFixed(4)} (base: $${(baseAvgCall / 100).toFixed(4)})`);
        console.log(`        Total:        $${(agent.totalCostCents / 100).toFixed(4)} (${percentage.toFixed(1)}% of model)`);
        
        if (showMarkup !== summary.originalMarkupPercent) {
          const newTotal = agent.baseCostCents * (1 + showMarkup / 100);
          const newAvgPerCall = baseAvgCall * (1 + showMarkup / 100);
          console.log(`        With ${showMarkup}%:     $${(newTotal / 100).toFixed(4)} total, $${(newAvgPerCall / 100).toFixed(4)}/call`);
        }
        console.log('');
      });
    }

    console.log(`  ℹ️  Note: Costs "with markup" are what was charged to users.`);
  });

  // Print workflow analysis if available (only workflows with 2+ agents)
  const significantWorkflows = summary.workflows.filter(w => w.agentSequence.length >= 3);
  
  if (significantWorkflows.length > 0) {
    console.log('\n═══════════════════════════════════════════════════════════════');
    console.log('                   WORKFLOW ANALYSIS');
    console.log('═══════════════════════════════════════════════════════════════');
    console.log('\nMulti-agent workflows (2+ agents):\n');

    significantWorkflows.forEach((workflow, idx) => {
      console.log(`${idx + 1}. ${workflow.workflowName}`);
      console.log(`   Occurrences: ${workflow.occurrences}`);
      
      // Show breakdown by model
      if (workflow.byModel.size > 0) {
        console.log(`   Breakdown by model:`);
        const sortedModels = Array.from(workflow.byModel.entries()).sort((a, b) => b[1].occurrences - a[1].occurrences);
        sortedModels.forEach(([model, stats]) => {
          console.log(`     • ${model}:`);
          console.log(`       Occurrences: ${stats.occurrences}`);
          console.log(`       Avg/workflow: $${(stats.avgBaseCostPerWorkflow / 100).toFixed(4)} + markup = $${(stats.avgCostPerWorkflow / 100).toFixed(4)}`);
          console.log(`       Total: $${(stats.totalCostCents / 100).toFixed(4)} (base: $${(stats.baseCostCents / 100).toFixed(4)})`);
          
          if (showMarkup !== summary.originalMarkupPercent) {
            const newAvg = stats.avgBaseCostPerWorkflow * (1 + showMarkup / 100);
            const newTotal = stats.baseCostCents * (1 + showMarkup / 100);
            console.log(`       With ${showMarkup}%: $${(newAvg / 100).toFixed(4)}/workflow, $${(newTotal / 100).toFixed(4)} total`);
          }
        });
      }
      
      console.log('');
    });
  }

  console.log('\n');
}

async function main() {
  const args = process.argv.slice(2);

  let days = 30;
  let userId: string | undefined;
  let format = 'table';
  let originalMarkup: number | undefined;
  let showMarkup: number | undefined;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--days' && args[i + 1]) {
      days = parseInt(args[i + 1]);
      i++;
    } else if (args[i] === '--user' && args[i + 1]) {
      userId = args[i + 1];
      i++;
    } else if (args[i] === '--markup' && args[i + 1]) {
      originalMarkup = parseInt(args[i + 1]);
      i++;
    } else if (args[i] === '--show-markup' && args[i + 1]) {
      showMarkup = parseInt(args[i + 1]);
      i++;
    } else if (args[i] === '--format' && args[i + 1]) {
      format = args[i + 1];
      i++;
    }
  }

  try {
    const summary = await analyzeUsageWithWorkflows(days, userId, originalMarkup, showMarkup);

    if (format === 'json') {
      console.log(JSON.stringify(summary, null, 2));
    } else {
      printSummary(summary);
    }
  } catch (error) {
    console.error('Error analyzing usage:', error);
    process.exit(1);
  } finally {
    await prisma.$disconnect();
  }
}

main();
