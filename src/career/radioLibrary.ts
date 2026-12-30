export type RadioCategory =
  | 'start'
  | 'lap1'
  | 'overtake'
  | 'defense'
  | 'gap'
  | 'pace'
  | 'yellow'
  | 'blue'
  | 'weather'
  | 'tyres'
  | 'fuel'
  | 'pit-window'
  | 'pit-call'
  | 'pit-exit'
  | 'brakes'
  | 'stewards'
  | 'team'
  | 'finish';

export type RadioPriority = 'low' | 'normal' | 'high' | 'critical';

export interface RadioMessage {
  id: string;
  category: RadioCategory;
  priority: RadioPriority;
  text: string;
}

export interface RadioTemplateVars {
  pos?: number;
  gap?: string;
  lap?: number;
  lapsLeft?: number;
  driver?: string;
  compound?: string;
  penalty?: number;
  sector?: number;
  time?: string;
}

export const RADIO_CATEGORY_LABELS: Record<RadioCategory, string> = {
  start: 'Lights Out & Start',
  lap1: 'Opening Lap',
  overtake: 'Overtaking',
  defense: 'Defending Position',
  gap: 'Intervals & Gaps',
  pace: 'Pace & Sectors',
  yellow: 'Yellow Flag & Hazard',
  blue: 'Blue Flag & Traffic',
  weather: 'Weather & Surface',
  tyres: 'Tyres & Degradation',
  fuel: 'Fuel & Energy',
  'pit-window': 'Pit Strategy Window',
  'pit-call': 'Box & Pit Service',
  'pit-exit': 'Pit Exit & Release',
  brakes: 'Brakes & Thermal',
  stewards: 'Track Limits & Stewards',
  team: 'Team Orders & Rivalry',
  finish: 'Last Lap & Flag',
};

const BANK: Record<RadioCategory, readonly [RadioPriority, ...string[]][]> = {
  start: [
    ['normal', 'Lights are up, watch the boards and dump the clutch cleanly.',
      'Hold your line into Turn 1, cold tyres on the outside.',
      'Focus on launch traction, short-shift second if she spins.',
      'Good reaction time on the grid — keep the wheel straight.',
      'Five seconds to sequence, stay on your marks.',
      'Engine temps are green, brakes in the window. Let us go racing.',
      'Watch the dirty side off the launch, defend the inside line.',
      'All clear behind, clean exit out of the box.',
      'Steady throttle on the getaway, avoid the wheelspin.',
      'Keep your eyes down the grid, cars on the left tend to launch deep.',
      'Good launch! Check mirrors before squeezing across.',
      'Clutch bite looks sharp, hold revs steady and breathe.',
      'Keep TC armed through the launch phase, we will tune after Lap 1.',
      'Clean start! Let the pack settle before attacking.',
      'Watch for bunching at the apex, give yourself half a car margin.'],
  ],
  lap1: [
    ['normal', 'Clear left, clear right — settle into your braking markers.',
      'Cold rubber everywhere, brake ten metres earlier into the hairpin.',
      'Position {pos} after Turn 1, nice and tidy.',
      'Stay off the painted kerbs on Lap 1, surface is still slick.',
      'We are through the opening complex cleanly, build rhythm now.',
      'Good survival on the opening lap, everyone is nose to tail.',
      'Mind the turbulence in the braking zone, lift slightly earlier.',
      'Opening lap looks solid. Tyre pressures are climbing into target.',
      'Keep it between the white lines through sector two, let the front bite.',
      'Pack is bunched tightly behind — hit your apexes cleanly.',
      'Still three-wide into the braking zone behind, hold your ground.',
      'Watch the lockup on the inside wheel, tyres are still under 70 degrees.',
      'First sector survived. Start bringing front brake temp up smoothly.',
      'Nice sweep around the outside, clean exit traction.',
      'That is a clean Lap 1 — P{pos}, tyres waking up nicely.'],
  ],
  overtake: [
    ['normal', 'Mega move! Clear past and running P{pos}.',
      'Clean send on the inside, textbook GT3 racecraft.',
      'Good exit — you have the tow down the straight, pick your side.',
      'Closing fast on {driver}, stay tucked in the slipstream.',
      'Switchback is open if he defends deep into the hairpin.',
      'That was clinical. Pull clear of his tow now.',
      'Nicely done! Now hit your marks and break the slipstream.',
      'Brilliant late braking, zero contact, P{pos} is yours.',
      'Use the wider exit kerb on the preceding corner and strike next straight.',
      'Car ahead is sliding out of the slow corners — set up the cutback.',
      'Good move around the outside! Keep the momentum rolling.',
      'You are quicker through the high-speed section, pressure him into a mistake.',
      'Clear track ahead now, show us what the car can really do.',
      'Big dive made stick — keep eyes forward, forget the mirror.',
      'Solid pass for P{pos}, keep tyres clean through this stint.'],
  ],
  defense: [
    ['normal', 'Car behind within a second, cover the inside into the heavy braking zone.',
      'Stay disciplined, make the car wide only once under braking.',
      'Hold the apex line and prioritize the traction off the exit.',
      'He is trying the dummy into the chicane — hold your marker.',
      '{driver} is closing on fresh tyres, defend cleanly and protect your exit.',
      'Mirror check: car right side heading into the corner.',
      'Good defensive placement, forced him to take the long way round.',
      'Remember your braking point — do not get dragged deep by the car behind.',
      'Stay smooth on throttle off the hairpin, do not let him get a run.',
      'He has better straight-line slipstream here, nail the final corner exit.',
      'All clear on the inside, back to racing line.',
      'Close battle, keep it fair and leave a car width at the exit.',
      'Gap back is holding steady, keep hitting every apex.',
      'Strong defense — he is starting to cook his fronts in your dirty air.',
      'Protect P{pos}, we have better pace in the final sector.'],
  ],
  gap: [
    ['low', 'Gap to the car ahead is {gap}, keep chipping away.',
      'Interval behind is {gap}, steady rhythm.',
      'You are P{pos}, gap ahead {gap}, comfortable margin behind.',
      'We are matching the leaders right now — keep this tempo.',
      'Closed half a second in sector two, gap now {gap}.',
      'Leader just posted a solid lap, delta is {gap}.',
      'Gap to {driver} ahead is coming down steadily.',
      'P{pos} with {lapsLeft} laps remaining — manage the margin.',
      'Car behind dropped back out of tow range, breathe easy.',
      'Consistent tenths every lap — you are pulling clear.',
      'Gap holding at {gap}, zero need to overdrive the exit kerbs.',
      'We are the fastest car inside the top five right now.',
      'Two tenths gained through the technical sector, gap {gap}.',
      'Keep stacking clean laps, the gap will come to us.',
      'P{pos} on track, keep feeding clean air to the nose.'],
  ],
  pace: [
    ['normal', 'Purple sector! That is a serious piece of driving.',
      'Personal best lap — car looks planted through the fast sweepers.',
      'Fastest lap of the race so far, mega job.',
      'Nice sector one, keep the steering neat through the chicane.',
      'You found two tenths on the brakes, repeat that marker.',
      'Track is rubbering in fast, pace is picking up every lap.',
      'Green sector two — keep that minimum corner speed up.',
      'Copy, great rhythm. Focus on releasing the brake smoothly at turn-in.',
      'Car looks really hooked up right now, keep the wheel quiet.',
      'Strong exit traction — gaining a car length out of every hairpin.',
      'Last lap was half a second quicker than our target delta.',
      'Balance looks sharp on entry, let us keep building.',
      'Smooth hands, clean apexes — that lap was textbook.',
      'Fastest through the speed trap this lap, engine pulling hard.',
      'Pace is strong enough for podium contention, keep digging.'],
  ],
  yellow: [
    ['high', 'Yellow flag ahead! Lift slightly and be prepared to avoid debris.',
      'Caution on circuit — car off line ahead, watch your braking zone.',
      'Yellows waving, keep it tidy and no overtaking in the zone.',
      'Slow car ahead off the racing line, stay sharp.',
      'Yellow sector — watch for gravel pulled onto the apex.',
      'Hazard cleared ahead, green flag — back to full pace.',
      'Incident spotted at the exit kerb, widen your line slightly.',
      'Double yellow awareness, be ready to react if the pack checks up.',
      'Be patient through the yellow zone, keep tyre temps alive.',
      'Smoke reported ahead, stay left and protect the front splitter.',
      'Clear track restored, push back up to target delta.',
      'Car spinning onto the run-off — keep clear on the inside.',
      'Watch marbles and loose carbon offline after that incident.',
      'Stay alert through the blind apex, marshal post showing yellow.',
      'Green flag all sectors, resume normal attack.'],
  ],
  blue: [
    ['high', 'Blue flag! Faster car closing quickly behind, let him past safely on the straight.',
      'Check mirrors — leader lapping through, keep predictable off the apex.',
      'Blue flags shown, stay tight on one side exiting the corner.',
      'Traffic ahead, lapper should clear you after the next corner.',
      'Give up the inside line neatly after the exit, minimize your time loss.',
      'Faster traffic clear now, back on your normal racing line.',
      'Watch the closing speed under braking, do not squeeze the lead car.',
      'Stay smooth on the throttle, wave through down the back straight.',
      'Traffic cleared, resume pushing your own lap.',
      'Blue flag advisory — protect your exit speed after letting him go.',
      'Lapper ahead is running wide, be ready to thread the inside.',
      'Two cars approaching under blue flags, stay calm and predictable.',
      'Traffic gap cleared, clean air for the next three corners.',
      'Hold steady line past the slow GT3 ahead, plenty of room on the left.',
      'Thank you, clean courtesy — back to racing pace.'],
  ],
  weather: [
    ['high', 'Rain drops spotted at the pit wall — be alert on the painted kerbs.',
      'Track surface is turning damp, watch aquaplaning over standing water.',
      'Heavy spray ahead, brake earlier and lift smoothly off the crest.',
      'Drying line starting to appear down the main straight — cool your wets slightly off-line.',
      'Grip is shifting across the lap, trust the front feedback on entry.',
      'Standing water deepening in low-lying braking zones, avoid full kerb strike.',
      'Rain easing off according to radar, crossover window is approaching.',
      'Conditions look slippery off the rubbered groove, stay disciplined.',
      'Track is wet across all sectors — smooth throttle modulation out of slow bends.',
      'Damp patches under the tree line, watch for sudden rear snap.',
      'Cloud deck thickening — expect surface temp to drop a couple degrees.',
      'Wind gust picked up down the back straight, watch brake stability.',
      'Surface grip is improving rapidly, feel free to push the turn-in.',
      'Intermediates are right in the sweet spot for this level of moisture.',
      'Full wet conditions — visibility is tight, rely on your distance boards.'],
  ],
  tyres: [
    ['high', 'Tyre wear is climbing fast — ease off mid-corner scrub to protect the fronts.',
      'Rear tyres getting hot on traction, short-shift out of the slow corners.',
      'Front left is taking a beating on these long rights, trail gently into the apex.',
      'We are approaching the wear cliff, box soon if lateral grip falls away.',
      'Tyre pressures look right in the window — sweet balance right now.',
      'Right-side wear is higher than left, keep off the serrated exit kerbs.',
      'Surface temps are cool after traffic — weave gently where safe on straights.',
      'Careful with steering lock, we want to keep these {compound} tyres alive.',
      'Rear grip will fade in the final sector — shift brake bias half a click forward.',
      'Tyres are well cooked, prioritize smooth straight-line braking.',
      'Good tyre preservation — you still have plenty of rubber left for the finish.',
      'Flat-spot vibration detected? Ease off slightly through the fast left-hander.',
      'Fresh {compound} set should be coming alive right about now.',
      'Rear temps stabilized — balance is moving nicely back toward neutral.',
      'Nurse the rubber through these last corners, avoid wheelspin over bumps.'],
  ],
  fuel: [
    ['high', 'Fuel margin is tight — lift and coast fifty metres before heavy braking zones.',
      'Fuel is critical! Short-shift before the limiter and maximize coasting.',
      'We are healthy on fuel, push freely through this stint.',
      'Save a splash of fuel over the next two laps to stay comfortably green.',
      'Fuel burn is slightly above target — smooth throttle pickups off the apex.',
      'Great fuel discipline, back on normal full-throttle mapping.',
      'Lift early before the main straight marker to cover the final lap safely.',
      'Tank weight coming down fast — car will rotate sharper in the quick corners.',
      'Copy, fuel numbers are spot on for our finish strategy.',
      'Avoid hitting the rev limiter in top gear to preserve fuel margin.',
      'Low fuel warning active — coast down the downhill approaches.',
      'One extra lap of buffer in the tank, race hard to the flag.',
      'Balance is shifting forward as fuel burns off, adjust turn-in slightly.',
      'Nice lift-and-coast rhythm, we are back inside our fuel target.',
      'Keep watching the fuel meter, do not leave us short at the line.'],
  ],
  'pit-window': [
    ['normal', 'Pit window is open — we can box whenever you feel ready for {compound}.',
      'We are in the undercut window now, push hard on this in-lap.',
      'Stay out, stay out — clear air right now is faster than pitting.',
      'Competitors ahead are diving in, consider covering the stop next lap.',
      'Target strategy calls for a pit stop in the coming laps.',
      'Track position is strong out here, stretch this stint if grip holds.',
      'Overcut looks juicy — give us one clean qualifying-style lap right now.',
      'We will swap onto {compound} when you call the stop.',
      'No pressure to box immediately unless front wear hurts turn-in.',
      'Crew is staged in the garage and ready for your call.',
      'If rain intensifies this lap, box straight away for wet tyres.',
      'Staying out gives us clean air — push your in-lap pace when ready.',
      'Fresh {compound} tyres are warm in the blankets, waiting on you.',
      'Hold steady — pit entry gap behind traffic looks clean right now.',
      'Strategy looks optimal, judge the rubber and call Box when you want.'],
  ],
  'pit-call': [
    ['critical', 'Box, box! Box this lap for {compound}.',
      'Copy, pit request confirmed. Watch the pit entry commitment line.',
      'Engage pit limiter before the white line — {compound} ready in the box.',
      'Crew is out! Hit your marks straight on the lollipop.',
      'Easy into the lane, brake early before the speed control board.',
      'Pit lane speed limiter ON — hold throttle cleanly to our garage bay.',
      'Car dropping onto the jacks, stand by for wheel guns.',
      'Stop complete! Fresh {compound} bolted on, returning to lane.',
      'Box missed! Stay on track cleanly and we will take you next lap.',
      'Good stop, mechanics nailed the swap — watch pit exit traffic.',
      'Hard on the brakes at pit entry line, no speeding penalty today.',
      'Pit assist engaged, guiding cleanly into the service bay.',
      'Swap underway, keep wheels locked straight and gear ready.',
      'Right rear tightened, final checks clear — ready to drop.',
      'Release! Watch the pit blend line and stay inside the cones.'],
  ],
  'pit-exit': [
    ['normal', 'Pit exit clear — you have full control, mind the white blend line.',
      'All clear on exit, bring these fresh {compound} tyres up smoothly.',
      'Careful over the exit kerb, fresh rubber takes half a lap to wake up.',
      'Five-second penalty applied for crossing the pit exit blend line.',
      'Nice clean exit — rejoin pace looks strong, defend cold tyres.',
      'Traffic cresting the main straight behind, accelerate hard off the limiter.',
      'Release clean, zero unsafe-release flags from race control.',
      'Hold the painted exit lane until it opens into Turn 1.',
      'Disengage limiter at the exit board and give it full throttle.',
      'Great undercut cycle — net gain looks promising once tyres warm.',
      'Lap invalidated for cutting the pit exit white line.',
      'Cold out-lap warning: brake ten metres deeper margin into the first braking zone.',
      'Tyre pressures climbing sharply out of the pits — feel the front come back.',
      'We came out in clear air! Push this out-lap to lock the position.',
      'Good stop sequence from the whole crew, go hunt down the pack.'],
  ],
  brakes: [
    ['high', 'Brake temps are running hot — move the bias slightly rearward if the fronts lock.',
      'Long straight ahead, let the discs breathe off the brakes early.',
      'Brakes are right in the bite window, attack the boards with confidence.',
      'Careful trail-braking into the tight hairpin, inside front is locking.',
      'High disc temp warning — avoid dragging the pedal approaching corners.',
      'Fresh cooling air on the straight dropped temps nicely.',
      'Pedal feel may lengthen slightly in heavy traffic, brake a touch earlier.',
      'Watch right-front lockup over the bumpy entry kerbs.',
      'Good brake release at turn-in, keeping the nose loaded nicely.',
      'Give the brakes half a breath on exit straights if temps pass 900.',
      'Stop-start sector is spiking caliper heat, modulate peak pressure.',
      'Brake balance looks dead-on, zero lockups over the last two laps.',
      'Be mindful of carbon cooling in wet spray — tap gently before heavy stops.',
      'Front brake temps coming back into optimal range now.',
      'Protect the discs through the hairpin sequence, strong exit pays more.'],
  ],
  stewards: [
    ['high', 'Track limits exceeded — keep all four wheels inside the white lines.',
      'Careful! Stewards are watching the exit kerbs closely.',
      'That lap time has been invalidated for exceeding track limits.',
      'Time penalty of {penalty} seconds added — keep it spotless from here.',
      'Black and white warning vibe: stay tidy on the apex and exit paint.',
      'Speeding warning in pit lane! Engage the limiter before the line.',
      'Good clean running, zero steward inquiries on our car.',
      'We need to serve our penalty cleanly or build a gap over the car behind.',
      'Mind the bollard and exit sausage kerb on the fast chicane.',
      'Car ahead just picked up a track-limits strike — stay clean and gain free ground.',
      'Race control noted contact, keep it elbows-in but clean.',
      'Drive clean off the kerb on the final corner, that exit is strict.',
      'Penalty risk is high on wide exits — sacrifice half a tenth and stay legal.',
      'Keep both left wheels on the tarmac through the sweeping right.',
      'Disqualified — mandatory tyre compound rule was not met.'],
  ],
  team: [
    ['normal', 'Great teamwork out there — teammate is holding steady pace behind.',
      'Your designated rival is just ahead on track, clean racecraft beats ego.',
      'Team principal is watching from the pit wall, keep those lap times sharp.',
      'We need solid points today for the Constructors fight.',
      'Sponsor target is right within reach if we bring this home cleanly.',
      'Strong feedback from the garage — the setup change worked wonders.',
      'Keep our nose clean, chassis spares are tight on this championship run.',
      'Teammate gave you a clean tow reference through sector two.',
      'Stay composed! One clean mistake-free stint beats reckless heroics.',
      'The mechanics stayed up late prepping this chassis — reward them with a result.',
      'Eyes on the championship picture, every single point matters.',
      'Rival just dipped slightly wide, opportunity is opening up.',
      'Paddock media is loving the pace today — stay locked in.',
      'Good discipline on the radio, minimal chatter, maximum focus.',
      'Head down — bring home the best result the car has in it today.'],
  ],
  finish: [
    ['critical', 'Final lap! Give it everything you have left, bring it home!',
      'Last lap — watch track limits and protect those tyres to the line.',
      'White flag, one lap to go! P{pos} on the road.',
      'Checkered flag! What a drive — P1, race winner!',
      'Podium finish! P{pos} — mega drive from start to flag!',
      'Checkered flag! Solid points in P{pos}, great job all weekend.',
      'Checkered flag! P{pos} today, tough fight — we regroup for the next round.',
      'Car retired. Final classification simulated — tough break, we bounce back.',
      'WE ARE WORLD CHAMPIONS! What a season, thank you for everything!',
      'Bring it home safely on the cool-down lap, wave to the grandstands.',
      'Brilliant victory! That one goes straight into the team history book.',
      'P{pos} at the flag, strong recovery after a fierce battle.',
      'That is P1! Enjoy it — zero mistakes under huge pressure.',
      'Checkered flag — podium champagne awaits in parc fermé!',
      'Clean finish, reliable car, solid haul of championship data.'],
  ],
};

function buildLibrary(): readonly RadioMessage[] {
  const result: RadioMessage[] = [];
  for (const category of Object.keys(BANK) as RadioCategory[]) {
    let idx = 1;
    for (const [priority, ...texts] of BANK[category]) {
      for (const text of texts) {
        result.push({
          id: `${category}-${String(idx).padStart(2, '0')}`,
          category,
          priority,
          text,
        });
        idx++;
      }
    }
  }
  return result;
}

export const RADIO_LIBRARY: readonly RadioMessage[] = buildLibrary();

export function countRadioMessages(): number {
  return RADIO_LIBRARY.length;
}

export function getRadioByCategory(category: RadioCategory): readonly RadioMessage[] {
  return RADIO_LIBRARY.filter(item => item.category === category);
}

export function formatRadioText(template: string, vars: RadioTemplateVars = {}): string {
  return template
    .replace(/\{pos\}/g, String(vars.pos ?? 1))
    .replace(/\{gap\}/g, vars.gap ?? '0.8s')
    .replace(/\{lap\}/g, String(vars.lap ?? 1))
    .replace(/\{lapsLeft\}/g, String(vars.lapsLeft ?? 1))
    .replace(/\{driver\}/g, vars.driver ?? 'the car ahead')
    .replace(/\{compound\}/g, vars.compound ?? 'mediums')
    .replace(/\{penalty\}/g, String(vars.penalty ?? 5))
    .replace(/\{sector\}/g, String(vars.sector ?? 1))
    .replace(/\{time\}/g, vars.time ?? '1:30.000');
}

export function pickRadioMessage(
  category: RadioCategory,
  usedIds: ReadonlySet<string>,
  seedOrRand: number = Math.random(),
): RadioMessage | undefined {
  const pool = getRadioByCategory(category);
  if (!pool.length) return undefined;
  const unused = pool.filter(msg => !usedIds.has(msg.id));
  const source = unused.length ? unused : pool;
  const index = Math.floor(Math.abs(seedOrRand) * source.length) % source.length;
  return source[index];
}
