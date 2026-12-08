// Type-checking entry point. Metro resolves storage.native.ts (iOS) or storage.web.ts (Windows/web) at bundle time.
export { getStorage } from './storage.web';
export type { Storage } from './storage.types';
