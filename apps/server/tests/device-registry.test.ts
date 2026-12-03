import { randomBytes } from 'node:crypto';
import { expect, test } from 'vitest';
import { DeviceCredentialProtection, PostgresDeviceRegistry, type DevicePorts, type DeviceUnitOfWork } from '../src/services/device-registry/index.js';

test('credential digests are device/key-bound; encrypted preservation is authenticated and round-trippable', () => {
  const protection = new DeviceCredentialProtection(randomBytes(32));
  const digest = protection.digest('device-A','fixture-token');
  expect(protection.matches('device-A','fixture-token',digest)).toBe(true);
  expect(protection.matches('device-B','fixture-token',digest)).toBe(false);
  expect(protection.matches('device-A','wrong',digest)).toBe(false);
  expect(protection.matches('device-A','',digest)).toBe(false);
  expect(protection.matches('device-A','x'.repeat(129),digest)).toBe(false);
  expect(new DeviceCredentialProtection(randomBytes(32)).matches('device-A','fixture-token',digest)).toBe(false);
  expect(() => new DeviceCredentialProtection(new Uint8Array(0))).toThrow();
  const data = { pairToken:'fixture-token', unknown:{ array:[2,1], value:null } };
  const encrypted = protection.preserve('device-A',data);
  expect(encrypted).not.toContain('fixture-token');
  expect(protection.restore('device-A',encrypted)).toEqual(data);
  expect(() => protection.restore('device-B',encrypted)).toThrow();
  const changed = JSON.parse(encrypted); changed.tag = Buffer.alloc(16).toString('base64');
  expect(() => protection.restore('device-A',JSON.stringify(changed))).toThrow();
});

test('preservation key ID is authenticated and cannot silently use another configured key label', () => {
  const key = randomBytes(32), protection = new DeviceCredentialProtection(key,'fixture-key-1');
  const value = protection.preserve('device-A',{pairToken:'private-fixture'});
  expect(JSON.parse(value).keyId).toBe('fixture-key-1');
  expect(protection.restore('device-A',value)).toEqual({pairToken:'private-fixture'});
  expect(()=>new DeviceCredentialProtection(key,'fixture-key-2').restore('device-A',value)).toThrow();
  expect(()=>new DeviceCredentialProtection(key).restore('device-A',value)).toThrow();
});

function fixture(authorize: DevicePorts['permissions']['authorize']) {
  let transactions = 0;
  const uow: DeviceUnitOfWork = { async transaction() { transactions++; throw new Error('SQL should not be called'); } };
  const ports: DevicePorts = { permissions:{authorize}, venues:{async byId(){return null;},async byNamespace(){return null;}},
    sessions:{async current(){return null;}}, packages:{async byId(){return null;}} };
  return { registry:new PostgresDeviceRegistry(uow,ports,new DeviceCredentialProtection(randomBytes(32)),Date.now,20), calls:()=>transactions };
}
test.each([false, undefined, 'allow', 1])('permission result %s is not an implicit allow', async decision => {
  const f = fixture(async () => decision as boolean);
  await expect(f.registry.listTvDevices('untrusted')).rejects.toMatchObject({code:'DEVICE_FORBIDDEN',status:403});
  expect(f.calls()).toBe(0);
});
test.each(['timeout','throw'])('permission dependency %s is 503 and never enters SQL', async mode => {
  const f = fixture(async () => { if(mode === 'throw') throw new Error('secret'); return new Promise(()=>{}); });
  await expect(f.registry.listTvDevices('untrusted')).rejects.toMatchObject({code:'DEVICE_DEPENDENCY_UNAVAILABLE',status:503});
  expect(f.calls()).toBe(0);
});

test('trusted service lookup grant cannot authorize presence or public mutation',async()=>{
  const trusted=Object.freeze({kind:'service-read'});
  const f=fixture(async(actor,action)=>actor===trusted && action==='lookup');
  await expect(f.registry.reportLegacyTvPresence(trusted,{deviceId:'device-A'},true)).rejects.toMatchObject({status:403});
  await expect(f.registry.bindTvScreen(trusted,{deviceId:'device-A',screenNumber:2,pairToken:'test'},'venue-one')).rejects.toMatchObject({status:403});
  await expect(f.registry.unbindTvScreen(trusted,{deviceId:'device-A'},'venue-one')).rejects.toMatchObject({status:403});
  expect(f.calls()).toBe(0);
});
