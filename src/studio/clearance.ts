import type { TrackSpline } from '../track/trackSpline';

type Point = { x: number; z: number; y?: number };
type Strip = { vertices: Point[]; s: number; pit: boolean };
export type Conflict = { position: Point; message: string };

function side(a: Point, b: Point, p: Point) {
  return (b.x - a.x) * (p.z - a.z) - (b.z - a.z) * (p.x - a.x);
}

// A separating edge on either convex strip means the interiors are disjoint.
// Shared seams (including the finish line) have zero area and are allowed.
function separates(a: Point[], b: Point[]) {
  return a.some((p, i) => {
    const q = a[(i + 1) % 4];
    return b.every(v => side(p, q, v) >= -1e-7);
  });
}

export function pavementConflict(track: TrackSpline): Conflict | undefined {
  const cells = new Map<number, Strip[]>();
  const { totalLength, samples, pitLength, pitLane } = track;
  function allowedJoin(road: number, pit: number) {
    const limits = pitLane.speedControl;
    if (!limits) return false;
    const entry = pit < limits[0];
    if (!entry && pit <= limits[1]) return false;
    const gap = Math.abs(road - (entry ? pitLane.entryS : pitLane.exitS));
    return Math.min(gap, totalLength - gap) <= (entry ? pit : pitLength - pit) * 1.5 + 22;
  }
  function insert(vertices: Point[], s: number, pit: boolean): Conflict | undefined {
    const strip = { vertices, s, pit };
    const deck = vertices.map(v => v.y ?? 0);
    const low = Math.min(...deck), high = Math.max(...deck);
    const position = { x: (vertices[0].x + vertices[1].x) / 2, z: (vertices[0].z + vertices[1].z) / 2 };
    const label = pit ? 'Pit lane' : 'Road';
    if (vertices.some((v, i) => side(v, vertices[(i+1)%4], vertices[(i+2)%4]) >= 0)) {
      return { position, message: label + ' overlaps itself at ' + Math.round(s) + ' m. Widen the bend.' };
    }
    const xs = vertices.map(v => Math.floor(v.x / 16)), zs = vertices.map(v => Math.floor(v.z / 16));
    for (let x = Math.min(...xs); x <= Math.max(...xs); x++) {
      for (let z = Math.min(...zs); z <= Math.max(...zs); z++) {
        const key = x * 65536 + z;
        const bucket = cells.get(key);
        if (!bucket) { cells.set(key, [strip]); continue; }
        for (const other of bucket) {
          if (pit !== other.pit && allowedJoin(other.s, s)) continue;
          // Require clearance across the entire banked strip, including its lower edge.
          if (other.vertices.every(v => (v.y ?? 0) > high + 4.5) ||
              other.vertices.every(v => (v.y ?? 0) < low - 4.5)) continue;
          if (separates(vertices, other.vertices) || separates(other.vertices, vertices)) continue;
          return { position, message: label + ' overlaps ' + (other.pit ? 'pit lane' : 'road') +
            ' at ' + Math.round(s) + ' m / ' + Math.round(other.s) + ' m.' };
        }
        bucket.push(strip);
      }
    }
  }
  const edges = samples.map(({ pos, right, halfWidth }) => [-halfWidth, halfWidth].map(d =>
    ({ x: pos.x + right.x * d, y: pos.y + right.y * d, z: pos.z + right.z * d })));
  for (let i = 0; i < samples.length; i++) {
    const [a, b] = edges[i], [c, d] = edges[(i + 1) % edges.length];
    const issue = insert([a,b,d,c], samples[i].s, false);
    if (issue) return issue;
  }
  if (!pitLength) return;
  const count = Math.ceil(pitLength / 1.5);
  let previous: Point[] = [];
  for (let i = 0; i <= count; i++) {
    const s = pitLength * i / count;
    const row = [-track.getPitLaneHalfWidth(s), track.getPitApronWidth(s) + track.getPitGarageDepth(s)]
      .map(d => track.getPitStation(s, track.pitSide * d)!.position);
    if (track.pitSide < 0) row.reverse();
    if (i) {
      const issue = insert([previous[0],previous[1],row[1],row[0]], s - pitLength / count / 2, true);
      if (issue) return issue;
    }
    previous = row;
  }
}
