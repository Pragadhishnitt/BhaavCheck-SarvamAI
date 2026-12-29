'use strict'
let desk,draftId=null,draftRevision=null,group
function languageOptions(el,all=false){
 const prev=el.value
 el.replaceChildren()
 if(all){
  el.add(new Option('All · Listening checks','all'))
  el.add(new Option('All · Self-reported','self'))
 }
 for(const [key,v] of Object.entries(data.languages))el.add(new Option(v.name===v.native?v.name:v.name+' · '+v.native,all?key.slice(0,2):key))
 if(prev)el.value=prev
}
function selectLanguage(lang){
 $('#language').value=lang
 const names=data.languages[lang].voices
 $('#voice').replaceChildren(...names.map(v=>new Option(voiceName(v),v)))
 if(!names.length)$('#voice').add(new Option('Configure a verified voice first',''))
 configureVoices(lang)
 $('#sentence').lang=lang
 $('#sample').hidden=lang!=='ta-IN'
 $('#sentence').placeholder=lang==='ta-IN'?'தமிழில் ஒரு வாக்கியத்தை எழுதுங்கள்…':'Enter one line in '+data.languages[lang].name
 $('#cue').textContent=''
}
function configureLanguages(){
 for(const el of ['#language','#sourceLang','#inviteLang','#releaseLang','#studyLanguage','#sceneLang'])if($(el))languageOptions($(el),el==='#studyLanguage')
 setupTextDictation()
 $('#sourceLang').onchange()
 selectLanguage($('#language').value)
}
function clearDraft(){
 creationQueue.clear();draftId=null;draftRevision=null;$('#draftStatus').textContent=$('#cue').textContent=''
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
 checkRecorder.pause()
 if(['listeningPanel','launchPanel'].includes(b.dataset.panel))listeningDesk.refresh()
 for(const el of document.querySelectorAll('#deskTabs button')){
  $('#'+el.dataset.panel).hidden=el!==b
  el.classList.toggle('selected',el===b)
 }
}
async function refreshDesk(id=$('#sources').value){
 desk=await api('preparation')
 creationQueue.sync(desk.drafts)
 $('#products').textContent='Live preparation tools · '+(desk.enabled.join(', ')||'none enabled')
 $('#sources').replaceChildren(...desk.sources.map(s=>new Option(s.original.slice(0,80),s.id)))
 if(desk.sources.some(s=>s.id===id))$('#sources').value=id
 displayGroup();assignment();renderPublications();releasePool()
 if(!$('#listeningPanel').hidden||!$('#launchPanel').hidden)listeningDesk.refresh()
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
$('#sourceLang').onchange=()=>{
 const lang=$('#sourceLang').value
 $('#sourceText').lang=lang
 $('#addSource').textContent=lang==='en-IN'?'Save source':'Get English reference'
}
$('#addSource').onclick=async()=>{
 const language=$('#sourceLang').value,original=$('#sourceText').value
 const count=Number(language!=='en-IN')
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
 $('#useEnglish').disabled=!group.confirmed
 $('#confirmRef').textContent=group.confirmed?'Reference approved · save edits':'Approve reference'
 $('#targets').replaceChildren()
 for(const [lang,item] of Object.entries(data.languages)){
  if(lang===group.language||lang==='en-IN')continue
  const el=choice(lang,false);el.lastChild.textContent=item.name
  $('#targets').append(el)
 }
 for(const d of desk.drafts.filter(d=>d.group_id===group.id)){
  const box=node('div','','panel stack'),grid=node('div','','compare'),text=node('textarea')
  box.dataset.draft=d.id
  text.value=d.wording;text.lang=d.language
  box.append(node('h2',data.languages[d.language].name+' · v'+d.revision))
  for(const [key,val] of [['Original',group.original],['English reference',group.reference_text],['Target draft',text],['Back-translation',d.back_translation||'Stale · select this language above to retry']]){
   const col=node('div');col.append(node('b',key),typeof val==='string'?node('p',val):val);grid.append(col)
  }
  const status=node('div','','tools')
  status.append(node('span','English '+(d.english_reviewed?'approved':'pending')),creationQueue.reviewBadge(d))
  if(d.pending_creation)status.append(node('small','In Library → Pending creation'))
  box.append(grid,status)
  const save=button('Save changes',async()=>{
   await api('drafts/'+d.id,{value:text.value,revision:d.revision},'PUT');await refreshDesk()
  })
  save.disabled=true
  const approve=button('Approve English comparison',async()=>{
   approve.disabled=true
   try{
    await api('drafts/'+d.id,{value:text.value,confirmed:true,revision:d.revision},'PUT')
    await refreshDesk(d.group_id)
    if(creationQueue.byId(d))message(data.languages[d.language].name+' added to Library → Pending creation.')
   }finally{if(approve.isConnected)text.oninput()}
  })
  const use=button(d.pending_creation?'View in Library →':'Create more takes',()=>{
   if(d.pending_creation)creationQueue.open(d)
   else creationQueue.configure(d)
  },'primary')
  use.hidden=!d.english_reviewed||!d.back_translation
  text.oninput=()=>{
   const edited=text.value!==d.wording
   save.disabled=!edited;approve.disabled=edited||d.english_reviewed||!d.back_translation
   use.disabled=edited||(!d.pending_creation&&d.needs_changes)
  }
  text.oninput()
  const tools=node('div','','tools');tools.append(save,approve,use)
  box.append(tools);$('#draftList').append(box)
 }
 estimate()
}
$('#useEnglish').onclick=()=>{
 if(!group.confirmed||group.reference_text!==$('#englishRef').value)return
 clearDraft();selectLanguage('en-IN');$('#pair').value=''
 $('#sentence').value=group.reference_text
 preview();show('new')
}
function estimate(){
 $('#useEnglish').disabled=!group.confirmed||group.reference_text!==$('#englishRef').value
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
  row.lastChild.textContent=c.wording||[title(c.intended_emotion),voiceName(c.voice),'Take '+c.take_no,isLong(c)?'Long':'',c.sentence].filter(Boolean).join(' · ')
  el.append(row)
 }
 el.onchange=update;update()
}
function assignment(){
 const language=$('#inviteLang').value
 $('#inviteLink').hidden=true
 checklist($('#inviteItems'),$('#inviteKind').value==='draft'?desk.drafts.filter(x=>x.language===language&&x.english_reviewed):
 clips.filter(c=>c.source==='studio'&&c.active&&c.status==='ready'&&c.language===language))
}
$('#inviteLang').onchange=$('#inviteKind').onchange=assignment
$('#invite').onclick=async()=>{
 const r=await api('invitations',{language:$('#inviteLang').value,kind:$('#inviteKind').value,ids:checked($('#inviteItems'))})
 await refreshDesk();$('#inviteLink').hidden=false;$('#inviteLink').value=r.link;$('#inviteLink').select()
}
function renderPublications(){
 const list=$('#liveCards')
 const rounds=desk.releases.filter(r=>r.public_url)
 list.replaceChildren()
 $('#publicRounds').hidden=!rounds.length
 for(const r of rounds){
  const locale=r.language+'-IN',{name,native}=data.languages[locale]
  const card=node('article','','liveCard'),top=node('div','','between')
  card.dataset.language=r.language
  top.append(node('h3',name),node('span',r.paused?'Paused':'Live','liveStatus'+(r.paused?' paused':'')))
  const link=node('a',r.public_url.replace(/^https:\/\//,''),'publicLink')
  link.href=r.public_url;link.target='_blank';link.rel='noopener noreferrer'
  const actions=node('div','','liveActions')
  const copy=button('Copy link',async()=>{
   try{await navigator.clipboard.writeText(r.public_url);message(name+' public link copied.')}
   catch{
    const range=document.createRange()
    range.selectNodeContents(link)
    const selection=getSelection()
    selection.removeAllRanges();selection.addRange(range)
    message('Copy the selected public link.')
   }
  },'primary')
  const test=button('Test on phone',()=>{
   checkRecorder.pause()
   $('#releaseLang').value=locale
   releasePool()
   $('#showPilot').click()
  })
  test.disabled=!desk.pilots?.includes(r.language)
  if(test.disabled)test.title='No private phone test configured'
  actions.append(copy,test)
  const verb=r.paused?'Resume':'Pause'
  const toggle=button(verb,async()=>{
   const note=r.paused?'The same link will accept votes again. Saved answers and the selected recordings will stay in place.':
    'This hides '+name+' from the language picker and stops public answers, including sessions in progress. Saved answers and private tests are kept.'
   if(!await confirmCost(verb+' '+name+' voting?',note,verb+' voting'))return
   toggle.disabled=true
   try{
    const update=await api('publication/'+r.language,{paused:!r.paused,version:r.version},'PUT')
    Object.assign(r,update)
    renderPublications()
    message(name+' voting '+(update.paused?'paused.':'resumed.'))
   }catch(error){
    message(error.message,true)
    await refreshPublications()
   }finally{toggle.disabled=false}
  },'link')
  toggle.setAttribute('aria-label',verb+' '+name+' voting')
  const foot=node('div','','between')
  foot.append(node('small',native===name?'English':native),toggle)
  card.append(top,node('p',r.round_size+' per listener · '+r.pool_size+' recordings'))
  if(r.self_reported)card.append(node('small','Self-reported language · No scored checks'))
  card.append(link,actions,foot)
  list.append(card)
 }
}
async function refreshPublications(){
 const btn=$('#refreshRounds')
 btn.disabled=true
 try{
  Object.assign(desk,await api('publications'))
  renderPublications()
  releasePool()
 }finally{btn.disabled=false}
}
$('#refreshRounds').onclick=refreshPublications

function releasePool(){
 const lang=$('#releaseLang').value
 const previous={
  cards:cards(),selfReport:$('#selfReportMode').checked,reuse:$('#reuseChecks').checked,size:$('#roundSize').value,
  pool:$('#releasePool').value,selected:new Set(checked($('#releaseItems')))
 }
 const sameLanguage=editLanguage===lang
 if(editLanguage&&!sameLanguage)checkDrafts.set(editLanguage,previous)
 const draft=sameLanguage?previous:checkDrafts.get(lang)
 checkDrafts.delete(lang)
 const scenes=new Set(clips.filter(x=>x.scene_id&&x.language===lang).map(x=>x.scene_id))
 $('#releasePool').replaceChildren(new Option('Study',''),...[...scenes].map(x=>new Option('Scene · '+x.slice(0,8),x)))
 const saved=desk.releases.find(x=>x.language===lang.slice(0,2))
 $('#roundSize').disabled=$('#releasePool').disabled=!!saved?.owner_clips
 $('#showPilot').hidden=!!saved?.public_url||!(saved?.check_count||saved?.self_reported)||!desk.pilots?.includes(saved.language)
 $('#selectionTitle').textContent=saved?.owner_clips?'Published selection':'Prepare a private round'
 $('#privateEditor').hidden=$('#selectionHint').hidden=!!saved?.owner_clips
 const metrics=desk.pilot_counts?.find(x=>x.language===lang.slice(0,2))
 $('#pilotMetrics').hidden=!metrics
 $('#pilotProgress').textContent=metrics?
  [metrics.joined+' joined',saved?.self_reported?'Self-reported':metrics.passed+' passed checks',metrics.finished+' finished',
   quantity(metrics.votes,'vote')+' saved',saved?.self_reported?null:metrics.failed+' failed checks',metrics.held+' held'].filter(Boolean).join(' · '):''
 if(!sameLanguage){
  $('#roundSize').value=draft?.size||String(saved?.per_listener||15)
  setupChecks(saved,lang,draft)
 }
 listeningDesk.choiceForPilot()
 if(draft&&scenes.has(draft.pool))$('#releasePool').value=draft.pool
 $('#selfReportMode').checked=draft?.selfReport??Boolean(saved?.self_reported)
 displayMethod()
 $('#savedRelease').textContent=!saved?'No round saved yet.':saved.invalid?'Previous selection needs review.':
  saved.owner_clips?'Published round · '+saved.round_size+' per listener from '+saved.pool_size+' clips. Phone tests stay separate from public votes.':
  'Last saved · '+saved.round_size+' per listener from '+saved.pool_size+' clips · '+new Date(saved.updated_at).toLocaleString()
 if(saved?.self_reported)$('#savedRelease').textContent+=' · Self-reported language'
 if(!saved?.owner_clips){
  $('#selectionHint').textContent='Private pilots can include active, owner-reviewed direct recordings. Public voting requires separate approval.'
  if(saved?.check_count&&!desk.pilots?.includes(saved.language))$('#savedRelease').textContent+=' · Phone access is not configured yet.'
 }
 releaseItems()
 if(!saved?.owner_clips&&!draft&&saved?.private_clips){
  for(const box of $('#releaseItems').querySelectorAll('input'))box.checked=saved.private_clips.includes(box.value)
  $('#releaseItems').onchange()
 }
 if(!saved?.owner_clips&&draft&&draft.pool===$('#releasePool').value){
  for(const box of $('#releaseItems').querySelectorAll('input'))box.checked=draft.selected.has(box.value)
  $('#releaseItems').onchange()
 }
}
// Generate the QR locally. Keep the invitation out of the address bar, logs and DOM at rest.
async function openPhonePilot(){
 const lang=location.hash.match(/^#pilot-([a-z]{2})$/)?.[1]
 if(!lang||$('#work').hidden||!data.languages[lang+'-IN'])return
 $('#releaseLang').value=lang+'-IN'
 await show('languages')
 if(location.hash!=='#pilot-'+lang||tab!=='languages')return
 $('[data-panel=launchPanel]').click()
 const card=$('#liveCards [data-language="'+lang+'"]')
 ;(card||$('#launchPanel')).scrollIntoView({block:'center'})
}
window.addEventListener('hashchange',openPhonePilot)
$('#showPilot').onclick=async()=>{
 const btn=$('#showPilot'),dialog=$('#phonePilot'),canvas=$('#pilotCode')
 const lang=$('#releaseLang').value,manual=$('#pilotManual')
 btn.disabled=true
 try{
  const {matrix,link,size}=await api('pilot/'+lang.slice(0,2),{})
  if(lang!==$('#releaseLang').value||$('#launchPanel').hidden||tab!=='languages')return
  $('#pilotTitle').textContent=data.languages[lang].name+' · Private phone test'
  const selfReport=desk.releases.find(r=>r.language===lang.slice(0,2))?.self_reported
  $('#pilotSummary').textContent='Scan with your phone camera. '+(selfReport?'Confirm your language, then listen to ':'Answer two listening questions, then listen to ')+size+' clips.'
  const scale=6,ctx=canvas.getContext('2d')
  canvas.width=canvas.height=matrix.length*scale
  ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height)
  ctx.fillStyle='black'
  matrix.forEach((row,y)=>row.forEach((bit,x)=>{if(bit)ctx.fillRect(x*scale,y*scale,scale,scale)}))
  const copy=$('#copyPilot')
  copy.onclick=async()=>{
   try{
    await navigator.clipboard.writeText(link)
    if(dialog.open)$('#pilotStatus').textContent='Private link copied.'
   }catch{
    if(!dialog.open)return
    manual.value=link;manual.hidden=false;manual.select()
    $('#pilotStatus').textContent='Copy the selected private link.'
   }
  }
  dialog.showModal()
  const timeout=setTimeout(()=>dialog.close(),120000)
  dialog.onclose=()=>{
   clearTimeout(timeout)
   canvas.width=canvas.height=0
   manual.hidden=true;manual.value=''
   copy.onclick=null;dialog.onclose=null
   $('#pilotStatus').textContent=''
  }
 }finally{btn.disabled=false}
}
$('#hidePilot').onclick=()=>$('#phonePilot').close()
window.addEventListener('pagehide',()=>$('#phonePilot').close())
function roundInfo(count){
 const requested=Number($('#roundSize').value)
 const size=$('#releasePool').value?Math.min(count,requested):requested
 return {size,needed:Math.max(0,Math.max(1,size)-count)}
}
function describeRound(count){
 const {size,needed}=roundInfo(count)
 $('#roundSummary').textContent=needed>0
  ?'Select '+quantity(needed,'more clip')+' to prepare this round.'
  :($('#selfReportMode').checked?'Listeners confirm their language, then hear ':'Each listener hears two short checks, then ')+quantity(size,'clip')+' from '+count+' selected.'
 const live=desk.releases.find(r=>r.language===$('#releaseLang').value.slice(0,2))?.owner_clips
 $('#release').disabled=checkRecorder.busy||needed>0||count>100||!!live
 if(live)$('#roundSummary').textContent='The published selection is locked. Use Test on phone for a separate test session.'
 if(count>100)$('#roundSummary').textContent='Choose up to 100 recordings.'
}
$('#roundSize').onchange=()=>describeRound(checked($('#releaseItems')).length)
function releaseItems(){
 const lang=$('#releaseLang').value
 const live=desk.releases.find(r=>r.language===lang.slice(0,2))?.owner_clips
 if(live){
  const list=$('#releaseItems')
  checklist(list,clips.filter(c=>live.includes(c.id)),describeRound)
  for(const input of list.querySelectorAll('input'))input.checked=true
  list.onchange()
  for(const button of list.querySelectorAll('button'))button.hidden=true
  for(const input of list.querySelectorAll('input'))input.disabled=true
  return
 }
 checklist($('#releaseItems'),clips.filter(c=>c.language===lang&&c.active&&['studio','audition'].includes(c.source)&&c.status==='ready'&&c.duration<=30&&emotions.includes(c.intended_emotion)&&!/[<\[]/.test(c.sentence)&&(c.scene_id||'')===$('#releasePool').value&&
 (!c.draft_id||desk.drafts.some(d=>d.id===c.draft_id&&d.revision===c.draft_revision&&d.english_reviewed&&d.native_reviewed))&&
 ((c.reviewed&&!c.draft_id&&!c.scene_id&&!desk.items.some(x=>x.target===c.id&&x.decision==='revise'))||
 (c.source==='studio'&&((lang==='ta-IN'&&c.reviewed)||desk.items.find(x=>x.target===c.id&&x.decision)?.decision==='approved')))),describeRound)
}

const cards=()=>Array.from($('#questions').children)
// Hold each language's unfinished cards only for this signed-in tab.
const checkDrafts=new Map()
let editLanguage=''
function hasDraftAudio(){
 return checkRecorder.busy||cards().some(checkRecorder.file)||
  [...checkDrafts.values()].some(draft=>draft.cards.some(checkRecorder.file))
}
window.addEventListener('beforeunload',event=>{
 if(hasDraftAudio()){event.preventDefault();event.returnValue=true}
})
function discardCheckDrafts(){
 for(const draft of checkDrafts.values())draft.cards.forEach(checkRecorder.dispose)
 checkDrafts.clear()
 cards().forEach(checkRecorder.dispose)
}
function editorChanged(){
 const ready=cards().filter(checkRecorder.file).length
 $('#recordingCount').textContent=ready+' of '+cards().length+' recordings ready'
 $('#backupChecks').disabled=!ready
 $('#humanOK').checked=false
 $('#addQuestion').disabled=cards().length>=8
 $('#removeQuestion').hidden=cards().length<=4
}
// Keep provenance attached to the imported file. A retake is a new recording.
const sourcedFiles=new WeakMap()
// Preserve the exact source text for offline review matching and backups.
function englishQuestion(text=''){
 const split=text.indexOf(' · ')
 if(split<0||!/[\u0900-\u0dff]/u.test(text.slice(0,split)))return text
 return text.slice(split+3).trim()||text
}
function addQuestion(item={}){
 const index=cards().length+1
 const card=node('details','','checkCard'),heading=node('summary'),body=node('div','','stack')
 card.open=index===1
 const script=node('label','Line to record · private'),line=node('textarea','','promptLine')
 line.lang=editLanguage==='od-IN'?'or-IN':editLanguage
 line.rows=4;line.maxLength=1000;line.value=item.line||''
 const sourceNote=node('p','','draftNote')
 script.append(line);body.append(sourceNote,script,checkRecorder.mount(card,index,update))
 if(item.fleurs)sourcedFiles.set(item.wav,{fleurs:item.fleurs,review:item.review,question:item.question})
 const prompt=node('label','Question for listeners · English'),question=node('textarea','','prompt')
 question.rows=2;question.maxLength=160;question.lang='en';question.value=englishQuestion(item.question)
 prompt.append(question);body.append(prompt)
 const format=node('label','Answer format'),kind=node('select','','answerKind')
 kind.add(new Option('Number','number'));kind.add(new Option('Time','time'))
 kind.value=item.kind||'number'
 format.append(kind);body.append(format)
 const label=node('label','Correct answer · private'),answer=node('input','','answerKey')
 label.append(answer);body.append(label)
 function setKind(value){
  const clock=kind.value==='time'
  answer.type=clock?'time':'text'
  answer.inputMode=clock?'':'numeric'
  answer.maxLength=9;answer.autocomplete='off';answer.required=true
  answer.pattern=/\p{Nd}{1,9}/u.source
  answer.value=value||''
 }
 setKind(item.answer)
 kind.onchange=()=>{setKind('');update()}
 function update(){
  const file=checkRecorder.file(card)
  const source=sourcedFiles.get(file)
  const matched=source?.review&&englishQuestion(source.review.question)===question.value.trim()&&
    kind.value==='number'&&comparable(source.review.answer)===comparable(answer.value)
  sourceNote.hidden=!source
  sourceNote.textContent=source?'Google FLEURS · CC BY 4.0 · '+(matched?'Review matched':'Needs a matching listening review'):''
  script.hidden=!!source
  heading.textContent='Question '+index+' · '+(source&&!matched?'Review needed':file?'Ready':'Record a line')
  card.classList.toggle('hasTake',!!file)
  editorChanged()
 }
 question.autocomplete='off'
 card.oninput=update
 card.append(heading,body);$('#questions').append(card)
 if(item.wav)checkRecorder.restore(card,item.wav)
 else update()
}
function resetCards(items=Array.from({length:4},()=>({}))){
 cards().forEach(checkRecorder.dispose)
 $('#questions').replaceChildren()
 items.forEach(addQuestion)
}
function setupChecks(saved,lang,draft){
 checkRecorder.pause()
 editLanguage=lang
 const reuse=Boolean(saved?.check_count)&&(draft?.reuse??true)
 $('#reuseCheckLabel').hidden=!reuse
 $('#reuseChecks').checked=reuse
 $('#checkEditor').hidden=reuse
 $('#checkSheet').value=''
 $('#questions').replaceChildren(...(draft?.cards||[]))
 if(!draft)resetCards()
 editorChanged()
}
$('#reuseChecks').onchange=()=>{
 checkRecorder.pause()
 $('#checkEditor').hidden=$('#reuseChecks').checked
 editorChanged()
}
$('#releaseLang').onchange=()=>{if(desk)releasePool()}
function displayMethod(){
 const enabled=desk.self_report_languages?.includes($('#releaseLang').value.slice(0,2))&&!$('#releasePool').value
 $('#selfReportLabel').hidden=!enabled
 if(!enabled)$('#selfReportMode').checked=false
 $('#checkedMode').hidden=$('#selfReportMode').checked
}
$('#selfReportMode').onchange=()=>{
 checkRecorder.pause()
 displayMethod()
 describeRound(checked($('#releaseItems')).length)
}
$('#releasePool').onchange=()=>{displayMethod();releaseItems()}
$('#addQuestion').onclick=()=>{
 if(cards().length>=8)return
 addQuestion();cards().at(-1).open=true
}
$('#removeQuestion').onclick=()=>{
 if(cards().length>4&&confirm('Remove the last question from this draft?')){
  const card=cards().at(-1);checkRecorder.dispose(card);card.remove();editorChanged()
 }
}
// Restore a complete file before removing any existing cards. Never import approval.
const draftFormat='bhaavcheck-audio-draft-v2'
function readKey(item,draft,legacy){
 const {choices,kind,answer}=item
 // Only a legacy sheet or a v1 backup has a one-based choice index.
 if(legacy){
  if(!Array.isArray(choices)||choices.length!==4||
     !choices.every(value=>typeof value==='string'&&value.length<=160)||
     !([1,2,3,4].includes(answer)||(draft&&answer===null)))throw Error()
  const value=choices[answer-1]?.trim()||''
  const clock=value.match(/^([01]?\d|2[0-3])[:.]([0-5]\d)$/)
  if(clock)return {kind:'time',answer:clock[1].padStart(2,'0')+':'+clock[2]}
  return {kind:'number',answer:/^\p{Nd}{1,9}$/u.test(value)?value:''}
 }
 if(choices!==undefined||!['number','time'].includes(kind)||typeof answer!=='string')throw Error()
 const pattern=kind==='time'?/^(?:[01]\d|2[0-3]):[0-5]\d$/:/^\p{Nd}{1,9}$/u
 if(!pattern.test(answer)&&!(draft&&!answer))throw Error()
 return {kind,answer}
}
function draftWav(encoded,lang,index){
 if(typeof encoded!=='string'||encoded.length>5333336)throw Error()
 const raw=atob(encoded)
 if(raw.length>4000000||raw.slice(0,4)!=='RIFF'||raw.slice(8,12)!=='WAVE')throw Error()
 const bytes=new Uint8Array(raw.length)
 for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i)
 return new File([bytes],lang+'-check-'+(index+1)+'.wav',{type:'audio/wav'})
}
function parseSheet(data,size){
 if(data.format==='bhaavcheck-listening-review-v1'){
  if(size>64000||data.language!==$('#releaseLang').value.slice(0,2)||!Array.isArray(data.checks)||
     data.checks.length<4||data.checks.length>8)throw Error()
  return {report:data.checks}
 }
 const oldDraft=data.format==='bhaavcheck-audio-draft-v1'
 const draft=data.format===draftFormat||oldDraft
 if(!draft&&data.format!==undefined)throw Error()
 const okText=value=>typeof value==='string'&&value.length<=160&&(draft||value.trim())
 if(data.language!==$('#releaseLang').value.slice(0,2)||!Array.isArray(data.checks)||
    data.checks.length<4||data.checks.length>8||(!draft&&size>64000))throw Error()
 const legacy=oldDraft||(!draft&&data.checks[0].choices!==undefined)
 const items=data.checks.map((item,i)=>{
  const {line,question,recording}=item
  if(!okText(question)||(!draft&&recording!==undefined)||
      (line!==undefined&&(typeof line!=='string'||line.length>1000)))throw Error()
  const wav=draft&&recording!==null?draftWav(recording,data.language,i):null
  const fleurs=item.fleurs
  if(fleurs!==undefined&&(!wav||oldDraft||item.kind!=='number'||
    fleurs.locale!==(data.language==='en'?'en_us':(data.language==='od'?'or':data.language)+'_in')||
    !/^\d{1,24}\.wav$/.test(fleurs.file)||!/^[a-f0-9]{64}$/.test(fleurs.sha256)))throw Error()
  return {line,question,wav,fleurs,...readKey(item,draft,legacy)}
 })
 return {items,draft,legacy}
}
// Compare supported native digits with the owner's decimal key without sending either file.
function comparable(value){
 const zeroes=Array.from('0०০੦૦୦௦౦೦൦',digit=>digit.codePointAt(0))
 return value.replace(/\p{Nd}/gu,digit=>{
  const code=digit.codePointAt(0)
  const base=zeroes.find(z=>code>=z&&code<z+10)
  return base===undefined?digit:String(code-base)
 }).replace(/^0+(?=\d+$)/,'')
}
$('#checkSheet').onchange=async event=>{
 const picker=event.target,files=Array.from(picker.files)
 if(!files.length)return
 try{
  if(files.length>2||files.some(f=>f.size>44000000))throw Error()
  const sheets=await Promise.all(files.map(async file=>parseSheet(JSON.parse(await file.text()),file.size)))
  if(files.some((file,i)=>picker.files[i]!==file))return
  const paired=sheets.length===2
  const {items,draft,legacy}=sheets.find(s=>s.draft)||sheets[0]
  const report=sheets.find(s=>s.report)?.report
  if(report){
   if(!draft||legacy||!paired||items.length!==report.length)
    return message('Select the private FLEURS draft and matching review together.',true)
   const issues=[]
   for(const [i,item] of items.entries()){
    const review=report[i]
    if(!item.fleurs||review?.clear!==true||review.question!==item.question||
       review.sha256!==item.fleurs.sha256||typeof review.answer!=='string'||
       comparable(review.answer)!==comparable(item.answer)){
     issues.push(i+1);continue
    }
    const digest=await crypto.subtle.digest('SHA-256',await item.wav.arrayBuffer())
    if(Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join('')!==review.sha256)throw Error()
    item.review={question:item.question,answer:review.answer,sha256:review.sha256,clear:true}
   }
   if(issues.length){
    const notes=issues.map(n=>typeof report[n-1]?.note==='string'&&report[n-1].note.trim()
     ?'Line '+n+' — '+report[n-1].note.slice(0,250):'').filter(Boolean)
    return message('Review needs follow-up on line '+issues.join(', ')+'. Your current draft is unchanged. '+notes.join(' '),true)
   }
  }else if(paired){
   const reference=sheets.find(s=>!s.draft)?.items
   if(!reference||!draft||sheets.some(s=>s.legacy)||reference.length!==items.length)
    return message('Select one new owner sheet and one matching speaker draft.',true)
   const issues=[]
   items.forEach(({line,question,kind,answer,wav},i)=>{
    const key=reference[i]
    if(!wav||!answer||line!==key.line||question!==key.question||kind!==key.kind||
       comparable(answer)!==comparable(key.answer))issues.push(i+1)
   })
   if(issues.length)return message('Check with the speaker before importing. Review line '+issues.join(', ')+'. Your current draft is unchanged.',true)
  }
  if(files.some((file,i)=>picker.files[i]!==file))return
  if((checkRecorder.busy||cards().some(c=>checkRecorder.file(c)||
     c.querySelector('.prompt').value||c.querySelector('.promptLine').value||c.querySelector('.answerKey').value))&&
     !confirm('Replace these draft questions and discard their unsaved recordings?'))return
  resetCards(items)
  message(report?'Fluent review matches all recordings and answers. Confirm the reviewer before saving.':
    items.some(item=>item.fleurs)?'FLEURS preview. Select this draft and the completed listening review together to prepare for saving.':
    paired?'All answers and scripts match. Listen to each recording and confirm fluent review.':
    legacy?'Older format loaded. Check or enter each number or time before saving.':
    draft?'Draft restored. Verify each recording and answer before saving.':'Questions loaded. Record each line or choose a WAV.')
 }catch{message('Choose a valid question sheet or draft for the selected language.',true)}
 finally{if(picker.files[0]===files[0])picker.value=''}
}
function encodeWav(file,index){
 return new Promise((resolve,reject)=>{
  const reader=new FileReader()
  reader.onload=()=>resolve(reader.result.split(',')[1])
  reader.onerror=()=>reject(Error('Could not read question '+(index+1)+'.'))
  reader.readAsDataURL(file)
 })
}
async function readCheck(card,index,draft=false){
 const file=checkRecorder.file(card)
 const question=card.querySelector('.prompt').value.trim()
 const kind=card.querySelector('.answerKind').value
 const key=card.querySelector('.answerKey'),answer=key.value.trim()
 if(!draft&&(!file||file.size>4000000||!question||!key.validity.valid||!answer)){
  card.open=true;card.scrollIntoView({block:'center'})
  throw Error('Complete question '+(index+1)+' with a recording, a question and a valid number or time.')
 }
 const check={question,kind,answer,recording:file?await encodeWav(file,index):null}
 const source=sourcedFiles.get(file)
 if(source){
  check.fleurs=source.fleurs
  if(question===englishQuestion(source.question))check.question=source.question
  if(!draft){
   if(!source.review||kind!=='number'||source.review.question!==check.question||comparable(source.review.answer)!==comparable(answer))
    throw Error('Question '+(index+1)+' needs a matching FLEURS listening review.')
   check.review=source.review
  }
 }
 if(draft)check.line=card.querySelector('.promptLine').value.trim()
 return check
}
$('#backupChecks').onclick=async()=>{
 if(checkRecorder.busy)return
 const language=$('#releaseLang').value.slice(0,2)
 const checks=await Promise.all(cards().map((card,i)=>readCheck(card,i,true)))
 const backup=JSON.stringify({format:draftFormat,language,checks})
 const link=node('a')
 link.href=URL.createObjectURL(new Blob([backup],{type:'application/json'}))
 link.download='BhaavCheck-'+language+'-private-draft.json'
 link.click()
 setTimeout(()=>URL.revokeObjectURL(link.href),30000)
}
$('#release').onclick=async()=>{
 if(checkRecorder.busy)return message('Stop recording before saving.')
 const ids=checked($('#releaseItems'))
 const {size,needed}=roundInfo(ids.length)
 if(needed>0||ids.length>100)return message('Check the number of selected recordings.')
 const self_reported=$('#selfReportMode').checked
 if(!self_reported&&!$('#humanOK').checked)return message('Confirm that a fluent speaker reviewed the language checks.')
 const per_listener=Number($('#roundSize').value),reuse_checks=!self_reported&&$('#reuseChecks').checked
 const language=$('#releaseLang').value.slice(0,2),scene=$('#releasePool').value||null
 const save=$('#release')
 const controls=$('#launchPanel')
 controls.inert=true
 save.disabled=true
 try{
  const listening_id=!self_reported&&$('#hostedChecks').checked?$('#hostedChecks').value:undefined
  const checks=self_reported||reuse_checks||listening_id?null:await Promise.all(cards().map((card,i)=>readCheck(card,i)))
  if(!confirm('Replace the private '+language+' selection? Each listener '+(self_reported?'confirms their language and hears ':'gets two checks and ')+size+' of '+ids.length+' clips.'))return
  save.textContent='Saving privately…'
  await api('release',{language,listening_id,per_listener,reuse_checks,checks,ids,human_reviewed:!self_reported,...(self_reported?{self_reported}:{}),scene})
  if(!self_reported&&!reuse_checks&&!listening_id){
   cards().forEach(checkRecorder.dispose)
   $('#questions').replaceChildren()
   editLanguage=''
  }
  message('Saved private selection. Launch permissions are unchanged.');await refreshDesk()
 }finally{
  controls.inert=false
  save.textContent='Save private selection'
  describeRound(checked($('#releaseItems')).length)
 }
}
