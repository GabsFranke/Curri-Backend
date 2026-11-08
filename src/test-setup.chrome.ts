import { BrowserPoolService } from './cv/browser-pool.service';

/**
 * Runs before each spec in real Chrome (`jest.chrome.config.ts`).
 *
 * The pool's watchdog adds Node's memory to the Chromes' and kills the largest
 * Chrome over the total, which assumes Node is the server. Here Node is the
 * test runner, holding what every suite before this one compiled and loaded:
 * about 1.2 GB by the last suite, enough to put two healthy Chromes over the
 * limit. So these specs leave Node out. The limit on each Chrome still applies,
 * and `browser-pool.service.spec.ts` covers the total.
 */
type SampleMemory = (
  groups: number[],
) => { nodeMb: number; chromeMb: Map<number, number> } | null;

const pool = BrowserPoolService.prototype as unknown as {
  sampleMemory: SampleMemory;
};
const sampleMemory = pool.sampleMemory;
pool.sampleMemory = function (this: unknown, groups) {
  const sample = sampleMemory.call(this, groups) as ReturnType<SampleMemory>;
  return sample && { ...sample, nodeMb: 0 };
};

/**
 * GitHub's Ubuntu runners block the user namespaces Chrome's sandbox needs
 * ("No usable sandbox!", AppArmor), as Docker's default seccomp does, so the
 * scene bake Chrome cannot start there with its sandbox on. These specs test
 * the rendering, not the sandbox; `scene-bake.service.spec.ts` covers the flag.
 */
process.env.SCENE_BAKE_NO_SANDBOX ??= 'true';
