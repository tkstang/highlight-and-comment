// A picture pasted into a comment, small enough to send.

export interface Picture {
  type: 'png' | 'jpg';
  data: ArrayBuffer;
}

const TYPES: Readonly<Record<string, Picture['type']>> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
};
const LARGEST = 1024 * 1024;

/** A pasted picture, unless it forms part of a table or text. */
export function pictureIn(pasted: DataTransfer | null): File | null {
  const has = (type: string) => pasted?.getData(type) !== '';
  // A copied file brings its name as text, a copied image only its HTML.
  if (!pasted || (has('text/plain') && has('text/html'))) return null;
  const files = [...pasted.files];
  return files.find(({ type }) => type.startsWith('image/')) ?? null;
}

/** As it is, or as a smaller JPEG. */
export async function fitted(file: Blob): Promise<Picture> {
  const type = TYPES[file.type];
  if (type && file.size <= LARGEST)
    return { type, data: await file.arrayBuffer() };
  const image = await createImageBitmap(file).catch(() => {
    throw new Error('This picture cannot be read. Paste a PNG or a JPEG.');
  });
  let { width, height } = image;
  for (;;) {
    const canvas = new OffscreenCanvas(Math.ceil(width), Math.ceil(height));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('This picture cannot be made smaller.');
    context.fillStyle = 'white'; // A JPEG has nothing to see through.
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const small = await canvas.convertToBlob({
      type: 'image/jpeg',
      quality: 0.85,
    });
    if (small.size <= LARGEST)
      return { type: 'jpg', data: await small.arrayBuffer() };
    // From how much too large it is, so that few tries are needed.
    const factor = Math.min(0.9, Math.sqrt(LARGEST / small.size));
    width *= factor;
    height *= factor;
  }
}
