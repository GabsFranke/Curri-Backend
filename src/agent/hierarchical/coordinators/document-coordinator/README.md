# Document Coordinator (Tier 2)

The Document Coordinator orchestrates all CV and template-related operations by:
- Delegating to specialist agents
- Managing document workflows
- Coordinating multi-step operations

## Implementation Status

🔜 To be implemented in Phase 3 (Weeks 6-7)

## Dependencies

- CVContentSpecialist (Tier 3)
- TemplateCompositionSpecialist (Tier 3)
- CVReviewSpecialist (Tier 3)
- LlmProxyModule
- LoggerModule

## Files

- `document-coordinator.service.ts` - Main service implementation
- `document-coordinator.module.ts` - NestJS module definition
- `__tests__/` - Unit and integration tests
