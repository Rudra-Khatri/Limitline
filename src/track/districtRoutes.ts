// Projected GeoJSON coordinates, in metres from each circuit's timing line.
// Keep this public file accessible with the map attribution in CREDITS.md.
import routes from './districts.json?raw';

interface DistrictRoute {
  id: string;
  city: string;
  name: string;
  source: string;
  country: string;
  region: string;
  accent: string;
  width: number;
  lengthM: number;
  corners: number[];
  braking: number[];
  wall: [number,number];
  boxes: [number,number];
  limiter: [number,number];
  merge: number;
  road: number[][];
  pit: number[][];
}

export const districtRoutes: DistrictRoute[] = JSON.parse(routes);

// Driving notes follow the mapped lap in race direction.
export const routeNotes: Record<string,string> = {
  'mc-1929': 'Climb from Sainte Dévote to Casino Square, negotiate the hairpin and dive through the tunnel toward the harbour chicane.',
  'jp-1962': 'Link the Esses and Degner, pass under the crossover and return across it on the run from Spoon to 130R.',
  'us-2012': 'Brake uphill into the first left, then line up the Esses and the long back straight into Turn 12.',
  'gb-1948': 'Start on the Hamilton Straight, sweep through Abbey and build speed through Maggotts, Becketts and Chapel.',
  'bh-2002': 'A long straight leads into the tight opening right. Trail the brakes carefully into the downhill left at Turn 10.',
  'be-1925': 'Drop from La Source to Eau Rouge, climb through Raidillon and carry speed onto the Kemmel Straight.',
  'it-1922': 'Heavy braking at the first chicane gives way to Curva Grande, the two Lesmos and the run through Ascari.',
  'it-1953': 'Follow the river toward Tamburello, climb out of Tosa and descend through Acque Minerali.',
  'sg-2008': 'Turn left at the end of the pit straight and thread the waterfront streets on the revised Marina Bay layout.',
  'ae-2009': 'Accelerate out of the north hairpin for the long straight, then turn back toward the marina and hotel.',
  'sa-2021': 'Quick changes of direction along the Corniche lead to the sweeping north turn and a fast return down the coast.',
  'qa-2004': 'Carry momentum through the long right-handers and save a clean exit for the kilometre-long main straight.',
  'cn-2004': 'The opening right tightens into a spiral. The long back straight ends with a hard stop at the hairpin.',
  'az-2016': 'Square off the first two lefts, pick a line through the castle section and open the throttle along the seafront.',
  'us-2023': 'Turn left into the opening hairpin, circle the Sphere and brake from top speed at the end of the Strip.',
  'us-2022': 'The fast opening curves around the stadium give way to a tight low-speed section before the back straight.',
  'ca-1978': 'Thread the island chicanes and get a clean exit from the hairpin for the sprint toward the final wall.',
  'mx-1962': 'The long pit straight ends in a right-left-right sequence. The lap finishes through the stadium.',
  'br-1940': 'Descend the Senna S, accelerate through Curva do Sol and climb back from Junção to the line.',
  'nl-1948': 'Tarzan leads into the dunes. Open the steering early through the final sweeping right onto the pit straight.',
  'hu-1986': 'Brake downhill for the opening right, then find a rhythm through the narrow, linked middle sector.',
  'es-1991': 'Set up for the long arc of Turn 3 and carry speed through the fast final two rights on the layout without the last chicane.',
  'pt-2008': 'Crests hide several braking points. The long final right rewards a smooth throttle application onto the main straight.',
  'tr-2005': 'Drop into the opening left and balance the car through the multiple apexes of Turn 8 before the fast back section.',
  'my-1999': 'Two parallel straights meet at the final hairpin. The first turn tightens into a slow change of direction.',
  'de-1932': 'Carry speed along the Parabolika, brake for the hairpin and turn back into the stadium section.',
  'de-1927': 'The Grand Prix course opens with the tight Mercedes Arena and returns from the hairpin through the Schumacher S.',
};
