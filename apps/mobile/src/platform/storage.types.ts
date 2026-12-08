import type { AnyRecord, Id, ProjectSummary } from '@lows/core';

export interface Storage {
  init(): Promise<void>;
  listProjects(): Promise<ProjectSummary[]>;
  loadProject(projectId: Id): Promise<AnyRecord[]>;
  /** Upsert in one transaction (crash-safe). */
  putRecords(records: AnyRecord[]): Promise<void>;
  deleteProject(projectId: Id): Promise<void>;
  putBlob(id: Id, mime: string, base64: string): Promise<void>;
  getBlob(id: Id): Promise<{ mime: string; base64: string } | null>;
  /** URI usable as an <Image> source */
  blobUri(id: Id): Promise<string | null>;
  hasBlob(id: Id): Promise<boolean>;
  getKv(key: string): Promise<string | null>;
  setKv(key: string, value: string): Promise<void>;
  readonly kind: 'sqlite' | 'desktop' | 'browser';
}
