export interface PickedFile {
  name: string;
  mime: string;
  base64: string;
  /** native: file:// uri for image processing */
  uri?: string;
}

export interface FileApi {
  /** Save or share a text/binary file. Returns a description of where it went, or null if cancelled. */
  exportFile(name: string, mime: string, data: { text?: string; base64?: string }): Promise<string | null>;
  /** Pick a document (any of the given extensions). */
  pickDocument(exts: string[]): Promise<PickedFile | null>;
  /** Render HTML to PDF and share/save it. */
  exportPdf(html: string, name: string): Promise<string | null>;
  /** Rasterize the first page of a PDF (desktop only). */
  rasterizePdf(base64: string): Promise<{ base64: string; width: number; height: number } | null>;
}
