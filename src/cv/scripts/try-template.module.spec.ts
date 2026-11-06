import { Test } from '@nestjs/testing';
import { TemplatePreviewService } from '../template-preview.service';
import { TemplateWriteService } from '../template-write.service';
import { TryTemplateModule } from './try-template.module';

// The script lists its providers by hand, so a new dependency of a service it
// uses breaks it only when it runs, inside an agent's container. compile() runs
// no startup hooks, so this connects to nothing.
describe('TryTemplateModule', () => {
  it('resolves every provider the script uses', async () => {
    process.env.DATABASE_URL ??= 'postgresql://unused@localhost:1/unused';

    const module = await Test.createTestingModule({
      imports: [TryTemplateModule],
    }).compile();

    expect(module.get(TemplateWriteService)).toBeInstanceOf(
      TemplateWriteService,
    );
    expect(module.get(TemplatePreviewService)).toBeInstanceOf(
      TemplatePreviewService,
    );
    await module.close();
  }, 60_000);
});
