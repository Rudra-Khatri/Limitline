import { SPRINT_LAPS } from '../ai/strategy';
import type { TyreCompoundId } from '../core/types';

export interface TyrePlan {
  start: TyreCompoundId;
  stops: { lap:number; compound:TyreCompoundId }[];
}

export function strategies(wetness:number, laps:number): TyrePlan[] {
  const one = (start:TyreCompoundId,compound:TyreCompoundId,fraction:number):TyrePlan =>
    ({start,stops:[{lap:Math.min(laps-1,Math.max(1,Math.round(laps*fraction))),compound}]});
  if (wetness>=0.22) {
    const tyre = wetness>=0.6 ? 'wet' : 'inter';
    const alternate = tyre==='wet' ? 'inter' : 'wet';
    return [{start:tyre,stops:[]},one(tyre,tyre,0.5),one(tyre,alternate,0.6),{start:alternate,stops:[]}];
  }
  const plans = [one('medium','hard',0.45),one('soft','medium',0.36),one('hard','soft',0.68),
    one('medium','soft',0.62),one('soft','hard',0.32),one('hard','medium',0.57)];
  if (laps>=3) plans.push({start:'soft',stops:[{lap:Math.round(laps*0.28),compound:'medium'},
    {lap:Math.round(laps*0.69),compound:'soft'}]});
  if (laps <= SPRINT_LAPS) plans.unshift({ start: 'medium', stops: [] });
  return plans;
}

export function scheduledCompound(plan:TyrePlan|undefined, completedStops:number, lap:number, laps:number) {
  const stop = plan?.stops[completedStops];
  return stop && lap>=stop.lap && lap<laps ? stop.compound : undefined;
}
