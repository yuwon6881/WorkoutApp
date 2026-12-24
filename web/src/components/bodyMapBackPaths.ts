/**
 * Back view of the muscle-coverage body map, in the front view's coordinate space. The arms hang
 * where the front view hangs them, so the arm plates that are not muscles are shared.
 */
import { ELBOW, FOREARM_INNER, FOREARM_OUTER, HAND, HEAD } from './bodyMapFrontPaths';
import { pair } from './bodyMapSilhouette';

const BACK_KNEE = 'M75 302 C79 300 85 300 89 302 C89 306 88 310 87 313 C83 315 79 315 77 312 C75 309 75 305 75 302 Z';
const HEEL = 'M75 390 L86 390 C89 396 90 402 89 408 C86 413 77 413 74 408 C72 402 73 396 75 390 Z';

export const BACK_PARTS = [HEAD, pair(ELBOW, HAND, BACK_KNEE, HEEL)].join(' ');

/// Drawn in this order, so a later plate's gap line crosses an earlier one where they overlap.
export const BACK_REGIONS: Record<string, string> = {
  Triceps: pair(
    'M48 116 C44 126 41 139 41 152 C41 159 42 165 44 170 L51 170 C50 160 50 150 52 139 C53 130 52 122 48 116 Z',
    'M54 114 C60 116 65 123 66 131 C66 143 63 155 59 164 C58 167 56 169 53 170 C52 158 53 146 54 135 C55 127 55 120 54 114 Z'
  ),
  Forearms: pair(FOREARM_OUTER, FOREARM_INNER),
  Traps: pair(
    // Upper fibres from the skull to the shoulder, then the middle and lower fibres down the spine.
    'M100 57 L93 57 C92 64 88 69 82 72 C77 74 72 76 68 77 C78 80 89 83 100 86 Z',
    'M100 89 C90 86 80 83 71 80 C77 87 83 95 88 105 C93 116 97 128 100 140 Z'
  ),
  Shoulders: pair(
    'M51 82 C46 86 43 93 42 102 C42 110 44 118 46 125 C50 119 54 113 57 108 C54 100 52 91 51 82 Z',
    'M68 80 C63 78 57 79 53 82 C55 91 57 99 60 106 C64 98 67 89 68 80 Z'
  ),
  Back: pair(
    // Infraspinatus, teres major, the lat, then the spinal erectors.
    'M71 84 C76 90 82 98 86 106 C87 111 87 116 86 120 C80 121 74 120 69 117 C67 106 68 94 71 84 Z',
    'M68 120 C74 123 80 124 86 123 C84 127 80 130 75 131 C72 129 70 125 68 120 Z',
    'M67 126 C70 131 75 134 80 133 C84 131 87 127 88 122 C92 130 95 140 97 150 C95 164 90 178 83 190 C79 180 76 168 74 158 C71 148 68 137 67 126 Z',
    'M99 146 L99 203 C95 203 91 201 88 197 C87 194 86 191 85 189 C91 178 96 164 98 150 Z'
  ),
  Core: pair('M75 163 C77 173 79 183 82 192 C83 193 85 195 87 197 C82 197 77 196 73 194 C73 184 74 173 75 163 Z'),
  // Gluteus medius caps the outer hip above the maximus.
  Abductors: pair('M74 195 C79 194 85 196 91 199 C86 203 81 208 77 214 C74 219 72 224 70 230 C67 223 66 215 68 207 C69 202 71 198 74 195 Z'),
  Glutes: pair('M93 201 C96 200 98 200 99 201 L99 241 C93 247 83 248 76 243 C72 240 71 236 72 232 C74 224 78 217 82 212 C86 207 90 203 93 201 Z'),
  Adductors: pair('M96 247 C98 247 99 248 99 249 C99 262 98 276 95 290 C94 276 94 262 96 247 Z'),
  Hamstrings: pair(
    'M66 245 C72 249 79 251 85 251 C85 267 83 285 79 298 C74 296 70 292 68 286 C64 272 64 259 66 245 Z',
    'M87 251 C90 251 93 250 94 249 C94 264 93 281 90 296 C88 298 85 299 81 299 C84 284 86 268 87 251 Z'
  ),
  Calves: pair(
    'M71 318 C64 330 62 344 64 356 C66 364 72 367 80 364 L80 320 C77 320 74 319 71 318 Z',
    'M82 320 C90 322 96 334 96 348 C96 359 91 366 85 369 L82 369 Z',
    'M67 361 C71 371 74 380 76 388 L86 388 C88 380 91 372 94 364 C90 371 83 374 77 370 C72 368 69 365 67 361 Z'
  )
};
