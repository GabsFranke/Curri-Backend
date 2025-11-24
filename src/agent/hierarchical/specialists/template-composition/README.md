# Template Composition Specialist (Tier 3)

The Template Composition Specialist creates and customizes CV templates using HTML, CSS, and style variables that render beautifully in PDF format.

## Responsibilities

1. **Template Creation**: Build semantic HTML structures for CV templates
2. **Style Management**: Apply CSS styling, themes, and style variables
3. **Image-Based Matching**: Analyze reference images to recreate similar designs
4. **Template Customization**: Modify existing templates to match user preferences

## Tools Available

The specialist reuses ALL existing template designer tools (13 tools):

### Template Management Tools
- `create_template` - Initialize a new template
- `get_template_by_id` - Retrieve template by ID
- `list_available_templates` - Browse existing templates
- `delete_template` - Remove a template

### Template Structure Tools
- `set_html_template` - Set the HTML structure
- `set_base_css` - Set the base CSS styling
- `set_style_variables` - Set CSS custom properties for theming

### Template Metadata Tools
- `set_template_styles` - Configure template metadata
- `get_template_styles` - Retrieve template metadata

### Style Management Tools
- `create_style` - Create a new style configuration
- `get_style_by_id` - Retrieve style by ID
- `list_styles` - List available styles
- `delete_style` - Remove a style

**Total: 13 tools**

## Design Principles

- Clean, professional layouts
- Proper typography hierarchy
- Consistent spacing and alignment
- Print-friendly designs (PDF generation)
- Responsive to content length
- ATS-friendly structure

## Workflow

1. **Understand Requirements**: Analyze what kind of template is needed
2. **Create Template**: Use `create_template` to initialize a new template
3. **Build Structure**: Use `set_html_template` to create the HTML structure
4. **Apply Styles**: Use `set_base_css` and `set_style_variables` for styling
5. **Set Metadata**: Use `set_template_styles` to configure template metadata
6. **Report**: Summarize what was created/updated

## Template Structure

### HTML Structure
Templates use semantic HTML5 elements with Handlebars syntax for dynamic content:
```html
<div class="cv-container">
  <header>
    <h1>{{personalInfo.fullName}}</h1>
    <p>{{personalInfo.email}}</p>
  </header>
  <section class="experience">
    {{#each experience}}
      <div class="experience-item">
        <h3>{{title}}</h3>
        <p>{{company}}</p>
      </div>
    {{/each}}
  </section>
</div>
```

### CSS Styling
Templates use CSS custom properties for theming:
```css
:root {
  --primary-color: #2c3e50;
  --secondary-color: #3498db;
  --font-family: 'Inter', sans-serif;
  --spacing-unit: 1rem;
}
```

### Style Variables
Templates support dynamic style variables:
```json
{
  "primaryColor": "#2c3e50",
  "secondaryColor": "#3498db",
  "fontFamily": "Inter",
  "fontSize": "11pt"
}
```

## System Prompt

The specialist's system prompt focuses on:
- Semantic HTML structure
- Clean, maintainable CSS
- CSS custom properties for theming
- Print-friendly design
- Handlebars syntax for dynamic content

## Model Selection

The specialist uses the **quality model** for:
- Accurate HTML/CSS generation
- Professional design decisions
- Proper template structure

## Usage

### As a Subgraph (from Coordinator)

```typescript
const templateGraph = templateCompositionSpecialistService.createGraph(
  authUserId,
  sessionId,
  'quality',
);

const result = await templateGraph.invoke({
  messages: [new HumanMessage('Create a modern CV template')],
  context: { authUserId, sessionId },
});
```

### Standalone Invocation

```typescript
const graph = templateCompositionSpecialistService.createGraph(
  authUserId,
  sessionId,
  'quality',
);

const result = await graph.invoke({
  messages: [
    new HumanMessage('Create a template with a two-column layout'),
  ],
});
```

## Performance Considerations

- **Token Usage**: ~1500-3000 tokens per template creation
- **Latency**: ~3-6 seconds for complete template
- **No Checkpointing**: Stateless specialist, no persistence needed

## Error Handling

The specialist handles errors gracefully:
- Tool invocation errors are caught and logged
- Error messages are returned to the coordinator
- Partial template creation is supported

## Testing Strategy

### Unit Tests
- Mock template services
- Test HTML/CSS generation
- Verify style variable application
- Test error handling

### Integration Tests
- Test with real template services
- Verify end-to-end template creation
- Test PDF rendering
- Validate template structure

## Dependencies

- TemplatesService
- TemplateValidationService
- LlmProxyModule
- LoggerModule

## Files

- `template-composition-specialist.service.ts` - Main service implementation
- `template-composition-specialist.module.ts` - NestJS module definition
- `README.md` - This file
- `index.ts` - Exports

## Related Documentation

- [Document Coordinator](../../coordinators/application-coordinator/README.md)
- [CV Content Specialist](../cv-content/README.md)
- [Hierarchical System Overview](../../README.md)
