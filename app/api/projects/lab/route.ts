import { NextRequest, NextResponse } from 'next/server';
import { gzipSync, gunzipSync } from 'node:zlib';
import { z } from 'zod';
import { withAuth } from '@/lib/api-middleware';
import { connectDB } from '@/lib/db';
import { getProject, projectMember, rightsFor } from '@/lib/projectAccess';
import { validateFiles, type Entry } from '@/lib/labs';
import type { IUser } from '@/models/User';

type Row = Entry & { _id:string; project:string; user:string; payload:string };
const keySchema=z.union([z.literal('code'),z.string().uuid()]);
const input=z.object({
  key:keySchema, base:z.number().int().min(0).max(99999999),
  title:z.string().trim().min(1).max(120), publish:z.boolean().optional(),
  release:z.number().int().positive().optional(), data:z.record(z.unknown())
});
const fail=(message:string,status=400)=>NextResponse.json({message},{status});
const json=(data:unknown)=>NextResponse.json(data,{headers:{'Cache-Control':'private, no-store'}});
const meta={payload:0,_id:0,user:0,project:0};
async function handle(req:NextRequest & {user:IUser}) {
  const query=req.nextUrl.searchParams, id=query.get('id') || '';
  if (!/^[a-f0-9]{24}$/.test(id)) return fail('Invalid project.');
  const db=await connectDB(), user=req.user;
  const project=await getProject(user,id);
  if (!project || String(project._id)!==id) return fail('Project unavailable.',404);
  const rights=rightsFor(user,project);
  const position=user.organization?.selected;
  if (rights.tier===5 || rights.readOnly || !(projectMember(user,project) || rights.manage || rights.board ||
    (position && project.memberPositions?.includes(position)))) return fail('Project membership required.',403);
  const store=db.connection.db!.collection<Row>('projectLabVersions');
  // The native unique _id index serializes simultaneous saves at the same base revision.
  const prefix=id+':';
  const scope={project:id,_id:{$gte:prefix,$lt:prefix+'~'}};
  const rowId=(key:string,v:number)=>prefix+key+':'+String(v).padStart(9,'0');
  const head=(key:string,published=false)=>store.findOne({project:id,key,
    _id:{$gte:rowId(key,0),$lte:rowId(key,999999999)},...(published?{published:true}:{})},
    {projection:meta,sort:{_id:-1}});
  if (req.method==='GET') {
    const key=query.get('key');
    if (!key) {
      const [latest,live,works]=await Promise.all([head('code'),head('code',true),
        query.has('list') ? store.aggregate<Entry>([{$match:{...scope,key:{$ne:'code'}}},
          {$sort:{_id:-1}},{$project:meta},{$group:{_id:'$key',row:{$first:'$$ROOT'}}},
          {$replaceRoot:{newRoot:'$row'}},{$sort:{at:-1}}]).toArray():[]]);
      return json({name:project.name,latest:latest?.version||0,release:live?.version||0,works});
    }
    if (!keySchema.safeParse(key).success) return fail('Invalid file.');
    if (query.has('history')) return json(await store.find({...scope,key},{projection:meta}).sort({_id:-1}).toArray());
    const version=Number(query.get('v'));
    if (!Number.isSafeInteger(version)||version<1) return fail('Invalid version.');
    const row=await store.findOne({_id:rowId(key,version),project:id,key});
    if (!row) return fail('Version unavailable.',404);
    const {payload,_id,user:owner,project:projectId,...entry}=row;
    return json({...entry,data:JSON.parse(gunzipSync(Buffer.from(payload,'base64')).toString())});
  }
  if (!req.headers.get('content-type')?.startsWith('application/json')) return fail('JSON required.');
  const parsed=input.safeParse(await req.json().catch(()=>null));
  if (!parsed.success) return fail('Invalid lab data.');
  const {key,base,title,publish,data,release}=parsed.data;
  const code=key==='code', version=base+1;
  const conflict=()=>fail('Another member saved a newer version. Your changes are still here. Save a copy or reload.',409);
  if (((await head(key))?.version||0)!==base) return conflict();
  if (code) {
    if (publish) {
      const result=z.record(z.string()).safeParse(data);
      if (!result.success) return fail('Invalid files.');
      try { validateFiles(result.data); } catch(e) { return fail((e as Error).message); }
    } else if (!z.record(z.string()).safeParse(data).success) return fail('Invalid draft.');
  } else if (!release || !await store.findOne({_id:rowId('code',release),project:id,published:true},{projection:{_id:1}}))
    return fail('Choose a published lab version.');
  const raw=JSON.stringify(data);
  if (Buffer.byteLength(raw)>3500000) return fail('This save exceeds the 3.5 MB limit.',413);
  const entry:Entry={key,title,version,published:code && !!publish,release:code?version:release!,
    at:new Date().toISOString(),author:user.name};
  try {
    await store.insertOne({...entry,_id:rowId(key,version),user:String(user._id),project:id,
      payload:gzipSync(raw).toString('base64')});
  } catch(e) {
    if ((e as {code?:number}).code===11000) return conflict();
    throw e;
  }
  return json(entry);
}
export const GET=withAuth(handle);
export const POST=withAuth(handle);
