import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import { CvModule } from './cv.module';
import { CvService } from './cv.service';

// Other specs build services by hand, so a circular import that leaves a
// constructor argument undefined passes all of them and only fails when the app
// boots. This builds the real module, in its real import order. compile() runs
// no startup hooks, so it connects to nothing.
describe('CvModule', () => {
  it('resolves every provider', async () => {
    process.env.DATABASE_URL ??= 'postgresql://unused@localhost:1/unused';

    const module = await Test.createTestingModule({
      // The two the app registers for every module
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        ThrottlerModule.forRoot([{ ttl: 1000, limit: 1 }]),
        CvModule,
      ],
    }).compile();

    expect(module.get(CvService)).toBeInstanceOf(CvService);
    await module.close();
  }, 60_000);
});
