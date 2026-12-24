// Keep native compiler output out of JS tooling.
module.exports = [
  'apps/saddle/android/app/.cxx',
  'apps/saddle/android/app/build',
  'apps/saddle/android/build',
  'build',
  'rust/target',
];
