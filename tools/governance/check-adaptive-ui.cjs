#!/usr/bin/env node
'use strict';

const ts = require('typescript');
const path = require('node:path');
const { readdirSync } = require('node:fs');

const root = path.resolve(__dirname, '../../apps/saddle');
const components = 'src/components/';
const hook = 'src/hooks/useSpacesSidebar.ts';

// One production mount of each shared screen, including deferred screens.
// Story fixtures have their own composition and cannot satisfy this contract.
const owners = {
  AppShell: 'App.tsx',
  HerdScreen: components + 'AppShell.tsx',
  LiveSessionView: components + 'AppShell.tsx',
  SessionScreen: components + 'LiveSessionView.tsx',
  TerminalScreen: components + 'SessionScreen.tsx',
  TerminalRendererHost: components + 'TerminalScreen.tsx',
  MessageComposer: components + 'TerminalScreen.tsx',
  NativeTerminalInput: components + 'TerminalRendererHost.tsx',
};

const presentation = new Set([
  'style', 'className', 'accessibilityLabel', 'accessibilityHint', 'accessibilityState',
  'importantForAccessibility', 'accessibilityElementsHidden', 'pointerEvents',
  'View.onLayout', 'WarmScreenReveal.active', 'WarmScreenReveal.contentKey',
  'ScreenUpdates.active', 'AgentStatusAnimationProvider.enabled',
  'HerdScreen.sidebarWidth', 'HerdScreen.selectedHostId', 'HerdScreen.selectedPaneId',
  'AgentRow.selected', 'LastSeen.compact', 'LiveSessionView.sidebar', 'SessionScreen.sidebar',
  'TerminalScreen.sidebarWidth', 'TerminalScreen.sidebarControl',
]);
const chrome = new Set([
  'View', 'Text', 'Button', 'SidebarIcon', 'Icon',
  'WarmScreenReveal', 'AgentStatusAnimationProvider', 'ScreenUpdates',
]);
const reads = new Set([
  't', 'hostDisplayName', 'paneDisplayStatus', 'colorWithAlpha', 'hapticPress',
  'useSpacesSidebar', 'useWindowDimensions', 'Dimensions.get',
]);
const layoutCalls = new Set([
  'useCallback', 'useState', 'useSafeAreaInsets', 'useKeyboardState',
  'keyboardViewportOverlap', 'setBounds', 'setCollapsed',
]);

function sidebarToggle(attr) {
  if (attr.name.text !== 'onPress') return false;
  const handler = attr.initializer?.expression;
  const callback = handler && ts.isCallExpression(handler) && handler.expression.getText() === 'hapticPress'
    ? handler.arguments[0] : handler;
  return callback?.getText() === 'sidebar.toggle';
}

function check(program, base = root) {
  const checker = program.getTypeChecker();
  const mounts = new Map();
  const errors = new Set();
  function tagName(tag, seen = new Set()) {
    const decl = checker.getSymbolAtLocation(tag)?.declarations?.[0];
    if (decl && ts.isImportSpecifier(decl)) return (decl.propertyName ?? decl.name).text;
    if (decl && ts.isVariableDeclaration(decl) && decl.initializer && ts.isIdentifier(decl.initializer) &&
        ts.isVarConst(decl) && !seen.has(decl)) {
      seen.add(decl);
      return tagName(decl.initializer, seen);
    }
    return tag.getText();
  }
  for (const file of program.getSourceFiles()) {
    const source = path.relative(base, file.fileName).split(path.sep).join('/');
    const inspected = new Set();
    function reject(node, message) {
      const { line, character } = file.getLineAndCharacterOfPosition(node.getStart());
      errors.add(`${source}:${line + 1}:${character + 1} ${message}`);
    }
    function shared(node) {
      reject(node, 'Keep behavior shared. Use sidebar state only for layout, selection indicators and sidebar controls.');
    }

    // Reject unknown calls at the branch boundary. A local alias, imported helper
    // or another layer of callbacks must not hide work done for just one layout.
    function inspect(node) {
      if (ts.isTypeNode(node) || inspected.has(node)) return;
      inspected.add(node);
      if (ts.isIdentifier(node)) {
        const decl = checker.getSymbolAtLocation(node)?.valueDeclaration;
        if (decl && ts.isVariableDeclaration(decl) && decl.initializer) {
          const value = ts.skipParentheses(decl.initializer);
          if (ts.isJsxElement(value) || ts.isJsxSelfClosingElement(value) || ts.isJsxFragment(value)) inspect(value);
        }
      }
      if (ts.isCallExpression(node)) {
        const callee = node.expression;
        const name = callee.getText();
        if (ts.isPropertyAccessExpression(callee) && ['find', 'some', 'filter'].includes(callee.name.text)) {
          const predicate = node.arguments[0];
          if (predicate && !ts.isFunctionLike(predicate) && predicate.getText() !== 'Boolean') shared(node);
        }
        if (!reads.has(name) && !(source === hook && layoutCalls.has(name)) &&
            !/^Math\.(min|max|round|ceil|floor)$/.test(name) &&
            !(ts.isPropertyAccessExpression(callee) && ['find', 'some', 'join', 'filter', 'has'].includes(callee.name.text))) {
          reject(node, `Move ${name}() out of the layout-specific path and share the behavior.`);
        }
      }
      if (ts.isJsxOpeningLikeElement(node) && !chrome.has(node.tagName.getText())) {
        reject(node, `Share <${node.tagName.getText()}> across layouts. Only sidebar chrome may be conditional.`);
      }
      if (ts.isJsxAttribute(node) && /^on[A-Z]/.test(node.name.text) && !sidebarToggle(node)) shared(node);
      if (ts.isJsxSpreadAttribute(node) || ts.isNewExpression(node) || ts.isPostfixUnaryExpression(node) ||
          (ts.isBinaryExpression(node) && ts.isAssignmentOperator(node.operatorToken.kind))) shared(node);
      ts.forEachChild(node, inspect);
    }

    const aliases = new Set();
    function binding(name) {
      if (ts.isIdentifier(name)) {
        const symbol = checker.getSymbolAtLocation(name);
        if (symbol) aliases.add(symbol);
      } else {
        for (const part of name.elements) {
          if (part.name && (part.propertyName ?? part.name).text !== 'fontScale') binding(part.name);
        }
      }
    }

    // Propagate layout dependence up through expressions, stopping at a
    // presentation prop or a rendered child. Never count or budget guards.
    function visit(node) {
      if (ts.isTypeNode(node) || ts.isImportDeclaration(node)) return false;
      if (ts.isJsxOpeningLikeElement(node)) {
        const tag = node.tagName;
        const name = tagName(tag);
        if (Object.hasOwn(owners, name)) {
          if ((mounts.has(name) && mounts.get(name) !== tag) || owners[name] !== source) {
            reject(tag, `Keep one shared <${name}> in ${owners[name]}.`);
          }
          mounts.set(name, tag);
        }
      }
      if (ts.isIdentifier(node) || (ts.isStringLiteral(node) && ts.isElementAccessExpression(node.parent))) {
        const shorthand = ts.isShorthandPropertyAssignment(node.parent);
        if (!shorthand && ts.isDeclarationName(node)) return false;
        const symbol = shorthand ? checker.getShorthandAssignmentValueSymbol(node.parent) : checker.getSymbolAtLocation(node);
        const decl = symbol?.declarations?.[0];
        const key = decl && (ts.isBindingElement(decl) || ts.isImportSpecifier(decl))
          ? decl.propertyName?.text ?? node.text : node.text;
        return aliases.has(symbol) || /^(sidebar|sidebarWidth|sidebarControl|toggleSidebar|useSpacesSidebar|isUnfolded|isFolded|isTablet|isWide)$/.test(key) ||
          ((source === 'App.tsx' || source.startsWith(components)) && ['Dimensions', 'useWindowDimensions'].includes(key)) ||
          (source === components + 'HerdScreen.tsx' && decl && ts.isBindingElement(decl) &&
            ['selectedHostId', 'selectedPaneId', 'selected'].includes(key));
      }
      let adaptive = false;
      ts.forEachChild(node, child => {
        if (visit(child)) adaptive = true;
      });
      if (!adaptive) return false;
      if (ts.isVariableDeclaration(node) && node.initializer && ts.isVarConst(node)) {
        inspect(node.initializer);
        binding(node.name);
        return false;
      }
      if (ts.isJsxExpression(node)) {
        const parent = node.parent;
        if (ts.isJsxAttribute(parent)) {
          const prop = parent.name.text;
          const tag = parent.parent.parent.tagName.getText();
          if (!presentation.has(prop) && !presentation.has(tag + '.' + prop) && !sidebarToggle(parent)) shared(parent);
        }
        inspect(node);
        return false;
      }
      if (ts.isJsxOpeningLikeElement(node)) {
        const choice = checker.getSymbolAtLocation(node.tagName)?.valueDeclaration?.initializer;
        if (choice && ts.isConditionalExpression(choice) &&
            [choice.whenTrue, choice.whenFalse].every(icon => ['PanelLeft', 'PanelLeftClose'].includes(icon.getText()))) return false;
      }
      if (ts.isPropertyAssignment(node) && node.name.text === 'viewOffset' &&
          source === components + 'HerdScreen.tsx') {
        inspect(node);
        return false;
      }
      if (ts.isArrayLiteralExpression(node) && ts.isCallExpression(node.parent) &&
          node.parent.expression.getText() === 'useCallback' && node.parent.arguments[1] === node) {
        inspect(node);
        return false;
      }
      if (ts.isStatement(node) || ts.isFunctionLike(node) || ts.isJsxOpeningLikeElement(node)) {
        shared(node);
        return false;
      }
      return true;
    }
    if (source === hook) inspect(file);
    else {
      // A callback may close over a layout alias declared later in the file.
      let before;
      do {
        before = aliases.size;
        visit(file);
      } while (aliases.size !== before);
    }
  }
  for (const [name, owner] of Object.entries(owners)) {
    if (!mounts.has(name)) errors.add(`Missing shared <${name}> in ${owner}.`);
  }
  return [...errors];
}

if (require.main === module) {
  const files = readdirSync(path.join(root, 'src'), { recursive: true })
    .filter(p => /(?<!\.d)\.tsx?$/.test(p) && !/^(stories|licenses|locales)[/\\]/.test(p))
    .map(p => path.join(root, 'src', p));
  const program = ts.createProgram([path.join(root, 'App.tsx'), ...files], {
    noLib: true, noResolve: true, jsx: ts.JsxEmit.Preserve,
  });
  const errors = check(program);
  if (errors.length) {
    console.error(errors.join('\n'));
    process.exitCode = 1;
  } else console.log('Folded and unfolded layouts share the feed and terminal screens.');
}

module.exports = { check };
