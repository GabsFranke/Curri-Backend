import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { gzipSync } from 'zlib';

// three's entry file sits in its build folder, next to three.module.js
const THREE_BUILD = path.dirname(require.resolve('three'));

/** The files the bake page and the editor's browser both load, by name. */
export const SCENE_RUNTIME_FILES = [
  'runner.js',
  'three.module.js',
  'three.core.js',
] as const;

export type SceneRuntimeFile = (typeof SCENE_RUNTIME_FILES)[number];

export function isSceneRuntimeFile(name: string): name is SceneRuntimeFile {
  return (SCENE_RUNTIME_FILES as readonly string[]).includes(name);
}

interface Loaded {
  version: string;
  files: Map<SceneRuntimeFile, { plain: Buffer; gzip: Buffer }>;
}

let loaded: Loaded | null = null;

function load(): Loaded {
  if (loaded) return loaded;
  const hash = createHash('sha256');
  const files: Loaded['files'] = new Map();
  for (const name of SCENE_RUNTIME_FILES) {
    const dir = name === 'runner.js' ? __dirname : THREE_BUILD;
    const plain = fs.readFileSync(path.join(dir, name));
    hash.update(plain);
    files.set(name, { plain, gzip: gzipSync(plain) });
  }
  loaded = { version: hash.digest('hex').slice(0, 16), files };
  return loaded;
}

/** Names the three files' contents: the browser's copy is cached for good under it. */
export function sceneRuntimeVersion(): string {
  return load().version;
}

/** One runtime file as plain bytes and as a gzip copy, both made once. */
export function sceneRuntimeFile(name: SceneRuntimeFile): {
  plain: Buffer;
  gzip: Buffer;
} {
  return load().files.get(name)!;
}
