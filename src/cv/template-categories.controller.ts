import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  ParseUUIDPipe,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { TemplatesService } from './templates.service';
import {
  TemplateCategoryDto,
  CreateTemplateCategoryDto,
} from './dto/template.dto';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
  ApiParam,
  ApiBody,
} from '@nestjs/swagger';
import { LoggerService } from 'src/logger/logger.service';

@ApiTags('Template Categories')
@ApiBearerAuth()
@UseGuards(AuthGuard('jwt'))
@Controller('template-categories')
export class TemplateCategoriesController {
  constructor(
    private readonly templatesService: TemplatesService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('cv');
  }

  @Post()
  @ApiOperation({ summary: 'Create a new template category' })
  @ApiBody({ type: CreateTemplateCategoryDto })
  @ApiResponse({
    status: HttpStatus.CREATED,
    description: 'Template category created successfully.',
    type: TemplateCategoryDto,
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Invalid category data.',
  })
  @ApiResponse({
    status: HttpStatus.UNAUTHORIZED,
    description: 'Authentication required.',
  })
  async createTemplateCategory(
    @Body() createCategoryDto: CreateTemplateCategoryDto,
  ): Promise<TemplateCategoryDto> {
    this.logger.log(
      `Request to create template category: ${createCategoryDto.name}`,
    );
    return this.templatesService.createTemplateCategory(createCategoryDto);
  }

  @Get()
  @ApiOperation({ summary: 'Get all template categories' })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Returns list of all template categories.',
    type: [TemplateCategoryDto],
  })
  @ApiResponse({
    status: HttpStatus.UNAUTHORIZED,
    description: 'Authentication required.',
  })
  async getTemplateCategories(): Promise<TemplateCategoryDto[]> {
    this.logger.log('Request to get all template categories');
    return this.templatesService.getTemplateCategories();
  }

  @Get(':categoryId')
  @ApiOperation({ summary: 'Get a single template category by ID' })
  @ApiParam({
    name: 'categoryId',
    description: 'Unique identifier of the category (UUID)',
    type: 'string',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Returns the category details.',
    type: TemplateCategoryDto,
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'Category not found.',
  })
  @ApiResponse({
    status: HttpStatus.UNAUTHORIZED,
    description: 'Authentication required.',
  })
  async getTemplateCategoryById(
    @Param('categoryId', ParseUUIDPipe) categoryId: string,
  ): Promise<TemplateCategoryDto> {
    this.logger.log(`Request to get template category by ID: ${categoryId}`);
    return this.templatesService.getTemplateCategoryById(categoryId);
  }

  @Patch(':categoryId')
  @ApiOperation({ summary: 'Update a template category' })
  @ApiParam({
    name: 'categoryId',
    description: 'Unique identifier of the category (UUID)',
    type: 'string',
  })
  @ApiBody({
    type: CreateTemplateCategoryDto,
    description: 'Partial update data for the category',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Category updated successfully.',
    type: TemplateCategoryDto,
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Invalid category data.',
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'Category not found.',
  })
  @ApiResponse({
    status: HttpStatus.UNAUTHORIZED,
    description: 'Authentication required.',
  })
  async updateTemplateCategory(
    @Param('categoryId', ParseUUIDPipe) categoryId: string,
    @Body() updateCategoryDto: Partial<CreateTemplateCategoryDto>,
  ): Promise<TemplateCategoryDto> {
    this.logger.log(`Request to update template category ${categoryId}`);
    // Note: You might want to create a separate UpdateTemplateCategoryDto for better validation
    return this.templatesService.updateTemplateCategory(
      categoryId,
      updateCategoryDto,
    );
  }

  @Delete(':categoryId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a template category' })
  @ApiParam({
    name: 'categoryId',
    description: 'Unique identifier of the category (UUID)',
    type: 'string',
  })
  @ApiResponse({
    status: HttpStatus.NO_CONTENT,
    description: 'Category deleted successfully.',
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Cannot delete category with templates.',
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'Category not found.',
  })
  @ApiResponse({
    status: HttpStatus.UNAUTHORIZED,
    description: 'Authentication required.',
  })
  async deleteTemplateCategory(
    @Param('categoryId', ParseUUIDPipe) categoryId: string,
  ): Promise<void> {
    this.logger.log(`Request to delete template category ${categoryId}`);
    await this.templatesService.deleteTemplateCategory(categoryId);
  }
}
