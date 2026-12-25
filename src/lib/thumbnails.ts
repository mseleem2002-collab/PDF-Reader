import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist/legacy/build/pdf.mjs';

/** Small pictures of pages, drawn one at a time and kept as compressed files, because an iPad has little memory for canvases */
const MOST = 240;

export class Thumbnails {
  private readonly made = new Map<number, string>();
  private readonly wanted = new Map<number, (url: string) => void>();
  private running: { page: number; task: RenderTask | null } | null = null;
  private closed = false;
  private readonly doc: PDFDocumentProxy;
  private readonly width: number;
  /** Pages the reader has open must keep what they have loaded */
  private readonly openPage: number;

  constructor(doc: PDFDocumentProxy, width: number, openPage: number) {
    this.doc = doc;
    this.width = width;
    this.openPage = openPage;
  }

  get(page: number): string | undefined {
    return this.made.get(page);
  }

  /** Returns how to say that it is no longer needed */
  ask(page: number, onReady: (url: string) => void): () => void {
    this.closed = false;
    this.wanted.set(page, onReady);
    void this.run();
    return () => {
      if (this.wanted.get(page) !== onReady) return;
      this.wanted.delete(page);
      if (this.running?.page === page) this.running.task?.cancel();
    };
  }

  close(): void {
    this.closed = true;
    this.wanted.clear();
    this.running?.task?.cancel();
    this.made.forEach((url) => URL.revokeObjectURL(url));
    this.made.clear();
  }

  private async run(): Promise<void> {
    if (this.running || this.closed) return;
    const next = [...this.wanted.keys()].find((page) => !this.made.has(page));
    if (next === undefined) return;
    this.running = { page: next, task: null };
    let failed = false;
    const url = await this.draw(next).catch((error: Error) => {
      // One that was called off may have been asked for again since
      failed = error.name !== 'RenderingCancelledException';
      return null;
    });
    this.running = null;
    const onReady = this.wanted.get(next);
    if (this.closed) {
      if (url) URL.revokeObjectURL(url);
      return;
    }
    if (url) {
      this.made.set(next, url);
      onReady?.(url);
      for (const [page, old] of this.made) {
        if (this.made.size <= MOST) break;
        if (this.wanted.has(page)) continue;
        URL.revokeObjectURL(old);
        this.made.delete(page);
      }
    } else if (failed) {
      // It could not be drawn. The number is still there to tap.
      this.wanted.delete(next);
    }
    void this.run();
  }

  private async draw(pageNumber: number): Promise<string | null> {
    const page = await this.doc.getPage(pageNumber);
    if (this.closed || !this.wanted.has(pageNumber)) return null;
    const natural = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: this.width / natural.width });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    try {
      const task = page.render({ canvas, viewport });
      if (this.running) this.running.task = task;
      await task.promise;
      const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.82));
      return blob && URL.createObjectURL(blob);
    } finally {
      canvas.width = canvas.height = 0;
      if (Math.abs(pageNumber - this.openPage) > 4) page.cleanup();
    }
  }
}
