// Routes for the AI assistant: settings, templates, company data, document generation.
const fs=require('fs'),path=require('path');
const KEY=/^[a-z][a-z0-9_]{0,40}$/,ROLES=['director','shareholder','secretary','beneficial_owner','other'];
const COMMON_KEYS=['company_name','proposed_names','business_activity','registered_office','postal_address','share_capital','number_of_shares','share_value','date_of_incorporation','tin','financial_year_end','objects'];
const {parseRegistry,composeAddress}=require('./registry-import');
const SC=require('./scenarios'),WD=require('./wizard-dsl');
module.exports=(app,{q,one,wrap,fail,need,can,P,audit,caseInfo,log,up,AI,E})=>{
 const clean=v=>String(v??'').replace(/\r/g,'').trim().slice(0,2000);
 // ---------- settings (Manager)
 app.get('/api/ai/settings',need('ai.manage'),wrap(async(req,res)=>res.json(await AI.publicSettings())));
 app.put('/api/ai/settings',need('ai.manage'),wrap(async(req,res)=>{
  const before=await AI.getSettings(),{api_key,clear_key,...patch}=req.body||{},after=await AI.saveSettings(patch,{apiKey:api_key,clearKey:!!clear_key});
  const ch=[];for(const k of ['provider','temperature','max_tokens','daily_limit','hourly_per_user','min_level','privacy','language','timeout_s','custom_base_url'])if(String(before[k])!==String(after[k]))ch.push(`${k} ${before[k]} → ${after[k]}`);
  if(before.models[after.provider]!==after.models[after.provider])ch.push(`model ${before.models[after.provider]||'-'} → ${after.models[after.provider]}`);
  if(before.system_prompt!==after.system_prompt)ch.push('system prompt changed');if(api_key)ch.push(`API key saved for ${after.provider}`);if(clear_key)ch.push(`API key removed for ${after.provider}`);
  if(ch.length)await audit(req,'ai.settings',ch.join('; '));res.json(await AI.publicSettings())}));
 app.post('/api/ai/models',need('ai.manage'),wrap(async(req,res)=>res.json({models:await AI.listModels()})));
 app.post('/api/ai/test',need('ai.manage'),wrap(async(req,res)=>{
  const s=await AI.getSettings();let out;
  try{out=await AI.call({user:'Reply with the single word OK.',maxTokens:64});await AI.record({userId:req.user.id,kind:'test',provider:out.provider,model:out.model,usage:out.usage,ms:out.ms});res.json({ok:true,reply:out.text.slice(0,80),provider:out.provider,model:out.model,ms:out.ms})}
  catch(e){await AI.record({userId:req.user.id,kind:'test',provider:s.provider,model:s.models[s.provider],ok:false,error:e.message});throw e}}));
 app.get('/api/ai/status',wrap(async(req,res)=>res.json(await AI.status(req.user))));
 app.get('/api/ai/usage',need('ai.manage'),wrap(async(req,res)=>{
  const [byUser,byKind,recent,lim]=await Promise.all([
   q(`SELECT coalesce(u.name,'—') AS name,count(*)::int AS runs,coalesce(sum(r.tokens_in),0)::int AS tokens_in,coalesce(sum(r.tokens_out),0)::int AS tokens_out FROM ai_runs r LEFT JOIN users u ON u.id=r.user_id WHERE r.created_at>now()-interval '7 days' AND r.kind<>'fill' GROUP BY u.name ORDER BY runs DESC`),
   q(`SELECT kind,count(*)::int AS runs FROM ai_runs WHERE created_at>now()-interval '7 days' GROUP BY kind ORDER BY runs DESC`),
   q(`SELECT r.created_at,r.kind,r.mode,r.model,r.ok,r.error,r.ms,u.name AS who FROM ai_runs r LEFT JOIN users u ON u.id=r.user_id ORDER BY r.id DESC LIMIT 10`),AI.limits(req.user.id)]);
  res.json({byUser,byKind,recent,used_24h:lim.used_24h,daily_limit:lim.daily_limit})}));

 // ---------- company data: profile (client), case data, people
 const patchJson=async(table,id,body)=>{
  const row=await one(`SELECT ${table==='cases'?'data':'profile'} AS j FROM ${table} WHERE id=$1`,[id]);if(!row)fail(404,'Not found');
  const j={...row.j};for(const [k,v] of Object.entries(body.set||{})){if(!KEY.test(k))fail(400,`"${k}" is not a valid field name (lowercase letters, digits and underscores, starting with a letter)`);const t=clean(v);if(t)j[k]=t;else delete j[k]}
  for(const k of body.remove||[])delete j[k];if(Object.keys(j).length>80)fail(400,'Too many fields (max 80)');
  await q(`UPDATE ${table} SET ${table==='cases'?'data':'profile'}=$1::jsonb WHERE id=$2`,[JSON.stringify(j),id]);return j};
 app.patch('/api/cases/:id/data',wrap(async(req,res)=>{const j=await patchJson('cases',+req.params.id,req.body||{});res.json({data:j})}));
 app.patch('/api/clients/:id/profile',wrap(async(req,res)=>{const j=await patchJson('clients',+req.params.id,req.body||{});res.json({profile:j})}));
 const PERSON=['full_name','nationality','id_type','id_number','dob','address','phone','email','shares','gender','share_class','share_value','ownership','occupation','previous_names','other_directorships'];
 const ADDR=['country','region','district','ward','subward','street','road','house','plot','block','pobox','postcode','unsurveyed','landmark'];
 const cleanAddr=a=>{const o={};for(const k of ADDR){const v=clean((a||{})[k]);if(v)o[k]=v}return o};
 const personVals=b=>{const roles=(Array.isArray(b.roles)?b.roles:[]).filter(r=>ROLES.includes(r));if(!clean(b.full_name))fail(400,'Name is required');
  const addr=cleanAddr(b.addr);let address=clean(b.address);if(Object.keys(addr).length)address=composeAddress(addr)||address;
  return{roles,addr,vals:PERSON.map(k=>k==='address'?(address||null):clean(b[k])||null)}};
 app.get('/api/clients/:id/people',wrap(async(req,res)=>res.json(await q('SELECT * FROM client_people WHERE client_id=$1 ORDER BY position,id',[+req.params.id]))));
 app.post('/api/clients/:id/people',wrap(async(req,res)=>{const v=personVals(req.body||{}),pos=(await one('SELECT coalesce(max(position),0)+1 AS n FROM client_people WHERE client_id=$1',[+req.params.id])).n;
  const cols=['client_id','roles',...PERSON,'addr','position'];
  res.json(await one(`INSERT INTO client_people(${cols.join(',')}) VALUES(${cols.map((c,i)=>'$'+(i+1)+(c==='roles'||c==='addr'?'::jsonb':'')).join(',')}) RETURNING *`,[+req.params.id,JSON.stringify(v.roles),...v.vals,JSON.stringify(v.addr),pos]))}));
 app.put('/api/people/:id',wrap(async(req,res)=>{const v=personVals(req.body||{});
  const r=await one(`UPDATE client_people SET roles=$2::jsonb,addr=$3::jsonb,${PERSON.map((c,i)=>c+'=$'+(i+4)).join(',')} WHERE id=$1 RETURNING *`,[+req.params.id,JSON.stringify(v.roles),JSON.stringify(v.addr),...v.vals]);if(!r)fail(404,'Not found');res.json(r)}));
 app.delete('/api/people/:id',wrap(async(req,res)=>{if(!await one('SELECT 1 FROM client_people WHERE id=$1',[+req.params.id]))fail(404,'Not found');await q('DELETE FROM client_people WHERE id=$1',[+req.params.id]);res.json({ok:1})}));
 // ---------- import a pasted BRELA registry "Company Details" page: preview first, then save (no AI: the text is read by rules)
 app.post('/api/clients/:id/registry-import',wrap(async(req,res)=>{
  const id=+req.params.id,text=String((req.body||{}).text||'');if(text.trim().length<30)fail(400,'Paste the BRELA Company Details page first');if(text.length>200000)fail(400,'That text is too long');
  const cl=await one('SELECT id,name,track_number,profile FROM clients WHERE id=$1',[id]);if(!cl)fail(404,'Client not found');
  const r=parseRegistry(text);if(!r.ok)fail(400,r.error);
  const have=await q('SELECT * FROM client_people WHERE client_id=$1 ORDER BY position,id',[id]),prof=cl.profile||{};
  const norm=v=>String(v||'').replace(/\s+/g,' ').trim().toLowerCase();
  const fields=Object.entries(r.values).map(([k,v])=>({key:k,value:v,old:prof[k]||'',status:!prof[k]?'new':norm(prof[k])===norm(v)?'same':'changed'}));
  const match=p=>have.find(h=>(p.id_number&&norm(h.id_number)===norm(p.id_number))||norm(h.full_name)===norm(p.full_name));
  const ppl=r.people.map(p=>{const h=match(p);const diff=h?PERSON.filter(f=>p[f]&&norm(h[f])!==norm(p[f])):[];const roles=h?[...new Set([...(h.roles||[]),...p.roles])]:p.roles;
   return{...p,existing_id:h?h.id:null,status:!h?'new':(diff.length||roles.length!==(h.roles||[]).length)?'update':'same',changes:diff}});
  const kept=have.filter(h=>!r.people.some(p=>match(p)===h)).map(h=>({id:h.id,full_name:h.full_name,roles:h.roles}));
  const out={fields,people:ppl,kept,activities:{count:r.activities.length,main:(r.activities.find(a=>a.main)||r.activities[0]||{}).name||''},warnings:r.warnings,tracking:r.tracking||'',client_tracking:cl.track_number||'',company_name:r.values.company_name||'',client_name:cl.name};
  if(!(req.body||{}).apply)return res.json({...out,applied:false});
  // save: company details are set, people are added or updated (people not in the registry are never removed)
  const j={...prof};for(const [k,v] of Object.entries(r.values)){if(!KEY.test(k))continue;const t=clean(v);if(t)j[k]=t}
  j.registry_updated=new Date(Date.now()+3*3600e3).toISOString().slice(0,10);if(Object.keys(j).length>80)fail(400,'Too many company fields (max 80)');
  await q('UPDATE clients SET profile=$1::jsonb WHERE id=$2',[JSON.stringify(j),id]);
  if(r.tracking&&!cl.track_number)await q('UPDATE clients SET track_number=$1 WHERE id=$2',[r.tracking,id]);
  let added=0,updated=0,pos=(await one('SELECT coalesce(max(position),0) AS n FROM client_people WHERE client_id=$1',[id])).n;
  for(const p of ppl){
   if(p.existing_id){const h=have.find(x=>x.id===p.existing_id);if(p.status==='same')continue;
    const roles=[...new Set([...(h.roles||[]),...p.roles])].filter(x=>ROLES.includes(x)),addr=Object.keys(p.addr||{}).length?cleanAddr(p.addr):(h.addr||{});
    await q(`UPDATE client_people SET roles=$2::jsonb,addr=$3::jsonb,${PERSON.map((c,i)=>c+'=$'+(i+4)).join(',')} WHERE id=$1`,[h.id,JSON.stringify(roles),JSON.stringify(addr),...PERSON.map(f=>clean(p[f])||h[f]||null)]);updated++}
   else{const cols=['client_id','roles',...PERSON,'addr','position'];
    await q(`INSERT INTO client_people(${cols.join(',')}) VALUES(${cols.map((c,i)=>'$'+(i+1)+(c==='roles'||c==='addr'?'::jsonb':'')).join(',')})`,[id,JSON.stringify(p.roles.filter(x=>ROLES.includes(x))),...PERSON.map(f=>clean(p[f])||null),JSON.stringify(cleanAddr(p.addr)),++pos]);added++}}
  if(r.activities.length)await q('UPDATE clients SET activities=$1::jsonb WHERE id=$2',[JSON.stringify(r.activities.slice(0,300).map(a=>({name:clean(a.name),code:clean(a.code),main:!!a.main}))),id]);
  await audit(req,'client.registry',`${cl.name}: company details imported from the BRELA registry (${fields.filter(f=>f.status!=='same').length} fields, ${added} people added, ${updated} updated)`);
  res.json({...out,applied:true,added,updated})}));
 const contextFor=async(caseId,opt={})=>{
  const c=await caseInfo(caseId);if(!c)fail(404,'Case not found');
  const [client,cd,people,who]=await Promise.all([one('SELECT * FROM clients WHERE id=$1',[c.client_id]),one('SELECT data FROM cases WHERE id=$1',[caseId]),q('SELECT * FROM client_people WHERE client_id=$1 ORDER BY position,id',[c.client_id]),c.who?one('SELECT name FROM users WHERE id=$1',[c.who]):null]);
  const mk=(profile,data)=>E.buildContext({client,caseRow:c,assignee:who&&who.name,profile,data,people});
  let ctx=mk(client.profile,{...cd.data,...(opt.over||{})}),blanks=[];
  // the company's own details come first; where the Company holds nothing, the standard Articles wording fills the provisions (Table A, quorum, notice...)
  if(opt.articles&&!opt.scn){const prof={...client.profile};for(const [k,,def] of SC.ARTICLE_KEYS)if(!String(prof[k]||'').trim())prof[k]=def;ctx=mk(prof,{...cd.data,...(opt.over||{})})}
  if(opt.scn){ // a scenario: worked-out wording, dates and amounts sit between the company's details and anything typed by hand on the case
   const s=opt.scn,a=opt.answers||{},{V,B}=s.derive(a,SC.companyView(ctx)),prof={...client.profile};
   for(const [k,def] of SC.ARTICLE_KEYS.map(x=>[x[0],x[2]]))prof[k]=a['art_'+k]||prof[k]||def;
   for(const [k,v] of Object.entries(V))if(String(v)!=='')prof[k]=String(v);
   blanks=[...B,...Object.entries(V).filter(([k,v])=>/_opt$/.test(k)&&String(v)==='').map(([k])=>k.toUpperCase())];
   ctx=mk(prof,{...cd.data,...(opt.over||{})})}
  return{c,client,cd:cd.data,people,ctx,blanks}};
 app.get('/api/cases/:id/context',wrap(async(req,res)=>{const x=await contextFor(+req.params.id);res.json({values:x.ctx.values,data:x.cd,profile:x.client.profile,people:x.people,keys:[...new Set([...COMMON_KEYS,...Object.keys(x.client.profile),...Object.keys(x.cd)])]})}));
 // the whole case material (same as "Ask about this case"): details, checklist, history, comments, company details and documents
 const {material:caseMaterial}=require('./case-material')({q,one,contextFor,E});

 // ---------- templates
 const TLIST=`SELECT t.id,t.name,t.kind,t.description,t.case_type_id,ct.name AS case_type,t.keywords,t.status,t.version,t.uses,t.clean_runs,(t.docx_name IS NOT NULL) AS has_docx,t.updated_at FROM templates t LEFT JOIN case_types ct ON ct.id=t.case_type_id`;
 const bodyOf=async t=>(await one('SELECT body FROM template_versions WHERE template_id=$1 AND version=$2',[t.id,t.version])).body;
 const kindOf=k=>['FORM','DOCUMENT'].includes(k)?k:'DOCUMENT';
 const newVersion=async(t,body,note,source,user)=>{const v=t.version+1;await q('INSERT INTO template_versions(template_id,version,body,note,source,created_by) VALUES($1,$2,$3,$4,$5,$6)',[t.id,v,body,note||null,source,user]);await q(`UPDATE templates SET version=$2,status='DRAFT',clean_runs=0,updated_at=now() WHERE id=$1`,[t.id,v]);return v};
 const withWizard=async rows=>{const own={};for(const w of await q('SELECT id,docs FROM wizards WHERE active ORDER BY position,created_at'))for(const d of (w.docs||[]))if(d.template_id&&!own[d.template_id])own[d.template_id]=w.id;return rows.map(t=>({...t,wizard:WIZ_OF[tidOfTemplate(t)]||own[t.id]||null}))};
 app.get('/api/templates',wrap(async(req,res)=>{const qs=String(req.query.q||'').trim();
  res.json(await withWizard(await q(`${TLIST} WHERE ($1='' OR t.name ILIKE '%'||$1||'%' OR t.keywords ILIKE '%'||$1||'%') ORDER BY t.name`,[qs])))}));
 app.get('/api/templates/:id',wrap(async(req,res)=>{
  const t=await one(`${TLIST} WHERE t.id=$1`,[+req.params.id]);if(!t)fail(404,'Template not found');
  const extra=await one('SELECT ai_notes,ai_review,label_map FROM templates WHERE id=$1',[t.id]),body=await bodyOf(t),versions=await q('SELECT v.version,v.note,v.source,v.created_at,u.name AS by FROM template_versions v LEFT JOIN users u ON u.id=v.created_by WHERE v.template_id=$1 ORDER BY v.version DESC',[t.id]);
  res.json({...t,ai_notes:extra.ai_notes||'',ai_review:extra.ai_review||null,label_map:extra.label_map||{},body,fields:E.fields(body),versions})}));
 app.post('/api/templates',need('templates.edit'),wrap(async(req,res)=>{
  const b=req.body||{},name=clean(b.name),body=String(b.body||'');if(!name)fail(400,'Give the template a name');if(!body.trim())fail(400,'The template text is empty');if(body.length>200000)fail(400,'The template is too long');
  const t=await one(`INSERT INTO templates(name,kind,description,ai_notes,case_type_id,keywords,created_by) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id`,[name,kindOf(b.kind),clean(b.description)||null,clean(b.ai_notes)||null,+b.case_type_id||null,clean(b.keywords)||null,req.user.id]);
  await q('INSERT INTO template_versions(template_id,version,body,note,source,created_by) VALUES($1,1,$2,$3,$4,$5)',[t.id,body,clean(b.note)||'First version',b.source==='ai'?'ai':'manual',req.user.id]);res.json(t)}));
 app.put('/api/templates/:id',need('templates.edit'),wrap(async(req,res)=>{
  const t=await one('SELECT * FROM templates WHERE id=$1',[+req.params.id]);if(!t)fail(404,'Template not found');const b=req.body||{};
  const name=b.name!==undefined?clean(b.name):t.name;if(!name)fail(400,'Give the template a name');
  await q('UPDATE templates SET name=$2,kind=$3,description=$4,ai_notes=$5,case_type_id=$6,keywords=$7,updated_at=now() WHERE id=$1',[t.id,name,b.kind!==undefined?kindOf(b.kind):t.kind,b.description!==undefined?clean(b.description)||null:t.description,b.ai_notes!==undefined?clean(b.ai_notes)||null:t.ai_notes,b.case_type_id!==undefined?(+b.case_type_id||null):t.case_type_id,b.keywords!==undefined?clean(b.keywords)||null:t.keywords]);
  let version=t.version;
  if(b.body!==undefined){const body=String(b.body);if(!body.trim())fail(400,'The template text is empty');if(body.length>200000)fail(400,'The template is too long');
   if(body!==await bodyOf(t)){version=await newVersion(t,body,clean(b.note),b.source==='learned'?'learned':'manual',req.user.id);if(t.status==='APPROVED')await audit(req,'template.edit',`${name}: approved template edited, back to draft (v${version})`)}}
  res.json({ok:1,version})}));
 app.post('/api/templates/:id/approve',need('templates.edit'),wrap(async(req,res)=>{
  const t=await one('SELECT * FROM templates WHERE id=$1',[+req.params.id]);if(!t)fail(404,'Template not found');const on=req.body.approved!==false;
  await q('UPDATE templates SET status=$2,updated_at=now() WHERE id=$1',[t.id,on?'APPROVED':'DRAFT']);await audit(req,on?'template.approve':'template.unapprove',`${t.name} (v${t.version})`);res.json({ok:1,status:on?'APPROVED':'DRAFT'})}));
 app.post('/api/templates/:id/restore',need('templates.edit'),wrap(async(req,res)=>{
  const t=await one('SELECT * FROM templates WHERE id=$1',[+req.params.id]);if(!t)fail(404,'Template not found');const old=await one('SELECT body FROM template_versions WHERE template_id=$1 AND version=$2',[t.id,+req.body.version]);if(!old)fail(404,'That version does not exist');
  res.json({ok:1,version:await newVersion(t,old.body,`Restored version ${+req.body.version}`,'manual',req.user.id)})}));
 app.delete('/api/templates/:id',need('templates.delete'),wrap(async(req,res)=>{const t=await one('SELECT name FROM templates WHERE id=$1',[+req.params.id]);if(!t)fail(404,'Template not found');// a wizard made for this template goes with it; other wizards just lose the document
  for(const w of await q('SELECT id,engine,docs FROM wizards')){const keep=(w.docs||[]).filter(d=>+d.template_id!==+req.params.id);if(keep.length===(w.docs||[]).length)continue;
   if(!keep.length&&!w.engine)await q('DELETE FROM wizards WHERE id=$1',[w.id]);else await q('UPDATE wizards SET docs=$2::jsonb WHERE id=$1',[w.id,JSON.stringify(keep)])}
  await q('DELETE FROM templates WHERE id=$1',[+req.params.id]);await audit(req,'template.delete',t.name);res.json({ok:1})}));
 app.post('/api/templates/:id/preview',wrap(async(req,res)=>{
  const t=await one('SELECT * FROM templates WHERE id=$1',[+req.params.id]);if(!t)fail(404,'Template not found');const body=await bodyOf(t);
  const ctx=req.body.case_id?(await contextFor(+req.body.case_id)).ctx:{values:{today:new Date().toDateString()},lists:{}};res.json(E.render(body,ctx))}));

 // ---------- document view: the template as a real Word file (what the generated document looks like)
 const DOCX_MIME='application/vnd.openxmlformats-officedocument.wordprocessingml.document';
 // placeholders become the yellow [gaps] of the Word file; list blocks keep one sample line
 const previewBody=b=>String(b||'').replace(/\{\{#[a-z][a-z0-9_]*\}\}\n?/g,'').replace(/\{\{\/[a-z][a-z0-9_]*\}\}\n?/g,'').replace(/\{\{\s*([a-z][a-z0-9_]*)(?:\s*\|[^}]*)?\}\}/g,'[[$1]]');
 const safeName=n=>String(n||'template').replace(/[\\/:*?"<>|]+/g,' ').trim()||'template';
 app.get('/api/templates/:id/docx',wrap(async(req,res)=>{
  const t=await one('SELECT * FROM templates WHERE id=$1',[+req.params.id]);if(!t)fail(404,'Template not found');
  const buf=t.docx_data?Buffer.from(t.docx_data):await E.textToDocx(previewBody(await bodyOf(t)),{title:t.name});
  res.set({'Content-Type':DOCX_MIME,'Content-Length':buf.length,'Content-Disposition':`${req.query.download?'attachment':'inline'}; filename*=UTF-8''${encodeURIComponent(safeName(t.docx_name?t.docx_name.replace(/\.docx$/i,''):t.name)+'.docx')}`,'Cache-Control':'no-store'});res.send(buf)}));
 app.post('/api/templates/render-docx',wrap(async(req,res)=>{
  const b=req.body||{},body=String(b.body||'');if(body.length>200000)fail(400,'The template is too long');
  const buf=await E.textToDocx(previewBody(body),{title:clean(b.title)||'Template'});
  res.set({'Content-Type':DOCX_MIME,'Content-Length':buf.length,'Cache-Control':'no-store'});res.send(buf)}));
 // an edited Word file comes back: it replaces the official form (and re-reads its text), or, for a text template, is read into editable HTML
 app.post('/api/templates/docx-to-html',need('templates.edit'),up,wrap(async(req,res)=>{
  if(!req.file)fail(400,'Choose a Word (.docx) file');if(!/\.docx$/i.test(Buffer.from(req.file.originalname,'latin1').toString('utf8')))fail(400,'Use a .docx file');
  let html;try{html=(await require('mammoth').convertToHtml({buffer:req.file.buffer})).value}catch{fail(400,'This Word file could not be read')}
  res.json({html})}));
 // The labels of a Word file: what the template can fill. Used to show what a replacement would change before it goes live.
 const labelsOf=async buf=>{try{return((await E.docxScan(buf)).labels||[]).map(l=>l.label)}catch{return[]}};
 const diffLabels=(was,now)=>({removed:was.filter(x=>!now.includes(x)),added:now.filter(x=>!was.includes(x)),kept:now.filter(x=>was.includes(x)).length});
 app.get('/api/templates/:id/docx-history',need('templates.edit'),wrap(async(req,res)=>res.json(await q('SELECT h.id,h.docx_name,h.note,h.created_at,jsonb_array_length(h.labels)::int AS labels,u.name AS by FROM template_docx_history h LEFT JOIN users u ON u.id=h.created_by WHERE h.template_id=$1 ORDER BY h.id DESC LIMIT 20',[+req.params.id]))));
 app.post('/api/templates/:id/docx-restore/:hid',need('templates.edit'),wrap(async(req,res)=>{
  const t=await one('SELECT * FROM templates WHERE id=$1',[+req.params.id]);if(!t||!t.docx_data)fail(404,'Template not found');
  const h=await one('SELECT * FROM template_docx_history WHERE id=$1 AND template_id=$2',[+req.params.hid,t.id]);if(!h)fail(404,'That earlier file was not found');
  const cur=await labelsOf(t.docx_data);
  await q('INSERT INTO template_docx_history(template_id,docx_name,docx_data,labels,note,created_by) VALUES($1,$2,$3,$4::jsonb,$5,$6)',[t.id,t.docx_name,t.docx_data,JSON.stringify(cur),'Replaced by an earlier file (restored)',req.user.id]);
  await q('UPDATE templates SET docx_name=$2,docx_data=$3,updated_at=now() WHERE id=$1',[t.id,h.docx_name,h.docx_data]);
  await audit(req,'template.word-restore',`${t.name}: ${h.docx_name||'earlier file'}`);res.json({ok:1,labels:diffLabels(cur,await labelsOf(h.docx_data))})}));
 app.post('/api/templates/:id/upload-docx',need('templates.edit'),up,wrap(async(req,res)=>{
  const t=await one('SELECT * FROM templates WHERE id=$1',[+req.params.id]);if(!t)fail(404,'Template not found');if(!t.docx_data)fail(400,'This template has no official Word form to replace');
  if(!req.file)fail(400,'Choose a Word (.docx) file');const name=Buffer.from(req.file.originalname,'latin1').toString('utf8');if(!/\.docx$/i.test(name))fail(400,'Use a .docx file');
  // dry run: say what would change, change nothing
  if(req.query.preview){const was=await labelsOf(t.docx_data),now=await labelsOf(req.file.buffer);return res.json({preview:true,...diffLabels(was,now),total:now.length})}
  let raw;try{raw=(await require('mammoth').extractRawText({buffer:req.file.buffer})).value}catch{fail(400,'This Word file could not be read')}
  const l2k={};for(const k of Object.keys(t.docx_defaults||{}))l2k[E.labelFromKey(k)]=k;
  if(!tidOfTemplate(t))for(const l of (await E.docxScan(req.file.buffer).catch(()=>({labels:[]}))).labels)l2k[l.label]=l.key;
  const body=E.docxTextToBody(raw,l2k);if(!body.trim())fail(400,'The Word file has no text');
  // keep the file being replaced, so a bad edit can be undone
  await q('INSERT INTO template_docx_history(template_id,docx_name,docx_data,labels,note,created_by) VALUES($1,$2,$3,$4::jsonb,$5,$6)',[t.id,t.docx_name,t.docx_data,JSON.stringify(await labelsOf(t.docx_data)),'Replaced by '+name.slice(0,120),req.user.id]);
  await q('UPDATE templates SET docx_name=$2,docx_data=$3,updated_at=now() WHERE id=$1',[t.id,name.slice(0,200),req.file.buffer]);
  const version=body!==await bodyOf(t)?await newVersion(t,body,'Word form replaced with an edited file','manual',req.user.id):t.version;
  let added=0;
  if(!tidOfTemplate(t)){ // your own Word file: new [LABELS] in the edited file get their questions
   try{const sc=await E.docxScan(req.file.buffer),wid=await wizardOfTemplateId(t.id),row=wid&&await one('SELECT fields FROM wizards WHERE id=$1',[wid]);
    if(row){const known=await knownKeys(),have=new Set((row.fields||[]).map(f=>f.key)),nf=wizardFieldsFor(sc,known).fields.filter(f=>!have.has(f.key)),mapped=await mapWizardFields(req,nf,known);
     if(mapped.length){await q('UPDATE wizards SET fields=$2::jsonb,updated_at=now() WHERE id=$1',[wid,JSON.stringify([...(row.fields||[]),...mapped])]);added=mapped.length}}}catch{}}
  await audit(req,'template.docx',`${t.name}: Word form replaced (${name})`);
  const review=await trialSupervise(req,t.id,(req.body||{}).case_id);
  res.json({ok:1,version,body,questions_added:added,review})}));

 // ---------- your own Word file as a template: the [LABELS] you highlighted yellow are filled from the Company, the rest become wizard questions
 const guessType=l=>/\b(DATE|DAY)\b/.test(l)?'date':/\bTIME\b/.test(l)?'time':/\b(AMOUNT|FEE|PRICE|COST|SALARY|RENT|PAYMENT|TOTAL|BALANCE|CAPITAL)\b/.test(l)?'money':/\b(NUMBER OF|QUANTITY|QTY|COUNT)\b/.test(l)?'number':/\b(SCOPE|DESCRIPTION|PURPOSE|DETAILS|REASON|NOTES?|TERMS|ADDRESS)\b/.test(l)?'longtext':'text';
 const sentence=l=>{const t=String(l||'').replace(/,\s*IF ANY$/i,'').toLowerCase();return t.charAt(0).toUpperCase()+t.slice(1)};
 // The details the app can place for any case. A key that merely appears in SOME client's profile is not enough:
 // a label for a detail THIS company does not hold must become a wizard question, not be promised as "from the Company".
 const ALWAYS_KEYS=['client_name','client_phone','client_email','client_track_number','case_code','case_type','case_track_number','track_number','due_date','assignee_name','today','today_iso','year',
  'company_name','company_type','principal_activities','business_activity','registered_office','postal_address','currency','share_class','share_capital','number_of_shares','share_value',
  'tin','incorporation_no','date_of_incorporation','financial_year_end','objects'];
 const knownKeys=async caseRef=>{const k=new Set([...ALWAYS_KEYS,...COMMON_KEYS].map(x=>x.toUpperCase()));
  const P=n=>({full_name:'Person '+n,roles:['director','secretary','shareholder'],nationality:'Tanzanian',address:'x',dob:'1990-01-01',shares:'1',occupation:'x',previous_names:'x',other_directorships:'x',email:'x',phone:'x'}),ctx=E.buildContext({client:{name:'x',phone:'x',email:'x'},profile:{},people:[P(1),P(2),P(3)]});
  for(const x of Object.keys(ctx.values))k.add(x.toUpperCase());for(const x of Object.keys(E.packageValues(ctx)))k.add(x);
  // when a case is named, what that company/case really holds counts as well
  if(caseRef){try{const ref=String(caseRef).trim(),cr=/^\d+$/.test(ref)?{id:+ref}:await one('SELECT id FROM cases WHERE lower(code)=lower($1)',[ref]);
   if(cr){const x=await contextFor(cr.id);for(const y of Object.keys(x.ctx.values))k.add(y.toUpperCase());for(const y of Object.keys(E.packageValues(x.ctx)))k.add(y)}}catch{}}
  return k};
 // a new yellow [LABEL] often means a detail the Company already holds under another name ([CLIENT] = client_name).
 // These aliases cover the common wording; the token rules below catch the rest ("COMPANY ADDRESS", "CASE NO", "PHONE NUMBER"...).
 const LABEL_ALIASES={CLIENT:'client_name',CLIENT_NAME:'client_name',CUSTOMER:'client_name',CUSTOMER_NAME:'client_name',NAME_OF_CLIENT:'client_name',
  COMPANY:'company_name',COMPANY_NAME:'company_name',NAME_OF_COMPANY:'company_name',COMPANY_NAMES:'proposed_names',
  REGISTERED_OFFICE:'registered_office',OFFICE:'registered_office',PHYSICAL_ADDRESS:'registered_office',BUSINESS_ADDRESS:'registered_office',
  COMPANY_ADDRESS:'registered_office',COMPANY_PHYSICAL_ADDRESS:'registered_office',REGISTERED_ADDRESS:'registered_office',
  POSTAL_ADDRESS:'postal_address',P_O_BOX:'postal_address',PO_BOX:'postal_address',POST_OFFICE_BOX:'postal_address',
  TIN:'tin',TIN_NO:'tin',TIN_NUMBER:'tin',COMPANY_TIN:'tin',TAX_IDENTIFICATION_NUMBER:'tin',TAXPAYER_IDENTIFICATION_NUMBER:'tin',
  BUSINESS_ACTIVITY:'business_activity',MAIN_ACTIVITY:'business_activity',ACTIVITY:'business_activity',NATURE_OF_BUSINESS:'business_activity',
  COMPANY_ACTIVITIES:'business_activity',WHAT_THE_COMPANY_DOES:'business_activity',WHAT_THE_COMPANY_SELLS:'business_activity',
  SHARE_CAPITAL:'share_capital',CAPITAL:'share_capital',AUTHORISED_CAPITAL:'share_capital',AUTHORIZED_CAPITAL:'share_capital',ISSUED_CAPITAL:'share_capital',
  NUMBER_OF_SHARES:'number_of_shares',SHARES_ISSUED:'number_of_shares',TOTAL_SHARES:'number_of_shares',
  SHARE_VALUE:'share_value',NOMINAL_VALUE:'share_value',NOMINAL_VALUE_PER_SHARE:'share_value',
  DATE_OF_INCORPORATION:'date_of_incorporation',INCORPORATION_DATE:'date_of_incorporation',
  INCORPORATION_NO:'incorporation_no',CERTIFICATE_NO:'incorporation_no',REGISTRATION_NO:'incorporation_no',COMPANY_NUMBER:'incorporation_no',
  COMPANY_REGISTRATION_NO:'incorporation_no',COMPANY_REG_NO:'incorporation_no',REGISTRATION_NUMBER:'incorporation_no',CERTIFICATE_OF_INCORPORATION:'incorporation_no',
  FINANCIAL_YEAR_END:'financial_year_end',YEAR_END:'financial_year_end',ACCOUNTING_DATE:'financial_year_end',
  OBJECTS:'objects',OBJECTS_OF_COMPANY:'objects',
  TODAY:'today',DATE:'today',DATE_OF_DOCUMENT:'today',DOCUMENT_DATE:'today',
  CASE_CODE:'case_code',CASE_NUMBER:'case_code',CASE_NO:'case_code',CASE_REFERENCE:'case_code',CASE_REF:'case_code',FILE_REFERENCE:'case_code',FILE_REF:'case_code',
  TRACK_NUMBER:'track_number',TRACKING_NUMBER:'track_number',BRELA_TRACK_NUMBER:'track_number',
  CLIENT_PHONE:'client_phone',PHONE:'client_phone',TELEPHONE:'client_phone',MOBILE:'client_phone',PHONE_NO:'client_phone',PHONE_NUMBER:'client_phone',
  COMPANY_PHONE:'client_phone',COMPANY_TELEPHONE:'client_phone',COMPANY_TEL:'client_phone',COMPANY_MOBILE:'client_phone',CONTACT_PHONE:'client_phone',
  CLIENT_EMAIL:'client_email',EMAIL:'client_email',EMAIL_ADDRESS:'client_email',COMPANY_EMAIL:'client_email',COMPANY_EMAIL_ADDRESS:'client_email',
  COMPANY_TYPE:'company_type',COMPANY_TYPE_DESCRIPTION:'company_type',
  PRINCIPAL_ACTIVITIES:'principal_activities',CURRENCY:'currency',SHARE_CLASS:'share_class',
  DIRECTOR_NAME:'director_1_name',FIRST_DIRECTOR:'director_1_name',DIRECTOR_1:'director_1_name',
  SECRETARY_NAME:'secretary_name',COMPANY_SECRETARY:'secretary_name',COMPANY_SECRETARY_NAME:'secretary_name',
  CHAIRMAN_NAME:'chairman_name',SIGNING_DIRECTOR_NAME:'signing_director_name',SIGNATORY_NAME:'signing_director_name',SIGNATORY:'signing_director_name'};
 const labelWords=l=>String(l||'').toUpperCase().replace(/['’]S\b/g,'').replace(/[^A-Z0-9]+/g,'_').replace(/^_+|_+$/g,'').replace(/_OPT$/,'');
 const aliasKey=(label,known,vals)=>{
  const u=labelWords(label),direct=LABEL_ALIASES[u]||LABEL_ALIASES[u.replace(/^THE_/,'')];
  const ok=t=>!!t&&known.has(String(t).toUpperCase());
  // a value on file beats a key that is merely known: a label for the company's phone should use the company's phone
  // when the client's own phone is empty (and the other way round)
  const val=t=>vals?String(vals[String(t).toLowerCase()]??'').trim():'';
  const pick=(...c)=>{const withValue=c.find(x=>ok(x)&&val(x));return withValue||c.find(x=>ok(x))||null};
  if(direct&&ok(direct)){
   if(!vals||val(direct))return direct;
   if(direct==='client_phone'&&val('company_phone'))return 'company_phone';
   if(direct==='client_email'&&val('company_email'))return 'company_email';
   return direct;
  }
  const has=w=>new RegExp('(^|_)'+w+'(_|$)').test(u);
  if(has('TIN')||has('VAT')){const t=pick('tin','company_tin');if(t)return t}
  if(has('PHONE')||has('TEL')||has('TELEPHONE')||has('MOBILE')){const t=pick('client_phone','company_phone');if(t)return t}
  if(has('EMAIL')){const t=pick('client_email','company_email');if(t)return t}
  if(has('TRACK')||has('TRACKING'))if(ok('track_number'))return 'track_number';
  if(has('CASE')&&(has('NO')||has('NUMBER')||has('CODE')||has('REF')||has('REFERENCE')||has('FILE')))if(ok('case_code'))return 'case_code';
  if(has('POSTAL')||has('BOX')||has('P_O'))if(ok('postal_address'))return 'postal_address';
  if(has('INCORPORATION')&&has('DATE')||has('DATE')&&has('REGISTRATION'))if(ok('date_of_incorporation'))return 'date_of_incorporation';
  if(has('INCORPORATION')||has('CERTIFICATE')||has('REGISTRATION')&&has('NUMBER'))if(ok('incorporation_no'))return 'incorporation_no';
  if(has('YEAR')&&has('END')||has('ACCOUNTING')||has('FINANCIAL')&&has('YEAR'))if(ok('financial_year_end'))return 'financial_year_end';
  if(has('SIGNING')&&has('DIRECTOR')||has('SIGNATORY'))if(ok('signing_director_name'))return 'signing_director_name';
  if(has('DIRECTOR')&&has('NAME'))if(ok('director_1_name'))return 'director_1_name';
  if(has('SECRETARY')&&has('NAME'))if(ok('secretary_name'))return 'secretary_name';
  if(has('CHAIRMAN')&&has('NAME'))if(ok('chairman_name'))return 'chairman_name';
  if(has('ADDRESS')||has('OFFICE')||has('LOCATION')||has('PHYSICAL'))if(ok('registered_office'))return 'registered_office';
  if(has('ACTIVITY')||has('ACTIVITIES')||has('NATURE')&&has('BUSINESS')||has('SELLS')||has('DOES'))if(ok('business_activity'))return 'business_activity';
  if(has('CAPITAL'))if(ok('share_capital'))return 'share_capital';
  if(has('SHARE')&&(has('VALUE')||has('NOMINAL')))if(ok('share_value'))return 'share_value';
  if(has('NUMBER')&&has('SHARE')||has('TOTAL')&&has('SHARE')||has('SHARES')&&has('ISSUED'))if(ok('number_of_shares'))return 'number_of_shares';
  if(has('OBJECT'))if(ok('objects'))return 'objects';
  if(has('CLIENT')&&has('NAME')||has('CUSTOMER')&&has('NAME'))if(ok('client_name'))return 'client_name';
  if(has('CLIENT')||has('CUSTOMER'))if(ok('client_name'))return 'client_name';
  if(has('COMPANY')&&has('NAME'))if(ok('company_name'))return 'company_name';
  if(has('COMPANY'))if(ok('company_name'))return 'company_name';
  return null};
 const wizardFieldsFor=(sc,known)=>{
  const fields=[],out=[];
  for(const l of sc.labels){const lk=l.key.toLowerCase(),isKnown=known.has(l.key)||known.has(l.key.replace(/_OPT$/,''));
   if(isKnown||lk.length>58||!/^[a-z][a-z0-9_]*$/.test(lk)){out.push({label:l.label,key:l.key,status:'company'});continue}
   const type=guessType(l.label.toUpperCase()),f={key:lk,label:sentence(l.label)+(l.optional?' (optional)':''),type,group:'Details',maps_to:lk};
   if(!l.optional)f.req=true;if(type==='date')f.fmt='date';if(type==='money')f.fmt='money';fields.push(f);out.push({label:l.label,key:l.key,status:l.optional?'optional':'asked'})}
  for(const c of sc.clauses){const k='clause_'+c.key.toLowerCase();fields.push({key:k,label:`Include: “${c.text.slice(0,110)}”`,type:'choice',group:'Optional wording',maps_to:k,opts:[['yes','Include it'],['no','Leave it out']]})}
  return{fields,out}};
 app.post('/api/templates/from-word',need('templates.edit'),up,wrap(async(req,res)=>{
  if(!req.file)fail(400,'Choose a Word (.docx) file');const fname=Buffer.from(req.file.originalname,'latin1').toString('utf8');if(!/\.docx$/i.test(fname))fail(400,'Use a .docx file');
  const b=req.body||{},name=(clean(b.name)||fname.replace(/\.docx$/i,'')).slice(0,120);
  if(await one('SELECT 1 FROM templates WHERE lower(name)=lower($1)',[name]))fail(409,'A template with this name already exists. Choose another name.');
  let sc,raw;try{sc=await E.docxScan(req.file.buffer);raw=(await require('mammoth').extractRawText({buffer:req.file.buffer})).value}catch{fail(400,'This Word file could not be read. Re-save it in Word and try again.')}
  if(!sc.labels.length)fail(400,'No yellow [LABELS] were found. In Word, type each detail that changes in capitals inside square brackets, for example [CLIENT NAME], select it and apply the yellow highlight. Then upload the file again.');
  const known=await knownKeys(b.case_id),l2k=Object.fromEntries(sc.labels.map(l=>[l.label,l.key])),body=E.docxTextToBody(raw,l2k);
  const match=clean(b.match)||name.toLowerCase().replace(/[^a-z0-9]+/g,' ').trim().split(' ').filter(w=>w.length>2).join(', '),kw=(/^[tf]0\d[ab]?\s/i.test(match)?'x ':'')+match.replace(/,/g,' ');
  const t=await one(`INSERT INTO templates(name,kind,description,ai_notes,keywords,docx_name,docx_data,docx_defaults,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,'{}'::jsonb,$8) RETURNING id`,[name,b.kind==='FORM'?'FORM':'DOCUMENT',clean(b.description).slice(0,400)||'Your own Word file: yellow [LABELS] are filled from the Company and the wizard',null,kw.slice(0,300),fname.slice(0,200),req.file.buffer,req.user.id]);
  await q('INSERT INTO template_versions(template_id,version,body,note,source,created_by) VALUES($1,1,$2,$3,$4,$5)',[t.id,body||name,'Made from an uploaded Word file','manual',req.user.id]);
  // the wizard that asks for what the Company does not hold; new labels are mapped to the details already on file
  const {fields,out}=wizardFieldsFor(sc,known),mapped=await mapWizardFields(req,fields,known);
  for(const o of out){const f=mapped.find(x=>String(x.key).toLowerCase()===String(o.key).toLowerCase());if(f&&f.maps_to&&String(f.maps_to).toLowerCase()!==String(o.key).toLowerCase())o.maps_to=f.maps_to}
  const w=await cleanWizard({title:name,description:`Fills "${name}" from the Company and your answers.`,icon:'bx-file',match,fields:mapped,docs:[{template_id:t.id,name}],active:true},null);
  let wid=w.title.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,40)||'wizard',n=1;await ensureWizards();while(await one('SELECT 1 FROM wizards WHERE id=$1',[wid]))wid=wid.replace(/-\d+$/,'')+'-'+(++n);
  const pos=(await one('SELECT coalesce(max(position),0)+1 AS n FROM wizards')).n;
  await q('INSERT INTO wizards(id,title,description,icon,match,fields,docs,rules,checks,position,active) VALUES($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8::jsonb,$9::jsonb,$10,$11)',[wid,w.title,w.description,w.icon,w.match,JSON.stringify(w.fields),JSON.stringify(w.docs),JSON.stringify(w.rules),JSON.stringify(w.checks),pos,true]);
  await audit(req,'template.fromword',`${name}: ${sc.labels.length} label(s), ${fields.length} question(s)`);
  const review=await trialSupervise(req,t.id,b.case_id);
  res.json({id:t.id,name,wizard:wid,fields:out,clauses:sc.clauses.map(c=>c.text),asked:fields.length,review})}));

 // ---------- AI helpers
 async function guard(req,kind){
  const st=await AI.status(req.user);if(!st.configured)fail(400,'The AI is not set up yet. A Manager can add an API key in Settings → AI assistant.');
  if(!st.can_use)fail(403,'Your role is not allowed to use the AI. A Manager can change this in Settings → AI assistant.');if(st.blocked)fail(429,st.blocked);return st}
 async function run(req,{kind,mode,caseId,templateId,system,user,maxTokens,plain}){
  let out;try{out=await AI.call({system,user,maxTokens,plain})}catch(e){await AI.record({userId:req.user.id,caseId,templateId,kind,mode,ok:false,error:e.message});throw e}
  const rec=await AI.record({userId:req.user.id,caseId,templateId,kind,mode,provider:out.provider,model:out.model,usage:out.usage,ms:out.ms,output:out.text});return{...out,run_id:rec.id}}
 const loadTemplate=async id=>{if(!id)return null;const t=await one('SELECT * FROM templates WHERE id=$1',[+id]);if(!t)fail(404,'Template not found');return{...t,body:await bodyOf(t)}};
 const tryGuard=async(req,kind)=>{try{await guard(req,kind);return true}catch{return false}};
 // Connect the questions a Word file asks to details the system already holds. The static aliases run first; the AI
 // then looks at every remaining label and chooses an existing company/case key when one clearly belongs there.
 const mapWizardFields=async(req,fields,known,vals)=>{
  const out=(fields||[]).map(f=>({...f}));
  const asked=out.filter(f=>!f.core&&f.type!=='choice'&&!f.article&&!/^clause_/.test(f.key));
  for(const f of asked){const a=aliasKey(f.label,known,vals);if(a&&a!==String(f.key).toLowerCase())f.maps_to=a}
  const rest=asked.filter(f=>!f.maps_to||String(f.maps_to).toLowerCase()===String(f.key).toLowerCase());
  if(!rest.length||!await tryGuard(req,'map'))return out;
  try{
   const user=[`Map each yellow [LABEL] of a Word template to a detail the system already keeps for the company or the case.`,
    `For each label choose exactly one key from the list below when that key clearly holds the value for this place; otherwise use null. Never invent a key.`,
    `Return ONLY JSON: {"map":{"<field_key>":"<existing_key>" or null}}`,
    `EXISTING KEYS:\n${[...known].sort().join(', ')}`,
    `LABELS:\n${rest.map(f=>`- ${f.key}: ${String(f.label||'').replace(/\s*\(optional\)$/i,'')}`).join('\n')}`].join('\n\n');
   const r=await run(req,{kind:'map',mode:'ai',user,maxTokens:1500});
   const j=AI.parseJSON(r.text),m=j.map||{};
   for(const f of rest){const v=String(m[f.key]||'').toLowerCase();if(v&&known.has(v.toUpperCase())&&v!==String(f.key).toLowerCase())f.maps_to=v}
  }catch{}
  return out};
 // Fill the [[gaps]] / yellow [LABELS] a document still has, from the whole case material (the same context as
 // "Ask about this case"). A value is used only when it is already on file or the AI can point to it in the material;
 // anything else stays a gap, so a document never contains invented facts.
 const fillGapsFromAI=async(req,{caseId,keys,docName,template,ctx})=>{
  const want=[...new Set((keys||[]).map(k=>String(k||'').trim()).filter(k=>/^[A-Za-z][A-Za-z0-9_]*$/.test(k)))];
  if(!want.length)return {};
  const x=ctx?{ctx}:await contextFor(caseId),lower={};
  for(const [k,v] of Object.entries((x.ctx&&x.ctx.values)||{})){const t=String(v??'').trim();if(t)lower[String(k).toLowerCase()]=t}
  const out={};
  for(const k of want){const v=lower[k.toLowerCase()];if(v)out[k]=v}
  const rest=want.filter(k=>out[k]===undefined);
  if(!rest.length||!await tryGuard(req,'fill-gaps'))return out;
  try{
   const s=await AI.getSettings();
   const mat=await caseMaterial(caseId,[docName,template&&template.name].filter(Boolean).join(' '),s.privacy,true);
   const user=[`FILL THESE PLACEHOLDERS from the case material below.`,
    `Return ONLY JSON: {"values":{"<placeholder_key>":"<value>"}}. Use the placeholder keys exactly as given.`,
    `Copy a value only when it is clearly stated in the case material (case details, checklist, history, comments, company details or documents). Never guess or invent. Leave a key out when the value is not there.`,
    `PLACEHOLDERS:\n${rest.map(k=>`- ${k}: ${E.labelFromKey(k)}`).join('\n')}`,
    `CASE MATERIAL:\n${mat.text}`].join('\n\n');
   const r=await run(req,{kind:'fill-gaps',mode:'ai',caseId,templateId:template&&template.id,user,maxTokens:Math.min(6000,Math.max(800,rest.length*120))});
   const j=AI.parseJSON(r.text),vals=j.values||{};
   const byLower=Object.fromEntries(rest.map(k=>[k.toLowerCase(),k]));
   for(const [k,v] of Object.entries(vals)){const key=byLower[String(k).toLowerCase()];if(key&&clean(v))out[key]=clean(v)}
  }catch{}
  return out};
 // ---- AI supervisor for Word templates. A document is filled by the app first. Only when yellow marks are left does the AI step in:
 // it places what it can from the company and the whole case, fills the document again, and then fixes the TEMPLATE so the next one
 // comes out clean without it: a label that means a detail the app already holds is remembered (templates.label_map), and a detail that
 // lives only in the case gets its own wizard question. When nothing is yellow the AI is not called at all. The review is kept on the
 // template (templates.ai_review) so a person can see what was fixed and what still needs a human.
 const reviewOf=(rev,extra)=>({at:new Date().toISOString(),...rev,...(extra||{})});
 const learnLabels=async(req,{t,own,fixedKeys,mapped,askAlso}) => {
  // returns {asked:[...]}: what was written back into the template and its wizard
  const out={asked:[]};if(!t||!t.id||!own)return out;
  const row=await one('SELECT label_map FROM templates WHERE id=$1',[t.id]),map={...((row&&row.label_map)||{})};let changed=false;
  for(const [k,src] of Object.entries(mapped||{}))if(map[k]!==src){map[k]=src;changed=true}
  if(changed)await q('UPDATE templates SET label_map=$2::jsonb WHERE id=$1',[t.id,JSON.stringify(map)]);
  const wid=await wizardOfTemplateId(t.id);
  // keys that live in numbered people/table slots are filled from the Company or the row wizard, not one question each
  const SLOT=/^(NEW_DIRECTOR|OTHER_MEMBER|DIRECTOR|MEMBER|ATTENDEE|ALLOTTEE|RESIGNING|SUBSCRIBER|SHAREHOLDER|BENEFICIAL_OWNER|BO|OWNER|PERSON)_?\d+_/,ROWS=/^(OWNER|PRODUCT|RAW|INVEST|TRANSFER)_?\d+_/;
  if(wid){const w=await one('SELECT fields FROM wizards WHERE id=$1',[wid]),have=new Set(((w&&w.fields)||[]).map(f=>String(f.key).toLowerCase())),add=[],seen=new Set();
   const addKey=(k,ask)=>{const lk=String(k||'').toLowerCase();if(!lk||!/^[a-z][a-z0-9_]*$/.test(lk)||lk.length>58||have.has(lk)||seen.has(lk)||/_OPT$/.test(lk)||SLOT.test(lk.toUpperCase())||ROWS.test(lk.toUpperCase()))return;
    seen.add(lk);add.push({key:lk,label:sentence(E.labelFromKey(lk)),type:guessType(E.labelFromKey(lk).toUpperCase()),group:'Details',maps_to:lk});if(ask)out.asked.push(k)};
   for(const k of (fixedKeys||[]))addKey(k,true);
   // what neither the company nor the case held last time also gets a question, so it can be answered next time instead of staying yellow for ever
   for(const k of (askAlso||[]))addKey(k,false);
   if(add.length)await q('UPDATE wizards SET fields=$2::jsonb,updated_at=now() WHERE id=$1',[wid,JSON.stringify([...(w.fields||[]),...add])])}
  return out};
 const superviseDocx=async(req,{caseId,t,own,values,ctx,docName,first,fillOpts,learn=true})=>{
  let cur=first,vals={...values};
  if(!cur.missing.length)return{r:cur,values:vals,review:null};// nothing is yellow: the AI stays out of it
  const rev={fixed:[],mapped:{},asked:[],remaining:[],used_ai:false};
  const lower={};
  // the values the fill already has (company profile, people as DIRECTOR_1_NAME, defaults) count too, not only the raw case context
  for(const [k,v] of Object.entries((ctx&&ctx.values)||{})){const x=String(v??'').trim();if(x)lower[String(k).toLowerCase()]=x}
  for(const [k,v] of Object.entries(values||{})){const x=String(v??'').trim();if(x)lower[String(k).toLowerCase()]=x}
  let keys=cur.missing.filter(k=>/^[A-Za-z][A-Za-z0-9_]*$/.test(k));
  // 1. a label that means a detail the app already holds under another name
  if(keys.length){try{const known=await knownKeys(caseId),mp=await mapWizardFields(req,keys.map(k=>({key:k.toLowerCase(),label:E.labelFromKey(k)})),known,lower);
   for(const f of mp){const src=String(f.maps_to||'').toLowerCase(),K=keys.find(k=>k.toLowerCase()===f.key);if(K&&src&&src!==f.key&&lower[src]!==undefined){vals[K]=lower[src];rev.mapped[K]=src}}}catch{}}
  // 2. what is left: look it up in the whole case (the same material as "Ask about this case")
  const left=keys.filter(k=>vals[k]===undefined);
  if(left.length){const extra=await fillGapsFromAI(req,{caseId,keys:left,docName,template:t,ctx});rev.used_ai=true;for(const [k,v] of Object.entries(extra)){vals[k]=v;rev.fixed.push(k)}}
  if(Object.keys(rev.mapped).length||rev.fixed.length){try{cur=await E.docxFill(t.docx_data,vals,fillOpts||{})}catch{}}
  // 3. the check: whatever is still yellow now is for a person
  rev.remaining=cur.missing.map(k=>E.labelFromKey(String(k).replace(/^\?/,'')));
  // 4. fix the template, so the next document does not need this. A label that is still yellow gets a question too,
  //    so a person can answer it next time instead of meeting the same yellow mark for ever.
  if(learn){const leftKeys=cur.missing.filter(k=>!/^\?/.test(String(k)));const l=await learnLabels(req,{t,own,fixedKeys:rev.fixed,mapped:rev.mapped,askAlso:leftKeys});rev.asked=l.asked}
  const review=reviewOf(rev,{case_id:caseId||null,clean:!cur.missing.length});
  if(t&&t.id)await q('UPDATE templates SET ai_review=$2::jsonb WHERE id=$1',[t.id,JSON.stringify(review)]);
  return{r:cur,values:vals,review}};
 // On upload or replacement of a Word template, a case may be named: the template is filled once with that case's data as a test, so the AI
 // can fix what is yellow and teach the template before anyone uses it. No file is saved. Questions the wizard already asks are left alone.
 const trialSupervise=async(req,tid,caseRef)=>{
  const ref=String(caseRef||'').trim();if(!ref)return null;
  const cr=/^\d+$/.test(ref)?{id:+ref}:await one('SELECT id FROM cases WHERE lower(code)=lower($1)',[ref]);if(!cr)return null;const caseId=cr.id;
  try{const t=await one('SELECT * FROM templates WHERE id=$1 AND docx_data IS NOT NULL',[tid]);if(!t)return null;
   const x=await contextFor(+caseId,{articles:true}),own=!tidOfTemplate(t),values=E.withLearned({...(t.docx_defaults||{}),...E.packageValues(x.ctx)},t.label_map);
   const wid=await wizardOfTemplateId(t.id),w=wid&&await one('SELECT fields FROM wizards WHERE id=$1',[wid]),asked=new Set(((w&&w.fields)||[]).map(f=>String(f.key).toLowerCase()));
   const r=await E.docxFill(t.docx_data,values,{custom:own}),first={...r,missing:r.missing.filter(k=>!asked.has(String(k).toLowerCase()))};
   const sv=await superviseDocx(req,{caseId:+caseId,t,own,values,ctx:x.ctx,docName:t.name,first,fillOpts:{custom:own}});
   return sv.review||reviewOf({fixed:[],mapped:{},asked:[],remaining:[],used_ai:false},{case_id:+caseId,clean:true})}
  catch{return null}};
 const templatize=async(req,{kind,caseId,templateId,user,text})=>{try{const out=await run(req,{kind,mode:'ai',caseId,templateId,user,maxTokens:Math.min(16000,Math.max(2000,Math.ceil(text.length/2)))});return out.text.length>=text.length*0.6&&/\{\{[a-z#]/.test(out.text)?out.text:null}catch{return null}};


 // the AI drafts the wording sections of the industrial business plan; the totals and tables are never written by the AI
 app.post('/api/cases/:id/scenarios/industry/draft',wrap(async(req,res)=>{
  const id=+req.params.id,c=await caseInfo(id);if(!c)fail(404,'Case not found');await guard(req,'industry');
  const b=req.body||{},a=b.answers||{},x=await contextFor(id,{articles:false}),v=(x.ctx&&x.ctx.values)||{};
  const WANT=['location_advantage','required_raw','source_materials','waste_types','waste_management','marketing_intro','marketing_bullets','benefits'],
   only=Array.isArray(b.only)&&b.only.length?b.only.filter(k=>WANT.includes(k)):WANT,T=k=>clean(a[k]).slice(0,600);
  const facts={company:v.company_name||'',main_activity:T('main_activity')||v.business_activity||'',supporting_activities:T('supporting_activities'),products:T('products_description'),product_table:String(a.products||'').slice(0,800),factory_location:T('factory_location'),raw_materials:String(a.raw||'').slice(0,1500),
   local_staff:`${clean(a.local_male)||0} male, ${clean(a.local_female)||0} female, working in: ${T('local_roles')}`,foreign_staff:`${clean(a.foreign_male)||0} male, ${clean(a.foreign_female)||0} female`,permanent:clean(a.permanent),temporary:clean(a.temporary)};
  const s=await AI.getSettings(),user=`FACTS (use only these):\n${JSON.stringify(facts,null,1)}\n\nWrite these sections: ${only.join(', ')}.`;
  const out=await run(req,{kind:'industry',mode:'ai',caseId:id,system:s.industry_prompt,user,maxTokens:3500});
  const j=AI.parseJSON(out.text),drafts={};
  for(const k of only){const val=j[k];if(val==null)continue;
   if(k==='marketing_bullets')drafts[k]=(Array.isArray(val)?val:String(val).split('\n')).map(x=>String(x).replace(/^[-•*\s]+/,'').trim()).filter(Boolean).slice(0,6).join('\n');
   else if(k==='benefits')drafts[k]=(Array.isArray(val)?val:[]).slice(0,6).map(o=>`${String(o.title||'').replace(/[|\n]/g,' ').trim()}|${String(o.text||'').replace(/[|\n]/g,' ').trim()}`).filter(l=>l.length>1).join('\n');
   else drafts[k]=String(val).replace(/\r/g,'').trim().slice(0,4000)}
  res.json({drafts,model:out.model})}));
 app.get('/api/cases/:id/ai/suggest',wrap(async(req,res)=>{
  const c=await caseInfo(+req.params.id);if(!c)fail(404,'Case not found');const name=String(req.query.name||'');
  const all=await withWizard(await q(`${TLIST}`));res.json(all.map(t=>({...t,score:E.suggestScore(t,name,c.case_type_id)})).sort((a,b)=>b.score-a.score||a.name.localeCompare(b.name)))}));

 // generate: approved template -> instant fill (no AI); otherwise the AI prepares it, following the template as the format guide
 app.post('/api/cases/:id/ai/generate',wrap(async(req,res)=>{
  const id=+req.params.id,b=req.body||{},x=await contextFor(id),t=await loadTemplate(b.template_id),docName=clean(b.doc_name)||(t&&t.name)||'Document';
  let mode=['auto','ai','fill'].includes(b.mode)?b.mode:'auto';if(mode==='fill'&&!t)fail(400,'Choose a template to fill');
  if(mode==='auto')mode=t&&t.status==='APPROVED'?'fill':'ai';
  if(mode==='fill'){const r=E.render(t.body,x.ctx);const rec=await AI.record({userId:req.user.id,caseId:id,templateId:t.id,kind:'fill',mode:'fill',output:r.text});
   return res.json({text:r.text,missing:r.missing,mode:'fill',run_id:rec.id,template:{id:t.id,name:t.name,status:t.status,version:t.version},doc_name:docName,ai_used:false})}
  await guard(req,'generate');const s=await AI.getSettings(),w=E.withhold(x.ctx,s.privacy);
  const vals=Object.fromEntries(Object.entries(w.values).filter(([k,v])=>String(v).trim()&&!/^person_\d+_/.test(k)));
  // the same whole-case context as "Ask about this case": what BRELA asked, the checklist, the documents, the company history
  const mat=await caseMaterial(id,[docName,t&&t.name,clean(b.instructions)].filter(Boolean).join(' '),s.privacy,true);
  const user=[`DOCUMENT TO PREPARE: ${docName}`,`CASE: ${x.c.code}, ${x.c.type}, client: ${x.client.name}`,`LANGUAGE: ${s.language}`,
   t&&t.ai_notes?`RULES FOR THIS DOCUMENT TYPE:\n${t.ai_notes}`:'',clean(b.instructions)?`EXTRA INSTRUCTIONS FROM THE USER:\n${clean(b.instructions)}`:'',
   t?`TEMPLATE (follow its structure and wording exactly; {{...}} marks the variable parts, {{#list}}...{{/list}} repeats for each person):\n<<<TEMPLATE\n${t.body}\nTEMPLATE>>>`:'No template exists yet: use the standard layout for this kind of document.',
   `FACTS (JSON, use only these):\n${JSON.stringify({values:vals,people:w.lists.people})}`,
   `CASE MATERIAL (the whole case: details, checklist, history, comments, company details and documents). Use it to fill the document and to follow what BRELA asked. Do not copy the [C1]/[D1] ids, the section labels or the words "CASE MATERIAL" into the document. Never invent what is not here.\n${mat.text}`,
   mat.unreadable.length?`Documents whose text could not be read (do not guess their content): ${mat.unreadable.map(u=>u.name).join(', ')}`:'',
   w.withheld.length?`These values are withheld for privacy; write each one exactly as its {{token}} where it belongs: ${w.withheld.join(', ')}`:''].filter(Boolean).join('\n\n');
  const out=await run(req,{kind:'generate',mode:'ai',caseId:id,templateId:t&&t.id,user});
  const r=E.render(out.text,x.ctx);let text=r.text;
  // The AI sometimes leaves a [[gap]] even though the detail is on file, or writes a gap under another name.
  // Fill what the case already holds, then ask the AI once more to find the rest in the whole case material.
  const gaps0=E.gaps(text),filled={};
  if(gaps0.length){const vals=await fillGapsFromAI(req,{caseId:id,keys:gaps0,docName,template:t,ctx:x.ctx});
   if(Object.keys(vals).length){text=E.applyGaps(text,vals);Object.assign(filled,vals)}}
  const missing=E.gaps(text);
  res.json({text,missing,filled:Object.keys(filled),mode:'ai',run_id:out.run_id,template:t?{id:t.id,name:t.name,status:t.status,version:t.version}:null,doc_name:docName,ai_used:true,model:out.model,withheld:w.withheld.length})}));

 app.post('/api/cases/:id/ai/apply-gaps',wrap(async(req,res)=>{
  const id=+req.params.id,b=req.body||{},vals=b.values||{};let text=String(b.text||'');
  text=E.applyGaps(text,vals);
  if(b.remember){const set={};for(const [k,v] of Object.entries(vals))if(KEY.test(k)&&clean(v))set[k]=v;if(Object.keys(set).length)await patchJson('cases',id,{set})}
  res.json({text,missing:E.gaps(text)})}));

 app.post('/api/cases/:id/ai/save',wrap(async(req,res)=>{
  const id=+req.params.id,b=req.body||{},c=await caseInfo(id);if(!c)fail(404,'Case not found');const text=String(b.text||'');if(text.trim().length<10)fail(400,'The document is empty');if(text.length>300000)fail(400,'The document is too long');
  let item=null;if(b.item_id){item=await one('SELECT id,name FROM case_docs WHERE id=$1 AND case_id=$2',[+b.item_id,id]);if(!item)fail(400,'That checklist item is not on this case')}
  const t=b.template_id?await one('SELECT id,name FROM templates WHERE id=$1',[+b.template_id]):null;
  let name=clean(b.filename)||`${(item&&item.name)||(t&&t.name)||'Document'}`;name=name.replace(/[\\/:*?"<>|]+/g,' ').replace(/\.docx$/i,'').trim().slice(0,120)||'Document';
  const buf=await E.textToDocx(text,{title:name}),gp=E.gaps(text);
  const f=await one(`INSERT INTO files(client_id,case_id,case_doc_id,filename,mime,size,data,uploaded_by,source,missing) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'ai',$9) RETURNING id,filename`,[c.client_id,id,item?item.id:null,`${name}.docx`,'application/vnd.openxmlformats-officedocument.wordprocessingml.document',buf.length,buf,req.user.id,gp.length]);
  if(item)await q('UPDATE case_docs SET done=FALSE WHERE id=$1',[item.id]);
  await log(id,req.user.id,`prepared "${name}" with ${b.mode==='fill'?'a template':'AI'}${t?` (template: ${t.name})`:''}${gp.length?`, ${gp.length} gap(s) still to fill`:''}`);
  if(t){await q('UPDATE templates SET uses=uses+1,clean_runs=CASE WHEN $2 THEN clean_runs+1 ELSE 0 END WHERE id=$1',[t.id,!b.manual_edits&&!gp.length])}
  const tpl=t?await one('SELECT uses,clean_runs,status FROM templates WHERE id=$1',[t.id]):null;
  res.json({file:f,gaps:gp.length,ticked:false,needs_check:!!item,template:tpl})}));

 // teach: turn the corrected final document into an improved template (proposal only, nothing is saved here)
 app.post('/api/cases/:id/ai/learn',need('templates.edit'),wrap(async(req,res)=>{
  const id=+req.params.id,b=req.body||{},x=await contextFor(id),text=String(b.text||'');if(text.trim().length<20)fail(400,'There is no document text to learn from');
  const t=await loadTemplate(b.template_id),det=E.reverse(text,x.ctx.values);let body=det.body,aiUsed=false,replaced=det.replaced;
  if(b.use_ai!==false&&await tryGuard(req,'learn')){
   const keys=[...new Set([...Object.keys(x.ctx.values).filter(k=>!/^person_\d+_/.test(k)),...COMMON_KEYS])];
   const user=[`Turn this finished, accepted document into a reusable template.`,`Replace every detail that belongs to this particular client or case (names, addresses, numbers, dates, amounts, ID numbers) with a {{field_key}} placeholder. Prefer these existing keys when they fit: ${keys.join(', ')}. For repeated blocks about people use {{#directors}}...{{/directors}} (also shareholders, secretaries, beneficial_owners, people) with {{index}}, {{name}}, {{nationality}}, {{id_number}}, {{address}}, {{shares}} inside.`,
    `Keep all fixed wording, order, headings, numbering and formatting exactly as they are. Do not summarise, shorten, add or remove content. Output only the template.`,
    t?`The current template is below; keep its field names where they still apply.\n<<<CURRENT\n${t.body}\nCURRENT>>>`:'',`DOCUMENT:\n<<<\n${text}\n>>>`].filter(Boolean).join('\n\n');
   const out=await templatize(req,{kind:'learn',caseId:id,templateId:t&&t.id,user,text});if(out){body=out;aiUsed=true;replaced=E.fields(body).keys}}
  res.json({body,replaced,ai_used:aiUsed})}));

 // smart fill: read a pasted client message and suggest the company data (nothing is saved until the user applies it)
 app.post('/api/cases/:id/ai/extract',wrap(async(req,res)=>{
  const id=+req.params.id,text=String(req.body.text||'').trim();if(text.length<10)fail(400,'Paste the client\'s message or details first');if(text.length>20000)fail(400,'That text is too long (max 20,000 characters)');
  const x=await contextFor(id);await guard(req,'extract');
  const keys=[...new Set([...COMMON_KEYS,...Object.keys(x.client.profile),...Object.keys(x.cd)])];
  const user=`Read the client's message below and pull out company details.\nReturn ONLY a JSON object: {"values":{"field_key":"value"},"people":[{"full_name":"","roles":["director"|"shareholder"|"secretary"|"beneficial_owner"|"other"],"nationality":"","id_type":"","id_number":"","dob":"","address":"","phone":"","email":"","shares":""}],"notes":""}\nUse these field keys when they fit: ${keys.join(', ')}; you may add new keys (lowercase letters, digits, underscores). Include only what is stated; never guess; leave unknown parts out. Put doubts in "notes".\n\nMESSAGE:\n<<<\n${text}\n>>>`;
  const out=await run(req,{kind:'extract',mode:'ai',caseId:id,user,maxTokens:2000});const j=AI.parseJSON(out.text);
  const values={};for(const [k,v] of Object.entries(j.values||{}))if(KEY.test(k)&&clean(v))values[k]=clean(v);
  const people=(Array.isArray(j.people)?j.people:[]).slice(0,20).filter(p=>p&&clean(p.full_name)).map(p=>({roles:(Array.isArray(p.roles)?p.roles:[]).filter(r=>ROLES.includes(r)),...Object.fromEntries(PERSON.map(k=>[k,clean(p[k])]))}));
  res.json({values,people,notes:clean(j.notes)})}));

 // create a template from an accepted document (file or pasted text)
 app.post('/api/templates/from-document',need('templates.edit'),up,wrap(async(req,res)=>{
  const b=req.body||{},name=clean(b.name);if(!name)fail(400,'Give the template a name');
  const text=req.file?await E.extractText(req.file.buffer,Buffer.from(req.file.originalname,'latin1').toString('utf8'),req.file.mimetype):String(b.text||'').trim();
  if(text.length<20)fail(400,'Upload a document or paste its text');
  let body=text,aiUsed=false;
  if(b.use_ai!=='false'&&await tryGuard(req,'template')){
   const user=[`Convert this accepted document into a reusable template.`,`Replace the details that change from client to client (names, addresses, numbers, dates, amounts, ID numbers) with {{field_key}} placeholders (lowercase letters, digits, underscores). Prefer these keys when they fit: ${COMMON_KEYS.join(', ')}, client_name, client_phone, client_email, case_code, today. For repeated person blocks use {{#directors}}...{{/directors}} (also shareholders, secretaries, beneficial_owners, people) with {{index}}, {{name}}, {{nationality}}, {{id_number}}, {{address}}, {{shares}} inside.`,
    `Keep all fixed wording, order, headings, numbering and formatting exactly as they are. Do not summarise, shorten, add or remove content. Output only the template.`,`DOCUMENT:\n<<<\n${text}\n>>>`].join('\n\n');
   const out=await templatize(req,{kind:'template',user,text});if(out){body=out;aiUsed=true}}
  // make it usable straight away: its name is also the wording that suggests it for a checklist item
  const keywords=(clean(b.keywords)||name.toLowerCase().replace(/[^a-z0-9]+/g,' ').trim()).slice(0,300);
  const t=await one(`INSERT INTO templates(name,kind,description,ai_notes,case_type_id,keywords,created_by) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id`,[name,kindOf(b.kind),clean(b.description)||(aiUsed?'Made from an accepted document with AI':'Made from an uploaded document'),clean(b.ai_notes)||null,+b.case_type_id||null,keywords||null,req.user.id]);
  await q('INSERT INTO template_versions(template_id,version,body,note,source,created_by) VALUES($1,1,$2,$3,$4,$5)',[t.id,body,aiUsed?'Created from an accepted document with AI':'Created from an uploaded document',aiUsed?'ai':'manual',req.user.id]);
  res.json({id:t.id,ai_used:aiUsed,fields:E.fields(body)})}));

 // import the official Word template package (Templates_Package): a text template + the exact .docx for each entry
 const PKG=path.join(__dirname,'Templates_Package','Templates_Package');
 app.post('/api/templates/import-package',need('templates.edit'),wrap(async(req,res)=>{
  const mf=path.join(PKG,'templates','manifest.json');let man;
  try{man=JSON.parse(fs.readFileSync(mf,'utf8'))}catch{fail(400,'Templates_Package is not part of this deployment (templates/manifest.json is missing)')}
  const created=[],skipped=[];
  for(const m of man.templates||[]){
   const exists=await one('SELECT id FROM templates WHERE name=$1',[m.title]);if(exists){skipped.push(m.title);continue}
   const buf=fs.readFileSync(path.join(PKG,'templates',m.file));
   const raw=(await require('mammoth').extractRawText({buffer:buf})).value;
   const l2k={};for(const k of Object.keys(man.defaults||{}))l2k[E.labelFromKey(k)]=k;
   for(const p of m.placeholders||[]){l2k[p.label]=p.key;l2k[E.labelFromKey(p.key)]=p.key}
   const body=E.docxTextToBody(raw,l2k);
   const defaults={...man.defaults};for(const p of m.placeholders||[])defaults[p.key]=p.default===undefined?null:p.default;
   const notes=[m.use_rules?`USE RULES: ${m.use_rules}`:'',
    (m.clauses_to_confirm||[]).length?`CLAUSES TO CONFIRM (yellow in the Word form): ${[...new Set(m.clauses_to_confirm)].join(' | ')}`:'',
    (m.placeholders||[]).length?`FIELDS: ${m.placeholders.map(p=>`${p.key}${p.optional?' (optional)':''}`).join(', ')}`:''].filter(Boolean).join('\n\n');
   const t=await one(`INSERT INTO templates(name,kind,description,ai_notes,keywords,docx_name,docx_data,docx_defaults,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9) RETURNING id`,
    [m.title,String(m.id).startsWith('F')?'FORM':'DOCUMENT',`${m.category} — official Word template`,notes||null,`${m.id.toLowerCase()} ${String(m.title).toLowerCase().replace(/[^a-z0-9]+/g,' ').trim()}`,m.file,buf,JSON.stringify(defaults),req.user.id]);
   await q('INSERT INTO template_versions(template_id,version,body,note,source,created_by) VALUES($1,1,$2,$3,$4,$5)',[t.id,body,'Imported from the official Word template package','manual',req.user.id]);
   created.push(m.title)}
  if(created.length)await audit(req,'template.import',`${created.length} template(s) from the Word template package`);
  res.json({created,skipped})}));

 // the official package templates and the wizard that makes each of them
 const WIZ_OF={T01:'directors',T02:'directors',F01:'directors',F02:'directors',F03:'shares',F04:'shares',T03:'shares',T04:'shares',T05:'shares',T06A:'shares',T06B:'shares',T07A:'shares',T07B:'shares',T08:'shares',F05:'annual',F07:'office',F09:'rename',T09:'transfer',T10:'office',T11:'rename',F10:'objects',T12:'objects',F08:'capital',T13:'capital',F11:'auditor',T14:'auditor',F13:'charge',T15:'charge',M01:'incorp',I01:'industry'};
 const wizardOfTemplateId=async id=>{const r=await one(`SELECT id FROM wizards WHERE active AND docs @> $1::jsonb ORDER BY position,created_at LIMIT 1`,[JSON.stringify([{template_id:+id}])]);return r?r.id:null};
 const needWizard=(msg,data)=>{const e=new Error(msg);e.status=409;e.data=data;throw e};
 const tidOfTemplate=t=>{const m=String((t&&t.keywords)||'').match(/^([tfmi]\d\d[ab]?) /i);return m?m[1].toUpperCase():null};
 const saveDocx=async(req,x,t,r,name,item)=>{
  const id=x.c.id,f=await one(`INSERT INTO files(client_id,case_id,case_doc_id,filename,mime,size,data,uploaded_by,source,missing) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'template',$9) RETURNING id,filename`,
   [x.c.client_id,id,item?item.id:null,`${name}.docx`,'application/vnd.openxmlformats-officedocument.wordprocessingml.document',r.buffer.length,r.buffer,req.user.id,r.missing.length]);
  // a PDF copy next to the Word file (best effort: the server may not have a converter)
  const pdfBuf=await E.docxToPdf(r.buffer);
  if(pdfBuf){const pf=await one(`INSERT INTO files(client_id,case_id,case_doc_id,filename,mime,size,data,uploaded_by,source,missing) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'template',$9) RETURNING id,filename`,
   [x.c.client_id,id,item?item.id:null,`${name}.pdf`,'application/pdf',pdfBuf.length,pdfBuf,req.user.id,r.missing.length]);f.pdf={id:pf.id,filename:pf.filename}}
  // a generated document is never 'done' by itself: a second person checks it first (POST /api/files/:id/check)
  if(item)await q('UPDATE case_docs SET done=FALSE WHERE id=$1',[item.id]);
  await AI.record({userId:req.user.id,caseId:id,templateId:t.id,kind:'fill',mode:'docx',output:`filled ${r.filled}, ${r.missing.length} missing`});
  await log(id,req.user.id,`filled official Word template "${t.name}"${item?` for "${item.name}"`:''} (${r.filled} detail${r.filled===1?'':'s'} placed${r.missing.length?`, ${r.missing.length} still missing`:''})`);
  await q('UPDATE templates SET uses=uses+1 WHERE id=$1',[t.id]);return f};
 // fill an original Word template (exact layout) from the case details
 app.post('/api/cases/:id/ai/generate-docx',wrap(async(req,res)=>{
  const id=+req.params.id,b=req.body||{},x=await contextFor(id,{articles:true});
  const t=await one('SELECT * FROM templates WHERE id=$1 AND docx_data IS NOT NULL',[+b.template_id]);if(!t)fail(404,'This template has no original Word file');
  const item=b.item_id?await one('SELECT id,name FROM case_docs WHERE id=$1 AND case_id=$2',[+b.item_id,id]):null;
  if(b.item_id&&!item)fail(400,'That checklist item is not on this case');
  // "Use the AI" skips the wizard and lets the AI fill the original file from the whole case material.
  const force=!!b.force_ai;
  // one way to make documents: an official form is made by its wizard from the saved answers, so the result is the same everywhere
  const pkg=tidOfTemplate(t),own=!pkg,tid=pkg||String(t.id);
  if(!force)for(const w of await wizRows(true)){const s=SC.compose(w),answers=await savedAnswers(id,s.id),cv=SC.companyView((await contextFor(id,{scn:s,answers})).ctx);
   if(!s.jobs(answers,cv).some(j=>pkg?j.tid===pkg:String(j.template_id)===tid))continue;
   const need_=s.fields.filter(f=>f.req&&!f.show&&!String(answers[f.key]||'').trim());
   if(need_.length)needWizard(`Answer the required questions of "${s.title}" first: ${need_.map(f=>f.label).join(', ')}.`,{wizard:s.id,wizard_title:s.title,reason:'answers',questions:need_.map(f=>f.label)});
   const r=await runScenario(req,id,s,answers,true,tid),made=r.jobs.filter(j=>j.file);
   if(made.length){await log(id,req.user.id,`prepared ${made.length} document${made.length===1?'':'s'} for "${s.title}"`);
    const j=made[0];return res.json({file:{...j.file,pdf:j.pdf||null},files:made.map(m=>({...m.file,pdf:m.pdf||null,title:m.title})),missing:j.missing||[],clauses:0,filled:j.filled,people:r.people,rest:j.missing||[],wizard:s.id})}}
  const wid=pkg?(WIZ_OF[pkg]||'directors'):await wizardOfTemplateId(t.id);
  if(!force&&wid){const w=await getWizard(wid,true);needWizard(`This ${pkg?'form':'template'} is made by the "${w?w.title:wid}" wizard. Open Prepare documents on the case, answer its questions, and press Prepare.`,{wizard:wid,wizard_title:w?w.title:wid,reason:'wizard'})}
  const values=E.withLearned({...(t.docx_defaults||{}),...E.packageValues(x.ctx)},t.label_map);
  let r;try{r=await E.docxFill(t.docx_data,values,{custom:own})}catch(e){fail(400,'Could not fill this Word template: '+e.message)}
  // anything still yellow: the AI supervisor looks it up in the whole case, fills it, then fixes the template so the next one is clean
  const sv=await superviseDocx(req,{caseId:id,t,own,values,ctx:x.ctx,docName:(item&&item.name)||t.name,first:r,fillOpts:{custom:own}});r=sv.r;
  const name=(item?item.name:t.name).replace(/[\\/:*?"<>|]+/g,' ').trim()||'Document';
  const f=await saveDocx(req,x,t,r,name,item);
  const needs=E.personNeeds(r.missing,x.ctx);
  res.json({file:f,missing:r.missing,clauses:r.clauses,filled:r.filled,people:needs.people,rest:needs.rest,review:sv.review})}));


 // ---------- document wizards: stored in the database so a Manager can change the questions, documents, formulas and checks (Settings -> Document wizards)
 let wzSeeded=false;
 const ensureWizards=async()=>{if(wzSeeded)return;let pos=0;
  for(const b of SC.BUILTIN){pos++;const core=b.fields.map(f=>({...f,core:true})),row=await one('SELECT fields FROM wizards WHERE id=$1',[b.id]);
   if(!row){await q('INSERT INTO wizards(id,title,description,icon,match,engine,fields,position) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8)',[b.id,b.title,b.desc,b.icon,b.match.source,b.id,JSON.stringify(core),pos]);continue}
   const have=new Set((row.fields||[]).map(f=>f.key)),isCore=new Set(core.map(f=>f.key)),next=[...(row.fields||[]).map(f=>isCore.has(f.key)?{...f,core:true}:f),...core.filter(f=>!have.has(f.key))];
   if(JSON.stringify(next)!==JSON.stringify(row.fields))await q('UPDATE wizards SET fields=$1::jsonb WHERE id=$2',[JSON.stringify(next),b.id])}
  wzSeeded=true};
 const wizRows=async activeOnly=>{await ensureWizards();return q(`SELECT * FROM wizards ${activeOnly?'WHERE active':''} ORDER BY position,created_at,id`)};
 const getWizard=async(id,activeOnly)=>{await ensureWizards();const r=await one(`SELECT * FROM wizards WHERE id=$1${activeOnly?' AND active':''}`,[id]);return r?SC.compose(r):null};
 const FTYPES=['text','longtext','number','money','date','time','bool','choice','person','people'],FROMS=['any','directors','shareholders','secretaries'];
 const cleanWizard=async(b,old)=>{
  const title=clean(b.title);if(!title)fail(400,'The wizard needs a name');
  const oldF=Object.fromEntries(((old&&old.fields)||[]).map(f=>[f.key,f])),fields=[],seen=new Set();
  for(const f of (Array.isArray(b.fields)?b.fields:[]).slice(0,60)){
   const key=clean(f.key);if(!KEY.test(key))fail(400,`"${clean(f.label)||key}": the field name must use lowercase letters, numbers and _ and start with a letter`);if(seen.has(key))fail(400,`Two questions use the name "${key}"`);seen.add(key);
   const o=oldF[key],label=clean(f.label).slice(0,160);if(!label)fail(400,'Every question needs a label');
   const maps=clean(f.maps_to).toLowerCase();if(maps&&!/^[a-z][a-z0-9_]{0,60}$/.test(maps))fail(400,`"${label}": the placeholder name is not valid`);
   const fmt=WD.FMT.some(x=>x[0]===f.fmt)?f.fmt:'';
   if(o&&o.core){fields.push({...o,label,help:clean(f.help).slice(0,300)||undefined,ph:clean(f.ph).slice(0,120)||undefined,group:clean(f.group).slice(0,60)||o.group,req:o.req===undefined?undefined:!!f.req,maps_to:maps||undefined,fmt:maps&&fmt?fmt:undefined});continue}
   const type=FTYPES.includes(f.type)?f.type:'text',nf={key,label,type,group:clean(f.group).slice(0,60)||'Questions'};
   if(f.req)nf.req=true;if(clean(f.help))nf.help=clean(f.help).slice(0,300);if(clean(f.ph))nf.ph=clean(f.ph).slice(0,120);
   if(type==='person'||type==='people'){nf.from=FROMS.includes(f.from)?f.from:'any';if(type==='people')nf.max=Math.min(10,Math.max(1,+f.max||2))}
   if(type==='choice'){nf.opts=(Array.isArray(f.opts)?f.opts:[]).slice(0,20).map(x=>[clean(x[0]).slice(0,60),clean(x[1]).slice(0,100)]).filter(x=>x[0]&&x[1]);if(!nf.opts.length)fail(400,`"${label}": add at least one choice`)}
   if(f.show&&typeof f.show==='object'){const sh={};if(Array.isArray(f.show.any))sh.any=f.show.any.map(clean).filter(Boolean);for(const [k,v] of Object.entries(f.show))if(k!=='any')sh[clean(k)]=clean(v).slice(0,60);if(sh.any&&!sh.any.length)delete sh.any;if(Object.keys(sh).length)nf.show=sh}
   if(maps){nf.maps_to=maps;if(fmt)nf.fmt=fmt}
   fields.push(nf)}
  for(const o of Object.values(oldF))if(o.core&&!seen.has(o.key))fields.push(o); // built-in questions cannot be removed
  for(const f of fields)if(f.show)for(const k of [...(f.show.any||[]),...Object.keys(f.show).filter(k=>k!=='any')])if(!fields.some(x=>x.key===k))fail(400,`"${f.label}" is shown only when "${k}" is answered, but there is no such question`);
  const docs=[];for(const d of (Array.isArray(b.docs)?b.docs:[]).slice(0,30)){
   const tid=+d.template_id;if(!tid)continue;const t=await one('SELECT id FROM templates WHERE id=$1 AND docx_data IS NOT NULL',[tid]);if(!t)fail(400,'One of the chosen templates no longer exists');
   const iff=clean(d.if),per=clean(d.per);if(iff&&!seen.has(iff))fail(400,`A document depends on "${iff}", which is not a question`);if(per&&!fields.some(f=>f.key===per&&(f.type==='person'||f.type==='people')))fail(400,'A "one document per person" setting must point at a person question');
   docs.push({template_id:tid,name:clean(d.name).slice(0,120)||'Document',if:iff||undefined,per:per||undefined})}
  const rules=[];for(const r of (Array.isArray(b.rules)?b.rules:[]).slice(0,40)){const key=clean(r.key).toLowerCase();if(!key&&!clean(r.expr))continue;if(!/^[a-z][a-z0-9_]{0,60}$/.test(key))fail(400,`Formula "${clean(r.key)}": the placeholder name is not valid`);const e=WD.check(r.expr);if(e)fail(400,`Formula for ${key.toUpperCase()}: ${e}`);rules.push({key,expr:clean(r.expr).slice(0,600),blank:!!r.blank})}
  const checks=[];for(const k of (Array.isArray(b.checks)?b.checks:[]).slice(0,20)){if(!clean(k.when)&&!clean(k.msg))continue;const e=WD.check(k.when);if(e)fail(400,`Check "${clean(k.msg).slice(0,40)}": ${e}`);if(!clean(k.msg))fail(400,'Every check needs a message');checks.push({when:clean(k.when).slice(0,600),msg:clean(k.msg).slice(0,300)})}
  return{title:title.slice(0,120),description:clean(b.description).slice(0,400),icon:/^bx[a-z]?-[a-z0-9-]{2,40}$/.test(clean(b.icon))?clean(b.icon):'bx-file',match:clean(b.match).slice(0,200),fields,docs,rules,checks,active:b.active!==false}};
 app.get('/api/wizards',need('wizards.manage'),wrap(async(req,res)=>{
  const rows=await wizRows(false),ts=await q('SELECT id,name,docx_defaults FROM templates WHERE docx_data IS NOT NULL ORDER BY name');
  res.json({items:rows,templates:ts.map(t=>({id:t.id,name:t.name,keys:Object.keys(t.docx_defaults||{}).map(k=>k.toLowerCase())})),functions:WD.docs(),formats:WD.FMT,types:FTYPES})}));
 app.post('/api/wizards',need('wizards.manage'),wrap(async(req,res)=>{
  await ensureWizards();const w=await cleanWizard(req.body||{},null);let id=w.title.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,40)||'wizard',n=1;while(await one('SELECT 1 FROM wizards WHERE id=$1',[id]))id=id.replace(/-\d+$/,'')+'-'+(++n);
  const pos=(await one('SELECT coalesce(max(position),0)+1 AS n FROM wizards')).n;
  await q('INSERT INTO wizards(id,title,description,icon,match,fields,docs,rules,checks,position,active) VALUES($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8::jsonb,$9::jsonb,$10,$11)',[id,w.title,w.description,w.icon,w.match,JSON.stringify(w.fields),JSON.stringify(w.docs),JSON.stringify(w.rules),JSON.stringify(w.checks),pos,w.active]);
  await audit(req,'wizard.create',`Document wizard "${w.title}" created`);res.json({id})}));
 app.put('/api/wizards/:wid',need('wizards.manage'),wrap(async(req,res)=>{
  await ensureWizards();const old=await one('SELECT * FROM wizards WHERE id=$1',[req.params.wid]);if(!old)fail(404,'Not found');const w=await cleanWizard(req.body||{},old);
  await q('UPDATE wizards SET title=$2,description=$3,icon=$4,match=$5,fields=$6::jsonb,docs=$7::jsonb,rules=$8::jsonb,checks=$9::jsonb,active=$10,updated_at=now() WHERE id=$1',[old.id,w.title,w.description,w.icon,w.match,JSON.stringify(w.fields),JSON.stringify(w.docs),JSON.stringify(w.rules),JSON.stringify(w.checks),w.active]);
  await audit(req,'wizard.update',`Document wizard "${w.title}" changed`);res.json({ok:1})}));
 app.delete('/api/wizards/:wid',need('wizards.manage'),wrap(async(req,res)=>{
  await ensureWizards();const old=await one('SELECT id,title,engine FROM wizards WHERE id=$1',[req.params.wid]);if(!old)fail(404,'Not found');
  await q('DELETE FROM wizards WHERE id=$1',[old.id]);if(old.engine)wzSeeded=false; // a built-in wizard goes back to its original questions
  await audit(req,'wizard.delete',`Document wizard "${old.title}" ${old.engine?'reset to the original':'deleted'}`);res.json({ok:1,reset:!!old.engine})}));
 // ---------- case scenarios: a few questions -> every document of the case, filled
 const FORMKEY={F01:'213a',F02:'213b',F03:'57a',F04:'57b',F05:'131'};
 const cleanAnswers=(s,raw)=>{const o={};for(const f of s.fields){let v=f.type==='rows'?String((raw||{})[f.key]??'').replace(/\r/g,'').split('\n').map(l=>l.trim()).filter(l=>l.replace(/\|/g,'').trim()).slice(0,f.max||10).join('\n').slice(0,6000):f.type==='longtext'&&f.big?String((raw||{})[f.key]??'').replace(/\r/g,'').trim().slice(0,6000):clean((raw||{})[f.key]);if(f.type==='bool')v=v==='yes'?'yes':'';if(f.type==='people'||f.type==='person')v=v.split('|').map(x=>x.trim()).filter(Boolean).slice(0,f.max||1).join('|');if(v)o[f.key]=v}return o};
 const savedAnswers=async(caseId,sid)=>((await one('SELECT scn FROM cases WHERE id=$1',[caseId])).scn||{})[sid]||{};
 const saveAnswers=async(caseId,s,answers,clientId)=>{
  const art={};for(const f of s.fields)if(f.article&&answers[f.key])art[f.key.slice(4)]=answers[f.key];
  if(Object.keys(art).length){const cl=await one('SELECT profile FROM clients WHERE id=$1',[clientId]),j={...cl.profile,...art};await q('UPDATE clients SET profile=$1::jsonb WHERE id=$2',[JSON.stringify(j),clientId])}
  const row=await one('SELECT scn FROM cases WHERE id=$1',[caseId]),scn={...(row.scn||{}),[s.id]:answers};await q('UPDATE cases SET scn=$1::jsonb WHERE id=$2',[JSON.stringify(scn),caseId])};
 const tplFor=tid=>one(`SELECT id,name,docx_data,docx_defaults FROM templates WHERE docx_data IS NOT NULL AND keywords LIKE $1 ORDER BY id LIMIT 1`,[tid.toLowerCase()+' %']);
 // work out (and optionally save) every document of a scenario
 const runScenario=async(req,caseId,s,answers,generate,only)=>{
  const base=await contextFor(caseId,{scn:s,answers}),cv=SC.companyView(base.ctx),jobs=s.jobs(answers,cv).filter(j=>!only||j.tid===only||(j.template_id&&String(j.template_id)===String(only))),warnings=s.warn(answers,cv),out=[];
  for(const j of jobs){
   const t=j.template_id?await one('SELECT id,name,docx_data,docx_defaults,label_map FROM templates WHERE id=$1 AND docx_data IS NOT NULL',[j.template_id]):await tplFor(j.tid),row={tid:j.tid||'',name:j.name,who:j.who||'',title:j.who?`${j.name}: ${SC.tc(j.who)}`:j.name};
   if(!t){out.push({...row,error:'The official Word templates are not imported yet (open Templates and press Import).'});continue}
   const x=await contextFor(caseId,{scn:s,answers,over:j.over}),values=E.withLearned({...(t.docx_defaults||{}),...E.packageValues(x.ctx,{kind:/^T/.test(j.tid||'')?'resolution':''})},t.label_map);
   for(const k of x.blanks)if(values[k]===undefined||values[k]===null)values[k]='';
   let r;try{r=await E.docxFill(t.docx_data,values,{custom:!!j.template_id})}catch(e){out.push({...row,error:'Could not fill this template: '+e.message});continue}
   // when a document is really generated and yellow marks are left, the AI supervisor fills them, then fixes the template (own Word files) for next time
   if(generate&&r.missing.length){const sv=await superviseDocx(req,{caseId,t,own:!!j.template_id,values,ctx:x.ctx,docName:row.title,first:r,fillOpts:{custom:!!j.template_id}});r=sv.r;row.review=sv.review}
   row.missing=r.missing.filter(m=>!/^\?/.test(m)).map(m=>E.labelFromKey(m));row.filled=r.filled;
   if(generate){
    const fn=row.title.replace(/[\\/:*?"<>|]+/g,' ').trim(),item=FORMKEY[j.tid]?await one(`SELECT id,name FROM case_docs WHERE case_id=$1 AND name ILIKE $2 ORDER BY done,id LIMIT 1`,[caseId,'%'+FORMKEY[j.tid]+'%']):null;
    await q(`DELETE FROM files WHERE case_id=$1 AND source='template' AND filename IN ($2,$3)`,[caseId,fn+'.docx',fn+'.pdf']);
    const f=await saveDocx(req,x,t,r,fn,item);row.file={id:f.id,filename:f.filename};row.pdf=f.pdf||null}
   out.push(row)}
  // people whose details a form needs
  const ppl=[];for(const n of s.people(answers,cv)){const p=base.people.find(q=>SC.tc(q.full_name)===SC.tc(n.name));
   if(!p)ppl.push({name:n.name,why:n.why,missing:['not saved yet']});else{const m=n.need.filter(k=>!String(p[k]||'').trim());if(m.length)ppl.push({id:p.id,name:p.full_name,why:n.why,missing:m})}}
  return{jobs:out,warnings,people:ppl}};
 const loadScenario=async(req,res)=>{const id=+req.params.id,s=await getWizard(req.params.sid,true);if(!s)fail(404,'Unknown wizard');return{id,s,c:await caseInfo(id)}};
 app.get('/api/cases/:id/scenarios',wrap(async(req,res)=>{
  const id=+req.params.id,c=await caseInfo(id);if(!c)fail(404,'Case not found');
  const row=await one('SELECT scn,options FROM cases WHERE id=$1',[id]),opts=JSON.stringify(row.options||[])+' '+(c.type||''),ready=!!(await one(`SELECT 1 FROM templates WHERE docx_data IS NOT NULL AND keywords LIKE 't01 %'`));
  const ws=await wizRows(true);res.json({ready,items:ws.map(w=>SC.compose(w)).map(s=>({id:s.id,title:s.title,icon:s.icon,desc:s.desc,saved:Object.keys((row.scn||{})[s.id]||{}).length>0,suggested:s.match.test(opts)}))})}));
 app.get('/api/cases/:id/scenarios/:sid',wrap(async(req,res)=>{
  const {id,s,c}=await loadScenario(req);if(!c)fail(404,'Case not found');
  const x=await contextFor(id),answers=await savedAnswers(id,s.id);
  res.json({def:SC.publicDef(s,x.ctx,x.client.profile),answers,people:x.people.map(p=>({id:p.id,full_name:p.full_name,roles:p.roles,shares:p.shares})),client_id:c.client_id})}));
 app.put('/api/cases/:id/scenarios/:sid',wrap(async(req,res)=>{
  const {id,s,c}=await loadScenario(req);if(!c)fail(404,'Case not found');
  const answers=cleanAnswers(s,(req.body||{}).answers);await saveAnswers(id,s,answers,c.client_id);
  res.json({answers,...await runScenario(req,id,s,answers,false)})}));
 app.post('/api/cases/:id/scenarios/:sid/generate',wrap(async(req,res)=>{
  const {id,s,c}=await loadScenario(req);if(!c)fail(404,'Case not found');
  const answers=cleanAnswers(s,(req.body||{}).answers);await saveAnswers(id,s,answers,c.client_id);
  // the required questions are enforced here as well, not only on the screen (a hidden question is not required)
  const need_=s.fields.filter(f=>f.req&&!f.show&&!String(answers[f.key]||'').trim());
  if(need_.length)fail(400,`Answer the required questions first: ${need_.map(f=>f.label).join(', ')}.`);
  const r=await runScenario(req,id,s,answers,true),made=r.jobs.filter(j=>j.file).length;
  await log(id,req.user.id,`prepared ${made} document${made===1?'':'s'} for "${s.title}"`);
  res.json({answers,...r})}));
 require('./case-chat')(app,{q,one,wrap,fail,can,need,audit,up,AI,E,contextFor,guard,run});
};
