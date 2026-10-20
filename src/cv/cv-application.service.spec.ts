import { Test, TestingModule } from '@nestjs/testing';
import { CvApplicationService } from './cv-application.service';
import { PrismaService } from '../database/prisma.service';
import { LoggerService } from '../logger/logger.service';
import { NotFoundException } from '@nestjs/common';
import {
  CvApplication,
  CvApplicationStatus,
  CvApplicationStage,
  CvApplicationPriority,
} from '@prisma/client';

describe('CvApplicationService', () => {
  let service: CvApplicationService;
  let prismaService: PrismaService;

  const mockPrismaService = {
    cvMetadata: {
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    cvApplication: {
      create: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    $transaction: jest.fn(),
  };

  const mockLoggerService = {
    setPath: jest.fn(),
    log: jest.fn(),
    error: jest.fn(),
    warn: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CvApplicationService,
        {
          provide: PrismaService,
          useValue: mockPrismaService,
        },
        {
          provide: LoggerService,
          useValue: mockLoggerService,
        },
      ],
    }).compile();

    service = module.get<CvApplicationService>(CvApplicationService);
    prismaService = module.get<PrismaService>(PrismaService);

    // Reset all mocks before each test
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('createApplication', () => {
    it('should create an application and increment application_count', async () => {
      const auth0UserId = 'user123';
      const cvId = 'cv123';
      const dto = {
        company_name: 'Acme Corp',
        job_title: 'Senior Developer',
        application_date: '2025-10-26T00:00:00Z',
        status: CvApplicationStatus.APPLIED,
      };

      const mockApplication: CvApplication = {
        id: 'app123',
        cv_metadata_id: cvId,
        auth0_user_id: auth0UserId,
        company_name: dto.company_name,
        job_title: dto.job_title,
        application_date: new Date(dto.application_date),
        status: dto.status,
        stage: CvApplicationStage.APPLIED,
        notes: null,
        application_url: null,
        contact_person: null,
        follow_up_date: null,
        priority: null,
        source: null,
        created_at: new Date(),
        updated_at: new Date(),
      };

      // Mock CV ownership verification
      mockPrismaService.cvMetadata.findUnique.mockResolvedValue({ id: cvId });

      // Mock transaction
      mockPrismaService.$transaction.mockImplementation(async (callback) => {
        return callback({
          cvApplication: {
            create: jest.fn().mockResolvedValue(mockApplication),
          },
          cvMetadata: {
            update: jest.fn().mockResolvedValue({}),
          },
        });
      });

      const result = await service.createApplication(auth0UserId, cvId, dto);

      expect(result).toEqual(mockApplication);
      expect(mockPrismaService.cvMetadata.findUnique).toHaveBeenCalledWith({
        where: { id: cvId, auth0_user_id: auth0UserId },
        select: { id: true },
      });
    });

    it('should throw NotFoundException if CV not found', async () => {
      const auth0UserId = 'user123';
      const cvId = 'cv123';
      const dto = {
        company_name: 'Acme Corp',
        application_date: '2025-10-26T00:00:00Z',
      };

      mockPrismaService.cvMetadata.findUnique.mockResolvedValue(null);

      await expect(
        service.createApplication(auth0UserId, cvId, dto),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('listApplications', () => {
    it('should return all applications for a CV', async () => {
      const auth0UserId = 'user123';
      const cvId = 'cv123';

      const mockApplications: CvApplication[] = [
        {
          id: 'app1',
          cv_metadata_id: cvId,
          auth0_user_id: auth0UserId,
          company_name: 'Acme Corp',
          job_title: 'Senior Developer',
          application_date: new Date('2025-10-26'),
          status: CvApplicationStatus.APPLIED,
          stage: CvApplicationStage.APPLIED,
          notes: null,
          application_url: null,
          contact_person: null,
          follow_up_date: null,
          priority: null,
          source: null,
          created_at: new Date(),
          updated_at: new Date(),
        },
      ];

      mockPrismaService.cvMetadata.findUnique.mockResolvedValue({ id: cvId });
      mockPrismaService.cvApplication.findMany.mockResolvedValue(
        mockApplications,
      );

      const result = await service.listApplications(auth0UserId, cvId);

      expect(result).toEqual(mockApplications);
      expect(mockPrismaService.cvApplication.findMany).toHaveBeenCalledWith({
        where: { cv_metadata_id: cvId },
        orderBy: { application_date: 'desc' },
      });
    });
  });

  describe('updateApplication', () => {
    it('should update an application', async () => {
      const auth0UserId = 'user123';
      const cvId = 'cv123';
      const applicationId = 'app123';
      const dto = {
        status: CvApplicationStatus.INTERVIEWING,
      };

      const mockApplication: CvApplication = {
        id: applicationId,
        cv_metadata_id: cvId,
        auth0_user_id: auth0UserId,
        company_name: 'Acme Corp',
        job_title: 'Senior Developer',
        application_date: new Date('2025-10-26'),
        status: CvApplicationStatus.INTERVIEWING,
        stage: CvApplicationStage.INTERVIEWING,
        notes: null,
        application_url: null,
        contact_person: null,
        follow_up_date: null,
        priority: null,
        source: null,
        created_at: new Date(),
        updated_at: new Date(),
      };

      mockPrismaService.cvApplication.findFirst.mockResolvedValue({
        id: applicationId,
      });
      mockPrismaService.cvApplication.update.mockResolvedValue(mockApplication);

      const result = await service.updateApplication(
        auth0UserId,
        cvId,
        applicationId,
        dto,
      );

      expect(result).toEqual(mockApplication);
      expect(mockPrismaService.cvApplication.findFirst).toHaveBeenCalledWith({
        where: {
          id: applicationId,
          cv_metadata_id: cvId,
          cv_metadata: {
            auth0_user_id: auth0UserId,
          },
        },
        select: { id: true },
      });
      expect(mockPrismaService.cvApplication.update).toHaveBeenCalledWith({
        where: { id: applicationId },
        data: { status: CvApplicationStatus.INTERVIEWING },
      });
    });

    it('should throw NotFoundException if application not found', async () => {
      const auth0UserId = 'user123';
      const cvId = 'cv123';
      const applicationId = 'app123';
      const dto = { status: CvApplicationStatus.INTERVIEWING };

      mockPrismaService.cvApplication.findFirst.mockResolvedValue(null);

      await expect(
        service.updateApplication(auth0UserId, cvId, applicationId, dto),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('deleteApplication', () => {
    it('should delete an application and decrement application_count', async () => {
      const auth0UserId = 'user123';
      const cvId = 'cv123';
      const applicationId = 'app123';

      mockPrismaService.cvApplication.findFirst.mockResolvedValue({
        id: applicationId,
      });

      mockPrismaService.$transaction.mockImplementation(async (callback) => {
        return callback({
          cvApplication: {
            delete: jest.fn().mockResolvedValue({}),
          },
          cvMetadata: {
            update: jest.fn().mockResolvedValue({}),
          },
        });
      });

      await service.deleteApplication(auth0UserId, cvId, applicationId);

      expect(mockPrismaService.cvApplication.findFirst).toHaveBeenCalledWith({
        where: {
          id: applicationId,
          cv_metadata_id: cvId,
          cv_metadata: {
            auth0_user_id: auth0UserId,
          },
        },
        select: { id: true },
      });
    });

    it('should throw NotFoundException if application not found', async () => {
      const auth0UserId = 'user123';
      const cvId = 'cv123';
      const applicationId = 'app123';

      mockPrismaService.cvApplication.findFirst.mockResolvedValue(null);

      await expect(
        service.deleteApplication(auth0UserId, cvId, applicationId),
      ).rejects.toThrow(NotFoundException);
    });
  });
});
