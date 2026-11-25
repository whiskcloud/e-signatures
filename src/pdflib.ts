// pdf-lib and fontkit, loaded on first use. They are CommonJS, so in the bundle their exports
// can sit under `default`; these unwrap either way.
type PdfLib = typeof import("pdf-lib");
type Fontkit = Parameters<import("pdf-lib").PDFDocument["registerFontkit"]>[0];

export const pdfLib = async (): Promise<PdfLib> => {
  const m = (await import("pdf-lib")) as PdfLib & { default?: PdfLib };
  return "PDFDocument" in m && m.PDFDocument ? m : m.default!;
};

export const fontkit = async (): Promise<Fontkit> => {
  const m = (await import("@pdf-lib/fontkit")) as { default?: Fontkit & { default?: Fontkit } };
  return (m.default?.default ?? m.default ?? m) as Fontkit;
};
