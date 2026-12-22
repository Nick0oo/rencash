import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { scryptAsync } from '@noble/hashes/scrypt.js';
import { concatBytes } from '@noble/hashes/utils.js';
import { ensure, validate, type Sale } from './journal';

export const limit = 32 * 1024 * 1024;
const encode = (s: string) => new TextEncoder().encode(s);
const magic = encode('RCL1');
async function cipher(password: string, header: Uint8Array) {
  ensure(password.length >= 10 && password.length <= 256 && password.trim().length >= 10);
  const key = await scryptAsync(encode(password), header.slice(4, 20), {
    N: 16384,
    r: 8,
    p: 2,
    dkLen: 32,
  });
  return xchacha20poly1305(key, header.slice(20), header);
}
export async function pack(owner: string, rows: Sale[], password: string, random: Uint8Array) {
  ensure(random.length === 40);
  rows.forEach(validate);
  const header = concatBytes(magic, random);
  const plain = encode(JSON.stringify({ owner, rows, version: 1 }));
  ensure(plain.length + 60 <= limit);
  return concatBytes(header, (await cipher(password, header)).encrypt(plain));
}
export async function unpack(owner: string, file: Uint8Array, password: string): Promise<Sale[]> {
  ensure(file.length > 60 && file.length <= limit && magic.every((v, i) => file[i] === v));
  const plain = (await cipher(password, file.slice(0, 44))).decrypt(file.slice(44));
  const data = JSON.parse(new TextDecoder().decode(plain));
  ensure(
    Object.keys(data).sort().join() === 'owner,rows,version' &&
      data.version === 1 &&
      data.owner === owner &&
      Array.isArray(data.rows),
  );
  data.rows.forEach(validate);
  return data.rows;
}
