/** TFS renders an in-body image as an `<img src>` whose URL is the attachment API. */
const IMG_SRC = /<img\b[^>]*?\bsrc\s*=\s*(["'])(.*?)\1/gi;

/** A `data:` image URL carries its own bytes; only raster types the vision path renders. */
const DATA_IMAGE = /^data:(image\/(?:png|jpe?g|gif|webp));base64,(.+)$/i;

/** Absolute or collection-relative — TFS writes both. `cid:` and `file:` are not fetchable. */
const FETCHABLE = /^(?:https?:\/\/|\/)/i;

/** The same picture pasted twice must not be uploaded twice — the URL is the identity. */
const inlineImages = (html: string): string[] => {
  const out: string[] = [];
  for (const [, , src] of html.matchAll(IMG_SRC)) {
    const value = src.trim();
    if (!value || out.includes(value)) continue;
    if (value.startsWith('data:') ? DATA_IMAGE.test(value) : FETCHABLE.test(value)) out.push(value);
  }
  return out;
};

/**
 * In-body images are not `AttachedFile` relations: they appear only as `<img>`
 * tags inside `System.Description` / `AcceptanceCriteria`, pointing at the
 * attachment API or carrying the bytes inline. This finds the unique ones.
 */
export const descriptionImages = (...htmls: (string | undefined)[]): string[] => [
  ...new Set(
    htmls
      .filter((html): html is string => typeof html === 'string')
      .flatMap((html) => inlineImages(html)),
  ),
];

/** `data:image/png;base64,...` decoded to bytes and type; `undefined` for anything else. */
export const decodeDataImage = (src: string) => {
  const match = DATA_IMAGE.exec(src);
  if (!match) return;
  const buffer = Buffer.from(match[2]!, 'base64');
  return buffer.length > 0 ? { buffer, mimeType: match[1]!.toLowerCase() } : undefined;
};
