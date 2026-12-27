// Measurements supplied with World Circuits. Both detail levels use a common pivot.
export const worldVenues: Record<string,string> = {
  'district-04':'Monaco_Yacht', 'district-05':'Suzuka_Wheel', 'district-06':'Austin_Ribbon',
  'district-07':'Silverstone_Wing', 'district-08':'Bahrain_Tower',
  'red-bull-ring': 'Spielberg_Lodge', 'albert-park': 'Melbourne_Club', buddh: 'Buddh_FanBridge',
};

const dimensions: [string, number, number, number][] = [
  ['Austin_Ribbon', 17.425, 72.693, 18.103],
  ['Bahrain_Tower', 25.4, 48.18, 25.4],
  ['Buddh_FanBridge', 34.033, 18.51, 6.68],
  ['Melbourne_Club', 33.0, 15.0, 16.278],
  ['Monaco_Yacht', 38.408, 14.04, 9.02],
  ['Silverstone_Wing', 60.261, 18.752, 23.235],
  ['Spielberg_Lodge', 26.159, 15.155, 15.43],
  ['Suzuka_Wheel', 47.8, 50.719, 14.0],
];
export const worldModels = Object.fromEntries(dimensions.map(([id,width,height,depth]) => [id, {
  name: id.replace('_',' ').replace('FanBridge','Fan bridge'), width, height, depth,
  category: 'World Circuits', color: '#82b9e0', file: 'circuit/Landmarks/' + id + '.glb',
}]));
