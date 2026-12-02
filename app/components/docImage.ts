/** Client-side document preparation for the VL intake: PDF page 1 to PNG, photos downscaled. */

const MAX_SIDE = 2000; // long side in px: enough for small print, small enough to upload fast
const PDF_WIDTH = 1700;

export type PreparedDoc = { dataUrl: string; name: string; kind: "pdf" | "image"; pages?: number };

export const ACCEPT = "image/png,image/jpeg,image/webp,application/pdf";

function canvasOf(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = Math.round(w);
  c.height = Math.round(h);
  return c;
}

async function pdfToPng(file: Blob): Promise<{ dataUrl: string; pages: number }> {
  const pdfjs = await import("pdfjs-dist");
  if (!pdfjs.GlobalWorkerOptions.workerSrc) {
    pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
  }
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), disableWorkerRendering: true });
  try {
    const doc = await task.promise;
    const page = await doc.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: PDF_WIDTH / base.width });
    const canvas = canvasOf(viewport.width, viewport.height);
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvas, viewport }).promise;
    return { dataUrl: canvas.toDataURL("image/png"), pages: doc.numPages };
  } finally {
    await task.destroy();
  }
}

/** Every page (up to maxPages) as an image for the VL read; pages stay under the route's 8 MB total. */
async function pdfToPages(file: Blob, maxPages: number): Promise<{ images: string[]; pages: number }> {
  const pdfjs = await import("pdfjs-dist");
  if (!pdfjs.GlobalWorkerOptions.workerSrc) {
    pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
  }
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), disableWorkerRendering: true });
  try {
    const doc = await task.promise;
    const images: string[] = [];
    for (let n = 1; n <= Math.min(doc.numPages, maxPages); n++) {
      const page = await doc.getPage(n);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: PDF_WIDTH / base.width });
      const canvas = canvasOf(viewport.width, viewport.height);
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas, viewport }).promise;
      const png = canvas.toDataURL("image/png");
      const jpg = canvas.toDataURL("image/jpeg", 0.88);
      images.push(png.length <= jpg.length ? png : jpg);
    }
    return { images, pages: doc.numPages };
  } finally {
    await task.destroy();
  }
}

/** Like prepareDocument, but a multi-page PDF yields one image per page (at most maxPages). */
export async function prepareDocumentPages(file: Blob, name: string, maxPages = 4): Promise<{ images: string[]; name: string; kind: "pdf" | "image"; pages: number }> {
  const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(name);
  if (isPdf) {
    const { images, pages } = await pdfToPages(file, maxPages);
    if (!images.length) throw new Error("This PDF has no pages.");
    return { images, name, kind: "pdf", pages };
  }
  const one = await prepareDocument(file, name);
  return { images: [one.dataUrl], name, kind: "image", pages: 1 };
}

async function imageToDataUrl(file: Blob): Promise<string> {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  const canvas = canvasOf(bmp.width * k, bmp.height * k);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  // Scans and screenshots compress well as PNG; photos as JPEG. Keep whichever is smaller.
  const png = canvas.toDataURL("image/png");
  const jpg = canvas.toDataURL("image/jpeg", 0.9);
  return png.length <= jpg.length ? png : jpg;
}

export async function prepareDocument(file: Blob, name: string): Promise<PreparedDoc> {
  const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(name);
  if (isPdf) {
    const { dataUrl, pages } = await pdfToPng(file);
    return { dataUrl, name, kind: "pdf", pages };
  }
  if (!file.type.startsWith("image/") && !/\.(png|jpe?g|webp)$/i.test(name)) throw new Error("Use a photo, a scan (PNG, JPG, WebP) or a PDF.");
  return { dataUrl: await imageToDataUrl(file), name, kind: "image" };
}
