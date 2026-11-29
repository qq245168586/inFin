import { readFile, writeFile, mkdir, readdir, lstat, rm } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { resolve, dirname, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseDocument } from 'yaml';
import Ajv from 'ajv';

const root = fileURLToPath(new URL('../../', import.meta.url));
const schema = JSON.parse(readFileSync(new URL('../../contracts/tv_define.schema.json', import.meta.url), 'utf8'));
const validateSchema = new Ajv({ allErrors: true, strict: false }).compile(schema);
const upper = value => value.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toUpperCase();
const lower = value => value.toLowerCase().replace(/_([a-z0-9])/g, (_, letter) => letter.toUpperCase());
const quote = value => JSON.stringify(value);
const dartQuote = value => quote(value).replaceAll('$', '\\$');
const banner = '// Generated from contracts/tv_define.yaml. DO NOT EDIT.\n';
const reserved = new Set('values index name wireValue fromWire toString hashCode runtimeType class enum static final null true false switch default case return new int double boolean void public private protected package import native this super abstract const extends implements interface String Object TvDefine ApiDeclarations'.split(' '));

export async function loadContract(projectRoot = root) {
  const document = parseDocument(await readFile(resolve(projectRoot, 'contracts/tv_define.yaml'), 'utf8'), { uniqueKeys: true });
  if (document.errors.length) throw new Error('YAML parse error: duplicate or malformed source');
  const raw = document.toJS({ maxAliasCount: 100 });
  if (!raw || typeof raw !== 'object') throw new Error('schema: expected contract object');
  for (const key of ['definitions', 'enums', 'apis']) {
    if (Array.isArray(raw[key])) raw[key] = raw[key].map(entry => ({ ...raw.metadata, ...entry }));
  }
  validateContract(raw);
  return raw;
}

function unique(values, label) {
  const seen = new Set();
  for (const value of values) {
    if (seen.has(value)) throw new Error(`duplicate ${label}: ${value}`);
    seen.add(value);
  }
}

export function validateContract(contract) {
  if (!validateSchema(contract)) throw new Error('schema: ' + validateSchema.errors.map(e => `${e.instancePath || '/'} ${e.message}`).join('; '));
  const entries = [...contract.definitions, ...contract.enums, ...contract.apis];
  unique(entries.map(e => e.defineId), 'defineId');
  unique(entries.map(e => e.symbol), 'symbol');
  const byId = new Map(contract.definitions.map(d => [d.defineId, d]));
  const reference = (id, owner, kind) => {
    const target = byId.get(id);
    if (!target) throw new Error(`unknown reference ${id} in ${owner}`);
    if (kind && target.kind !== kind) throw new Error(`invalid reference kind ${id} in ${owner}`);
    return target;
  };
  for (const entry of entries) {
    for (const field of ['featureIds', 'testIds']) for (const id of entry[field]) {
      if (!contract.registry[field].includes(id)) throw new Error(`unknown reference ${id} in ${entry.defineId}`);
    }
    if (entry.symbol.split('.').some(part => reserved.has(part))) throw new Error(`reserved symbol: ${entry.symbol}`);
  }
  const groups = new Map();
  for (const d of contract.definitions) {
    const [group, field, extra] = d.symbol.split('.');
    if (!field || extra) throw new Error(`definition requires Group.field: ${d.defineId}`);
    const list = groups.get(group) || [];
    list.push(upper(field)); groups.set(group, list);
    if (d.kind === 'derived') {
      reference(d.templateRef, d.defineId, 'topicTemplate');
      reference(d.argumentRef, d.defineId, 'string');
    }
    if (d.sensitive && !['environment', 'header', 'key'].includes(d.kind)) throw new Error(`sensitive value forbidden: ${d.defineId}`);
    if (d.kind === 'topicTemplate' && !/^infini\/tv\/[a-z]+(?:\/\{namespace\})?$/.test(d.value)) throw new Error(`invalid topic: ${d.defineId}`);
  }
  unique([...groups.keys(), ...contract.enums.map(e => e.symbol)], 'generated type');
  for (const [group, fields] of groups) unique(fields, `generated field in ${group}`);
  unique(contract.definitions.filter(d => d.kind === 'header').map(d => d.value.toLowerCase()), 'header wire');
  for (const e of contract.enums) {
    if (e.symbol.includes('.')) throw new Error(`invalid enum type: ${e.symbol}`);
    unique(e.members.map(m => m.symbol), `enum symbol in ${e.symbol}`);
    unique(e.members.map(m => m.value), `enum wire in ${e.symbol}`);
    unique(e.members.map(m => enumDartName(m.symbol)), `Dart enum member in ${e.symbol}`);
  }
  unique(contract.apis.map(a => `${a.method} ${a.path}`), 'API method/path');
  for (const api of contract.apis) {
    if (api.symbol.includes('.')) throw new Error(`invalid API type: ${api.symbol}`);
    for (const key of ['queryRefs', 'bodyRefs', 'responseRefs', 'headerRefs']) {
      const refs = api[key].map(id => reference(id, api.defineId, key === 'headerRefs' ? 'header' : 'key'));
      unique(refs.map(d => d.value), `API ${key} wire in ${api.symbol}`);
      unique(refs.map(d => upper(d.symbol.split('.')[1])), `API ${key} symbol in ${api.symbol}`);
    }
  }
  for (const refs of [contract.compatibility.currentEnvelope, contract.compatibility.sessionIdAliases]) for (const id of refs) reference(id, 'compatibility', 'key');
  for (const exclusion of contract.lint.excludedPaths) {
    if (exclusion.path.split('/').includes('..') || exclusion.path === './') throw new Error('unsafe lint exclusion');
  }
  return contract;
}

export function resolveDefinitions(contract) {
  const byId = new Map(contract.definitions.map(d => [d.defineId, d]));
  return Object.fromEntries(contract.definitions.map(d => [d.symbol,
    d.kind === 'derived' ? byId.get(d.templateRef).value.replace('{namespace}', byId.get(d.argumentRef).value)
      : d.kind === 'environment' ? d.envKey : d.value]));
}

function dartValue(d, value) {
  if (d.kind === 'stringList') return `<String>[${value.map(dartQuote).join(', ')}]`;
  if (d.kind === 'integerList') return `<int>[${value.join(', ')}]`;
  return typeof value === 'string' ? dartQuote(value) : String(value);
}
const enumDartName = symbol => `value${symbol.split('_').map(part => part[0] + part.slice(1).toLowerCase()).join('')}`;
const docComment = entry => `  // ${entry.defineId}: ${entry.description.replace(/[\r\n]/g, ' ')}\n`;

export function renderContract(contract) {
  validateContract(contract);
  const values = resolveDefinitions(contract);
  const byId = new Map(contract.definitions.map(d => [d.defineId, d]));
  const grouped = Map.groupBy(contract.definitions, d => d.symbol.split('.')[0]);
  let dart = `${banner}\nabstract final class TvDefine {\n  static const int schemaVersion = ${contract.schemaVersion};\n}\n`;
  for (const [group, definitions] of grouped) {
    dart += `\nabstract final class ${group} {\n`;
    for (const d of definitions) {
      const field = d.symbol.split('.')[1];
      dart += docComment(d) + `  static const ${lower(upper(field))}${d.kind === 'environment' ? 'EnvKey' : ''} = ${dartValue(d, values[d.symbol])};\n`;
    }
    dart += '}\n';
  }
  for (const e of contract.enums) {
    dart += '\n' + docComment(e) + `enum ${e.symbol} {\n`;
    dart += e.members.map(m => `  ${enumDartName(m.symbol)}(${dartQuote(m.value)})`).join(',\n') + ';\n';
    dart += `  const ${e.symbol}(this.wireValue);\n  final String wireValue;\n  static ${e.symbol}? fromWire(String? value) {\n    for (final candidate in values) {\n      if (candidate.wireValue == value) return candidate;\n    }\n    return null;\n  }\n}\n`;
  }
  let apiDart = `${banner}\nimport 'tv_define.dart';\n\nabstract final class ApiDeclarations {\n`;
  for (const a of contract.apis) apiDart += `  static const ${a.symbol[0].toLowerCase() + a.symbol.slice(1)} = ${a.symbol}Api.path;\n`;
  apiDart += '}\n\nabstract final class ApiHeaders {\n';
  for (const d of contract.definitions.filter(d => d.kind === 'header')) {
    const field = d.symbol.split('.')[1];
    apiDart += `  static const ${lower(field)} = Headers.${lower(field)};\n`;
  }
  apiDart += '}\n';
  for (const a of contract.apis) {
    apiDart += '\n' + docComment(a) + `abstract final class ${a.symbol}Api {\n  static const method = ${dartQuote(a.method)};\n  static const path = ${dartQuote(a.path)};\n  static const bodyEncoding = ${dartQuote(a.bodyEncoding)};\n`;
    for (const [key, group] of [['queryRefs','Query'],['headerRefs','Headers'],['bodyRefs','Body'],['responseRefs','Response']]) {
      for (const id of a[key]) {
        const d = byId.get(id); const field = upper(d.symbol.split('.')[1]);
        apiDart += `  static const ${group.toLowerCase()}${field.split('_').map(s => s[0]+s.slice(1).toLowerCase()).join('')} = ${d.symbol.split('.')[0]}.${lower(field)};\n`;
      }
    }
    apiDart += '}\n';
  }
  const expanded = [...contract.definitions, ...contract.enums, ...contract.apis];
  let docs = '# Generated Protocol Definitions\n\nSource: `contracts/tv_define.yaml`. Do not edit.\n\n';
  docs += '## Integration Interface\n\nPackage: `tv_contracts`, rooted at `contracts/`, with no Flutter, platform or hosted dependencies. Import `package:tv_contracts/tv_contracts.dart`. A sibling package at `packages/tv_core` uses the path dependency `../../contracts`. The public barrel exports `lib/src/tv_define.dart` and `lib/src/api_declarations.dart`. Java generation is retired; this Dart-only migration supersedes the earlier Java shared-core design.\n\n';
  docs += 'Constant groups remain top-level classes. Endpoint classes retain the `Api` suffix, e.g. `CurrentSessionApi.path`, `.method`, `.queryAccountNamespace`. Public headers use `ApiHeaders.client`; `ApiDeclarations.currentSession` remains a path alias. Enum members retain the `value` prefix, e.g. `MqttMessageType.valueStartCourse`. Enums expose `wireValue` and nullable `fromWire`; unknown and null inputs return null, never START/RUNNING. Numeric declarations are Dart integers and lists are const/unmodifiable. Wire values and public Dart names are unchanged.\n\n';
  docs += 'Environment declarations expose only `EnvKey` names; validation rules are in the manifest. Runtime injection/validation, topic scope validation, DTO parsing, identity authorization, HTTP/MQTT transport, platform wiring and device tests belong to consuming layers and are not implemented here. Pairing retain remains an observed library default requiring adapter verification. No production endpoints or credentials are included.\n\n';
  docs += '## Known Adapter Constraint: API Base Path\n\nEndpoint `.path` values still start with `/`. Resolving one against a configured API base URI can discard a path prefix such as `/infini/api/`. Dart compilation and declaration fixtures do not prove correct HTTP URL construction. The consuming adapter must preserve the configured prefix centrally and test the received path and encoded query parameters with a fake transport/server. No URL builder, runtime or transport is implemented here.\n\n';
  docs += 'Gate commands: `node tools/define/generate.mjs --check`, `node tools/define/lint.mjs`, `node --test tests/define/define.test.mjs`. Generation writes only `contracts/pubspec.yaml`, `contracts/lib/` and `contracts/generated/`; the YAML source, schema and Pub metadata are preserved. Check mode rejects stale Java/old Dart output, missing package files and content drift. Tests compile and execute a clean path-dependent consumer as a native executable and JavaScript without Java or Flutter.\n\n';
  docs += 'Production lint includes `packages/*/lib` (one package-directory wildcard), not `packages/*/test`. Generated declarations and the explicitly listed bridge bindings are excluded; an arbitrary production folder named test, fixtures or generated is not exempt. Retiring `native/` Java sources are outside this Dart-core gate and remain coordinator-owned until removal; Android production adapters remain scanned. Lint tokenizes comments/literals but is not a full AST/dataflow proof.\n\n';
  docs += '## Lexical Lint Scope and Review Policy\n\n';
  docs += '- Detection is catalog-based lexical matching in configured roots/extensions, excluding explicitly registered paths. The scanner is not a complete parser for Java, Kotlin, Dart or JavaScript, and does not resolve types, units, ownership or expression semantics. A passing gate means no matching literals were found in that scanned scope, not that production code contains no magic values.\n';
  docs += '- False positives: unrelated meanings can share a numeric value. A screen/layout count of 3 may match the HTTP retry-attempt value 3. The reported defineId is a catalog match, not evidence of semantic equivalence; when several definitions share a value, the current map reports the last matching definition. String/key matches can likewise have unrelated meanings.\n';
  docs += '- False negatives: new unregistered numbers, states, keys or routes are generally not detected (known MQTT/header prefix checks are limited exceptions). Split strings, computed expressions, language-specific literal syntax, meaningful zero/one, excluded files and unconfigured roots/extensions are not exhaustively covered. Source inventory, semantic review and independent behavioral fixtures remain required.\n';
  docs += '- Never replace a literal with an unrelated generated constant merely to silence lint. For Dart migration, identify the legacy source path/symbol, behavior, unit, owning feature, consumers, compatibility constraints and independent expected value. Reuse a definition only when meaning and ownership agree; otherwise request a distinct source-backed definition even if its value equals another constant. Add its test first and regenerate through the normal gate.\n';
  docs += '- Do not exempt a whole feature to suppress false positives. A legitimate non-business literal or library-owned constant requires a reviewed disposition. Exclusions match directory prefixes with optional single-directory wildcards, not individual expressions; request a tested lint refinement when a narrow exception cannot be expressed.\n\n';
  for (const entry of expanded) docs += `## ${entry.defineId}\n\n\`\`\`json\n${JSON.stringify(entry, null, 2)}\n\`\`\`\n\n`;
  docs += `## Compatibility and Lint Exemptions\n\n\`\`\`json\n${JSON.stringify({compatibility:contract.compatibility,lint:contract.lint},null,2)}\n\`\`\`\n`;
  return {
    'pubspec.yaml': "# Generated by tools/define/generate.mjs. DO NOT EDIT.\nname: tv_contracts\ndescription: Pure Dart protocol and policy declarations for Infini TV.\nversion: 0.1.0\npublish_to: none\nenvironment:\n  sdk: '>=3.7.0 <4.0.0'\n",
    'lib/tv_contracts.dart': `${banner}\nexport 'src/tv_define.dart';\nexport 'src/api_declarations.dart';\n`,
    'lib/src/tv_define.dart': dart,
    'lib/src/api_declarations.dart': apiDart,
    'generated/docs/PROTOCOL_DEFINITIONS.md': docs,
    'generated/docs/contract-manifest.json': JSON.stringify(contract, null, 2) + '\n',
  };
}

async function filesUnder(directory) {
  let entries;
  try { entries = await readdir(directory, { withFileTypes: true }); }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  const files = [];
  for (const entry of entries) {
    const path = resolve(directory, entry.name);
    if (entry.isSymbolicLink()) throw new Error('symlinks forbidden in generated output');
    if (entry.isDirectory()) files.push(...await filesUnder(path)); else files.push(path);
  }
  return files;
}

export async function syncGenerated(outputRoot, rendered, check) {
  const base = resolve(outputRoot);
  for (const key of Object.keys(rendered)) {
    if (!['pubspec.yaml', 'lib/tv_contracts.dart', 'lib/src/tv_define.dart', 'lib/src/api_declarations.dart', 'generated/docs/PROTOCOL_DEFINITIONS.md', 'generated/docs/contract-manifest.json'].includes(key)) throw new Error('unsafe generated path');
    let cursor = base;
    for (const part of [...key.split('/'), '.']) {
      try { if ((await lstat(cursor)).isSymbolicLink()) throw new Error('symlinks forbidden in generated output'); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      cursor = resolve(cursor, part);
    }
  }
  // Only these trees are generated; preserve the source, schema and Pub metadata.
  const existing = [...await filesUnder(resolve(base, 'lib')), ...await filesUnder(resolve(base, 'generated'))];
  const stale = existing.filter(path => !(relative(base, path).split(sep).join('/') in rendered));
  if (stale.length && check) throw new Error(`stale generated output: ${stale.map(p=>relative(base,p)).join(', ')}`);
  for (const [key, content] of Object.entries(rendered)) {
    const path = resolve(base, key);
    let current;
    try { current = await readFile(path, 'utf8'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (check && current !== content) throw new Error(`${current === undefined ? 'missing' : 'drift'} generated output: ${key}`);
    if (!check && current !== content) { await mkdir(dirname(path), { recursive: true }); await writeFile(path, content); }
  }
  if (!check) for (const path of stale) await rm(path);
}

export async function main(args = process.argv.slice(2)) {
  if (args.some(a => a !== '--check')) throw new Error('Usage: node tools/define/generate.mjs [--check]');
  const contract = await loadContract();
  await syncGenerated(resolve(root, 'contracts'), renderContract(contract), args.includes('--check'));
  process.stdout.write(args.includes('--check') ? 'define: schema and generated package verified\n' : 'define: generated tv_contracts Dart package and docs\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
