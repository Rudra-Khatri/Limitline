import { writeFileSync } from 'node:fs';
import { districtRoutes } from '../src/track/districtRoutes';
import catalog from './roomCatalog.json';
const timing:Record<string,typeof catalog.timing.buddh> = catalog.timing;
for (const {id,lengthM,corners} of districtRoutes) {
  const split = (fraction:number) => corners.reduce((a,b)=>Math.abs(a-lengthM*fraction)<Math.abs(b-lengthM*fraction)?a:b)-40;
  timing[id]={lengthM,s1:split(1/3),s2:split(2/3)};
}
catalog.circuits=Object.keys(timing);
writeFileSync('scripts/roomCatalog.json',JSON.stringify(catalog,null,2)+'\n');
