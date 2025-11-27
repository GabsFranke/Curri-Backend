/**
 * @file Defines shared routing instructions for specialist agents.
 *
 * These instructions are intended for specialists that operate non-interactively
 * by default but may require user input in exceptional cases.
 *
 * This guidance should NOT be used for specialists with complex, state-dependent
 * conversational logic, such as the ProfileInterviewerSpecialist.
 */
export const SPECIALISTS_ROUTE_TOOL = `### Routing Tool
- **route_to(__end__)**: Use this to complete your task and return control to the coordinator. This is your default final step.
- **route_to(wait_for_user)**: Use this only when you require specific information from the user to proceed. Always explain what you need before pausing.`;
