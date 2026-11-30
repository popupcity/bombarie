import sharp from 'sharp';
import { likeness, SIDE } from '../../src/story-match.ts';

async function grey(picture: Uint8Array, aspect?: number): Promise<Uint8Array> {
  let image = sharp(picture);
  if (aspect) {
    const { width = SIDE, height = SIDE } = await sharp(picture).metadata();
    const w = Math.min(width, Math.round(height * aspect));
    const h = Math.min(height, Math.round(width / aspect));
    image = image.extract({ left: Math.round((width - w) / 2), top: Math.round((height - h) / 2), width: w, height: h });
  }
  return image.resize(SIDE, SIDE, { fit: 'fill' }).greyscale().raw().toBuffer();
}

export async function compare(story: Uint8Array, own: Uint8Array): Promise<number> {
  const { width = 1, height = 1 } = await sharp(own).metadata();
  const mine = await grey(own);
  return Math.max(likeness(await grey(story), mine), likeness(await grey(story, width / height), mine));
}
