// Import matrix (TS overrides below; JS has no restricted surfaces).
//
//   Importer                                   Specifier                                   static  type  require/import()
//   apps/saddle/App.tsx                        react-native-saddle-ssh, .../*              no      no    no
//   apps/saddle/App.tsx                        **/services/HerdrClient*                    no      no    no
//   App.tsx + apps/saddle/src/components/**    wire contracts (**/generated/**,            no      no    no
//                                              **/*herdrApiBridge*)
//   apps/saddle/src/components/**              react-native-saddle-ssh/src/generated-entry,no      yes   no
//                                              react-native-saddle-ssh/src/NativeWhipSsh
//                                              (raw native bridge; use the package root)
//   apps/saddle/src/components/**              react-native-saddle-ssh { generateKeyPair,  no      yes   no
//                                              getKeyDetails } -- key material handling
//   PaneDetail, HerdScreen, SessionScreen      react-native { Alert }                      no      yes   no
//
// Exception: ConnectionScreen.tsx, GlobalKeychainScreen.tsx and
// InstallPublicKeySheet.tsx are the key-management screens and may import
// generateKeyPair/getKeyDetails directly from react-native-saddle-ssh; no
// service wraps these synchronous native calls.
//
// require()/import() policy: a literal require('<spec>') or import('<spec>')
// of any restricted specifier above is rejected outright in the restricted
// files, even where static imports of other names are allowed, because named
// bindings cannot be checked through these forms. Computed (non-literal)
// require()/import() specifiers are rejected in App.tsx and components;
// Metro cannot bundle them anyway. `typeof import('<spec>')` type queries of
// specifiers with no type-import allowance are rejected too.

const wireContractImports = {
  group: ['**/generated/**', '**/*herdrApiBridge*'],
  message: 'Keep generated wire contracts behind application services.',
};
// Regexes over module specifiers mirroring the restricted import patterns,
// used by the no-restricted-syntax require()/import() selectors.
const wireContractSpecifier = String.raw`/(^|\/)generated\/|herdrApiBridge/`;
const nativePackageSpecifier = String.raw`/^react-native-saddle-ssh(\/|$)/`;
const nativePackageRootSpecifier = String.raw`/^react-native-saddle-ssh$/`;
const nativeBridgeSpecifier = String.raw`/^react-native-saddle-ssh\/src\/(generated-entry|NativeWhipSsh)(\.tsx?)?$/`;
const herdrClientSpecifier = String.raw`/(^|\/)services\/HerdrClient/`;
const reactNativeSpecifier = String.raw`/^react-native$/`;

const baseRestrictedSyntax = [
  {
    selector: "CallExpression[callee.type='MemberExpression'][callee.property.name='catch'] > ArrowFunctionExpression[body.type='Identifier'][body.name='undefined']",
    message: 'Use an explicit background-operation, cleanup, cancellation, or settlement helper.',
  },
  {
    selector: "CallExpression[callee.type='MemberExpression'][callee.property.name='catch'] > ArrowFunctionExpression[body.type='BlockStatement'][body.body.length=0]",
    message: 'Use an explicit background-operation, cleanup, cancellation, or settlement helper.',
  },
];

const computedModuleLoads = [
  {
    selector: "CallExpression[callee.type='Identifier'][callee.name='require'][arguments.0.type!='Literal']",
    message: 'require() needs a literal module specifier so the import matrix can be enforced.',
  },
  {
    selector: "ImportExpression[source.type!='Literal']",
    message: 'import() needs a literal module specifier so the import matrix can be enforced.',
  },
];

// Selectors rejecting literal require()/import() (and, unless types are
// allowed, `typeof import()`) of specifiers matching `pattern`.
function moduleLoadRestrictions(pattern, message, { typeQueries = true } = {}) {
  const rules = [
    {
      selector: `CallExpression[callee.type='Identifier'][callee.name='require'][arguments.0.value=${pattern}]`,
      message,
    },
    { selector: `ImportExpression[source.value=${pattern}]`, message },
  ];
  if (typeQueries) {
    rules.push({ selector: `TSImportType[argument.literal.value=${pattern}]`, message });
  }
  return rules;
}

const wireContractLoads = moduleLoadRestrictions(wireContractSpecifier, wireContractImports.message);

const nativeBridgeImports = {
  group: [
    'react-native-saddle-ssh/src/generated-entry',
    'react-native-saddle-ssh/src/generated-entry.*',
    'react-native-saddle-ssh/src/NativeWhipSsh',
    'react-native-saddle-ssh/src/NativeWhipSsh.*',
  ],
  allowTypeImports: true,
  message: 'Import native APIs from the react-native-saddle-ssh package root, not its raw bridge modules.',
};
const keyGenerationMessage =
  'Key generation and private-key inspection belong to the key-management screens (ConnectionScreen, GlobalKeychainScreen, InstallPublicKeySheet).';
const keyGenerationImports = {
  name: 'react-native-saddle-ssh',
  importNames: ['generateKeyPair', 'getKeyDetails'],
  allowTypeImports: true,
  message: keyGenerationMessage,
};
const alertImports = {
  name: 'react-native',
  importNames: ['Alert'],
  allowTypeImports: true,
  message: 'Use app-styled errors instead of the native Alert API.',
};

// Builds the rule pair for apps/saddle/src/components/** files. Later
// overrides replace earlier rule options, so every component override is
// generated here with the full set of restrictions it must keep.
function componentImportRules({ allowKeyGeneration = false, forbidAlert = false } = {}) {
  const paths = [];
  if (!allowKeyGeneration) paths.push(keyGenerationImports);
  if (forbidAlert) paths.push(alertImports);
  const syntax = [
    ...baseRestrictedSyntax,
    ...computedModuleLoads,
    ...wireContractLoads,
    ...moduleLoadRestrictions(nativeBridgeSpecifier, nativeBridgeImports.message, { typeQueries: false }),
  ];
  if (!allowKeyGeneration) {
    syntax.push(...moduleLoadRestrictions(nativePackageRootSpecifier, keyGenerationMessage, { typeQueries: false }));
  }
  if (forbidAlert) {
    syntax.push(...moduleLoadRestrictions(reactNativeSpecifier, alertImports.message, { typeQueries: false }));
  }
  return {
    'no-restricted-imports': 'off',
    '@typescript-eslint/no-restricted-imports': [
      'error',
      { paths, patterns: [wireContractImports, nativeBridgeImports] },
    ],
    'no-restricted-syntax': ['error', ...syntax],
  };
}

const componentFiles = ['apps/saddle/src/components/**/*.ts', 'apps/saddle/src/components/**/*.tsx'];
const keyManagementScreens = [
  'apps/saddle/src/components/ConnectionScreen.tsx',
  'apps/saddle/src/components/GlobalKeychainScreen.tsx',
  'apps/saddle/src/components/InstallPublicKeySheet.tsx',
];
const nativeAlertFreeScreens = [
  'apps/saddle/src/components/PaneDetail.tsx',
  'apps/saddle/src/components/HerdScreen.tsx',
  'apps/saddle/src/components/SessionScreen.tsx',
];

module.exports = {
  root: true,
  extends: '@react-native',
  overrides: [
    {
      files: ['**/*.ts', '**/*.tsx'],
      extends: [
        'plugin:@typescript-eslint/strict-type-checked',
        'plugin:@typescript-eslint/stylistic-type-checked',
        'plugin:sonarjs/recommended-legacy',
        'plugin:react-hooks/recommended-latest',
      ],
      parser: '@typescript-eslint/parser',
      parserOptions: {
        project: [
          './apps/saddle/tsconfig.json',
          './tools/tsconfig.json',
          './packages/webview-assets/tsconfig.json',
        ],
        tsconfigRootDir: __dirname,
      },
      rules: {
        '@typescript-eslint/await-thenable': 'error',
        '@typescript-eslint/no-explicit-any': 'error',
        '@typescript-eslint/no-floating-promises': 'error',
        '@typescript-eslint/no-misused-promises': [
          'error',
          { checksVoidReturn: { attributes: false } },
        ],
        // Runtime/native values routinely need checks that their declaration
        // types claim are redundant. Keep validation rather than erase it.
        '@typescript-eslint/no-unnecessary-condition': 'off',
        '@typescript-eslint/no-unnecessary-type-assertion': 'error',
        '@typescript-eslint/no-unsafe-argument': 'error',
        '@typescript-eslint/no-unsafe-assignment': 'error',
        '@typescript-eslint/no-unsafe-call': 'error',
        '@typescript-eslint/no-unsafe-member-access': 'error',
        '@typescript-eslint/no-unsafe-return': 'error',
        // Whip deliberately collapses empty strings and zero-like UI values in
        // many normalization paths; ?? would change those semantics. The rule
        // produced 84 such findings even with primitive types ignored.
        '@typescript-eslint/prefer-nullish-coalescing': 'off',
        '@typescript-eslint/prefer-optional-chain': 'error',
        '@typescript-eslint/require-await': 'error',
        '@typescript-eslint/restrict-template-expressions': [
          'error',
          {
            allow: [
              { name: ['Error', 'URL', 'URLSearchParams'], from: 'lib' },
            ],
            allowAny: false,
            allowArray: false,
            allowBoolean: true,
            allowNever: true,
            allowNullish: true,
            allowNumber: true,
            allowRegExp: true,
          },
        ],
        '@typescript-eslint/switch-exhaustiveness-check': 'error',
        '@typescript-eslint/array-type': 'off',
        '@typescript-eslint/consistent-type-definitions': 'off',
        '@typescript-eslint/no-confusing-void-expression': 'off',
        '@typescript-eslint/no-deprecated': 'off',
        '@typescript-eslint/no-dynamic-delete': 'off',
        '@typescript-eslint/no-empty-function': 'off',
        '@typescript-eslint/no-non-null-assertion': 'off',
        '@typescript-eslint/non-nullable-type-assertion-style': 'off',
        '@typescript-eslint/prefer-includes': 'off',
        '@typescript-eslint/prefer-regexp-exec': 'off',
        // Metro uses require() for statically bundled image and font assets.
        '@typescript-eslint/no-require-imports': 'off',
        '@typescript-eslint/use-unknown-in-catch-callback-variable': 'off',
        'no-void': ['error', { allowAsStatement: true }],
        'react-hooks/exhaustive-deps': 'error',
        // These React Compiler rules misclassify React Native Animated,
        // Reanimated worklets, async data-loading effects, and latest-ref hooks.
        'react-hooks/immutability': 'off',
        'react-hooks/preserve-manual-memoization': 'off',
        'react-hooks/purity': 'off',
        'react-hooks/refs': 'off',
        'react-hooks/set-state-in-effect': 'off',
        // The initial threshold flagged 28 established protocol/UI functions
        // (complexity 21-263). Do not force broad legacy refactors or cosmetic
        // helper extraction as part of this hardening pass.
        'sonarjs/cognitive-complexity': 'off',
        'sonarjs/deprecation': 'off',
        // SonarJS 4.2 reports equality between Whip's string IDs as comparing
        // different types under TypeScript 6.
        'sonarjs/different-types-comparison': 'off',
        'sonarjs/no-alphabetical-sort': 'off',
        'sonarjs/no-all-duplicated-branches': 'error',
        'sonarjs/no-clear-text-protocols': 'off',
        'sonarjs/no-collapsible-if': 'error',
        'sonarjs/no-control-regex': 'off',
        'sonarjs/no-duplicated-branches': 'error',
        'sonarjs/no-hardcoded-ip': 'off',
        'sonarjs/no-hardcoded-passwords': 'off',
        'sonarjs/no-identical-functions': 'error',
        // Selector parameters are useful for small state toggles, and invariant
        // return values are valid for Promise-based interface adapters.
        'sonarjs/no-invariant-returns': 'off',
        'sonarjs/no-selector-parameter': 'off',
        'sonarjs/no-nested-conditional': 'off',
        'sonarjs/no-nested-functions': 'off',
        'sonarjs/no-nested-template-literals': 'off',
        'sonarjs/prefer-regexp-exec': 'off',
        'sonarjs/prefer-read-only-props': 'off',
        'sonarjs/publicly-writable-directories': 'off',
        'sonarjs/super-linear-regex': 'off',
        'sonarjs/single-char-in-character-classes': 'off',
        // Parser cursors legitimately advance over variable-width tokens.
        'sonarjs/updated-loop-counter': 'off',
        // SonarJS 4.2 calls the ESLint 9 SourceCode#getRange API despite
        // declaring ESLint 8 compatibility, which crashes legacy-config lint.
        'sonarjs/synchronous-suite-callback': 'off',
      },
    },
    {
      files: ['tools/**/*.ts'],
      env: { node: true },
      rules: {
        // Developer tools intentionally resolve cargo, npx, and image tools
        // from the user's development environment.
        'sonarjs/no-os-command-from-path': 'off',
      },
    },
    {
      // Root tooling, app configs, and WebView runtime scripts are plain JS;
      // parse them with the React Native preset instead of searching for a
      // project-wide babel.config.js (apps/saddle/babel.config.js is
      // app-relative and pulls in Expo/NativeWind plugins).
      files: ['**/*.js', '**/*.jsx', '**/*.cjs'],
      parser: '@babel/eslint-parser',
      parserOptions: {
        requireConfigFile: false,
        babelOptions: {
          babelrc: false,
          configFile: false,
          presets: ['@react-native/babel-preset'],
        },
      },
    },
    {
      files: ['tools/**/*.js', 'tools/**/*.cjs'],
      env: { node: true, es2022: true },
    },
    {
      // WebView runtimes run in the page but are also required by Node tools
      // and tests; terminal runtimes match ANSI/OSC control sequences.
      files: ['packages/webview-assets/**/*.js', 'packages/webview-assets/**/*.cjs'],
      env: { browser: true, commonjs: true },
      rules: { 'no-control-regex': 'off' },
    },
    {
      files: ['apps/saddle/App.tsx'],
      rules: {
        'no-restricted-imports': 'off',
        '@typescript-eslint/no-restricted-imports': [
          'error',
          {
            paths: [
              {
                name: 'react-native-saddle-ssh',
                message: 'Use application services instead of native transport in the composition root.',
              },
            ],
            patterns: [
              {
                group: ['react-native-saddle-ssh/*'],
                message: 'Use application services instead of native transport in the composition root.',
              },
              wireContractImports,
              {
                group: ['**/services/HerdrClient*'],
                message: 'Use application hooks instead of HerdrClient in the composition root.',
              },
            ],
          },
        ],
        'no-restricted-syntax': [
          'error',
          ...baseRestrictedSyntax,
          ...computedModuleLoads,
          ...wireContractLoads,
          ...moduleLoadRestrictions(
            nativePackageSpecifier,
            'Use application services instead of native transport in the composition root.',
          ),
          ...moduleLoadRestrictions(
            herdrClientSpecifier,
            'Use application hooks instead of HerdrClient in the composition root.',
          ),
        ],
      },
    },
    {
      files: componentFiles,
      rules: componentImportRules(),
    },
    {
      files: keyManagementScreens,
      rules: componentImportRules({ allowKeyGeneration: true }),
    },
    {
      files: nativeAlertFreeScreens,
      rules: componentImportRules({ forbidAlert: true }),
    },
    {
      files: ['apps/saddle/__tests__/**/*.ts', 'apps/saddle/__tests__/**/*.tsx'],
      rules: {
        // Jest mocks and matchers intentionally expose dynamic call surfaces;
        // production code remains covered by all unsafe-value rules.
        '@typescript-eslint/no-deprecated': 'off',
        '@typescript-eslint/no-unsafe-argument': 'off',
        '@typescript-eslint/no-unsafe-assignment': 'off',
        '@typescript-eslint/no-unsafe-call': 'off',
        '@typescript-eslint/no-unsafe-member-access': 'off',
        '@typescript-eslint/no-unsafe-return': 'off',
        '@typescript-eslint/require-await': 'off',
        '@typescript-eslint/unbound-method': 'off',
        // Test harnesses intentionally capture hook output outside React and
        // exercise native/Promise failures that reject with non-Error values.
        '@typescript-eslint/only-throw-error': 'off',
        'react-hooks/globals': 'off',
        'sonarjs/code-eval': 'off',
        'sonarjs/no-unused-collection': 'off',
      },
    },
  ],
  rules: {
    // Dynamic theme and safe-area values are intentionally supplied inline.
    'react-native/no-inline-styles': 'off',
    'no-restricted-syntax': ['error', ...baseRestrictedSyntax],
  },
};
