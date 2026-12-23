module.exports = function (api) {
  const coverage = api.cache.using(() => process.env.SADDLE_E2E_COVERAGE === '1');
  return {
    plugins: coverage ? [require('../../tools/governance/e2e-jsx.cjs')] : [],
    presets: [
      ['babel-preset-expo', { jsxImportSource: 'nativewind' }],
      'nativewind/babel',
    ],
  };
};
