export type Rect = readonly [left: number, top: number, right: number, bottom: number];
interface Atlas { trees: Rect[] }

// Pixel bounds on each circuit's 1254px sheet. First four trees belong to
// the first local species, next four to the second.
export const atlases: Record<string, Atlas> = {
  'red-bull-ring': {
    trees: [
      [87, 1, 243, 340], [346, 1, 587, 340], [684, 1, 881, 340], [978, 1, 1217, 340],
      [61, 346, 255, 697], [330, 346, 599, 697], [671, 346, 859, 697], [942, 348, 1239, 697],
    ],
  },
  'albert-park': {
    trees: [
      [1, 1, 305, 344], [316, 1, 614, 344], [625, 1, 925, 344], [938, 1, 1252, 344],
      [2, 351, 312, 626], [323, 352, 611, 626], [626, 353, 927, 626], [941, 352, 1251, 626],
    ],
  },
  buddh: {
    trees: [
      [2, 2, 312, 309], [330, 2, 609, 309], [628, 2, 937, 309], [954, 2, 1251, 309],
      [3, 318, 315, 632], [328, 318, 611, 632], [626, 328, 963, 632], [979, 317, 1251, 632],
    ],
  },
};

