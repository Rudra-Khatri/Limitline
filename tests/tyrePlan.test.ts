import { expect, it } from 'vitest';
import { strategies, scheduledCompound } from '../src/sim/tyrePlan';
import { RaceSteward } from '../src/sim/raceControl';

it('keeps every dry and rain strategy legal from sprint to full distance',()=>{
  for (const wetness of [0,0.34,0.78]) for (let laps=2;laps<=44;laps++) {
    for (const plan of strategies(wetness,laps)) {
      const steward=new RaceSteward();
      steward.recordCompound(plan.start);
      let previous=0;
      for (const stop of plan.stops) {
        expect(stop.lap).toBeGreaterThan(previous);
        expect(stop.lap).toBeLessThan(laps);
        previous=stop.lap;
        steward.recordCompound(stop.compound);
      }
      expect(laps <= 5 || steward.tyreRuleMet).toBe(true);
    }
  }
});
it('calls the correct set once per completed stint and skips final-lap requests',()=>{
  const plan=strategies(0,10).find(p=>p.stops.length===2)!;
  expect(scheduledCompound(plan,0,2,10)).toBeUndefined();
  expect(scheduledCompound(plan,0,3,10)).toBe('medium');
  expect(scheduledCompound(plan,1,4,10)).toBeUndefined();
  expect(scheduledCompound(plan,1,7,10)).toBe('soft');
  expect(scheduledCompound(plan,1,10,10)).toBeUndefined();
  expect(scheduledCompound(plan,2,9,10)).toBeUndefined();
});
