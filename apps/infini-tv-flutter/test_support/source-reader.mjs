// Minimal lexical scanner for Java excerpts: quoted braces and comments are not syntax.
export function maskJava(source) {
  return source.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\/[^\n]*|\/\*[\s\S]*?\*\//g,
    match => match.replace(/[^\n]/g, ' '));
}
export function closing(source, start, open, close) {
  const masked = maskJava(source);
  let depth = 0;
  for (let i = start; i < source.length; i++) {
    if (masked[i] === open) depth++;
    if (masked[i] === close && --depth === 0) return i;
  }
  throw Error('Unbalanced Java source');
}
export function methods(source) {
  const result = [];
  const pattern = /@Test\s+(?:public\s+)?void\s+(\w+)\s*\(\s*\)\s*(?:throws\s+[\w.,\s]+)?\{/g;
  for (const match of maskJava(source).matchAll(pattern)) {
    const end = closing(source, match.index + match[0].lastIndexOf('{'), '{', '}') + 1;
    const methodSource = source.slice(match.index, end);
    const assertions = [];
    for (const a of maskJava(methodSource).matchAll(/\b(assert\w*|fail)\s*\(/g)) {
      const finish = closing(methodSource, a.index + a[0].lastIndexOf('('), '(', ')') + 1;
      const invocation = methodSource.slice(a.index, finish);
      const argsText = invocation.slice(invocation.indexOf('(') + 1, -1);
      const argsMask = maskJava(argsText);
      const args = [];
      let start = 0, depth = 0;
      for (let i = 0; i < argsMask.length; i++) {
        if ('([{'.includes(argsMask[i])) depth++;
        if (')]}'.includes(argsMask[i])) depth--;
        if (argsMask[i] === ',' && depth === 0) { args.push(argsText.slice(start, i).trim()); start = i + 1; }
      }
      if (argsText.trim()) args.push(argsText.slice(start).trim());
      const semantics = ['assertEquals', 'assertArrayEquals', 'assertSame'].includes(a[1]) ? { expectedSource: args[0], actualSource: args[1] }
        : ['assertTrue', 'assertFalse'].includes(a[1]) ? { expectedLiteral: a[1] === 'assertTrue', actualSource: args[0] }
        : a[1] === 'assertThrows' ? { expectedExceptionSource: args[0], invocationSource: args[1] }
        : a[1] === 'assertNotNull' ? { expectedConstraint: 'not-null', actualSource: args[0] }
        : a[1] === 'fail' ? { expectedConstraint: 'this-call-must-not-be-reached' }
        : { expectedConstraint: 'helper-assertions-in-same-class-snapshot', helperArguments: args };
      assertions.push({ kind: a[1], source: invocation, argumentsSource: args, semantics, line: source.slice(0, match.index + a.index).split('\n').length });
    }
    result.push({ method: match[1], methodSource, assertions, startLine: source.slice(0, match.index).split('\n').length, endLine: source.slice(0, end).split('\n').length });
  }
  return result;
}
