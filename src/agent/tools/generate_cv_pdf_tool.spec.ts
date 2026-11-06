import { ConflictException } from '@nestjs/common';
import { failure } from '../../common/types/result.type';
import { GenerateCvPdfTool } from './generate_cv_pdf_tool';

describe('GenerateCvPdfTool', () => {
  it('returns the photo message to the agent when the export needs a photo', async () => {
    const cvService = {
      generateAndStorePdf: jest.fn().mockResolvedValue(
        failure(
          new ConflictException({
            message:
              'This template has a photo spot. Add a photo before exporting.',
            code: 'PHOTO_REQUIRED',
          }),
        ),
      ),
    };
    const tool = new GenerateCvPdfTool(cvService as never, 'user-1');

    const result = JSON.parse(
      (await tool.invoke({
        cvId: 'cv-1',
        user_facing_msg: 'Exporting',
      })) as string,
    ) as { error: string };

    expect(cvService.generateAndStorePdf).toHaveBeenCalledWith(
      'user-1',
      'cv-1',
    );
    expect(result.error).toContain(
      'This template has a photo spot. Add a photo before exporting.',
    );
  });
});
