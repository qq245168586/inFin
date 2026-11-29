// Hand-derived from Activity controller loops, not TimelinePlanner or candidate.
const trainingTotalMs = 249000;
const courseTotalMs = 268000;
const roundStarts = [12000, 45000, 78000, 111000, 144000, 177000];
const pairsForSix = [0, 2, 4, 0, 2, 4];
const pairsForEight = [0, 2, 4, 6, 0, 2];
const pairsForTen = [0, 2, 4, 6, 8, 0];
const firstRoundBoundaries = [
  12000,
  17000,
  19000,
  24000,
  27000,
  34000,
  36000,
  43000,
  45000,
];
const firstRoundPhases = [
  'work',
  'switchStation',
  'work',
  'switchStation',
  'work',
  'switchStation',
  'work',
  'moveStation',
  'work',
];
