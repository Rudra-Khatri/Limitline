import { describe, expect, it } from 'vitest';
import { buildStudioTrack, createProject, fitPit, roadPoint, trackIssue } from '../src/studio/project';
import { constructionSnap } from '../src/studio/snapping';
import { pavementConflict } from '../src/studio/clearance';

describe('Studio construction', () => {
  it.each(['oval','coastal'] as const)('keeps %s driveable', template => {
    const project = createProject(template);
    expect(trackIssue(project, buildStudioTrack(project))).toBeUndefined();
  });

  it.each(['open','club','grand-prix'] as const)('fits a clear %s pit and leaves the original untouched', style => {
    const project = createProject();
    const pit = fitPit(project, buildStudioTrack(project), style);
    expect(pit?.garageStyle).toBe(style);
    expect(project.pit).toBeUndefined();
    const draft = { ...project, pit };
    const track = buildStudioTrack(draft);
    expect(track.pitLane.boxes).toBeDefined();
    expect(trackIssue(draft, track)).toBeUndefined();
  });

  it('checks full-width pavement including sub-metre side incursions', () => {
    const project = createProject('blank');
    project.points = [[-300,-100],[-220,-100],[-100,-32],[0,-6],[100,-32],[220,-100],[300,-100],
      [370,0],[300,100],[220,100],[100,32],[0,6],[-100,32],[-220,100],[-300,100],[-370,0]]
      .map(([x,z]) => roadPoint(x,z));
    for (const point of project.points) point.width = 12.4;
    expect(pavementConflict(buildStudioTrack(project))).toBeDefined();
    for (const point of project.points) point.width = 8;
    expect(pavementConflict(buildStudioTrack(project))).toBeUndefined();
  });

  it.each([6, 32])('honors %i metre width in the driving geometry', width => {
    const project = createProject();
    for (const p of project.points) p.width = width;
    expect(buildStudioTrack(project).samples.every(p => p.width === width)).toBe(true);
  });

  it('extends a rotated straight and preserves the height of the target', () => {
    const guide = constructionSnap({ x: 60.2, y: 14, z: 80 }, { x: 30, z: 40 }, { x: 0, z: 0 }, 1, 0, 5);
    expect(guide?.label).toContain('Straight');
    expect(guide?.position).toEqual({ x: 60, y: 14, z: 80 });
  });
});
