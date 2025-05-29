import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  Delete,
  Put,
  HttpCode,
  HttpStatus,
  ParseUUIDPipe,
  UseGuards, // Will need AuthGuard later
} from '@nestjs/common';
import { TemplatesService } from './templates.service';
import {
  CreateTemplateDto,
  UpdateTemplateDto,
  TemplateListResponseDto,
  DetailedTemplateDto,
} from './dto/template.dto';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiParam,
  ApiBody,
  ApiBearerAuth, // Import ApiBearerAuth
} from '@nestjs/swagger';
import { AuthGuard } from '@nestjs/passport'; // Import AuthGuard
// import { RolesGuard } from '../auth/roles.guard'; // Example: if role-based access is needed
// import { Roles } from '../auth/roles.decorator'; // Example
// import { UserRole } from '../users/user-role.enum'; // Example

@ApiTags('Templates')
@Controller('templates')
@UseGuards(AuthGuard('jwt')) // Protect all routes in this controller
@ApiBearerAuth() // Indicates that JWT is expected for Swagger
export class TemplatesController {
  constructor(private readonly templatesService: TemplatesService) {}

  @Post()
  @ApiOperation({ summary: 'Create a new CV template' })
  @ApiResponse({
    status: HttpStatus.CREATED,
    description: 'The template has been successfully created.',
    type: DetailedTemplateDto,
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Invalid input data.',
  })
  // @Roles(UserRole.ADMIN) // Example: Restrict to admin users
  async create(
    @Body() createTemplateDto: CreateTemplateDto,
  ): Promise<DetailedTemplateDto> {
    // Prisma returns the full object including all fields by default after creation
    const template =
      await this.templatesService.createTemplate(createTemplateDto);
    // Ensure the return type matches DetailedTemplateDto if necessary, or adjust service/DTO
    return template as DetailedTemplateDto; // Cast if service returns Prisma type directly
  }

  @Get()
  @ApiOperation({ summary: 'List all available CV templates' })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'A list of templates.',
    type: TemplateListResponseDto,
  })
  async findAll(): Promise<TemplateListResponseDto> {
    const items = await this.templatesService.getAllTemplates();
    return { items };
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a specific CV template by ID' })
  @ApiParam({
    name: 'id',
    description: 'UUID of the template to retrieve',
    type: String,
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'The requested template.',
    type: DetailedTemplateDto,
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'Template not found.',
  })
  async findOne(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<DetailedTemplateDto> {
    return this.templatesService.getTemplateById(id);
  }

  @Put(':id')
  @ApiOperation({ summary: 'Update an existing CV template' })
  @ApiParam({
    name: 'id',
    description: 'UUID of the template to update',
    type: String,
  })
  @ApiBody({ type: UpdateTemplateDto })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'The template has been successfully updated.',
    type: DetailedTemplateDto,
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'Template not found.',
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Invalid input data.',
  })
  // @Roles(UserRole.ADMIN) // Example: Restrict to admin users
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() updateTemplateDto: UpdateTemplateDto,
  ): Promise<DetailedTemplateDto> {
    const template = await this.templatesService.updateTemplate(
      id,
      updateTemplateDto,
    );
    return template as DetailedTemplateDto; // Cast if service returns Prisma type directly
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a CV template' })
  @ApiParam({
    name: 'id',
    description: 'UUID of the template to delete',
    type: String,
  })
  @ApiResponse({
    status: HttpStatus.NO_CONTENT,
    description: 'The template has been successfully deleted.',
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'Template not found.',
  })
  // @Roles(UserRole.ADMIN) // Example: Restrict to admin users
  async remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.templatesService.deleteTemplate(id);
  }
}
