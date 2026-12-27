import { gripUse } from '../physics/contactMetrics';
import { clamp, smoothstep } from '../core/math';
import type { VehicleTelemetry } from '../core/types';

/** Continuous sound controls driven by the energy at the contact patch and the air speed. */
export function createDrivingAcoustics() {
  return {
    combinedSlip: 0, road: 0, scrub: 0, axleTone: 0, groan: 0,
    wheelspin: 0, lockup: 0, squeal: 0, cornerLoad: 0, squealAngle: 0,
    treadPulse: 0, treadFrequency: 0, brakeFriction: 0, gravel: 0, grass: 0,
    kerb: 0, suspension: 0, spray: 0, highSpeedWind: 0, surfacePan: 0,
  };
}

export function drivingAcoustics(car: VehicleTelemetry, wetness: number, out = createDrivingAcoustics()) {
  let combinedSlip = 0;
  let paved = 0;
  let tyreWork = 0;
  let hottestBrakeWork = 0;
  let grass = 0;
  let gravel = 0;
  let kerb = 0;
  let suspensionImpact = 0;
  let curbOrSlipSide = 0;
  let curbOrSlipTotal = 0;
  let longitudinalWork = 0;
  let lockWork = 0;
  let treadPulse = 0;
  let treadFrequency = 0;
  let roadTexture = 0;
  let cornerSlip = 0;
  let scrubLoad = 0;
  let frontScrub = 0, rearScrub = 0;
  let squealAngle = 0;
  let cornerLoad = 0;

  for (let index = 0; index < car.wheels.length; index++) {
    const tyre = car.wheels[index];
    if (!tyre.grounded) continue;
    const support = clamp(tyre.normalLoadN / 3300, 0, 1.6);
    const compression = smoothstep(0.20, 1.8, tyre.suspensionVelocity);
    roadTexture += support * (tyre.surface === 'rubbered' ? 0.64 : tyre.surface === 'concrete' ? 1.24 : 1);
    const flatSpot = Math.min(1, tyre.flatSpot * 4) * support;
    if (flatSpot > treadPulse) {
      treadPulse = flatSpot;
      treadFrequency = Math.abs(tyre.angularVelocity) / (2 * Math.PI);
    }
    suspensionImpact = Math.max(suspensionImpact, compression * support);
    let contactNoise = support * compression;
    if (tyre.surface === 'grass' || tyre.surface === 'gravel' || tyre.surface === 'dirt' || tyre.surface === 'kerb') contactNoise += support * 0.75;
    switch (tyre.surface) {
      case 'grass':
        grass += support;
        break;
      case 'dirt':
      case 'gravel':
        gravel += support;
        break;
      default:
        paved += support;
        if (tyre.surface === 'kerb') kerb += support * (0.4 + 0.6 * compression);
        kerb += support * (tyre.kerbImpulse ?? 0) * 0.65;
        // Combine lateral and longitudinal slip relative to the grip peak.
        const slip = Math.hypot(tyre.slipAngleRad / .12, tyre.slipRatio / .13);
        const motion = smoothstep(1, 12, Math.max(car.speedMs, Math.abs(tyre.wheelSpeedMs)));
        combinedSlip = Math.max(combinedSlip, smoothstep(.28, 1.85, slip) * Math.min(1, support) * motion);
        const work = Math.max(0, (tyre.slipPowerW ?? 0) - 120) * Math.min(1, support);
        tyreWork += work;
        const long = Math.abs(tyre.longForceN * tyre.slipRatio);
        const lateral = Math.abs(tyre.latForceN * Math.tan(clamp(tyre.slipAngleRad, -1.25, 1.25)));
        if (tyre.isLocked) lockWork += work;
        else {
          longitudinalWork += work * long / Math.max(1, long + lateral);
          const angle = Math.abs(tyre.slipAngleRad);
          const lateralSpeed = Math.max(Math.abs(tyre.wheelSpeedMs), car.speedMs * 0.5) * Math.sin(Math.min(angle, Math.PI / 2));
          // The loaded tread starts to groan around 3° before the higher squeal takes over.
          scrubLoad += smoothstep(0.044, 0.135, angle) * support * smoothstep(0.2, 1.4, lateralSpeed);
          const shear = Math.max(0, -tyre.latForceN * (tyre.contactLatMs ?? 0));
          const scrub = smoothstep(0.60, 0.97, gripUse(tyre)) * smoothstep(180, 5400, shear) * Math.min(1, support);
          if (tyre.id === 'FL' || tyre.id === 'FR') frontScrub = Math.max(frontScrub, scrub);
          else rearScrub = Math.max(rearScrub, scrub);
          const tendency = smoothstep(0.045, 0.22, angle) * smoothstep(0.3, 6.0, lateralSpeed) * support;
          if (tendency > cornerSlip) {
            cornerSlip = tendency;
            squealAngle = angle;
          }
          contactNoise += tendency * 0.7;
          const load = smoothstep(0.32, 1.12, Math.abs(tyre.latForceN) / Math.max(600, tyre.normalLoadN)) * support;
          cornerLoad += load;
          contactNoise += load * 0.42;
        }
        contactNoise += smoothstep(900, 12000, work);
        hottestBrakeWork = Math.max(hottestBrakeWork,
          smoothstep(160, 650, tyre.brakeTempC) * smoothstep(1800, 27000, tyre.brakePowerW ?? 0));
    }
    curbOrSlipSide += index % 2 === 0 ? -contactNoise : contactNoise;
    curbOrSlipTotal += contactNoise;
  }

  const speed = Math.max(0, car.speedMs);
  const moving = smoothstep(2, 18, speed);
  const reverse = car.gear < 0;
  const slip = smoothstep(900, 21000, tyreWork);
  const wake = smoothstep(0.025, 0.75, car.slipstreamGain) * smoothstep(20, 57, speed);
  const highSpeedAir = clamp((speed * speed - 50 ** 2) / (92 ** 2 - 50 ** 2), 0, 1);
  const film = smoothstep(0.16, 0.85, wetness);
  const scrub = reverse ? 0 : slip * (1 - 0.57 * film);
  out.combinedSlip = combinedSlip * (1 - .58 * film);
  out.road = clamp(roadTexture * 0.25, 0, 1) * smoothstep(1.5, 73, speed);
  out.scrub = scrub;
  out.axleTone = reverse ? 0 : frontScrub - rearScrub;
  out.groan = reverse ? 0 : clamp(scrubLoad * 0.35 + 0.26 * Math.max(frontScrub, rearScrub), 0, 1) * moving * (1 - 0.60 * film);
  out.wheelspin = scrub * (longitudinalWork / Math.max(1, tyreWork));
  out.lockup = scrub * (lockWork / Math.max(1, tyreWork));
  out.squeal = reverse ? 0 : clamp(cornerSlip, 0, 1) * (1 - 0.65 * film);
  out.cornerLoad = reverse ? 0 : clamp(cornerLoad * 0.32, 0, 1) * moving * (1 - 0.54 * film);
  out.squealAngle = squealAngle;
  out.treadPulse = treadPulse * moving;
  out.treadFrequency = treadFrequency;
  out.brakeFriction = reverse ? 0 : hottestBrakeWork * moving;
  out.gravel = moving * Math.min(1, gravel * 0.5);
  out.grass = moving * Math.min(1, grass * 0.5);
  out.kerb = moving * Math.min(1, kerb * 0.52);
  out.suspension = smoothstep(0.19, 1.33, suspensionImpact) * moving;
  out.spray = film * Math.min(1, paved * 0.28) * smoothstep(5, 55, speed);
  out.highSpeedWind = highSpeedAir * (1 - 0.45 * wake);
  out.surfacePan = curbOrSlipSide / Math.max(1, curbOrSlipTotal);
  return out;
}
