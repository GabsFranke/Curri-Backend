/**
 * Creates a deep partial type.
 * Unlike Partial<T>, this is recursive.
 */
export type DeepPartial<T> = T extends object
  ? {
      [P in keyof T]?: DeepPartial<T[P]>;
    }
  : T;
