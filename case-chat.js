// Case chat: ask questions about ONE case. The answer is built from the case's own material (details, checklist, history,
// comments, company details and the text of its documents) using the AI chosen in Settings → AI assistant.
const R=require('./rag'),OCR=require('./ocr');
const HISTORY=6;
// asking to fix, rewrite, check or draft: the whole of the relevant documents is shown (not fragments) and the answer may be long
const FIX=/\b(fix|correct(ion|ed|ions)?|rewrite|re-?draft|draft|amend|rectify|redo|revise|improve|replace|resolve|comply|compliant|check|review|rekebish\w*|sahihish\w*|andika|badilish\w*|boresh\w*|tengeneza)\b/i;
module.exports=(app,{q,one,wrap,fail,can,need,audit,up,AI,E,contextFor,guard,run})=>{
 const {material,clearRef}=require('./case-material')({q,one,contextFor,E});
 const mine=(req,res,next)=>one('SELECT 1 FROM cases WHERE id=$1',[+req.params.id]).then(r=>r?next():res.status(404).json({error:'Case not found'})).catch(next);
 const rows=id=>q('SELECT * FROM (SELECT m.id,m.role,m.body,m.sources,m.created_at,m.user_id,u.name AS by FROM case_chat m LEFT JOIN users u ON u.id=m.user_id WHERE m.case_id=$1 ORDER BY m.id DESC LIMIT 60) x ORDER BY id',[id]);
 app.get('/api/cases/:id/chat',mine,wrap(async(req,res)=>{
  const id=+req.params.id,files=await q('SELECT f.id,f.filename,f.mime,t.error,t.ocr,(t.text<>\'\') AS ok FROM files f LEFT JOIN file_text t ON t.file_id=f.id AND t.size=f.size WHERE NOT f.inbox AND (f.case_id=$1 OR (f.case_id IS NULL AND f.client_id=(SELECT client_id FROM cases WHERE id=$1))) ORDER BY f.id',[id]);
  res.json({messages:await rows(id),ai:await AI.status(req.user),files:files.length,unread:files.filter(f=>f.error).map(f=>({name:f.filename,why:f.error})),scanned:files.filter(f=>f.ocr).map(f=>f.filename),reference:(await q('SELECT title FROM reference_docs WHERE active ORDER BY id')).map(r=>r.title)})}));
 app.post('/api/cases/:id/chat',mine,wrap(async(req,res)=>{
  const id=+req.params.id,msg=String((req.body||{}).message||'').trim();
  if(!msg)fail(400,'Write a question first.');if(msg.length>2000)fail(400,'Keep the question under 2000 characters.');
  await guard(req,'chat');const s=await AI.getSettings(),prior=await rows(id),fix=FIX.test(msg),mat=await material(id,msg+' '+prior.slice(-2).map(p=>p.role==='user'?p.body:'').join(' '),s.privacy,fix);
  const hist=prior.slice(-HISTORY).map(p=>`${p.role==='user'?'User':'Assistant'}: ${p.body.slice(0,1500)}`).join('\n');
  const user=`CASE MATERIAL\n${mat.text}\n\n${mat.unreadable.length?`Documents whose text could not be read (do not guess their content): ${mat.unreadable.map(u=>u.name).join(', ')}.\n\n`:''}${hist?`CONVERSATION SO FAR\n${hist}\n\n`:''}QUESTION\n${msg}`;
  const um=await one('INSERT INTO case_chat(case_id,user_id,role,body) VALUES($1,$2,\'user\',$3) RETURNING id,role,body,sources,created_at,user_id',[id,req.user.id,msg]);
  const out=await run(req,{kind:'chat',mode:fix?'fix':'ask',caseId:id,system:s.chat_prompt,user,maxTokens:fix?4500:1500,plain:true});
  const used=[...new Set([...out.text.matchAll(/\[([CDR]\d+(?:\s*,\s*[CDR]\d+)*)\]/g)].flatMap(m=>m[1].split(',').map(x=>x.trim())))].filter(k=>mat.cites[k]).map(k=>mat.cites[k]);
  const am=await one('INSERT INTO case_chat(case_id,user_id,role,body,sources) VALUES($1,$2,\'assistant\',$3,$4::jsonb) RETURNING id,role,body,sources,created_at,user_id',[id,req.user.id,out.text.trim(),JSON.stringify(used)]);
  res.json({messages:[{...um,by:req.user.name},{...am,by:null}],unreadable:mat.unreadable,scanned:mat.scanned,reference:mat.reference,readable:mat.readable,hidden:mat.hidden})}));
 app.delete('/api/cases/:id/chat',mine,wrap(async(req,res)=>{
  if(!can(req.user,'cases.edit'))fail(403,'Your role cannot clear the chat');
  await q('DELETE FROM case_chat WHERE case_id=$1',[+req.params.id]);res.json({ok:1})}));

 // ---- reference library: the Companies Act and guides, added to every case chat
 const KINDS=['law','guide'];
 app.get('/api/reference',wrap(async(req,res)=>res.json(await q('SELECT r.id,r.title,r.kind,r.filename,r.size,length(r.text) AS chars,r.ocr,r.active,r.created_at,u.name AS by FROM reference_docs r LEFT JOIN users u ON u.id=r.created_by ORDER BY r.id'))));
 app.post('/api/reference',need('reference.manage'),up,wrap(async(req,res)=>{
  const b=req.body||{},title=String(b.title||'').trim().slice(0,120),kind=KINDS.includes(b.kind)?b.kind:'law';
  if(!req.file)fail(400,'Choose a file (.pdf, .docx or .txt).');if(!title)fail(400,'Give it a name, for example "Companies Act 2002".');
  const name=Buffer.from(req.file.originalname,'latin1').toString('utf8');let text,viaOcr=false;
  try{text=await E.extractText(req.file.buffer,name,req.file.mimetype,2000000)}
  catch(e){if(/No readable text/.test(e.message)){try{text=await OCR.ocr(req.file.buffer,name,req.file.mimetype);viaOcr=true}catch(o){fail(400,o.message)}}else throw e}
  const n=R.chunkAct(text,title).length;
  const r=await one('INSERT INTO reference_docs(title,kind,filename,size,text,ocr,created_by) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id',[title,kind,name,text.length,text,viaOcr,req.user.id]);
  await audit(req,'reference.add',`${title} (${n} sections)`);res.json({id:r.id,sections:n,ocr:viaOcr})}));
 app.patch('/api/reference/:id',need('reference.manage'),wrap(async(req,res)=>{
  const id=+req.params.id,r=await one('SELECT title,active FROM reference_docs WHERE id=$1',[id]);if(!r)fail(404,'Not found');
  const title=req.body.title!==undefined?String(req.body.title).trim().slice(0,120):r.title,active=typeof req.body.active==='boolean'?req.body.active:r.active;if(!title)fail(400,'Give it a name.');
  await q('UPDATE reference_docs SET title=$2,active=$3 WHERE id=$1',[id,title,active]);await audit(req,'reference.update',`${r.title}${title!==r.title?' → '+title:''}${active!==r.active?(active?': switched on':': switched off'):''}`);res.json({ok:1})}));
 app.delete('/api/reference/:id',need('reference.manage'),wrap(async(req,res)=>{
  const r=await one('SELECT title FROM reference_docs WHERE id=$1',[+req.params.id]);if(!r)fail(404,'Not found');
  await q('DELETE FROM reference_docs WHERE id=$1',[+req.params.id]);clearRef(+req.params.id);await audit(req,'reference.delete',r.title);res.json({ok:1})}));
};
