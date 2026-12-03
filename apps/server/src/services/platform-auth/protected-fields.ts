import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

export interface ProtectedEnvelope { version: 1; keyId: string; iv: string; tag: string; data: string }
export interface FieldAddress { entity: 'users' | 'authSessions' | 'venues'; id: number | string; field: string }
export interface ProtectedFieldCodec {
  seal(address: FieldAddress, value: unknown): ProtectedEnvelope;
  open(address: FieldAddress, envelope: ProtectedEnvelope): unknown;
}
const aad = (a: FieldAddress) => Buffer.from(JSON.stringify(['infini-platform-v1', a.entity, a.id, a.field]));

/** Explicit externally managed key; never read keys from source data or persist them. */
export class AesGcmProtectedFields implements ProtectedFieldCodec {
  private readonly key: Buffer;
  constructor(key: Uint8Array, private readonly keyId: string) {
    if (key.byteLength !== 32 || !keyId.trim()) throw new Error('Explicit 32-byte preservation key and key ID required');
    this.key = Buffer.from(key);
  }
  seal(address: FieldAddress, value: unknown): ProtectedEnvelope {
    const json = JSON.stringify(value);
    if (json === undefined || Buffer.byteLength(json) > 1_048_576) throw new Error('Unsupported preservation field');
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    cipher.setAAD(aad(address));
    const data = Buffer.concat([cipher.update(json, 'utf8'), cipher.final()]);
    return { version: 1, keyId: this.keyId, iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') };
  }
  open(address: FieldAddress, envelope: ProtectedEnvelope): unknown {
    if (envelope?.version !== 1 || envelope.keyId !== this.keyId) throw new Error('Unsupported preservation key or version');
    const decipher = createDecipheriv('aes-256-gcm', this.key, Buffer.from(envelope.iv, 'base64'));
    decipher.setAAD(aad(address)); decipher.setAuthTag(Buffer.from(envelope.tag, 'base64'));
    return JSON.parse(Buffer.concat([decipher.update(Buffer.from(envelope.data, 'base64')), decipher.final()]).toString('utf8'));
  }
}
