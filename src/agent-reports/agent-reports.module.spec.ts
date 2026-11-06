import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import { LoggerModule } from '../logger/logger.module';
import { AgentReportKeyGuard } from './agent-report-key.guard';
import { AgentReportsModule } from './agent-reports.module';
import { AgentReportsService } from './agent-reports.service';

// Other specs build services by hand, so a constructor argument left
// undefined passes all of them and only fails when the app boots. This builds
// the real module, as cv.module.spec.ts does CvModule. compile() runs no
// startup hooks, so it sends nothing.
describe('AgentReportsModule', () => {
  it('resolves every provider, the key guard included', async () => {
    const module = await Test.createTestingModule({
      // What the app registers for every module
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
        LoggerModule,
        ThrottlerModule.forRoot([{ ttl: 1000, limit: 1 }]),
        AgentReportsModule,
      ],
    }).compile();

    expect(module.get(AgentReportsService)).toBeInstanceOf(AgentReportsService);
    expect(module.get(AgentReportKeyGuard)).toBeInstanceOf(AgentReportKeyGuard);
    await module.close();
  }, 60_000);
});
