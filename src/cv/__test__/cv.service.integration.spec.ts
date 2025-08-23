import { Test, TestingModule } from '@nestjs/testing';
import { CvService } from '../cv.service';
import { PrismaService } from '../../database/prisma.service';
import { PdfGenerationService } from '../pdf-generation.service';
import { TemplatesService } from '../templates.service';
import { LoggerService } from '../../logger/logger.service';
import { STORAGE_SERVICE } from '../../storage/storage.service.interface';
import { CvPreviewContentType } from '../../agent/schemas/cv-preview-content.schema';
import { v4 as uuidv4 } from 'uuid';

describe('CvService Integration', () => {
  let service: CvService;

  const mockPrismaService = {
    cvMetadata: {
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
  };

  const mockStorageService = {
    upload: jest.fn(),
    getDownloadUrl: jest.fn(),
    delete: jest.fn(),
  };

  const mockPdfGenerationService = {
    generatePdf: jest.fn(),
  };

  const mockTemplatesService = {
    getTemplateById: jest.fn(),
  };

  const mockLoggerService = {
    setContext: jest.fn(),
    setPath: jest.fn(),
    log: jest.fn(),
    error: jest.fn(),
    warn: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CvService,
        { provide: PrismaService, useValue: mockPrismaService },
        { provide: STORAGE_SERVICE, useValue: mockStorageService },
        { provide: PdfGenerationService, useValue: mockPdfGenerationService },
        { provide: TemplatesService, useValue: mockTemplatesService },
        { provide: LoggerService, useValue: mockLoggerService },
      ],
    }).compile();

    service = module.get<CvService>(CvService);
  });

  it('should correctly create and update a CV with all sections', async () => {
    const auth0UserId = 'test-user';
    const templateId = 'test-template';
    const cvId = uuidv4();

    const initialCvData = {
      id: cvId,
      auth0_user_id: auth0UserId,
      template_id: templateId,
      cv_name: 'Test CV',
      status: 'DRAFT',
      preview_content: {
        about_me: { full_name: '' },
        summary: '',
        experience: [],
        education: [],
        projects: [],
        skills: { categorized: [] },
        certifications: [],
        awards: [],
        publications: [],
        volunteer_experience: [],
        languages: [],
      } as CvPreviewContentType,
    };

    mockPrismaService.cvMetadata.create.mockResolvedValue(initialCvData);
    mockPrismaService.cvMetadata.findUnique.mockResolvedValue(initialCvData);
    mockPrismaService.cvMetadata.update.mockImplementation(
      (args: { data: { preview_content: CvPreviewContentType } }) => {
        const currentContent = initialCvData.preview_content;
        const updatedContent = {
          ...currentContent,
          ...args.data.preview_content,
        };
        initialCvData.preview_content = updatedContent;
        return Promise.resolve({
          ...initialCvData,
          preview_content: updatedContent,
        });
      },
    );
    mockTemplatesService.getTemplateById.mockResolvedValue({
      id: templateId,
      name: 'Test Template',
    });

    const createResult = await service.createCvDraft(
      auth0UserId,
      templateId,
      'Test CV',
    );
    expect(createResult.success).toBe(true);
    const createdCv = createResult.success ? createResult.data : null;
    expect(createdCv).toBeDefined();
    expect(createdCv?.id).toBe(cvId);

    // Update About Me
    const aboutMeUpdate = {
      about_me: { full_name: 'John Doe', email: 'john.doe@example.com' },
    };
    await service.updateCvSection(auth0UserId, cvId, aboutMeUpdate);

    // Update Summary
    const summaryUpdate = { summary: 'This is a test summary.' };
    await service.updateCvSection(auth0UserId, cvId, summaryUpdate);

    // Add Experience Items
    const experience1 = {
      id: uuidv4(),
      job_title: 'Developer',
      company_name: 'Company A',
    };
    const experience2 = {
      id: uuidv4(),
      job_title: 'Senior Developer',
      company_name: 'Company B',
    };
    await service.updateCvSection(auth0UserId, cvId, {
      experience: [experience1],
    });
    await service.updateCvSection(auth0UserId, cvId, {
      experience: [experience1, experience2],
    });

    // Add Education Items
    const education1 = {
      id: uuidv4(),
      institution_name: 'University A',
      degree_name: 'BSc',
    };
    const education2 = {
      id: uuidv4(),
      institution_name: 'University B',
      degree_name: 'MSc',
    };
    await service.updateCvSection(auth0UserId, cvId, {
      education: [education1],
    });
    await service.updateCvSection(auth0UserId, cvId, {
      education: [education1, education2],
    });

    // Add Skill Categories
    const skills1 = {
      categorized: [
        { id: uuidv4(), category_name: 'Backend', skill_list: ['Node.js'] },
      ],
    };
    const skills2 = {
      categorized: [
        ...skills1.categorized,
        { id: uuidv4(), category_name: 'Frontend', skill_list: ['React'] },
      ],
    };
    await service.updateCvSection(auth0UserId, cvId, { skills: skills1 });
    await service.updateCvSection(auth0UserId, cvId, { skills: skills2 });

    // Add Project Items
    const project1 = { id: uuidv4(), project_name: 'Project A' };
    const project2 = { id: uuidv4(), project_name: 'Project B' };
    await service.updateCvSection(auth0UserId, cvId, { projects: [project1] });
    await service.updateCvSection(auth0UserId, cvId, {
      projects: [project1, project2],
    });

    // Add Certification Items
    const cert1 = { id: uuidv4(), name: 'Cert A' };
    const cert2 = { id: uuidv4(), name: 'Cert B' };
    await service.updateCvSection(auth0UserId, cvId, {
      certifications: [cert1],
    });
    await service.updateCvSection(auth0UserId, cvId, {
      certifications: [cert1, cert2],
    });

    // Add Language Items
    const lang1 = { id: uuidv4(), language_name: 'English' };
    const lang2 = { id: uuidv4(), language_name: 'Spanish' };
    await service.updateCvSection(auth0UserId, cvId, { languages: [lang1] });
    await service.updateCvSection(auth0UserId, cvId, {
      languages: [lang1, lang2],
    });

    const finalContent = initialCvData.preview_content;

    expect(finalContent.about_me?.full_name).toBe('John Doe');
    expect(finalContent.summary).toBe('This is a test summary.');
    expect(finalContent.experience).toHaveLength(2);
    expect(finalContent.experience?.[1].job_title).toBe('Senior Developer');
    expect(finalContent.education).toHaveLength(2);
    expect(finalContent.education?.[1].degree_name).toBe('MSc');
    expect(finalContent.skills?.categorized).toHaveLength(2);
    expect(finalContent.skills?.categorized?.[1].category_name).toBe(
      'Frontend',
    );
    expect(finalContent.projects).toHaveLength(2);
    expect(finalContent.projects?.[1].project_name).toBe('Project B');
    expect(finalContent.certifications).toHaveLength(2);
    expect(finalContent.certifications?.[1].name).toBe('Cert B');
    expect(finalContent.languages).toHaveLength(2);
    expect(finalContent.languages?.[1].language_name).toBe('Spanish');
  });
});
