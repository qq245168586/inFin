import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

// The installed CLI greedily includes trailing Erlang args in data_dir.
// Execute a narrowly checked in-memory correction; never overwrite the vendor file.
const original = '/usr/bin/emqx';
const source = fs.readFileSync(original, 'utf8');
const line = source.split('\n').find(v => v.includes('tmp_datadir=') && v.includes('emqx_data_dir'));
if (!line || source.split(line).length !== 2 || process.argv[2] !== 'ctl') throw Error('UNRECOGNIZED_EMQX_CLI');
const replacement = '        tmp_datadir="$(echo -e "$PS_LINE" | awk \'{for(i=1;i<NF;i++) if($i=="-emqx_data_dir"){print $(i+1);exit}}\')"';
const result = spawnSync('/bin/bash', ['-c', source.replace(line, replacement), original, ...process.argv.slice(2)],
  { stdio: 'inherit', timeout: 60000 });
process.exitCode = result.status ?? 1;
