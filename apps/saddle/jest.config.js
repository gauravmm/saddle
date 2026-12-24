const path = require('node:path');
const workspaceRoot = path.resolve(__dirname, '../..');
const projectBuildDirectories = require('../../tools/builds/project-build-directories.cjs');

module.exports = {
  collectCoverageFrom: ['App.tsx', 'src/**/*.{ts,tsx}', '!src/**/*.d.ts', '!src/stories/**'],
  coverageDirectory: path.join(workspaceRoot, 'artifacts/coverage/ui'),
  coverageReporters: ['json-summary', 'html', 'text-summary'],
  modulePathIgnorePatterns: [
    ...projectBuildDirectories.map(directory => `${path.resolve(workspaceRoot, directory)}/`),
    '<rootDir>/.codex-',
    '<rootDir>/.codex/',
    '<rootDir>/.worktrees/',
    `${workspaceRoot}/artifacts/`,
  ],
  moduleNameMapper: {
    '^@/(.*)$': '<rootDir>/$1',
  },
  preset: '@react-native/jest-preset',
  setupFilesAfterEnv: ['<rootDir>/jest.setup.js'],
  // jsdom's dependencies and the SVG selector parser now ship ES modules.
  transform: {
    '^.+\\.mjs$': 'babel-jest',
  },
  // Match the innermost node_modules to transform nested ES modules while
  // leaving jsdom's CommonJS internals untouched.
  transformIgnorePatterns: [
    'node_modules/(?!((jest-)?react-native|react-native-css-interop|react-native-keyboard-controller|nativewind|@react-native(-community)?|@rn-primitives/(portal|slot)|@shopify/flash-list|expo/virtual|@exodus/bytes|parse5|entities|@asamuzakjp|@csstools|css-what)/)(?!.*node_modules/)',
  ],
  testPathIgnorePatterns: [
    '<rootDir>/.codex-',
    '<rootDir>/__tests__/mockSaddleSsh.js',
  ],
};
