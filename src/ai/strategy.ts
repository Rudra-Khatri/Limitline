import type { VehiclePhysics } from '../physics/vehiclePhysics';

export const SPRINT_LAPS = 5;

export function pitWindow(total: number, id: number) {
  const open = Math.ceil(total * 0.4);
  const close = Math.min(total - 2, Math.max(open + 1, Math.floor(total * 0.65)));
  // Adjacent roster IDs share a box. Rotate the team's first stop across the window.
  const width = close - open + 1;
  const team = Math.floor(id / 2);
  const first = Math.floor(((team * 0.618034) % 1) * width);
  return { open, close, target: open + (first + (id % 2) * Math.min(2, width - 1)) % width };
}

export function criticalDamage(car: VehiclePhysics) {
  const d = car.damage;
  return Math.max(...d.suspension, d.frontWing, d.rearWing, d.floor) >= .68;
}

export class StintPlan {
  private start = 0;
  private fuel: number;
  private readonly window;

  constructor(private readonly total: number, id: number, fuel: number) {
    this.window = pitWindow(total, id);
    this.fuel = fuel;
  }

  private burn(car: VehiclePhysics, distance: number) {
    return (this.fuel - car.powertrain.fuelKg) / Math.max(0.75, distance - this.start);
  }

  shouldBox(car: VehiclePhysics, lap: number, distance: number, stops: number, wet: boolean, busy: boolean) {
    if (criticalDamage(car)) return true;
    if (this.total <= SPRINT_LAPS) return false;
    const remaining = this.total - distance;
    const rate = this.burn(car, distance);
    const fuel = car.powertrain.fuelKg;
    if (fuel < rate * Math.min(remaining, 1.15)) return true;
    if (lap > this.total - 2 || distance - this.start < 0.75) return false;
    let wear = 0;
    for (const tyre of car.tyreStates) wear = Math.max(wear, tyre.wear);
    const { open, close, target } = this.window;
    const projected = wear * (this.total - this.start) / (distance - this.start);
    const due = !stops && !wet && lap >= target;
    const worn = wear >= 0.75 || (lap >= open && wear > 0.55 && projected > 0.95);
    const low = fuel < rate * remaining && (lap >= target || fuel < rate * 2.1);
    return (due || worn || low) && (!busy || lap >= close || wear > 0.9);
  }

  service(car: VehiclePhysics, distance: number) {
    if (this.total <= SPRINT_LAPS) return;
    const needed = this.burn(car, distance) * (this.total - distance) * 1.08;
    car.powertrain.fuelKg = Math.max(car.powertrain.fuelKg, Math.min(110, needed));
    this.fuel = car.powertrain.fuelKg;
    this.start = distance;
  }
}
