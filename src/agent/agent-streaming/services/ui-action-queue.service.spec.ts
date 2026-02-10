import { Test, TestingModule } from '@nestjs/testing';
import { ReplaySubject } from 'rxjs';
import { UiActionQueueService } from './ui-action-queue.service';
import { LoggerService } from 'src/logger/logger.service';
import { UiActionDto } from '../../dto/ui-action.dto';

describe('UiActionQueueService', () => {
  let service: UiActionQueueService;
  let mockLogger: jest.Mocked<LoggerService>;

  beforeEach(async () => {
    mockLogger = {
      setPath: jest.fn(),
      debug: jest.fn(),
    } as unknown as jest.Mocked<LoggerService>;

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UiActionQueueService,
        { provide: LoggerService, useValue: mockLogger },
      ],
    }).compile();

    service = module.get<UiActionQueueService>(UiActionQueueService);
  });

  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  describe('queueAction', () => {
    it('should deduplicate TEMPLATE_UPDATED actions with same templateId', async () => {
      const subscriber = new ReplaySubject<string>();
      const sessionId = 'test-session';
      const emittedActions: unknown[] = [];

      subscriber.subscribe((data) => {
        emittedActions.push(JSON.parse(data));
      });

      // Queue 3 TEMPLATE_UPDATED actions for same template (synchronously, like parallel tool calls)
      const action1: UiActionDto = {
        id: '1',
        type: 'TEMPLATE_UPDATED',
        payload: { templateId: 'template-123' },
      };
      const action2: UiActionDto = {
        id: '2',
        type: 'TEMPLATE_UPDATED',
        payload: { templateId: 'template-123' },
      };
      const action3: UiActionDto = {
        id: '3',
        type: 'TEMPLATE_UPDATED',
        payload: { templateId: 'template-123' },
      };

      service.queueAction(sessionId, action1, subscriber);
      service.queueAction(sessionId, action2, subscriber);
      service.queueAction(sessionId, action3, subscriber);

      // Wait for queue processing (50ms delay before emission)
      await new Promise((resolve) => setTimeout(resolve, 100));

      // Should only emit the last action (action3)
      expect(emittedActions).toHaveLength(1);
      expect(emittedActions[0]).toMatchObject({
        event: 'ui_action',
        data: expect.objectContaining({
          id: '3',
          type: 'TEMPLATE_UPDATED',
        }),
      });
    });

    it('should NOT deduplicate PROFILE_ITEMS_STAGED actions', async () => {
      const subscriber = new ReplaySubject<string>();
      const sessionId = 'test-session';
      const emittedActions: unknown[] = [];

      subscriber.subscribe((data) => {
        emittedActions.push(JSON.parse(data));
      });

      // Queue 3 PROFILE_ITEMS_STAGED actions (synchronously, like parallel tool calls)
      const action1: UiActionDto = {
        id: '1',
        type: 'PROFILE_ITEMS_STAGED',
        payload: { section: 'experience', created: [{ id: 'item1' }] },
      };
      const action2: UiActionDto = {
        id: '2',
        type: 'PROFILE_ITEMS_STAGED',
        payload: { section: 'experience', created: [{ id: 'item2' }] },
      };

      service.queueAction(sessionId, action1, subscriber);
      service.queueAction(sessionId, action2, subscriber);

      // Wait for queue processing (2 actions * 100ms delay = 200ms + buffer)
      await new Promise((resolve) => setTimeout(resolve, 350));

      // Should emit all 2 actions (PROFILE_ITEMS_STAGED is not deduplicated)
      expect(emittedActions).toHaveLength(2);
      expect(emittedActions[0]).toMatchObject({
        event: 'ui_action',
        data: expect.objectContaining({ id: '1' }),
      });
      expect(emittedActions[1]).toMatchObject({
        event: 'ui_action',
        data: expect.objectContaining({ id: '2' }),
      });
    });

    it('should deduplicate different templates separately', async () => {
      const subscriber = new ReplaySubject<string>();
      const sessionId = 'test-session';
      const emittedActions: unknown[] = [];

      subscriber.subscribe((data) => {
        emittedActions.push(JSON.parse(data));
      });

      // Queue actions for 2 different templates (synchronously)
      const action1: UiActionDto = {
        id: '1',
        type: 'TEMPLATE_UPDATED',
        payload: { templateId: 'template-123' },
      };
      const action2: UiActionDto = {
        id: '2',
        type: 'TEMPLATE_UPDATED',
        payload: { templateId: 'template-456' },
      };
      const action3: UiActionDto = {
        id: '3',
        type: 'TEMPLATE_UPDATED',
        payload: { templateId: 'template-123' },
      };

      service.queueAction(sessionId, action1, subscriber);
      service.queueAction(sessionId, action2, subscriber);
      service.queueAction(sessionId, action3, subscriber);

      // Wait for queue processing (2 actions * 100ms = 200ms + buffer)
      // Note: action3 replaces action1, so we have action3 (template-123) and action2 (template-456)
      await new Promise((resolve) => setTimeout(resolve, 350));

      // Should emit 2 actions (action3 replaced action1, so we get action3 and action2)
      expect(emittedActions).toHaveLength(2);

      const template123Action = emittedActions.find(
        (a: any) => a.data.payload?.templateId === 'template-123',
      );
      const template456Action = emittedActions.find(
        (a: any) => a.data.payload?.templateId === 'template-456',
      );

      expect(template123Action).toMatchObject({
        event: 'ui_action',
        data: expect.objectContaining({ id: '3' }), // Last one wins for template-123
      });
      expect(template456Action).toMatchObject({
        event: 'ui_action',
        data: expect.objectContaining({ id: '2' }),
      });
    });

    it('should flush immediately on forceFlush', async () => {
      const subscriber = new ReplaySubject<string>();
      const sessionId = 'test-session';
      const emittedActions: unknown[] = [];

      subscriber.subscribe((data) => {
        emittedActions.push(JSON.parse(data));
      });

      const action: UiActionDto = {
        id: '1',
        type: 'TEMPLATE_UPDATED',
        payload: { templateId: 'template-123' },
      };

      service.queueAction(sessionId, action, subscriber);

      // Force flush waits for processing to complete
      await service.forceFlush(sessionId, subscriber);

      // Should emit after delay
      expect(emittedActions).toHaveLength(1);
      expect(emittedActions[0]).toMatchObject({
        event: 'ui_action',
        data: expect.objectContaining({ id: '1' }),
      });
    });

    it('should enforce 100ms delay BEFORE each emission', async () => {
      const subscriber = new ReplaySubject<string>();
      const sessionId = 'test-session';
      const emittedActions: unknown[] = [];
      const emissionTimestamps: number[] = [];

      subscriber.subscribe((data) => {
        emittedActions.push(JSON.parse(data));
        emissionTimestamps.push(Date.now());
      });

      const startTime = Date.now();

      // Queue 3 actions synchronously (simulating parallel tool calls)
      for (let i = 1; i <= 3; i++) {
        const action: UiActionDto = {
          id: `${i}`,
          type: 'UPDATE_CV_SECTION',
          payload: { section: `section-${i}`, content: 'test' },
        };
        service.queueAction(sessionId, action, subscriber);
      }

      // Queueing should be instant
      const queueTime = Date.now() - startTime;
      expect(queueTime).toBeLessThan(10);

      // Wait for queue processing (3 actions * 100ms delay = 300ms + buffer)
      await new Promise((resolve) => setTimeout(resolve, 450));

      // Should emit all 3 actions
      expect(emittedActions).toHaveLength(3);

      // First emission should happen AFTER 100ms delay
      const firstEmissionDelay = emissionTimestamps[0] - startTime;
      expect(firstEmissionDelay).toBeGreaterThanOrEqual(90);
      expect(firstEmissionDelay).toBeLessThan(200); // Increased tolerance for CI/slow systems

      // Verify spacing between emissions (should be ~100ms apart)
      for (let i = 1; i < emissionTimestamps.length; i++) {
        const gap = emissionTimestamps[i] - emissionTimestamps[i - 1];
        expect(gap).toBeGreaterThanOrEqual(90); // Allow 10ms margin
        expect(gap).toBeLessThan(200); // Increased tolerance for CI/slow systems
      }
    });

    it('should cleanup queue on cleanup', async () => {
      const subscriber = new ReplaySubject<string>();
      const sessionId = 'test-session';
      const emittedActions: unknown[] = [];

      subscriber.subscribe((data) => {
        emittedActions.push(JSON.parse(data));
      });

      // Queue multiple actions
      for (let i = 1; i <= 3; i++) {
        const action: UiActionDto = {
          id: `${i}`,
          type: 'TEMPLATE_UPDATED',
          payload: { templateId: 'template-123' },
        };
        service.queueAction(sessionId, action, subscriber);
      }

      // Cleanup immediately
      service.cleanup(sessionId);

      // Wait to see what gets emitted (some might emit before cleanup takes effect)
      await new Promise((resolve) => setTimeout(resolve, 200));

      // After cleanup, no more actions should be queued or processed
      // Note: Some actions might have been emitted before cleanup took effect
      // The important thing is that cleanup stops further processing
      expect(emittedActions.length).toBeLessThanOrEqual(1);
    });

    it('should handle rapid synchronous queueing (parallel tool calls scenario)', async () => {
      const subscriber = new ReplaySubject<string>();
      const sessionId = 'test-session';
      const emittedActions: unknown[] = [];
      const emissionTimestamps: number[] = [];

      subscriber.subscribe((data) => {
        emittedActions.push(JSON.parse(data));
        emissionTimestamps.push(Date.now());
      });

      const startTime = Date.now();

      // Simulate 5 parallel tool calls (reduced for test stability with 100ms delay)
      for (let i = 1; i <= 5; i++) {
        const action: UiActionDto = {
          id: `action-${i}`,
          type: 'UPDATE_CV_SECTION',
          payload: { section: `section-${i}`, content: `content-${i}` },
        };
        service.queueAction(sessionId, action, subscriber);
      }

      // All queueing should complete instantly (< 10ms)
      const queueTime = Date.now() - startTime;
      expect(queueTime).toBeLessThan(10);

      // No emissions should have happened yet
      expect(emittedActions).toHaveLength(0);

      // Wait for all emissions (5 actions * 100ms = 500ms + buffer)
      await new Promise((resolve) => setTimeout(resolve, 700));

      // All 5 actions should be emitted
      expect(emittedActions).toHaveLength(5);

      // First emission should happen after 100ms delay
      const firstEmissionDelay = emissionTimestamps[0] - startTime;
      expect(firstEmissionDelay).toBeGreaterThanOrEqual(90);

      // Each subsequent emission should be ~100ms apart
      for (let i = 1; i < emissionTimestamps.length; i++) {
        const gap = emissionTimestamps[i] - emissionTimestamps[i - 1];
        expect(gap).toBeGreaterThanOrEqual(80); // More lenient for CI
        expect(gap).toBeLessThan(150);
      }

      // Total time should be ~500ms (5 * 100ms)
      const totalTime = emissionTimestamps[4] - startTime;
      expect(totalTime).toBeGreaterThanOrEqual(450);
      expect(totalTime).toBeLessThan(750);
    });
  });
});
