import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { deviceIdentity } from '../components/merchant-pilot/device-identity.ts';
import { createClient } from '../components/merchant-pilot/api.ts';
import { createSqliteAuth } from '../services/pilot-cloudflare/src/sqlite-auth.mjs';
import { createMerchantHttp } from '../services/pilot-merchant-http/src/http.mjs';
import { createFetchHandler } from '../services/pilot-cloudflare/src/fetch.mjs';
import { createDailyReportService } from '../services/daily-report/src/service.mjs';
import { createSqliteReportStore } from '../services/daily-report/src/stores.mjs';

const input = {email:'Owner@example.test', merchantName:'Tienda', password:randomUUID(), consent:'ren-tech-v1'};
test('a device registration only transmits authorized email, supports offline sign-in and revokes sessions', async () => {
  const map = new Map();
  const storage = {get: key => map.get(key), set:(key,value)=>map.set(key,value),remove:key=>map.delete(key)};
  let calls = 0;
  const device = deviceIdentity(storage, randomBytes, async (url,init) => {
    calls++;
    assert.equal(new URL(url).pathname, '/community/register');
    assert.deepEqual(JSON.parse(init.body),{email:'owner@example.test', consent:'ren-tech-v1'});
    return new Response(null,{status:204});
  });
  await assert.rejects(device.register({...input,consent:null}));
  const result = await device.register(input);
  assert.equal(result.registry,'saved');
  await assert.rejects(device.register(input), {status:409});
  await assert.rejects(device.signIn(input.email,'wrong'), {status:401});
  const {token,merchant} = await device.signIn(input.email.toLowerCase(),input.password);
  assert.equal(merchant.id,result.merchantId);
  assert.equal((await device.session(token)).merchant.name,'Tienda');
  assert.equal(JSON.stringify([...map.values()]).includes(input.password),false);
  await device.signOut(token);
  await assert.rejects(device.session(token), {status:401});
  assert.equal(calls,1);
  const offline = deviceIdentity(storage, randomBytes, async()=>{ throw Error('offline'); });
  const second = await offline.register({...input,email:'another@example.test'});
  assert.equal(second.registry,'unavailable');
  assert.notEqual(second.merchantId,merchant.id);
  const localSession = await offline.signIn('another@example.test',input.password);
  assert.equal(localSession.merchant.id,second.merchantId);
  const resumed = [];
  const online = deviceIdentity(storage, randomBytes, async (_url,init)=>{
    resumed.push(JSON.parse(init.body));
    return new Response(null,{status:204});
  });
  await online.session(localSession.token);
  await new Promise(resolve=>setImmediate(resolve));
  await online.session(localSession.token);
  assert.deepEqual(resumed,[{email:'another@example.test',consent:'ren-tech-v1'}]);
  assert.equal(map.has('rc_registry_'+second.merchantId),false);
});

test('Pro from signup through OTP, a single daily summary, opt-out and change of owner', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const sql = {exec(query,...args) {const rows = db.prepare(query).all(...args);return {toArray:()=>rows}}};
  db.exec('CREATE TABLE collection_attempts (id TEXT, merchant_id TEXT, amount TEXT, status TEXT, created_at TEXT)');
  const auth = createSqliteAuth(sql);
  const sent = [], registry = [];
  const env = {KAPSO_API_KEY:randomUUID(),KAPSO_PHONE_NUMBER_ID:'12345',KAPSO_OTP_TEMPLATE:'test_code',
    KAPSO_REPORT_TEMPLATE:'test_daily',KAPSO_LANGUAGE:'es_CO',VAULT_KEY_HEX:randomBytes(32).toString('hex')};
  const reports = createDailyReportService({store:createSqliteReportStore(sql),env,
    now:()=>Date.parse('2026-12-21T13:00:00Z'),
    transport:async(_url, options)=>{sent.push(JSON.parse(options.body));return Response.json({messages:[{id:'accepted'}]});}});
  const origin='https://rencash.test';
  const merchant = createMerchantHttp({origin,ports:{...auth,...reports},registerEmail:async email=>registry.push(email)});
  const upstream = createFetchHandler({origin,merchant,factus:()=>{throw Error('unexpected Factus call')}});
  const call = (url,init)=>upstream(new Request(url,init));
  const api = createClient(origin,call);
  const ownerPhone='+573001111111';
  const account = await api.register({...input,ownerPhone,dailyReport:true});
  assert.deepEqual(registry,['owner@example.test']);
  const {token} = await api.signIn(input.email,input.password);
  const post = (path, body, method='POST') => call(origin+'/v1/merchant/daily-report'+path,{method,
    headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:body&&JSON.stringify(body)});
  assert.equal((await api.getDailyReport(token)).verified,false);
  assert.equal((await reports.sendDue()).sent,0);
  assert.equal((await post('/code')).status,204);
  assert.equal(sent.length,1);
  const code = sent[0].template.components[0].parameters[0].text;
  assert.equal((await post('/verify',{code})).status,204);
  assert.equal((await api.getDailyReport(token)).verified,true);
  const add = db.prepare('INSERT INTO collection_attempts VALUES(?,?,?,?,?)');
  add.run('1',account.merchantId,'25500.30','paid','2026-12-21T04:59:59.000000Z');
  add.run('2',account.merchantId,'40000.00','ready','2026-12-20T22:00:00.000000Z');
  add.run('3',account.merchantId,'70000.00','paid','2026-12-21T05:00:00.000000Z');
  await Promise.all([reports.sendDue(),reports.sendDue()]);
  assert.equal(sent.length,2);
  assert.deepEqual(sent[1].template.components[0].parameters.map(p=>p.text),['2026-12-20','1','25500.30']);
  assert.equal((await post('',{ownerPhone,dailyReport:false},'PUT')).status,200);
  assert.equal((await api.getDailyReport(token)).dailyReport,false);
  assert.equal((await post('',{ownerPhone:'+573102222222',dailyReport:true},'PUT')).status,200);
  assert.equal((await api.getDailyReport(token)).verified,false);
});
