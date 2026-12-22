import { sha256 } from '@noble/hashes/sha2.js';
import { scryptAsync } from '@noble/hashes/scrypt.js';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { equalBytes } from '@noble/ciphers/utils.js';
import type { Storage } from './attempts';
import type { Merchant } from './api';

type Registration = {email: string; merchantName: string; password: string; consent: 'ren-tech-v1'};
type RecordOnDevice = {id: string; name: string; salt: string; proof: string; session?: string};
const digest = (text: string) => bytesToHex(sha256(new TextEncoder().encode(text)));
const derive = (password: string, salt: string) =>
  scryptAsync(new TextEncoder().encode(password), hexToBytes(salt), {N: 16384, r: 8, p: 2, dkLen: 32});
const unauthorized = () => Object.assign(Error('Revisa el correo y la contraseña de este teléfono.'), {status:401});

export function deviceIdentity(storage: Storage, random: (n:number)=>Uint8Array, transport: typeof fetch) {
  const accountId = (email: string) => digest('rencash.account.v1/' + email.trim().toLowerCase());
  const key = (id:string) => 'rc_account_' + id;
  const pending = (id:string) => 'rc_registry_' + id;
  const sending = new Set<string>();
  async function sendRegistration(id: string): Promise<'saved' | 'unavailable'> {
    if (sending.has(id)) return 'unavailable';
    sending.add(id);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      const raw = await storage.get(pending(id));
      if (!raw) return 'saved';
      const { email, consent, expires } = JSON.parse(raw);
      if (consent !== 'ren-tech-v1' || accountId(email) !== id || !(expires > Date.now())) {
        await storage.remove(pending(id));
        return 'unavailable';
      }
      const response = await transport('https://rencash.nico-salas2205.workers.dev/community/register', {
        method:'POST', headers:{'Content-Type':'application/json'}, redirect:'error',
        body:JSON.stringify({email,consent}), signal:controller.signal,
      });
      if (response.status !== 204) return 'unavailable';
      await storage.remove(pending(id));
      return 'saved';
    } catch {
      return 'unavailable';
    } finally {
      clearTimeout(timeout);
      sending.delete(id);
    }
  }
  const read = async (id:string):Promise<RecordOnDevice|null> => {
    const raw = await storage.get(key(id));
    return raw ? JSON.parse(raw) : null;
  };
  const merchant = (record:RecordOnDevice):Merchant => ({ id:record.id, name:record.name, role:'admin' });
  async function validate(token:string) {
    if (!/^[0-9a-f]{64}\.[0-9a-f]{64}$/.test(token)) throw unauthorized();
    const account = await read(token.slice(0,64));
    if (!account || account.session !== digest(token)) throw unauthorized();
    return account;
  }
  return {
    async register({email,merchantName,password,consent}: Registration) {
      email = email.trim().toLowerCase();
      const name = merchantName.trim();
      if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !name || name.length>160 ||
          consent !== 'ren-tech-v1' || !password.trim() || password.length < 8 || password.length>128)
        throw Error('Revisa tus datos y autoriza el registro de tu correo.');
      const id = accountId(email);
      if (await read(id)) throw Object.assign(Error('La cuenta ya existe en este teléfono.'), {status:409});
      const salt = bytesToHex(random(16));
      const proof = bytesToHex(await derive(password,salt));
      await storage.set(pending(id), JSON.stringify({email,consent,expires:Date.now()+7*86400000}));
      await storage.set(key(id), JSON.stringify({id,name,salt,proof}));
      return {merchantId:id, registry:await sendRegistration(id)};
    },
    async signIn(email:string,password:string) {
      const account = await read(accountId(email));
      if (!account || !equalBytes(await derive(password,account.salt),hexToBytes(account.proof))) throw unauthorized();
      const token = account.id+'.'+bytesToHex(random(32));
      account.session = digest(token);
      await storage.set(key(account.id),JSON.stringify(account));
      void sendRegistration(account.id);
      return {merchant:merchant(account),token};
    },
    async session(token:string) {
      const account = await validate(token);
      void sendRegistration(account.id);
      return {merchant:merchant(account)};
    },
    async signOut(token:string) {
      const account = await validate(token);
      delete account.session;
      await storage.set(key(account.id),JSON.stringify(account));
    },
  };
}
