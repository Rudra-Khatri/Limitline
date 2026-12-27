interface WorkshopCamera {
  orbitShowroom(dx: number, dy: number): void;
  zoomShowroom(amount: number): void;
  resetShowroomView(): void;
}

export function bindWorkshopOrbit(frame: HTMLElement, camera: WorkshopCamera): () => void {
  const events = new AbortController();
  const options = { signal: events.signal };
  const pointers = new Map<number, { x: number; y: number }>();
  let pinch = 0;
  const distance = () => {
    const [a, b] = pointers.values();
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };
  frame.addEventListener('pointerdown', event => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    frame.focus({ preventScroll: true });
    frame.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    pinch = distance();
    frame.classList.add('orbit-dragging');
  }, options);
  frame.addEventListener('pointermove', event => {
    const previous = pointers.get(event.pointerId);
    if (!previous) return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size === 1) {
      camera.orbitShowroom(-(event.clientX - previous.x) * .008, (event.clientY - previous.y) * .007);
    } else {
      const next = distance();
      if (pinch > 4 && next > 4) camera.zoomShowroom(Math.log(pinch / next));
      pinch = next;
    }
  }, options);
  const release = (event: PointerEvent) => {
    pointers.delete(event.pointerId);
    pinch = distance();
    if (!pointers.size) frame.classList.remove('orbit-dragging');
  };
  frame.addEventListener('lostpointercapture', release, options);
  frame.addEventListener('pointerup', release, options);
  frame.addEventListener('pointercancel', release, options);
  frame.addEventListener('wheel', event => {
    event.preventDefault();
    camera.zoomShowroom(Math.max(-.24, Math.min(.24, event.deltaY * (event.deltaMode ? .025 : .0015))));
  }, { ...options, passive: false });
  frame.addEventListener('keydown', event => {
    const steps: Record<string, [number, number]> = { ArrowLeft: [.14, 0], ArrowRight: [-.14, 0], ArrowUp: [0, .10], ArrowDown: [0, -.10] };
    const step = steps[event.key];
    if (step) camera.orbitShowroom(...step);
    else if (event.key === '+' || event.key === '=') camera.zoomShowroom(-.12);
    else if (event.key === '-') camera.zoomShowroom(.12);
    else if (event.key === 'Home') camera.resetShowroomView();
    else return;
    event.preventDefault();
    event.stopPropagation();
  }, options);
  return () => events.abort();
}
