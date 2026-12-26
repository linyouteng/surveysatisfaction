import {test} from "node:test";
import assert from "node:assert/strict";
import {registerHooks} from "node:module";
import fs from "node:fs";
// Test source queries against a deterministic in-memory model; never access Neon.
const hook=registerHooks({resolve(specifier,ctx,next){
 if(specifier==="@neondatabase/serverless")return {url:"data:text/javascript,export function neon(){throw Error('live Neon disabled in tests')}",shortCircuit:true};
 return next(specifier,ctx);
}});
const {unreadCount,markSurveyRead}=await import("../netlify/lib/survey-unread.js");hook.deregister();
const id="11111111-1111-4111-8111-111111111111",other="22222222-2222-4222-8222-222222222222";
function setup(){
 const rows=new Map([[id,{admin_read_at:null,deleted_at:null}],[other,{admin_read_at:null,deleted_at:null}]]);
 let writes=0;const run=async f=>f(async(strings,...values)=>{
   const sql=strings.join("?").trim().replace(/\s+/g," ");
   if(sql.startsWith("SELECT count")){assert.match(sql,/deleted_at IS NULL AND admin_read_at IS NULL/);return [{unread_count:[...rows.values()].filter(r=>!r.deleted_at&&!r.admin_read_at).length}];}
   const r=rows.get(values[0]);assert.equal(values.length,1);
   if(sql.startsWith("UPDATE")){assert.match(sql,/WHERE id=\?::uuid AND deleted_at IS NULL AND admin_read_at IS NULL/);if(r&&!r.deleted_at&&!r.admin_read_at){r.admin_read_at="first-read";writes++;}return [];}
   if(sql.startsWith("SELECT admin_read_at")){assert.match(sql,/WHERE id=\?::uuid AND deleted_at IS NULL/);return r&&!r.deleted_at?[{admin_read_at:r.admin_read_at}]:[];}
   throw Error(sql);
 });
 return {rows,run,writes:()=>writes};
}
test("unread receipt shared, counted globally, idempotent and excludes trash",async()=>{
 const b=setup();assert.equal(await unreadCount(b.run),2);
 assert.deepEqual(await markSurveyRead(id,b.run),{read_at:"first-read",unread_count:1});
 assert.deepEqual(await markSurveyRead(id,b.run),{read_at:"first-read",unread_count:1});assert.equal(b.writes(),1);
 b.rows.get(other).deleted_at="deleted";assert.equal(await unreadCount(b.run),0);
 await assert.rejects(markSurveyRead(other,b.run),e=>e.status===404);assert.equal(b.writes(),1);
 b.rows.get(other).deleted_at=null;assert.equal(await unreadCount(b.run),1);
 await assert.rejects(markSurveyRead("not an id",b.run),e=>e.status===400);
});
test("migration preserves old rows as read and new rows default null; repeat is additive",()=>{
 const sql=fs.readFileSync(new URL("../database/06-survey-unread.sql",import.meta.url),"utf8");
 assert.match(sql,/ADD COLUMN IF NOT EXISTS admin_read_at timestamptz DEFAULT now\(\)/);
 assert.match(sql,/ALTER COLUMN admin_read_at DROP DEFAULT/);
 assert.doesNotMatch(sql,/UPDATE|DELETE FROM|DROP TABLE/i);
 assert.match(sql,/WHERE deleted_at IS NULL AND admin_read_at IS NULL/);
});
