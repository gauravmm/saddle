/* eslint-env jest */

// Opt-in stand-in for NativeWind's JSX runtime in suites that render
// components without css-interop. It is not a global mock: the remaining
// suites keep the runtime selected by apps/saddle/babel.config.js.
//   jest.mock('react-native-css-interop/jsx-runtime', () => require('../test-support/cssInteropJsxRuntime'));
module.exports = jest.requireActual('react/jsx-runtime');
