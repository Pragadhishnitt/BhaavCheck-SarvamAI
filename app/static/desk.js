'use strict'
let desk,draftId=null,group
function languageOptions(el,all=false){
 const prev=el.value
 el.replaceChildren()
 if(all)el.add(new Option('All languages','all'))
 for(const [key,v] of Object.entries(data.languages))el.add(new Option(v.name+' · '+v.native,all?key.slice(0,2):key))
 if(prev)el.value=prev
}
function selectLanguage(lang){
 $('#language').value=lang
 const names=data.languages[lang].voices
 $('#voice').replaceChildren(...names.map(v=>new Option(voiceName(v),v)))
 if(!names.length)$('#voice').add(new Option('Configure a verified voice first',''))
 $('#sentence').lang=lang
 $('#sample').hidden=lang!=='ta-IN'
 $('#sentence').placeholder=lang==='ta-IN'?'தமிழில் ஒரு வாக்கியத்தை எழுதுங்கள்…':'Enter one line in '+data.languages[lang].name
 $('#cue').textContent=''
}
function configureLanguages(){
 for(const el of ['#language','#inviteLang','#releaseLang','#studyLanguage','#sceneLang'])if($(el))languageOptions($(el),el==='#studyLanguage')
 selectLanguage($('#language').value)
}
function clearDraft(){
 draftId=null;$('#draftStatus').textContent=$('#cue').textContent=''
}
$('#sentence').addEventListener('input',clearDraft)
$('#sample').addEventListener('click',clearDraft)
$('#language').onchange=()=>{clearDraft();selectLanguage($('#language').value);preview()}
$('#prism').onclick=async()=>{
 const sentence=$('#sentence').value.trim(),language=$('#language').value
 if(!sentence||!await confirmCost('Screen this text?',sentence+'\nUp to 1 Prism call. No audio or emotion is sent.','Run check'))return
 const r=await api('cue',{sentence,language,confirm_calls:1})
 if($('#sentence').value.trim()===sentence&&$('#language').value===language)
 $('#cue').textContent='Word cue · '+r.prediction+' — '+Object.entries(JSON.parse(r.probabilities)).map(([k,v])=>k+' '+Math.round(100*v)+'%').join(' · ')
}
for(const b of document.querySelectorAll('#deskTabs button'))b.onclick=()=>{
 for(const el of document.querySelectorAll('#deskTabs button')){
  $('#'+el.dataset.panel).hidden=el!==b
  el.classList.toggle('selected',el===b)
 }
}
async function refreshDesk(id=$('#sources').value){
 desk=await api('preparation')
 $('#products').textContent='Live preparation tools · '+(desk.enabled.join(', ')||'none enabled')
 $('#sources').replaceChildren(...desk.sources.map(s=>new Option(s.original.slice(0,80),s.id)))
 if(desk.sources.some(s=>s.id===id))$('#sources').value=id
 displayGroup();assignment();releasePool()
 $('#inviteHistory').replaceChildren()
 for(const inv of desk.invites){
  const box=node('div','','panel stack'),expired=inv.revoked||inv.expires*1000<Date.now()
  box.append(node('b',inv.language+' · '+(expired?'Closed':'Expires '+new Date(inv.expires*1000).toLocaleString())))
  for(const x of desk.items.filter(it=>it.invite===inv.digest)){
   const c=clips.find(v=>v.id===x.target),d=desk.drafts.find(v=>v.id===x.target&&v.revision===x.revision)
   box.append(node('p',(c?c.sentence+' · Take '+c.take_no:d?.wording||('Earlier revision · v'+x.revision))+' · '+(x.decision||'Pending')+' '+(x.note||'')))
  }
  if(!expired)box.append(button('Revoke link',async()=>{await api('invitations/'+inv.digest+'/revoke',{});await refreshDesk()},'link'))
  $('#inviteHistory').append(box)
 }
}
$('#syncDesk').onclick=()=>refreshDesk()
$('#sourceLang').onchange=()=>$('#addSource').textContent=$('#sourceLang').value==='ta-IN'?'Get English reference':'Save source'
$('#addSource').onclick=async()=>{
 const language=$('#sourceLang').value,original=$('#sourceText').value
 const count=Number(language==='ta-IN')
 if(count&&!await confirmCost('Create reference?',original+'\n1 Mayura call to English.','Use credits'))return
 const s=await api('sources',{language,original,confirm_calls:count})
 $('#sourceText').value='';await refreshDesk(s.id)
}
$('#sources').onchange=displayGroup
function displayGroup(){
 group=desk.sources.find(s=>s.id===$('#sources').value)
 $('#referenceBox').hidden=!group;$('#draftList').replaceChildren()
 $('#original').textContent=group?.original||'Save a source to start.'
 if(!group)return
 $('#englishRef').value=group.reference_text
 $('#confirmRef').textContent=group.confirmed?'Reference approved · save edits':'Approve reference'
 $('#targets').replaceChildren()
 for(const [lang,item] of Object.entries(data.languages)){
  if(lang===group.language)continue
  const el=choice(lang,false);el.lastChild.textContent=item.name
  $('#targets').append(el)
 }
 for(const d of desk.drafts.filter(d=>d.group_id===group.id)){
  const box=node('div','','panel stack'),grid=node('div','','compare'),text=node('textarea')
  text.value=d.wording;text.lang=d.language
  box.append(node('h2',data.languages[d.language].name+' · v'+d.revision))
  for(const [key,val] of [['Original',group.original],['English reference',group.reference_text],['Target draft',text],['Back-translation',d.back_translation||'Stale · select this language above to retry']]){
   const col=node('div');col.append(node('b',key),typeof val==='string'?node('p',val):val);grid.append(col)
  }
  box.append(grid,node('p','English '+(d.english_reviewed?'approved':'pending')+' · Native '+(d.native_reviewed?'approved':'pending')))
  const save=button('Save changes',async()=>{
   await api('drafts/'+d.id,{value:text.value,revision:d.revision},'PUT');await refreshDesk()
  })
  save.disabled=true
  const approve=button('Approve English comparison',async()=>{
   await api('drafts/'+d.id,{value:text.value,confirmed:true,revision:d.revision},'PUT');await refreshDesk()
  })
  const use=button('Use approved text',()=>{
   clearDraft();draftId=d.id;selectLanguage(d.language);$('#pair').value=''
   $('#sentence').value=d.wording;$('#draftStatus').textContent='Approved translation · v'+d.revision
   preview();show('new')
  },'primary')
  text.oninput=()=>{
   const edited=text.value!==d.wording
   save.disabled=!edited;approve.disabled=edited||d.english_reviewed||!d.back_translation
   use.disabled=edited||!d.english_reviewed||!d.native_reviewed
  }
  text.oninput()
  const tools=node('div','','tools');tools.append(save,approve,use)
  box.append(tools);$('#draftList').append(box)
 }
 estimate()
}
function estimate(){
 const langs=checked($('#targets'))
 let forward=0,back=0
 for(const lang of langs){
  const d=desk.drafts.find(x=>x.group_id===group.id&&x.language===lang)
  forward+=Number(!d);back+=Number(!d?.back_translation)
 }
 $('#calls').textContent=forward+' forward + '+back+' English back-translation = '+(forward+back)+' Mayura calls'
 $('#translate').disabled=!group.confirmed||$('#englishRef').value!==group.reference_text||!forward&&!back
 return {languages:langs,revision:group.revision,confirm_calls:forward+back}
}
$('#targets').onchange=$('#englishRef').oninput=estimate
$('#confirmRef').onclick=async()=>{
 if(!confirm('Approve this English reference? Edits reset approval for every dependent draft.'))return
 await api('sources/'+group.id,{revision:group.revision,value:$('#englishRef').value,confirmed:true},'PUT')
 await refreshDesk()
}
$('#translate').onclick=async()=>{
 const body=estimate(),id=group.id
 if(!await confirmCost('Translate selected lines?', $('#calls').textContent,'Use credits'))return
 $('#translate').disabled=true
 try{
  const result=await api('sources/'+id+'/translate',body)
  if(result.failed.length)message('Retry only these languages: '+result.failed.join(', '),true)
 }finally{await refreshDesk(id)}
}
function checklist(el,rows,onSelect){
 el.replaceChildren()
 const count=node('b')
 const update=()=>{
  const selected=checked(el).length
  count.textContent=selected+' of '+rows.length+' selected'
  if(onSelect)onSelect(selected)
 }
 el.append(count,button('Select all',()=>{el.querySelectorAll('input').forEach(x=>x.checked=true);update()},'link'),button('Clear',()=>{el.querySelectorAll('input').forEach(x=>x.checked=false);update()},'link'))
 for(const c of rows){
  const row=choice(c.id,false)
  row.lastChild.textContent=c.wording||[title(c.intended_emotion),'Take '+c.take_no,isLong(c)?'Long':'',c.sentence].filter(Boolean).join(' · ')
  el.append(row)
 }
 el.onchange=update;update()
}
function assignment(){
 const language=$('#inviteLang').value
 $('#inviteLink').hidden=true
 checklist($('#inviteItems'),$('#inviteKind').value==='draft'?desk.drafts.filter(x=>x.language===language&&x.english_reviewed):
 clips.filter(c=>!local(c)&&c.active&&c.status==='ready'&&c.language===language))
}
$('#inviteLang').onchange=$('#inviteKind').onchange=assignment
$('#invite').onclick=async()=>{
 const r=await api('invitations',{language:$('#inviteLang').value,kind:$('#inviteKind').value,ids:checked($('#inviteItems'))})
 await refreshDesk();$('#inviteLink').hidden=false;$('#inviteLink').value=r.link;$('#inviteLink').select()
}
function releasePool(){
 const lang=$('#releaseLang').value
 const scenes=new Set(clips.filter(x=>x.scene_id&&x.language===lang).map(x=>x.scene_id))
 $('#releasePool').replaceChildren(new Option('Study',''),...[...scenes].map(x=>new Option('Scene · '+x.slice(0,8),x)))
 const saved=desk.releases.find(x=>x.language===lang.slice(0,2))
 $('#roundSize').value=String(saved?.per_listener||12)
 setupChecks(saved)
 $('#savedRelease').textContent=!saved?'No round saved yet.':saved.invalid?'Previous selection needs review.':
  'Last saved · '+saved.round_size+' per listener from '+saved.pool_size+' clips · '+new Date(saved.updated_at).toLocaleString()
 releaseItems()
}
function roundInfo(count){
 const requested=Number($('#roundSize').value)
 const size=$('#releasePool').value?Math.min(count,requested):requested
 return {size,needed:Math.max(0,Math.max(1,size)-count)}
}
function describeRound(count){
 const {size,needed}=roundInfo(count)
 $('#roundSummary').textContent=needed>0
  ?'Select '+quantity(needed,'more clip')+' to prepare this round.'
  :'Each listener hears two short checks, then '+quantity(size,'clip')+' from '+count+' selected.'
 $('#release').disabled=needed>0||count>100
 if(count>100)$('#roundSummary').textContent='Choose up to 100 recordings.'
}
$('#roundSize').onchange=()=>describeRound(checked($('#releaseItems')).length)
function releaseItems(){
 const lang=$('#releaseLang').value
 checklist($('#releaseItems'),clips.filter(c=>c.language===lang&&c.active&&!local(c)&&c.status==='ready'&&c.duration<=30&&(c.scene_id||'')===$('#releasePool').value&&
 ((lang==='ta-IN'&&c.reviewed)||desk.items.find(x=>x.target===c.id&&x.decision)?.decision==='approved')),describeRound)
}

const cards=()=>Array.from($('#questions').children)
function editorChanged(){
 $('#humanOK').checked=false
 $('#addQuestion').disabled=cards().length>=8
 $('#removeQuestion').hidden=cards().length<=4
}
function addQuestion(item={}){
 const index=cards().length+1
 const card=node('details','','checkCard'),heading=node('summary'),body=node('div','','stack')
 card.open=index===1
 if(item.line)body.append(node('p',item.line,'promptLine'))
 function field(label,kind,cls,value=''){
  const wrap=node('label',label),input=node('input','',cls)
  input.type=kind
  if(kind==='text'){input.value=value;input.maxLength=160}
  wrap.append(input);body.append(wrap)
  return input
 }
 const wav=field('Human recording '+index,'file','wav')
 wav.accept='.wav,audio/wav'
 const question=field('Question for listeners','text','prompt',item.question)
 const options=Array.from({length:4},(_,i)=>field('Choice '+(i+1),'text','meaning',item.choices?.[i]))
 const label=node('label','Correct answer'),answer=node('select','','answerKey')
 answer.add(new Option('Choose an answer',''))
 for(let i=0;i<4;i++)answer.add(new Option('',String(i)))
 if(item.answer)answer.value=String(item.answer-1)
 label.append(answer);body.append(label)
 function update(){
  heading.textContent='Question '+index+' · '+(wav.files[0]?.name||'Choose a WAV')
  options.forEach((el,i)=>answer.options[i+1].textContent=(i+1)+' · '+(el.value.trim()||'Choice '+(i+1)))
  editorChanged()
 }
 question.autocomplete='off'
 card.oninput=update;wav.onchange=update
 card.append(heading,body);$('#questions').append(card);update()
}
function resetCards(items=Array.from({length:4},()=>({}))){
 $('#questions').replaceChildren()
 items.forEach(addQuestion)
}
function setupChecks(saved){
 const reuse=Boolean(saved?.check_count)
 $('#reuseCheckLabel').hidden=!reuse
 $('#reuseChecks').checked=reuse
 $('#checkEditor').hidden=reuse
 $('#checkSheet').value=''
 resetCards()
}
$('#reuseChecks').onchange=()=>{
 $('#checkEditor').hidden=$('#reuseChecks').checked
 editorChanged()
}
$('#releaseLang').onchange=releasePool
$('#releasePool').onchange=releaseItems
$('#addQuestion').onclick=()=>{
 if(cards().length>=8)return
 addQuestion();cards().at(-1).open=true
}
$('#removeQuestion').onclick=()=>{
 if(cards().length>4&&confirm('Remove the last question from this draft?')){
  cards().at(-1).remove();editorChanged()
 }
}
$('#checkSheet').onchange=async event=>{
 const file=event.target.files[0]
 if(!file)return
 try{
  if(file.size>64000)throw Error()
  const data=JSON.parse(await file.text())
  if(event.target.files[0]!==file)return
  const okText=value=>typeof value==='string'&&value.trim()&&value.length<=160
  if(data.language!==$('#releaseLang').value.slice(0,2)||!Array.isArray(data.checks)||
    data.checks.length<4||data.checks.length>8||!data.checks.every(item=>
     okText(item.question)&&Array.isArray(item.choices)&&item.choices.length===4&&item.choices.every(okText)&&
     [1,2,3,4].includes(item.answer)&&(!item.line||typeof item.line==='string')))throw Error()
  if(cards().some(c=>c.querySelector('.wav').files.length||c.querySelector('.prompt').value)&&
     !confirm('Replace these draft questions and clear their file selections?'))return
  resetCards(data.checks)
  message('Questions loaded locally. Add a matching WAV to each one.')
 }catch{message('Choose a question sheet for this language with 4–8 prompts and four choices each.',true)}
 finally{event.target.value=''}
}
async function readCheck(card,index){
 const file=card.querySelector('.wav').files[0]
 const question=card.querySelector('.prompt').value.trim()
 const choices=Array.from(card.querySelectorAll('.meaning'),input=>input.value.trim())
 const answer=card.querySelector('.answerKey').value
 if(!file||file.size>4000000||!question||!choices.every(Boolean)||new Set(choices.map(s=>s.toLowerCase())).size!==4||answer===''){
  card.open=true;card.scrollIntoView({block:'center'})
  throw Error('Complete question '+(index+1)+' with a WAV up to 4 MB, four distinct choices and a correct answer.')
 }
 const recording=await new Promise((resolve,reject)=>{
  const reader=new FileReader()
  reader.onload=()=>resolve(reader.result.split(',')[1])
  reader.onerror=()=>reject(Error('Could not read question '+(index+1)+'.'))
  reader.readAsDataURL(file)
 })
 return {question,choices,answer:Number(answer),recording}
}
$('#release').onclick=async()=>{
 const ids=checked($('#releaseItems'))
 const {size,needed}=roundInfo(ids.length)
 if(needed>0||ids.length>100)return message('Check the number of selected recordings.')
 if(!$('#humanOK').checked)return message('Confirm that a fluent speaker reviewed the language checks.')
 const per_listener=Number($('#roundSize').value),reuse_checks=$('#reuseChecks').checked
 const language=$('#releaseLang').value.slice(0,2),scene=$('#releasePool').value||null
 const save=$('#release')
 const controls=$('#launchPanel')
 controls.inert=true
 save.disabled=true
 try{
  const checks=reuse_checks?null:await Promise.all(cards().map(readCheck))
  if(!confirm('Replace the private '+language+' selection? Each listener gets two checks and '+size+' of '+ids.length+' clips.'))return
  save.textContent='Saving privately…'
  await api('release',{language,per_listener,reuse_checks,checks,ids,human_reviewed:true,scene})
  message('Saved private selection. Launch permissions are unchanged.');await refreshDesk()
 }finally{
  controls.inert=false
  save.textContent='Save private selection'
  describeRound(checked($('#releaseItems')).length)
 }
}
