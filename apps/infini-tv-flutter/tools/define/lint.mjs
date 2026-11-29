import { readdir, readFile } from 'node:fs/promises';
import { resolve, extname, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadContract, resolveDefinitions } from './generate.mjs';

function excluded(contract, path) {
  const normalized = path.replaceAll('\\', '/').replace(/^\.\//, '');
  const parts = normalized.split('/');
  return contract.lint.excludedPaths.some(entry => entry.path.slice(0, -1).split('/').every((part, i) => part === '*' ? Boolean(parts[i]) : part === parts[i]));
}

// Comments are skipped independently of literals so documentation is not business code.
function* literals(source) {
  let i = 0;
  while (i < source.length) {
    if (source.startsWith('//', i)) { i = source.indexOf('\n', i); if (i < 0) return; continue; }
    if (source.startsWith('/*', i)) { const end = source.indexOf('*/', i + 2); i = end < 0 ? source.length : end + 2; continue; }
    const char = source[i];
    if ('\"\'`'.includes(char)) {
      const start = i++; let value = '';
      while (i < source.length && source[i] !== char) {
        if (source[i] === '\\') {
          const next = source[++i];
          if (next === 'u' && /^[0-9a-f]{4}$/i.test(source.slice(i + 1, i + 5))) { value += String.fromCharCode(parseInt(source.slice(i + 1, i + 5), 16)); i += 5; continue; }
          if (next === 'x' && /^[0-9a-f]{2}$/i.test(source.slice(i + 1, i + 3))) { value += String.fromCharCode(parseInt(source.slice(i + 1, i + 3), 16)); i += 3; continue; }
          value += ({ n: '\n', r: '\r', t: '\t' })[next] ?? next ?? ''; i++;
        } else value += source[i++];
      }
      i++; yield { type: 'string', value, start }; continue;
    }
    if (/[0-9]/.test(char) && (i === 0 || !/[\w$]/.test(source[i - 1]))) {
      const match = /^(?:0x[0-9a-f_]+|\d[\d_]*(?:\.\d+)?(?:e[+-]?\d+)?)/i.exec(source.slice(i));
      if (match) { const start = i; i += match[0].length; yield { type: 'number', value: Number(match[0].replaceAll('_', '')), start }; continue; }
    }
    i++;
  }
}

export function lintSource(contract, path, source) {
  if (excluded(contract, path)) return [];
  const values = resolveDefinitions(contract);
  const strings = new Map(); const numbers = new Map();
  for (const d of contract.definitions) {
    const value = values[d.symbol];
    if (typeof value === 'string' && !['environment','libraryReference'].includes(d.kind)) strings.set(value, d.defineId);
    if (d.kind === 'integer' && Math.abs(value) > 1) numbers.set(value, d.defineId);
    if (d.kind === 'integerList') for (const value of d.value) if (value > 5) numbers.set(value, d.defineId);
    if (d.kind === 'stringList') for (const value of d.value) strings.set(value, d.defineId);
  }
  for (const e of contract.enums) for (const member of e.members) strings.set(member.value, e.defineId);
  for (const a of contract.apis) strings.set(a.path, a.defineId);
  const violations = [];
  for (const literal of literals(source)) {
    let id = literal.type === 'number' ? numbers.get(literal.value) : strings.get(literal.value);
    if (!id && literal.type === 'string') {
      if (literal.value.includes('infini/tv/')) id = 'MQTT-TOPIC';
      else if (/X-Infini-/i.test(literal.value)) id = 'HTTP-HEADER';
      else for (const a of contract.apis) if (literal.value.includes(a.path)) { id = a.defineId; break; }
    }
    if (id) violations.push({ path, line: source.slice(0, literal.start).split('\n').length, defineId: id, message: 'Use generated declaration or register a reviewed, narrowly scoped exemption.' });
  }
  return violations;
}

export async function lintProject(projectRoot) {
  const contract = await loadContract(projectRoot);
  const violations = [];
  async function walk(directory) {
    let entries;
    try { entries = await readdir(directory, { withFileTypes: true }); }
    catch (error) { if (error.code === 'ENOENT') return; throw error; }
    for (const entry of entries) {
      const path = resolve(directory, entry.name); const local = relative(projectRoot, path).split(sep).join('/');
      if (excluded(contract, entry.isDirectory() ? `${local}/` : local)) continue;
      if (entry.isSymbolicLink()) throw new Error(`lint cannot inspect source symlink: ${local}`);
      if (entry.isDirectory()) await walk(path);
      else if (contract.lint.extensions.includes(extname(path))) violations.push(...lintSource(contract, local, await readFile(path, 'utf8')));
    }
  }
  // Wildcards match one package directory, never recursive arbitrary paths.
  async function scan(directory, parts) {
    if (!parts.length) { await walk(directory); return; }
    const [part, ...remaining] = parts;
    if (part !== '*') { await scan(resolve(directory, part), remaining); return; }
    let entries;
    try { entries = await readdir(directory, { withFileTypes: true }); }
    catch (error) { if (error.code === 'ENOENT') return; throw error; }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) throw new Error(`lint cannot inspect package symlink: ${entry.name}`);
      if (entry.isDirectory()) await scan(resolve(directory, entry.name), remaining);
    }
  }
  for (const scanRoot of contract.lint.scanRoots) await scan(projectRoot, scanRoot.split('/'));
  return violations;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.length) { console.error('Usage: node tools/define/lint.mjs'); process.exitCode = 1; }
  else lintProject(fileURLToPath(new URL('../../', import.meta.url))).then(violations => {
    for (const violation of violations) console.error(`${violation.path}:${violation.line} ${violation.defineId} ${violation.message}`);
    if (violations.length) process.exitCode = 1; else console.log('define lint: no prohibited literals in configured production roots');
  }).catch(error => { console.error(error.message); process.exitCode = 1; });
}
