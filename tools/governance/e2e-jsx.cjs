// E2E APK only. A module import, a type reference and a component returning
// null are not a render. Record the first executed JSX expression per file
// per JS runtime. No props, text, terminal content or user data go to logcat.
const {relative, resolve, sep} = require('node:path');
const root = resolve(__dirname, '../../apps/saddle');

module.exports = ({types: t}) => ({
  visitor: {
    Program(program, state) {
      const file = relative(root, state.filename).split(sep).join('/');
      if (!/^(?:App|src\/(?!stories\/).+)\.tsx$/.test(file)) return;
      const flag = program.scope.generateUidIdentifier('rendered');
      let used = false;
      program.traverse({
        'JSXElement|JSXFragment'(jsx) {
          if (!jsx.getFunctionParent() || jsx.parentPath.isJSXElement() || jsx.parentPath.isJSXFragment()
              || jsx.parentPath.isJSXAttribute()) return;
          used = true;
          const log = t.callExpression(t.memberExpression(t.identifier('globalThis'), t.identifier('nativeLoggingHook')),
            [t.stringLiteral('SaddleE2E ' + file), t.numericLiteral(1)]);
          jsx.replaceWith(t.sequenceExpression([
            t.logicalExpression('||', flag, t.sequenceExpression([
              t.assignmentExpression('=', flag, t.booleanLiteral(true)), log,
            ])),
            jsx.node,
          ]));
          jsx.skip();
        },
      });
      if (used) program.scope.push({id: flag, kind: 'var'});
    },
  },
});
