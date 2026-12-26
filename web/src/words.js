// What things are called on screen, and what colour stands for them. One list, so the
// island, the charts and the panels never use two names for the same thing.
export const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
export const coins = v => Number(v).toFixed(2);
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// Every shift there is, and the place it is worked at.
export const JOBS = {
  gather_food: { name: 'Fishing', place: 'docks' },
  gather_wood: { name: 'Woodcutting', place: 'forest' },
  craft_net: { name: 'Making nets', place: 'workshop' },
  smoke_fish: { name: 'Smoking fish', place: 'workshop' },
  build_house: { name: 'Building', place: 'site' },
  idle: { name: 'Resting', place: 'market' },
  deciding: { name: 'Deciding', place: 'market' },          // only before anybody's first shift
};
export const jobName = task => (JOBS[task] ?? JOBS.idle).name;
export const placeOf = task => (JOBS[task] ?? JOBS.idle).place;

// A place is named for the work done there; `doing` follows "villagers", or "is" and "are". `skin`
// is the colour of a villager at that work; `ink` is the same hue stepped so that all of them can
// be told apart in a chart, colour blind or not (checked against the page's own colour).
export const PLACES = {
  docks: { name: 'Fishing', doing: 'fishing', skin: '#1f9fb5', ink: '#17a3bc' },
  forest: { name: 'Woodcutting', doing: 'cutting wood', skin: '#3f9450', ink: '#0f8f51' },
  workshop: { name: 'Workshop', doing: 'in the workshop', skin: '#d98c2b', ink: '#cd910f' },
  site: { name: 'Building', doing: 'building houses', skin: '#cf6046', ink: '#d94e2a' },
  market: { name: 'Market', doing: 'at the market', skin: '#8a8f98', ink: '#71828b' },
};

// In the order the ledger keeps them. `are` is the verb each one takes.
export const GOODS = [
  { key: 'food', name: 'Food', are: 'is', ink: '#17a3bc' },
  { key: 'wood', name: 'Wood', are: 'is', ink: '#0f8f51' },
  { key: 'nets', name: 'Nets', are: 'are', ink: '#cd910f' },
  { key: 'smoked fish', name: 'Smoked fish', are: 'is', ink: '#866fcd' },
  { key: 'houses', name: 'Houses', are: 'are', ink: '#d94e2a' },
];

export const jobOf = a => a.job ?? 'deciding';
export const whereIs = a => placeOf(jobOf(a));
