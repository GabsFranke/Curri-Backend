import {
  type ArgumentMetadata,
  PayloadTooLargeException,
  ValidationPipe,
} from '@nestjs/common';

/**
 * The most keys one object in a request may have. The widest object in the
 * sample CV has 13 and in the seed templates' variables 19.
 *
 * ValidationPipe hands the value to class-transformer, which removes duplicate
 * keys with an indexOf per key, so its time grows with the square of an
 * object's keys and nothing else runs meanwhile: 300,000 keys, well inside the
 * 10 MB body limit, held the process for 44 s. At this limit a full 10 MB body
 * takes a second or two.
 */
export const MAX_KEYS_PER_OBJECT = 1000;

/** Walks with a list, not recursion: JSON can nest deeper than the call stack. */
function hasWideObject(root: unknown): boolean {
  const pending = [root];
  while (pending.length > 0) {
    const value = pending.pop();
    if (typeof value !== 'object' || value === null) continue;
    const isArray = Array.isArray(value);
    const children: unknown[] = isArray ? value : Object.values(value);
    if (!isArray && children.length > MAX_KEYS_PER_OBJECT) return true;
    for (const child of children) {
      if (typeof child === 'object' && child !== null) pending.push(child);
    }
  }
  return false;
}

/**
 * ValidationPipe that refuses an object too wide to transform. The check sits
 * in the pipe, not in a middleware, because multipart fields are parsed after
 * middleware, by an interceptor, with no limit on how many there are.
 */
export class BoundedValidationPipe extends ValidationPipe {
  override async transform(
    value: unknown,
    metadata: ArgumentMetadata,
  ): Promise<unknown> {
    if (this.toValidate(metadata) && hasWideObject(value)) {
      throw new PayloadTooLargeException(
        `An object in this request has more than ${MAX_KEYS_PER_OBJECT} keys.`,
      );
    }
    return super.transform(value, metadata);
  }
}
