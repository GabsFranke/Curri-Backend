import { Test, TestingModule } from '@nestjs/testing';
import { DatabaseModule } from './database.module';
import { PrismaService } from './prisma.service';

describe('DatabaseModule', () => {
  let prismaService: PrismaService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      imports: [DatabaseModule], // Import the actual DatabaseModule
    }).compile();

    prismaService = module.get<PrismaService>(PrismaService);
  });

  it('should be defined', () => {
    expect(prismaService).toBeDefined();
  });

  it('PrismaService should have $connect and $disconnect methods (indicative of a Prisma client)', () => {
    expect(prismaService.$connect.bind(prismaService)).toBeInstanceOf(Function);

    expect(prismaService.$disconnect.bind(prismaService)).toBeInstanceOf(
      Function,
    );
    // This is a basic check. A more thorough test might involve mocking these
    // methods and ensuring they are called during application lifecycle events if applicable.
  });
});
