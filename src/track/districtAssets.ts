import measurements from './districtModels.json';

const families = ['CornerPost','Crossing','Kerb8','Runoff8','SectorBeacon','SectorStand','ServiceIsland','Wall8'];
const mapped: Record<string,string> = {'01':'buddh','02':'red-bull-ring','03':'albert-park'};
export const districts: Record<string,Record<string,string>> = {};
export const detailPairs = new Set<string>();
export const districtModels = Object.fromEntries(measurements.map(row => {
  const [path,width,height,depth] = row as [string,number,number,number];
  const parts = path.split('/');
  const asset = parts.pop()!;
  const folder = parts.at(-1)!;
  const [number,city] = folder.split('_');
  const id = folder+'-'+asset;
  if (city) {
    const venue = mapped[number] ?? 'district-'+number;
    const key = families.includes(asset) ? asset : 'Landmark';
    (districts[venue] ??= {})[key] = id;
    if (['Landmark','CornerPost','Crossing','SectorStand'].includes(key)) detailPairs.add(id);
  }
  const category = asset === 'Wall8' || /^Turn\d+$/.test(asset) ? 'District barriers' :
    city ? 'District '+number+' · '+city : 'Circuit equipment';
  return [id,{name:(city ? city+' · ' : '')+asset.replace(/([a-z])([A-Z])/g,'$1 $2'),
    width,height:Math.max(height,0.01),depth,category,color:'#7ac4c8',file:'circuit/'+path+'.glb'}];
}));

export const paddock = ['Podium','Scrutineering','ToolChest','FlightCases','PowerCabinet','FirePoint',
  'TyreTrolley','BottleCart','RollingCase','QueueRail','AccessGate8','Plain8','BoomGate','RoadClosed','ChevronBollard'];
export const turnPanel = (i:number) => 'Shared-Turn'+String(i+1).padStart(2,'0');
