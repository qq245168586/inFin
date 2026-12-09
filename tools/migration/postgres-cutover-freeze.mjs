import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const SOURCE = '/var/lib/infini';
const UNITS = ['infini-mqtt-client.service', 'infini-platform.service'];
const FLAG = `${SOURCE}/deploy-maintenance.flag`;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const command = (name, args) => execFileSync(name, args, { encoding: 'utf8', timeout: 180000 });

/** Explicit downtime operation; failure keeps maintenance closed and every original in place. */
export async function freezeOriginals(destination, approved) {
  if (process.getuid() !== 0 || approved !== 'approved-stop-infini'
    || !/^\/var\/lib\/infini-pg-cutovers\/[a-z0-9-]+$/.test(destination)) throw Error('EXPLICIT_ROOT_STOP_AUTHORIZATION_REQUIRED');
  await fs.mkdir('/var/lib/infini-pg-cutovers', { mode: 0o700 });
  await fs.mkdir(destination, { mode: 0o700 });
  const receipt = { phase: 'preparing', source: SOURCE, destination, originalsDeleted: false, maintenanceHeld: false };
  const save = () => fs.writeFile(path.join(destination, 'freeze-receipt.json'), JSON.stringify(receipt), { mode: 0o600 });
  await save();
  for (const unit of UNITS) {
    const pid = Number(command('systemctl', ['show', unit, '--property=MainPID', '--value']).trim());
    if (!Number.isSafeInteger(pid) || pid <= 0) throw Error('EXPECTED_OLD_PROCESS_NOT_RUNNING');
    const env = Object.fromEntries((await fs.readFile(`/proc/${pid}/environ`, 'utf8')).split('\0').filter(Boolean).map(v => {
      const i = v.indexOf('='); return [v.slice(0, i), v.slice(i + 1)];
    }));
    await fs.writeFile(path.join(destination, `${unit}.environment.json`), JSON.stringify(env), { mode: 0o600, flag: 'wx' });
    await fs.writeFile(path.join(destination, `${unit}.unit.txt`), command('systemctl', ['cat', unit]), { mode: 0o600, flag: 'wx' });
  }
  await fs.cp('/etc/nginx/snippets', path.join(destination, 'nginx-snippets'), { recursive: true, errorOnExist: true, force: false });
  await fs.writeFile(FLAG, destination, { flag: 'wx', mode: 0o600 });
  receipt.maintenanceHeld = true; await save();
  const status = command('curl', ['--noproxy', '*', '--resolve', '114.215.185.184:443:127.0.0.1', '--silent', '--show-error',
    '--max-time', '15', '--output', '/dev/null', '--write-out', '%{http_code}', 'https://114.215.185.184/infini/api/health']);
  if (status !== '503') throw Error('MAINTENANCE_NOT_OBSERVED');
  for (const unit of UNITS) {
    command('systemctl', ['stop', unit]);
    if (command('systemctl', ['show', unit, '--property=MainPID', '--value']).trim() !== '0') throw Error('OLD_WRITER_STILL_RUNNING');
  }
  receipt.phase = 'writers-stopped'; await save();
  const bytes = await fs.readFile(`${SOURCE}/db.json`);
  receipt.sourceSha256 = sha(bytes);
  command('cp', ['-a', '--', SOURCE, path.join(destination, 'original-data')]);
  const copied = await fs.readFile(path.join(destination, 'original-data/db.json'));
  if (sha(copied) !== receipt.sourceSha256 || sha(await fs.readFile(`${SOURCE}/db.json`)) !== receipt.sourceSha256) throw Error('FROZEN_SOURCE_CHANGED');
  receipt.phase = 'frozen'; receipt.frozenAt = new Date().toISOString(); await save();
  return receipt;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  freezeOriginals(process.argv[2], process.argv[3]).then(r => console.log(JSON.stringify(r))).catch(() => {
    console.error('FREEZE_FAILED_INSPECT_PRIVATE_RECEIPT_MAINTENANCE_NOT_AUTOMATICALLY_REMOVED'); process.exitCode = 1;
  });
}
