import type * as winston from 'winston';
import { LoggerService } from './logger.service';

describe('LoggerService', () => {
  const service = new LoggerService('Spec');
  const winstonLogger = (
    service as unknown as { getLogger(): winston.Logger }
  ).getLogger();

  afterEach(() => jest.restoreAllMocks());

  it('does not hand a line to winston when its level is off', () => {
    jest.spyOn(winstonLogger, 'isLevelEnabled').mockReturnValue(false);
    const write = jest.spyOn(winstonLogger, 'debug').mockReturnThis();

    service.debug({ message: 'skipped', big: { a: 1 } });

    expect(write).not.toHaveBeenCalled();
  });

  it('hands a line to winston when its level is on', () => {
    jest.spyOn(winstonLogger, 'isLevelEnabled').mockReturnValue(true);
    const write = jest.spyOn(winstonLogger, 'info').mockReturnThis();

    service.log('kept');

    expect(write).toHaveBeenCalledWith(
      'kept',
      expect.objectContaining({ context: 'Spec' }),
    );
  });
});
