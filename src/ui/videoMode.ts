import { DEFAULT_PHOTO, PHOTO_PRESETS, type PhotoSettings } from '../graphics/photoSettings';
import type { Simulator } from '../sim/simulator';
import { controlIcon } from './components/controlIcon';
import '../styles/videoMode.css';

const cameraKeys = ['angle', 'distance', 'elevation', 'fov', 'roll', 'framing'] as const;
type CameraKey = typeof cameraKeys[number];
const initial = { ...DEFAULT_PHOTO, framing: 0, angle: 154, distance: 8, aperture: 8 };
const moves: Record<string, Partial<PhotoSettings>[]> = {
  Chase: [{}, {}],
  Orbit: [{ angle: 160 }, { angle: 20 }],
  'Low pass': [{ angle: -55, elevation: 4, distance: 9 }, { angle: -135, elevation: 3, distance: 6 }],
  'Crane up': [{ angle: 168, elevation: 8 }, { angle: 195, elevation: 68, distance: 30, fov: 32 }],
  'Front tracking': [{ angle: 8, elevation: 6 }, { angle: 8, elevation: 6 }],
};

export function openVideoMode(root: HTMLElement, sim: Simulator, onClose: () => void) {
  const duration = sim.replayDuration;
  const panel = document.createElement('section');
  const siblings = Array.from(root.children).filter((el): el is HTMLElement => el instanceof HTMLElement && !el.inert);
  for (const sibling of siblings) sibling.inert = true;
  root.classList.add('photo-mode-active');
  panel.className = 'modal-backdrop photo-mode video-mode';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-label', 'Video Mode');
  root.append(panel);
  let start = Math.max(0, duration - 6);
  let end = duration;
  let cursor = start;
  let speed = 1;
  let fps = 30;
  let samples = 1;
  let height = 1080;
  let aspect = 16 / 9;
  let shot = 'Orbit';
  let poses = moves[shot].map(p => ({ ...initial, ...p }));
  let endpoint = 0;
  let look = { ...initial };
  let preset = 'Trackside';
  let easing = 'Smooth';
  let playing = false;
  let animation = 0;
  let job: AbortController | undefined;
  let download = '';
  const canvas = document.getElementById('sim-canvas')!;
  const originalStyle = canvas.style.cssText;
  const tabs = ['Clip', 'Camera', 'Look', 'Export'];
  panel.innerHTML = `
    <div class="photo-tools">
      <header class="photo-masthead">${controlIcon('camera')}<h2>Video Mode</h2></header>
      <nav class="photo-tabs">${tabs.map(tab => `<button class="tab-btn">${tab}</button>`).join('')}</nav>
      <div class="photo-rows"></div>
    </div>
    <div class="video-screen"></div>
    <div class="photo-footer">
      <div class="video-timeline">
        <button data-play>Play</button>
        <input type="range" aria-label="Replay time" step="0.001" min="0" max="${duration}">
        <output></output>
      </div>
      <p class="photo-status" role="status"></p>
      <div class="photo-actions">
        <button data-back>Back</button><button data-preview>Preview</button>
        <a hidden download>Save video</a>
        <button class="photo-shutter">Export</button>
      </div>
    </div>`;
  const get = <T extends HTMLElement>(selector: string) => panel.querySelector<T>(selector)!;
  const rows = get('.photo-rows');
  const play = get('button[data-play]');
  const scrub = get<HTMLInputElement>('.video-timeline input');
  const status = get('.photo-status');
  const save = get<HTMLAnchorElement>('a');
  const submit = get<HTMLButtonElement>('.photo-shutter');
  const size = () => height * aspect >= height ? [Math.round(height * aspect / 2) * 2, height]
    : [height, Math.round(height / aspect / 2) * 2];
  const frames = () => Math.max(1, Math.round((end - start) * fps / speed));

  function fit() {
    const box = get('.video-screen').getBoundingClientRect();
    const width = Math.min(box.width, box.height * aspect);
    Object.assign(canvas.style, { left: box.left + (box.width - width) / 2 + 'px',
      top: box.top + (box.height - width / aspect) / 2 + 'px', width: width + 'px', height: width / aspect + 'px' });
  }

  function pose(t: number) {
    const settings = { ...look };
    const blend = easing === 'Smooth' ? t * t * (3 - 2 * t) : t;
    for (const key of cameraKeys) settings[key] = poses[0][key] + (poses[1][key] - poses[0][key]) * blend;
    return settings;
  }

  function draw() {
    if (job) return;
    cursor = Math.min(end, Math.max(start, cursor));
    scrub.value = String(cursor);
    get('output').textContent = `${((cursor - start) / speed).toFixed(2)} / ${(frames() / fps).toFixed(2)} s`;
    scrub.style.background = `linear-gradient(to right,#425052 ${100 * start / duration}%,var(--photo-accent) 0 ${100 * end / duration}%,#425052 0)`;
    sim.showVideoFrame(cursor, pose((cursor - start) / (end - start)));
  }

  function stop() {
    cancelAnimationFrame(animation);
    playing = false;
    play.textContent = 'Play';
  }

  play.onclick = () => {
    if (playing) return stop();
    if (cursor >= end) cursor = start;
    const from = cursor;
    const now = performance.now();
    playing = true;
    play.textContent = 'Pause';
    function tick(time: number) {
      cursor = from + Math.max(0, time - now) * 0.001 * speed;
      draw();
      if (cursor >= end) stop();
      else animation = requestAnimationFrame(tick);
    }
    animation = requestAnimationFrame(tick);
  };
  scrub.oninput = () => {
    stop();
    cursor = scrub.valueAsNumber;
    draw();
  };

  function select(label: string, options: string[], value: string, change: (value: string) => void) {
    const row = document.createElement('label');
    row.className = 'photo-row';
    row.textContent = label;
    const input = document.createElement('select');
    for (const item of options) input.add(new Option(item, item));
    input.value = value;
    input.onchange = () => {
      stop();
      change(input.value);
      draw();
    };
    row.append(input);
    rows.append(row);
  }

  function range(label: string, value: number, min: number, max: number, step: number,
    change: (value: number) => void, unit = '') {
    const row = document.createElement('label');
    row.className = 'photo-row';
    row.innerHTML = label + `<span class="photo-range"><input type="range" aria-label="${label}" min="${min}" max="${max}" step="${step}" value="${value}"><output></output></span>`;
    const input = row.querySelector('input')!;
    const update = () => {
      input.style.setProperty('--photo-fill', 100 * (input.valueAsNumber - min) / (max - min) + '%');
      row.querySelector('output')!.textContent = input.value + unit;
    };
    input.oninput = () => {
      stop();
      change(input.valueAsNumber);
      if (label === 'In') input.value = String(start);
      if (label === 'Out') input.value = String(end);
      update();
      draw();
    };
    update();
    rows.append(row);
  }

  function hint(message: string) {
    const p = document.createElement('p');
    p.textContent = message;
    rows.append(p);
  }

  function controls(tab: string) {
    rows.replaceChildren();
    for (const btn of panel.querySelectorAll<HTMLButtonElement>('.tab-btn')) {
      btn.classList.toggle('active', btn.textContent === tab);
      btn.onclick = () => controls(btn.textContent!);
    }
    if (tab === 'Clip') {
      range('In', start, 0, duration - 0.1, 0.01, n => {
        start = Math.min(n, end - 0.1);
        cursor = start;
      }, ' s');
      range('Out', end, 0.1, duration, 0.01, n => {
        end = Math.max(n, start + 0.1);
        cursor = end;
      }, ' s');
      select('Playback speed', ['0.25', '0.5', '0.75', '1', '1.5', '2'].map(n => n + '×'), speed + '×', v => speed = parseFloat(v));
      select('Camera move', Object.keys(moves), shot, v => {
        shot = v;
        poses = moves[v].map(p => ({ ...initial, ...p }));
        cursor = start;
      });
      select('Motion', ['Smooth', 'Linear'], easing, v => easing = v);
      hint(`Last ${duration.toFixed(2)} s of driving. Trim the clip, then set the camera at each end.`);
    } else if (tab === 'Camera') {
      select('Edit camera', ['Start', 'End'], endpoint ? 'End' : 'Start', v => {
        endpoint = Number(v === 'End');
        controls(tab);
      });
      cursor = endpoint ? end : start;
      stop();
      draw();
      const lens = (key: CameraKey, label: string, min: number, max: number, step = 1, unit = '°') =>
        range(label, poses[endpoint][key], min, max, step, n => {
          poses[endpoint][key] = n;
          cursor = endpoint ? end : start;
        }, unit);
      lens('angle', 'Orbit', -360, 360);
      lens('elevation', 'Elevation', -10, 89);
      lens('distance', 'Distance', 2, 50, 0.1, ' m');
      lens('fov', 'Field of view', 12, 95);
      lens('roll', 'Roll', -90, 90);
      lens('framing', 'Framing', -0.8, 0.8, 0.05, '');
      const copy = document.createElement('button');
      copy.className = 'photo-row-action';
      copy.textContent = 'Copy to ' + (endpoint ? 'start' : 'end');
      copy.onclick = () => { poses[1 - endpoint] = { ...poses[endpoint] }; draw(); };
      rows.append(copy);
    } else if (tab === 'Look') {
      select('Preset', [...Object.keys(PHOTO_PRESETS), 'Custom'], preset, v => {
        preset = v;
        if (v in PHOTO_PRESETS) look = { ...PHOTO_PRESETS[v as keyof typeof PHOTO_PRESETS] };
        controls(tab);
      });
      const custom = () => {
        preset = 'Custom';
        rows.querySelector('select')!.value = preset;
      };
      select('Light', ['session', 'daylight', 'golden-hour'], look.lighting, v => {
        look.lighting = v as PhotoSettings['lighting'];
        custom();
      });
      function grade(key: 'aperture' | 'exposure' | 'contrast' | 'color' | 'temperature' | 'bloom' | 'vignette' | 'shutter',
        label: string, min: number, max: number, step = 1) {
        range(label, look[key], min, max, step, n => { look[key] = n; custom(); });
      }
      grade('aperture', 'Aperture', 1.8, 22, 0.1);
      grade('shutter', 'Shutter 1/s', 15, 2000, 5);
      grade('exposure', 'Exposure', -2, 2, 0.05);
      grade('contrast', 'Contrast', -100, 100);
      grade('color', 'Saturation', -100, 100);
      grade('temperature', 'Temperature', -100, 100);
      grade('bloom', 'Bloom', 0, 100);
      grade('vignette', 'Vignette', 0, 100);
    } else {
      select('Frame', ['16:9', '9:16', '1:1', '2.4:1'], aspect === 16/9 ? '16:9' : aspect === 9/16 ? '9:16' : aspect === 1 ? '1:1' : '2.4:1', v => {
        const [w, h] = v.split(':').map(Number);
        aspect = w / h;
        controls(tab);
      });
      select('Short edge', ['720', '1080', '1440', '2160'], String(height), v => {
        height = Number(v);
        controls(tab);
      });
      select('Frame rate', ['24', '30', '60'], String(fps), v => {
        fps = Number(v);
        controls(tab);
      });
      select('Edge quality', ['Single', '4×', '16×'], samples === 1 ? 'Single' : samples + '×', v => {
        samples = parseInt(v) || 1;
      });
      sim.setVideoSize(size()[0], size()[1]);
      fit();
      hint(`${size().join(' × ')} · High graphics · ${frames()} frames · Silent MP4 or WebM`);
      hint('Keep this tab open. Rendering can take longer than playback. For slower laptops, try 720p at 30 fps.');
    }
  }

  function preview() {
    panel.classList.toggle('video-clean');
    get('[data-preview]').textContent = panel.classList.contains('video-clean') ? 'Edit' : 'Preview';
    fit();
  }
  get('[data-preview]').onclick = preview;
  const observer = new ResizeObserver(fit);
  observer.observe(get('.video-screen'));

  submit.onclick = async () => {
    if (job) return job.abort();
    stop();
    job = new AbortController();
    panel.classList.add('video-busy');
    save.hidden = true;
    status.textContent = 'Preparing high graphics…';
    submit.textContent = 'Cancel';
    const [width, pixels] = size();
    const count = frames();
    try {
      const blob = await sim.exportVideo(width, pixels, fps, count, samples, i => {
        const t = i / count;
        sim.showVideoFrame(start + t * (end - start), pose(t));
      }, done => {
        status.textContent = `Rendering ${done} / ${count} · ${Math.floor(done * 100 / count)}%`;
      }, job.signal);
      if (job.signal.aborted || !panel.isConnected) return;
      if (download) URL.revokeObjectURL(download);
      download = URL.createObjectURL(blob);
      save.href = download;
      save.download = 'Limitline-' + Date.now() + (blob.type.includes('mp4') ? '.mp4' : '.webm');
      save.hidden = false;
      status.textContent = 'Ready to save · ' + (blob.size / 1e6).toFixed(1) + ' MB';
      save.click();
    } catch (error) {
      status.textContent = job.signal.aborted ? 'Export cancelled.' : error instanceof Error ? error.message : 'Export failed.';
    } finally {
      job = undefined;
      panel.classList.remove('video-busy');
      submit.textContent = 'Export';
      if (panel.isConnected) draw();
    }
  };

  function onKey(event: KeyboardEvent) {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (job) job.abort();
    else if (panel.classList.contains('video-clean')) preview();
    else close();
  }
  function close() {
    stop();
    job?.abort();
    observer.disconnect();
    document.removeEventListener('keydown', onKey, true);
    if (download) setTimeout(() => URL.revokeObjectURL(download), 30000);
    panel.remove();
    canvas.style.cssText = originalStyle;
    root.classList.remove('photo-mode-active');
    for (const item of siblings) item.inert = false;
    sim.endPhotoMode();
    onClose();
  }
  get('[data-back]').onclick = close;
  document.addEventListener('keydown', onKey, true);
  controls('Clip');
  sim.setVideoSize(size()[0], size()[1]);
  fit();
  draw();
  play.focus();
  return close;
}
