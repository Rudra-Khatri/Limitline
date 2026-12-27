import { BufferTarget, CanvasSource, Mp4OutputFormat, Output, WebMOutputFormat, canEncodeVideo } from 'mediabunny';

export async function encodeVideo(canvas: HTMLCanvasElement, fps: number, frames: number,
  render: (index: number) => void, progress: (done: number) => void, signal: AbortSignal) {
  const { width, height } = canvas;
  const bitrate = Math.round(width * height * (fps + 30) * 0.18);
  const options = { width, height, frameRate: fps, bitrate };
  const codec = await canEncodeVideo('avc', options) ? 'avc'
    : await canEncodeVideo('vp9', options) ? 'vp9'
    : await canEncodeVideo('vp8', options) ? 'vp8' : null;
  if (!codec) throw new Error('No compatible video encoder. Try 720p at 30 fps in Chrome or Edge.');
  const format = codec === 'avc' ? new Mp4OutputFormat() : new WebMOutputFormat();
  const output = new Output({ format, target: new BufferTarget() });
  const source = new CanvasSource(canvas, { codec, bitrate, keyFrameInterval: 2 });
  output.addVideoTrack(source, { frameRate: fps });
  try {
    await output.start();
    for (let i = 0; i < frames; i++) {
      signal.throwIfAborted();
      render(i);
      // Backpressure controls wall time only. Every simulation sample gets its own presentation time.
      await source.add(i / fps, 1 / fps);
      progress(i + 1);
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    }
    signal.throwIfAborted();
    source.close();
    await output.finalize();
    return new Blob([output.target.buffer!], { type: format.mimeType });
  } catch (error) {
    await output.cancel().catch(() => {});
    throw error;
  }
}
