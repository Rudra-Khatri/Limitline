import { buildStudioTrack, createProject, MAX_POINTS, MIN_ROAD_POINTS, roadPoint, trackIssue,
  WORLD_LIMIT, withinLengthLimit, type StudioProject } from './project';

const columns = ['x','y','z','width','bankingDeg','runoffLeft','runoffRight',
  'pavedLeft','pavedRight','gravelLeft','gravelRight'] as const;
const limits = [[-WORLD_LIMIT,WORLD_LIMIT],[-100,200],[-WORLD_LIMIT,WORLD_LIMIT],[6,32],
  [-22,22],[4,150],[4,150],[0,150],[0,150],[0,1],[0,1]];

export function exportRoadCsv(project: StudioProject) {
  return [columns.join(','), ...project.points.map(point => columns.map(key => {
    const value = point[key];
    return typeof value === 'boolean' ? Number(value) : value;
  }).join(','))].join('\r\n') + '\r\n';
}

/** Local Cartesian metres, one control per station. No implicit rescaling or re-projection. */
export function importRoadCsv(text: string, name: string): StudioProject {
  if (text.length > 1_000_000) throw new Error('Road CSV is too large.');
  const [header,...rows] = text.trim().split(/\r?\n/);
  const fields = header.split(',').map(cell => cell.trim());
  if (fields.length < 4 || fields.some((key,i) => key !== columns[i])) {
    throw new Error('Start with x,y,z,width in metres. Export Road CSV for all optional columns.');
  }
  if (rows.length < MIN_ROAD_POINTS || rows.length > MAX_POINTS) {
    throw new Error(`Use ${MIN_ROAD_POINTS}–${MAX_POINTS} stations. Omit the repeated finish point.`);
  }
  const project = createProject('blank');
  project.name = name.replace(/\.csv$/i,'').trim().slice(0,60) || 'Survey';
  project.points = rows.map((line,index) => {
    const cells = line.split(',').map(cell => cell.trim());
    const row = index + 2;
    if (cells.length !== fields.length) throw new Error(`CSV row ${row} has the wrong number of columns.`);
    const point = roadPoint(0,0);
    cells.forEach((cell,i) => {
      if (!cell && i >= 4) return;
      const key = columns[i], value = Number(cell), [min,max] = limits[i];
      const flag = key === 'gravelLeft' || key === 'gravelRight';
      if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(cell) ||
          !Number.isFinite(value) || value < min || value > max || flag && !Number.isInteger(value)) {
        throw new Error(`CSV row ${row} needs ${key} within ${min} to ${max}.`);
      }
      if (flag) point[key] = Boolean(value);
      else point[key] = value;
    });
    return point;
  });
  if (!withinLengthLimit(project.points)) throw new Error('Maximum circuit length is 14 km.');
  const issue = trackIssue(project, buildStudioTrack(project));
  if (issue) throw new Error(issue);
  return project;
}
