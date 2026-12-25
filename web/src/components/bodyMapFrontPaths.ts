/**
 * Front view of the muscle-coverage body map. Coordinate space: 400 × 900, centred at x = 200.
 *
 * A body silhouette lies under the figure and every muscle is drawn on it as the heads you can see
 * (three quadriceps, clavicular and sternal chest, serratus above the oblique, a stepped rectus).
 * Plates never touch: the skin between them is the only outline, so nothing here needs a stroke.
 * Head, hands, knees, shins and feet are neutral plates that never fill.
 *
 * Points are written for one half of the body and reflected (bodyMapSilhouette.ts).
 */

import { pair, whole, type Outline } from './bodyMapSilhouette';

export const SKULL = whole([[0, 21.5], [17.5, 25.5], [29.5, 39], [34, 59], [32.5, 80], [27.5, 98.5], [15.5, 116], [0, 122]]);

const finger = (inner: number, width: number, top: number, tip: number, lean = 2): Outline => [
  [inner, top, 'c'], [inner + width, top, 'c'], [inner + width + lean, tip - 5],
  [inner + width / 2 + lean, tip], [inner + lean, tip - 5]
];

/// The palm, the thumb, then the four fingers. Both views share it.
export const HAND = pair(
  [[134.5, 458, 'c'], [150.5, 456, 'c'], [158, 472], [163, 490, 'c'], [152, 493], [140.5, 493, 'c'], [137.5, 475]],
  [[132.5, 470, 'c'], [136, 482], [135.5, 498], [131.5, 510], [128.5, 505], [130, 486]],
  finger(141, 4.6, 497, 531), finger(147.4, 4.6, 497, 537), finger(153.6, 4.5, 496, 535, 2.5), finger(159.5, 4, 495, 524, 3)
);

const KNEE: Outline = [[38, 626], [46.5, 632], [49, 646], [43, 660], [35.5, 664], [28, 659], [24.5, 646], [29.5, 633]];
const SHIN: Outline = [[31, 668, 'c'], [38.5, 668, 'c'], [35.5, 700], [32, 740], [28.5, 780], [25.5, 806, 'c'], [26.5, 770], [29.5, 730], [31, 700]];
const FOOT: Outline = [[20, 822, 'c'], [36.5, 820, 'c'], [41, 838], [49.5, 855], [45, 863.5], [26, 864.5], [17.5, 858], [17.5, 840]];

/// Neutral plates: everything that is body but not a muscle this map credits.
export const FRONT_PARTS = [SKULL, HAND, pair(KNEE, SHIN, FOOT)].join(' ');

export const FRONT_REGIONS: Record<string, string> = {
  Neck: pair([[24.5, 113, 'c'], [25, 128], [19, 145], [10, 158], [2.5, 163, 'c'], [4, 148], [10, 132], [15, 121.5, 'c']]),
  Traps: pair([[28.5, 130, 'c'], [34, 146], [55, 157.5], [84, 167, 'c'], [58, 166.5], [36, 163], [16, 160, 'c'], [24, 148]]),
  Shoulders: pair(
    // Front delt against the chest, then the side delt on the outside of the cap.
    [[62.5, 171.5, 'c'], [80, 171], [94, 176, 'c'], [102, 194], [103, 220], [98, 246], [90, 264, 'c'], [87.5, 246], [81, 222], [69.5, 196]],
    [[98.5, 175.5, 'c'], [111, 184], [118, 203], [119.5, 228], [115.5, 250], [105, 265], [95.5, 268, 'c'], [102, 248], [107, 222], [106, 194]]
  ),
  Chest: pair(
    // Clavicular head over the sternal head, whose lower edge rounds up into the armpit.
    [[3, 172, 'c'], [12, 167.5], [34, 168.5], [58.5, 171.5, 'c'], [66, 196], [76, 221, 'c'], [54, 210], [28, 202], [3, 199, 'c']],
    [[3, 203, 'c'], [28, 206], [54, 214.5], [78, 227, 'c'], [84, 246], [81, 261, 'c'], [69.5, 273], [50, 280], [28, 279], [11, 272], [3, 261, 'c']]
  ),
  Core: pair(
    // Three fingers of serratus on the ribs, the oblique down the flank, then the rectus.
    [[80.5, 268, 'c'], [77, 286, 'c'], [66, 291], [59, 285, 'c'], [70, 278]],
    [[76.5, 290.5, 'c'], [72.5, 307, 'c'], [62, 310], [55, 303, 'c'], [66, 297]],
    [[71.5, 311.5, 'c'], [67.5, 326, 'c'], [59, 328.5], [51.5, 321, 'c'], [62, 316]],
    [[66.5, 330.5, 'c'], [61, 348], [58.5, 366], [62, 393, 'c'], [53, 398], [42, 414, 'c'], [45, 388], [47, 356], [49.5, 326, 'c'], [57, 332]],
    [[3, 283, 'c'], [20, 283], [44, 288, 'c'], [48.5, 301], [48, 315, 'c'], [25, 314], [3, 311, 'c']],
    [[3, 315.5, 'c'], [25, 318.5], [47, 319.5, 'c'], [45.5, 346, 'c'], [24, 346], [3, 344, 'c']],
    [[3, 348.5, 'c'], [24, 350.5], [45, 350.5, 'c'], [43, 380, 'c'], [24, 381], [3, 380, 'c']],
    [[3, 384.5, 'c'], [24, 385.5], [42.5, 384.5, 'c'], [39.5, 410], [28, 436], [12, 453], [3, 456, 'c']]
  ),
  // The tensor fasciae latae at the front of the hip; the gluteus medius is on the back.
  Abductors: pair([[64, 400, 'c'], [71, 424], [75.5, 456], [75, 482, 'c'], [69, 486, 'c'], [64, 456], [57, 430], [51, 410, 'c'], [56, 403]]),
  Adductors: pair(
    [[38, 424, 'c'], [44, 440, 'c'], [38, 474], [29, 508], [21, 536, 'c'], [18, 508], [17, 476], [17.5, 454, 'c'], [30, 440]],
    [[13.5, 458, 'c'], [14, 490], [17, 524], [18, 552], [15.5, 588], [13.5, 604, 'c'], [11.5, 576], [7, 536], [4.5, 500], [3.5, 466, 'c']]
  ),
  Quads: pair(
    // Rectus femoris, vastus lateralis, and the vastus medialis teardrop above the knee.
    [[49, 422, 'c'], [59, 446], [65, 480], [65.5, 520], [59, 566], [48, 606, 'c'], [38, 611, 'c'], [31, 580], [29.5, 546], [33, 508], [41, 474], [47.5, 442]],
    [[69.5, 490, 'c'], [76, 486, 'c'], [77, 516], [73.5, 556], [66.5, 594], [58, 622], [51, 634, 'c'], [48.5, 620, 'c'], [54, 598], [63, 562], [69, 524]],
    [[26, 536, 'c'], [27, 566], [31.5, 594], [37, 618.5, 'c'], [30, 626], [23, 631], [17.5, 624], [17.5, 604], [20.5, 580], [22.5, 554]]
  ),
  Calves: pair(
    // Tibialis beside the shin, the peroneals outside it, and the inner edge of the gastrocnemius.
    [[42, 666, 'c'], [50, 684], [51.5, 710], [46, 748], [38, 782], [31.5, 812, 'c'], [29.5, 806, 'c'], [32.5, 770], [36.5, 730], [40, 696]],
    [[52, 654, 'c'], [58, 674], [61, 700], [57.5, 736], [48, 776], [39, 812, 'c'], [36, 810, 'c'], [43, 776], [51.5, 738], [55.5, 706], [53, 680]],
    [[19, 664, 'c'], [26.5, 684], [28, 706], [26.5, 738], [23.5, 774], [21, 806, 'c'], [19.5, 780], [15, 748], [11, 712], [13, 686]]
  ),
  Biceps: pair([[90, 270, 'c'], [103, 275], [114, 265, 'c'], [120, 288], [122.5, 312], [119, 334], [110.5, 347, 'c'], [102, 331], [96.5, 306], [92, 288]]),
  Triceps: pair([[123.5, 244, 'c'], [126.5, 268], [130.5, 294], [133, 320], [133.5, 336, 'c'], [124.5, 333, 'c'], [126, 308], [123, 284], [117, 262, 'c']]),
  Forearms: pair(
    [[122.5, 338, 'c'], [133, 340, 'c'], [143.5, 362], [150.5, 390], [151, 420], [150.5, 448, 'c'], [143.5, 448, 'c'], [139, 420], [131.5, 390], [121, 362], [114.5, 349, 'c']],
    [[104, 346, 'c'], [111.5, 352], [118.5, 366], [129, 394], [136, 422], [140, 449, 'c'], [133.5, 450, 'c'], [126, 424], [116.5, 398], [108.5, 372]]
  )
};
