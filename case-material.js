// The whole material of one case, given to the AI: case details, checklist, history, comments, company details,
// the text of the case's and the company's documents, and the reference library. Used by "Ask about this case"
// and by "Prepare a document", so the AI works from the same context everywhere.
const fs=require('fs'),path=require('path'),R=require('./rag'),OCR=require('./ocr');
const FILES_DIR=process.env.FILES_DIR||'';

const BUDGET=14000,LAW=8000,FULLDOC=14000;

module.exports=({q,one,contextFor,E})=>{
 const refCache=new Map();
 // the active reference documents cut into sections (kept in memory until the text changes)
 async function refChunks(){
  const docs=await q('SELECT id,title,kind,size,text FROM reference_docs WHERE active ORDER BY id'),out=[];
  for(const d of docs){let c=refCache.get(d.id);if(!c||c.size!==d.size||c.title!==d.title){c={size:d.size,title:d.title,chunks:R.chunkAct(d.text,d.title)};refCache.set(d.id,c)}
   c.chunks.forEach((x,i)=>out.push({file:x.label,n:i+1,text:x.text,ref:d.title}))}
  return{docs,chunks:out}}
 const readFile=async f=>{if(f.path&&FILES_DIR){const fp=path.resolve(FILES_DIR,f.path);if(!fp.startsWith(path.resolve(FILES_DIR)))throw new Error('bad path');return fs.readFileSync(fp)}return f.data};
 // text of every readable document of the case AND of the company itself (documents filed on the client, shared by
 // every case of that company), read once and kept (a replaced file is read again)
 async function caseTexts(caseId,clientId){
  const files=await q('SELECT id,filename,mime,size,path,case_id FROM files WHERE NOT inbox AND (case_id=$1 OR (case_id IS NULL AND client_id=$2)) ORDER BY id LIMIT 60',[caseId,clientId]),out=[],unreadable=[],scanned=[];
  for(const f of files){
   let row=await one('SELECT size,text,error,ocr FROM file_text WHERE file_id=$1',[f.id]);
   if(!row||row.size!==f.size){
    let text='',error=null,viaOcr=false;
    const full=await one('SELECT id,filename,mime,path,data FROM files WHERE id=$1',[f.id]);let buf;try{buf=await readFile(full)}catch(e){error='The file could not be opened.'}
    if(buf){try{if(/^image\//.test(f.mime||''))throw Object.assign(new Error('picture'),{scan:1});text=await E.extractText(buf,f.filename,f.mime)}
     catch(e){if(e.scan||/No readable text/.test(e.message)){try{text=await OCR.ocr(buf,f.filename,f.mime);viaOcr=true}catch(o){error=o.message}}else error=e.message}}
    await q('INSERT INTO file_text(file_id,size,text,error,ocr) VALUES($1,$2,$3,$4,$5) ON CONFLICT(file_id) DO UPDATE SET size=$2,text=$3,error=$4,ocr=$5,at=now()',[f.id,f.size,text,error,viaOcr]);row={text,error,ocr:viaOcr}}
   const company=!f.case_id;
   if(row.ocr)scanned.push(f.filename);
   if(row.text)out.push({id:f.id,name:f.filename,text:row.text,ocr:row.ocr,company});else unreadable.push({id:f.id,name:f.filename,why:row.error,company})}
  return{texts:out,unreadable,scanned}}
 const D=d=>d?new Date(d).toISOString().slice(0,10):'none';
 async function material(caseId,question,priv,fix){
  const x=await contextFor(caseId),c=x.c,hide=priv==='standard',m=t=>hide?R.mask(t).replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,'[email withheld]'):t,parts=[],cites={};
  const add=(id,label,body,file_id)=>{parts.push(`[${id}] ${label}\n${body}`);cites[id]={id,label,file_id:file_id||null}};
  // company documents are labelled, so the answer can say where the fact came from
  const docLabel=t=>t.name+(t.company?' (company document)':'')+(t.ocr?' (scan read by OCR: may contain misread characters)':'');
  const [docs,files,act,com]=await Promise.all([q('SELECT id,name,done,grp FROM case_docs WHERE case_id=$1 ORDER BY id',[caseId]),q('SELECT filename,case_doc_id,source,missing,checked_by FROM files WHERE case_id=$1 AND NOT inbox',[caseId]),
   q('SELECT a.text,a.created_at,u.name FROM activity a LEFT JOIN users u ON u.id=a.user_id WHERE a.case_id=$1 ORDER BY a.id DESC LIMIT 40',[caseId]),q('SELECT m.body,m.created_at,u.name FROM comments m LEFT JOIN users u ON u.id=m.user_id WHERE m.case_id=$1 ORDER BY m.id DESC LIMIT 30',[caseId])]);
  const opts=(x.cd&&x.cd.options)||[];
  add('C1','Case details',[`Code: ${c.code}`,`Client: ${c.client}`,`Case type: ${c.type}`,`Stage: ${c.status}${c.rounds?` (BRELA has returned it ${c.rounds} time${c.rounds===1?'':'s'})`:''}`,`Due: ${D(c.due)}`,`Assigned to: ${x.ctx.values.assignee||'nobody'}`,`BRELA track number: ${c.track_number||'not added yet'}`,c.note?`Case note: ${m(c.note)}`:''].filter(Boolean).join('\n'));
  add('C2','Document checklist',docs.length?docs.map(d=>{const fs_=files.filter(f=>f.case_doc_id===d.id);return `- ${d.name}: ${d.done?'ready':'NOT ready'}${fs_.length?` (files: ${fs_.map(f=>f.filename+(f.missing>0?` — ${f.missing} detail(s) still highlighted yellow`:'')+(f.source!=='upload'&&!f.checked_by?' — not yet checked by a second person':'')).join('; ')})`:' (no file yet)'}`}).join('\n'):'The checklist is empty.');
  add('C3','Case history (newest first, includes what BRELA asked to correct)',act.length?act.map(a=>`${D(a.created_at)} ${a.name||''}: ${m(a.text)}`).join('\n'):'No history yet.');
  add('C4','Comments (newest first)',com.length?com.map(a=>`${D(a.created_at)} ${a.name||''}: ${m(a.body)}`).join('\n'):'No comments.');
  const w=E.withhold(x.ctx,priv),vals=Object.entries(w.values).filter(([k,v])=>String(v).trim()&&!/^\{\{.*\}\}$/.test(String(v))).slice(0,60).map(([k,v])=>`${k.replace(/_/g,' ')}: ${m(String(v)).slice(0,300)}`);
  const ppl=(w.lists.people||[]).map(p=>[p.full_name,(p.roles||[]).join('/'),p.nationality,p.shares&&`shares ${p.shares}`].filter(v=>v&&!/^\{\{/.test(String(v))).join(', ')).filter(Boolean);
  if(vals.length||ppl.length)add('C5','Company details saved on the client',[...vals,ppl.length?'People: '+ppl.join(' | '):''].filter(Boolean).join('\n'));
  if(opts.length)add('C6','What kind of change this case is',opts.map(o=>`${o.name}${o.actions&&o.actions.length?': '+o.actions.join(', '):''}`).join('\n'));
  const {texts,unreadable,scanned}=await caseTexts(caseId,c.client_id),chunks=[];
  const companyDocs=[...texts.filter(t=>t.company),...unreadable.filter(u=>u.company)];
  if(companyDocs.length)add('C7','Company documents (shared by every case of this client)',companyDocs.map(t=>`- ${t.name}${t.why?` (could not be read: ${t.why})`:''}`).join('\n'));
  for(const t of texts)R.chunk(t.text).forEach((tx,i)=>chunks.push({file:docLabel(t),file_id:t.id,n:i+1,text:tx}));
  let used=parts.join('\n\n').length,n=0;
  const lastRet=(act.find(a=>/marked as returned by BRELA/.test(a.text))||{}).text||'',top=R.rank(question+' '+lastRet,chunks,10),whole=[];
  if(fix){ // the two documents that match best are given in full
   for(const ch of top){if(!whole.includes(ch.file_id)&&whole.length<2)whole.push(ch.file_id)}
   for(const id of whole){const t=texts.find(x=>x.id===id);n++;used+=Math.min(t.text.length,FULLDOC);add('D'+n,docLabel(t)+(t.text.length>FULLDOC?' (first part of a long document)':' (whole document)'),m(t.text.slice(0,FULLDOC)),id)}}
  for(const ch of top.filter(c=>!whole.includes(c.file_id)).slice(0,fix?4:10)){const body=m(ch.text);if(used+body.length>BUDGET&&n>=3)break;n++;used+=body.length;add('D'+n,`${ch.file} (part ${ch.n})`,body,ch.file_id)}
  // the law: ranked with the question and with what BRELA last asked to correct
  const lastReturn=lastRet,lib=await refChunks();let lawUsed=0,k=0;
  for(const ch of R.rank(question+' '+lastReturn,lib.chunks,6)){if(lawUsed+ch.text.length>LAW&&k>=2)break;k++;lawUsed+=ch.text.length;add('R'+k,ch.file,ch.text.length>2000?ch.text.slice(0,2000):ch.text)}
  return{text:parts.join('\n\n'),cites,unreadable,scanned,readable:texts.length,hidden:hide,reference:lib.docs.map(d=>d.title)}}
 return{material,caseTexts,refChunks,clearRef:id=>refCache.delete(id)};
};
