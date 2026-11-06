import { Controller, Get, INestApplication, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { LoggerService } from '../../logger/logger.service';
import { agentKeyGuard } from './agent-key.guard';

const KEY = 'a'.repeat(64);

class TestKeyGuard extends agentKeyGuard('TEST_AGENT_KEY') {}

@Controller('guarded')
class GuardedController {
  @Get()
  @UseGuards(TestKeyGuard)
  get() {
    return { ok: true };
  }
}

// The guard is built by a factory, so this goes through a real Nest module:
// it fails if the injection tokens of the constructor are lost.
describe('agentKeyGuard (through Nest)', () => {
  let app: INestApplication;
  let key: string | undefined;
  const warn = jest.fn();

  beforeEach(async () => {
    key = KEY;
    const moduleRef = await Test.createTestingModule({
      controllers: [GuardedController],
      providers: [
        {
          provide: ConfigService,
          useValue: {
            get: (name: string) => (name === 'TEST_AGENT_KEY' ? key : 'other'),
          },
        },
        { provide: LoggerService, useValue: { warn } },
        TestKeyGuard,
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('injects its dependencies and lets only the right key through', async () => {
    const server = app.getHttpServer();
    await request(server)
      .get('/guarded')
      .set('Authorization', `Bearer ${KEY}`)
      .expect(200);
    await request(server).get('/guarded').expect(401);
    await request(server)
      .get('/guarded')
      .set('Authorization', 'Bearer wrong')
      .expect(401);
  });

  it('refuses everything with the key unset, and names it in the log', async () => {
    key = undefined;
    await request(app.getHttpServer())
      .get('/guarded')
      .set('Authorization', `Bearer ${KEY}`)
      .expect(401);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('TEST_AGENT_KEY is not set'),
    );
  });
});
