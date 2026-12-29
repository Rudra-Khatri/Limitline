import { expect, it } from 'vitest';
import { reviewLayout } from '../src/studio/layoutReview';
import { createProject, buildStudioTrack } from '../src/studio/project';
import { forestRegion } from '../src/track/forestCards';
import { buildVenueRunoffPaint } from '../src/track/venueRunoff';

it('rates bends and rewards passing room on the same layout', () => {
  const draft = createProject('technical');
  const review = reviewLayout(buildStudioTrack(draft));
  expect(new Set(review.bands)).toEqual(new Set([-1,0,1,2]));
  for (const p of draft.points) p.width = 7;
  const narrow = reviewLayout(buildStudioTrack(draft));
  expect(narrow.raceability).toBeLessThan(review.raceability);
  expect(narrow.cornering).toBe(review.cornering);
});

it('opens the outside apron across the corner and respects manual paving', () => {
  const draft = createProject('club');
  const track = buildStudioTrack(draft);
  const widths = track.samples.map(s => track.apronWidth(s, (s.cornerCurvature ?? 0) > 0 ? -1 : 1));
  expect(Math.max(...widths)).toBeGreaterThan(6);
  expect(buildVenueRunoffPaint(track, 'studio')?.geometry.getAttribute('position').count).toBeGreaterThan(100);
  for (const point of draft.points) point.pavedLeft = 0;
  const manual = buildStudioTrack(draft);
  expect(manual.samples.every(s => manual.apronWidth(s,-1) === 0)).toBe(true);
});

it('selects regional sheets and lets the author override the local mix', () => {
  expect(forestRegion('district-28')).toBe('buddh');
  expect(forestRegion('district-09')).toBe('red-bull-ring');
  expect(forestRegion('district-09','eucalyptus')).toBe('albert-park');
  expect(forestRegion('district-09','autumn')).toBeUndefined();
});
