import { clamp } from '../core/math';

export const AI_CONFIG = {
  gt3: { gripG: 1.09, aero: 0.00045, brakeG: 0.88, aeroBrake: 0.006, laneRate: 3, gap: 2.65, headway: 0.17, rain: 0.36 },
};

export const DIFFICULTY_PRESETS = [
  { skill: 0.78, label: 'Beginner', pace: 0.825, spread: 0.025, braking: 0.73, exit: 0.54, aggression: 0.21, variance: 0.024 },
  { skill: 0.88, label: 'Intermediate', pace: 0.89, spread: 0.023, braking: 0.82, exit: 0.68, aggression: 0.4, variance: 0.015 },
  { skill: 0.96, label: 'Pro', pace: 0.945, spread: 0.015, braking: 0.91, exit: 0.84, aggression: 0.65, variance: 0.008 },
  { skill: 1.02, label: 'Expert', pace: 0.97, spread: 0.012, braking: 0.96, exit: 0.92, aggression: 0.78, variance: 0.004 },
  { skill: 1.08, label: 'Legend', pace: 0.99, spread: 0.01, braking: 0.99, exit: 0.99, aggression: 0.91, variance: 0.002 },
];

export interface AiProfile {
  name: string;
  skill: number;
  aggression?: number;
}

export function driverProfile(input: AiProfile, slot = 0) {
  const tier = DIFFICULTY_PRESETS.reduce((best, p) =>
    Math.abs(input.skill - p.skill) < Math.abs(input.skill - best.skill) ? p : best);
  let seed = Math.imul(slot + 1, 0x9e3779b1);
  for (const c of input.name) seed = Math.imul(seed ^ c.charCodeAt(0), 16777619);
  const variation = () => ((seed = Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2147483648 - 1;
  return {
    ...input,
    basePace: tier.pace + tier.spread * variation(),
    brakingSkill: Math.min(1, tier.braking + variation() * 0.03),
    cornerExitConfidence: Math.min(1, tier.exit + variation() * 0.04),
    aggression: clamp(input.aggression ?? tier.aggression + variation() * 0.11, 0, 1),
    consistency: 1 - tier.variance * (1 + variation() * 0.4),
    preferredLineOffset: variation() * 0.42,
    lapPhase: variation() * Math.PI,
  };
}
