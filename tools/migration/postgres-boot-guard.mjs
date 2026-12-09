import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DOMAINS, OWNERS } from './postgres-deployment/schema-manifest.mjs';

const FLAG = '/var/lib/infini/deploy-maintenance.flag';
const GUARD = 'infini-pg-boot-guard.service';
const service = name => `infini-candidate-${name}.service`;
const check = (ok, message) => { if (!ok) throw new Error(message); };

/** Post-cutover configuration only: no host inspection, commands, enablement or reload. */
export function generateBootGuard(input) {
  check(input?.pgAuthoritative === true, 'Explicit post-cutover PG authority required');
  check(input.maintenanceFlag === FLAG, 'Exact existing production maintenance path required');
  const files = {
    [GUARD]: '[Unit]\nDescription=Infini PG boot maintenance guard\n'
      + 'AssertPathIsDirectory=/var/lib/infini\nRequiresMountsFor=/var/lib/infini\n'
      + '[Service]\nType=oneshot\nRemainAfterExit=yes\nUser=root\nUMask=0077\n'
      // Match candidate-config: scalar paths are literal; command arguments are word-quoted.
      + `ExecStart=/usr/bin/touch -- "${FLAG}"\nTimeoutStartSec=10\n`,
  };
  for (const name of [...OWNERS, 'gateway', 'publisher']) {
    let text = `[Unit]\nRequires=${GUARD}\nAfter=${GUARD}\n`;
    if (DOMAINS.includes(name) || name === 'publisher') {
      const dependencies = `infini-pg-verify.service${name === 'publisher' ? ' emqx.service' : ''}`;
      text += `Requires=${dependencies}\nAfter=${dependencies}\n`;
    }
    if (name === 'gateway') {
      const owners = OWNERS.map(service).join(' ');
      text += `Wants=${owners}\nAfter=${owners}\n`;
    }
    text += name === 'publisher' ? '[Service]\nRestart=no\n' : '[Install]\nWantedBy=multi-user.target\n';
    files[`${service(name)}.d/90-pg-boot-guard.conf`] = text;
  }
  return { files, enableUnits: [...OWNERS, 'gateway'].map(service), manualStartUnits: [service('publisher')], applied: false };
}

function stagingPath(value) {
  check(typeof value === 'string' && value.startsWith('/') && value === value.trim()
    && /^[A-Za-z0-9_./ -]+$/.test(value) && !value.split('/').some(p => p === '.' || p === '..'), 'Absolute staging path required');
  const resolved = path.resolve(value);
  check(resolved !== '/' && !['/etc', '/private/etc', '/usr', '/bin', '/sbin', '/dev', '/proc', '/sys', '/run',
    '/var/lib', '/private/var/lib', '/opt/infini'].some(p => resolved === p || resolved.startsWith(p + '/')), 'Protected staging destination');
  return resolved;
}

/** Writes a NEW staging directory only; partial output is retained for inspection. */
export async function writeBootGuard(input, outputDirectory) {
  const { files, ...plan } = generateBootGuard(input);
  const target = stagingPath(outputDirectory);
  stagingPath(path.join(await fs.realpath(path.dirname(target)), path.basename(target)));
  await fs.mkdir(target, { mode: 0o700 });
  for (const [name, text] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(target, name)), { recursive: true });
    await fs.writeFile(path.join(target, name), text, { flag: 'wx', mode: 0o600 });
  }
  await fs.writeFile(path.join(target, 'boot-guard-plan.json'), JSON.stringify(plan, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  return { outputDirectory: target, ...plan };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const args = process.argv.slice(2);
    check(args.length === 5 && args[0] === '--post-cutover-pg-authoritative' && args[1] === '--maintenance-flag' && args[3] === '--out', 'Invalid arguments');
    console.log(JSON.stringify(await writeBootGuard({ pgAuthoritative: true, maintenanceFlag: args[2] }, args[4])));
  } catch {
    console.error('BOOT_GUARD_GENERATION_REFUSED: inspect explicit authority, production flag and new staging path; nothing applied.');
    process.exitCode = 1;
  }
}
