import { expect, it, vi } from 'vitest';
import { artworkLayer, importArtwork } from '../src/graphics/artwork';

it('rejects oversized uploads before decoding', async () => {
  await expect(importArtwork({size: 33 * 1024 * 1024} as File)).rejects.toThrow('32 MB');
});

it('keeps the original aspect ratio, reuses the texture and releases it on removal', async () => {
  const bitmap = { close: vi.fn() };
  const decode = vi.fn().mockResolvedValue(bitmap);
  vi.stubGlobal('createImageBitmap', decode);
  try {
    const layer = artworkLayer();
    const art = { image: new Blob(), width: 1600, height: 900, badge: true, hideDecals: true,
      x: 0, y: 0, opacity: 100, zoom: 100 };
    layer.update(art);
    await Promise.resolve();
    layer.update({...art, zoom: 200});
    expect(layer.uniforms.artSize.value.toArray()).toEqual([2, 1.125]);
    expect(decode).toHaveBeenCalledTimes(1);
    layer.update();
    expect(bitmap.close).toHaveBeenCalledOnce();
    expect(layer.uniforms.artMap.value).toBeNull();
  } finally {
    vi.unstubAllGlobals();
  }
});
