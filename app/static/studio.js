const $=s=>document.querySelector(s)
const emotions=['happy','sad','angry','fear','neutral']
const quantity=(n,word)=>n+' '+word+(n===1?'':'s')
const title=s=>s[0].toUpperCase()+s.slice(1)
const voiceName=s=>(s||'').split('_').filter((part,i)=>part&&(i!==1||part.length!==2)).map(title).join(' · ')
const libraryDate=new Intl.DateTimeFormat('en-IN',{day:'numeric',month:'short',hour:'numeric',minute:'2-digit'})
const date=c=>Number.isFinite(Date.parse(c.created_at))?libraryDate.format(new Date(c.created_at)):''
const local=c=>c.source==='local'
const isLong=c=>c.duration>=10
function trace(c){
 const line=node('div','','trace')
 if(isLong(c))line.append(node('span','Long','longMark'))
 line.append(node('small','Request ID'), node('code',c.request_id||'Unavailable'))
 if(c.request_id)line.append(button('Copy',async()=>{
   try{await navigator.clipboard.writeText(c.request_id);message('Request ID copied.')}
   catch{message('Select the ID to copy it manually.')}
 },'link'))
 return line
}
const reviewedLabel=c=>c.notes?.startsWith('Owner-authorized bulk selection')?'Bulk approved':'Reviewed ✓'
const auditionLabel=c=>c.reviewed?'Voice audition':'Private audition'
let archiveMode=false
const pending=c=>!c.archived&&c.status==='ready' && c.active && !c.reviewed
const issues=c=>[...c.flags,...c.warnings,c.error,c.stt_error,
  c.missing.length?'Missing: '+c.missing.join(' '):'',c.extra.length?'Extra: '+c.extra.join(' '):''].filter(Boolean)
let csrf, data, clips=[], tab, selected='', focusId='', busy=false, timer
function node(tag,text='',cls=''){
 const e=document.createElement(tag)
 e.textContent=text
 e.className=cls
 return e
}
function button(text,action,cls=''){
 const el=node('button',text,cls)
 el.type='button'
 el.onclick=action
 return el
}
function choice(value,checked){
 const el=node('label'),box=node('input')
 box.type='checkbox'
 box.value=value
 box.checked=checked
 el.append(box,title(value))
 return el
}
const checked=el=>Array.from(el.querySelectorAll('input:checked'),e=>e.value)
function message(text,keep=false){
 clearTimeout(timer)
 $('#message').textContent=text
 $('#message').hidden=!text
 if(!keep)timer=setTimeout(()=>$('#message').hidden=true,4000)
}
async function api(path,body,method=body?'POST':'GET',recent=false){
 if(method!=='GET'&&!path.startsWith('research-agent/'))window.clearReports?.()
 const r=await fetch('/api/admin/'+path,{method,headers:{'Content-Type':'application/json','X-CSRF-Token':csrf||'',...(recent?{'X-Studio-View':'recent'}:{})},body:JSON.stringify(body)})
 if(r.status===401&&path!=='login')location.reload()
 if(!r.ok)throw Error((await r.json().catch(()=>({}))).detail||'Could not reach the studio. Refresh and retry.')
 return r.json()
}
window.onunhandledrejection=e=>message(e.reason.message||'Something went wrong. Please retry.',true)
function confirmCost(heading,text,label){
 const d=$('#confirm')
 $('#confirmTitle').textContent=heading
 $('#confirmText').textContent=text
 $('#approve').textContent=label
 $('#approve').onclick=()=>d.close('yes')
 $('#cancel').onclick=()=>d.close('no')
 d.returnValue=''
 d.showModal()
 return new Promise(resolve=>d.onclose=()=>resolve(d.returnValue==='yes'))
}
function groups(list){
 const map=new Map()
 for(const c of list){
  if(!map.has(c.experiment_id))map.set(c.experiment_id,[])
  map.get(c.experiment_id).push(c)
 }
 return map
}
function counts(){
 const picker=$('#recordingLanguage'),current=picker.value
 const available=new Set(clips.map(c=>c.language))
 const name=code=>data.languages[code]?.name||code
 picker.replaceChildren(new Option('All languages',''))
 for(const code of [...available].sort((a,b)=>name(a).localeCompare(name(b)))){
  picker.add(new Option(name(code),code))
 }
 if(available.has(current))picker.value=current
 $('#stats').textContent=quantity(groups(clips).size,'experiment')+' · '+quantity(clips.filter(c=>c.status==='ready').length,'recording')+' · '+clips.filter(c=>issues(c).length).length+' flagged'
 $('#archiveCount').textContent=clips.filter(c=>c.archived).length
 const waiting=clips.filter(pending)
 $('#count').textContent=waiting.length
 $('#count').hidden=!waiting.length
 const scope=$('#scope'),prev=scope.value,priorLabel=scope.selectedOptions[0]?.textContent
 scope.replaceChildren(new Option('All pending takes',''))
 for(const language of new Set(clips.filter(c=>c.source==='audition').map(c=>c.language))){
  const items=clips.filter(c=>c.source==='audition'&&c.language===language)
  const name=data.languages[language]?.name||language
  scope.add(new Option(name+' · private auditions · '+items.filter(pending).length+' pending','audition-'+language))
 }
 for(const [id,rows] of groups(waiting)){
  const c=rows[0]
  scope.add(new Option(voiceName(c.voice)+' · '+c.sentence+' · '+date(c),id))
 }
 if(prev&&!Array.from(scope.options).some(o=>o.value===prev))scope.add(new Option(priorLabel,prev))
 scope.value=prev
}
async function load(recent=false){
 const [db,files]=await Promise.all([api('library',undefined,'GET',recent),api('local')])
 data=db
 clips=[...db.clips,...files.filter(c=>!db.clips.some(x=>x.source===c.experiment_id.slice(6)))].sort((a,b)=>b.created_at.localeCompare(a.created_at))
 $('#storage').textContent=data.remote?'Private Supabase · Local files stay on this device':'Local storage'
 configureLanguages()
 configureSounds()
 creationQueue.sync(data.pending_creation||[])
 $('#sttLabel').hidden=!data.stt
 counts()
 preview()
}
async function start(session){
 csrf=session.csrf
 if(session.explore){window.guestCounterEnabled=true;guestUsage()}
 $('#loading').hidden=true
 $('#login').hidden=session.owner
 if(!session.owner){
  if(session.explore){
   $('#workspaceLabel').textContent='BhaavCheck · Research workbench'
   $('#exploreEntry').hidden=false
  }
  if(!session.explore||location.hash==='#signin')$('#password').focus()
  return
 }
 $('#loading').hidden=false
 $('#loading').textContent='Loading your private library…'
 if(location.pathname==='/results')window.prepareOverview?.()
 try{await load(true)}catch(err){$('#loading').textContent='Unable to load recordings. Reload to retry.';throw err}
 $('#loading').hidden=$('#login').hidden=true
 $('#work').hidden=$('nav').hidden=$('#logout').hidden=false
 if(/^#audition-[a-z]{2}$/.test(location.hash)){
  const scope=$('#scope')
  scope.value=location.hash.slice(1)+'-IN'
  if(scope.value)return show('queue')
 }
 if(location.hash==='#pending-creation')return creationQueue.open()
 if(/^#listening-[a-z]{2}$/.test(location.hash))return listeningDesk.openInvitation()
 if(/^#pilot-[a-z]{2}$/.test(location.hash)&&data.languages[location.hash.slice(-2)+'-IN'])return openPhonePilot()
 if(location.pathname.startsWith('/scene/'))return show('scenes')
 if(location.pathname==='/results')return show('results')
 if(!clips.length&&creationQueue.count)return creationQueue.open()
 show(clips.length?'library':'new')
 // One bounded read for the default report while the owner browses the library.
 if(data.remote&&clips.length&&!document.hidden)window.prepareOverview?.()
}
$('#login').onsubmit=async e=>{
 e.preventDefault()
 const auth=await api('login',{password:$('#password').value})
 $('#password').value=''
 message('')
 await start(auth)
}
$('#logout').onclick=async()=>{
 if(hasDraftAudio()&&!confirm('Sign out and discard unsaved question recordings?'))return
 checkRecorder.pause();stop()
 await api('logout',{})
 discardCheckDrafts()
 location.reload()
}
function show(next){
 checkRecorder.pause()
 stop()
 if(tab==="results")pauseResults()
 tab=next
 for(const el of document.querySelectorAll('section'))el.hidden=el.id!==next
 for(const b of document.querySelectorAll('nav button')){
  b.classList.toggle('selected',b.dataset.tab===next)
  b.setAttribute('aria-current',b.dataset.tab===next?'page':'false')
 }
 if(next==='library'){creationQueue.selectPane(false);render()}
 if(next==='queue')review()
 if(next==='results')findings()
 if(next==='scenes')loadScenes()
 window.scrollTo(0,0)
 if(next==='languages')return refreshDesk()
}
for(const b of document.querySelectorAll('[data-tab]'))b.onclick=()=>{focusId='';$('#scope').value='';show(b.dataset.tab)}
$('#refresh').onclick=async()=>{
 $('#refresh').disabled=true
 try{window.clearReports?.();await load();render();message('Library updated.')}finally{$('#refresh').disabled=false}
}

// Fetch a clip once for both the waveform and playback. Keep a small in-memory cache.
const sounds=new Map()
let active,sequence=0
function stop(){
 sequence++
 if(active){active.pause();active=null}
}
async function sound(id){
 if(!sounds.has(id)){
  const promise=(async()=>{
   const response=await fetch('/api/admin/clips/'+id+'/audio')
   if(!response.ok)throw Error('Audio unavailable. Try again.')
   const blob=await response.blob()
   const samples=(await new OfflineAudioContext(1,1,22050).decodeAudioData(await blob.arrayBuffer())).getChannelData(0)
   const peaks=Array.from({length:140},(_,i)=>{
    let peak=0
    for(let j=Math.floor(i*samples.length/140);j<Math.floor((i+1)*samples.length/140);j++)peak=Math.max(peak,Math.abs(samples[j]))
    return peak
   })
   const max=Math.max(.001,...peaks)
   return {blob,peaks:peaks.map(v=>3+45*Math.sqrt(v/max))}
  })()
  sounds.set(id,promise)
  promise.catch(()=>sounds.delete(id))
  if(sounds.size>18)sounds.delete(sounds.keys().next().value)
 }
 return sounds.get(id)
}
function player(c){
 const el=$('#player').content.firstElementChild.cloneNode(true)
 const get=s=>el.querySelector(s),btn=get('button'),canvas=get('canvas'),slider=get('input'),audio=new Audio()
 el.dataset.clip=c.id
 const name='Take '+c.take_no
 get('strong').textContent=name
 slider.max=c.duration
 slider.setAttribute('aria-label','Seek '+name)
 btn.setAttribute('aria-label','Play '+name)
 get('time').textContent=c.duration.toFixed(2)+'s'
 let peaks,blob
 function draw(){
  if(!peaks)return
  const ctx=canvas.getContext('2d')
  ctx.clearRect(0,0,700,104)
  peaks.forEach((v,i)=>{
   ctx.fillStyle=i/140<Number(slider.value)/c.duration?'#dd5423':'#707596'
   ctx.fillRect(5*i,52-v,3,2*v)
  })
 }
 async function prepare(){
  try{
   const item=await sound(c.id)
   blob=item.blob
   peaks=item.peaks
   draw()
   btn.textContent='▶'
  }catch(err){btn.textContent='↻';btn.title=err.message}
 }
 btn.textContent='▶'
 // Avoid launching a storage request for every track while stepping through batches.
 setTimeout(()=>{if(el.isConnected&&!el.closest('[hidden]')&&!blob)prepare()},180)
 slider.oninput=()=>{if(audio.src)audio.currentTime=Number(slider.value);draw()}
 audio.ontimeupdate=()=>{
  slider.value=audio.currentTime
  get('time').textContent=(audio.ended?c.duration:audio.currentTime).toFixed(2)+'s'
  draw()
 }
 audio.onpause=audio.onplay=()=>{
  btn.textContent=audio.paused?'▶':'Ⅱ'
  btn.setAttribute('aria-label',(audio.paused?'Play ':'Pause ')+name)
  el.classList.toggle('playing',!audio.paused)
 }
 async function play(token,next){
  if(!blob)await prepare()
  if(!el.isConnected||token!==sequence)return
  if(!blob){message('Could not load the recording. Try again.');return}
  active=audio
  if(!audio.src){
   const url=URL.createObjectURL(blob)
   audio.onloadeddata=()=>URL.revokeObjectURL(url)
   audio.src=url
  }
  audio.currentTime=next||Number(slider.value)>=c.duration-.01?0:Number(slider.value)
  audio.onended=()=>{if(token===sequence&&next)next()}
  try{await audio.play()}catch(e){if(e.name!=='AbortError')message('Playback blocked. Tap play to retry.')}
 }
 btn.onclick=()=>{
  const wasPlaying=!audio.paused
  stop()
  if(!wasPlaying)play(sequence)
 }
 el.playTake=play
 return el
}
function openReview(c){
 focusId=c.id
 const scope=$('#scope')
 if(!Array.from(scope.options).some(o=>o.value===c.experiment_id)){
  scope.add(new Option(voiceName(c.voice)+' · '+c.sentence+' · '+date(c),c.experiment_id))
 }
 scope.value=c.experiment_id
 show('queue')
}
let emotion=''
let currentBatches
function render(keepPlaying=false,reuseList=false){
 const old=new Map()
 if(keepPlaying===true){
  for(const track of document.querySelectorAll('#experiment .track[data-clip]'))old.set(track.dataset.clip,track)
 }else stop()
 const list=$('#batches'),panel=$('#experiment')
 panel.replaceChildren()
 if(!reuseList){
  const filter=archiveMode?'':$('#state').value,query=$('#search').value.trim().toLowerCase()
  const language=$('#recordingLanguage').value,mood=$('#emotion').value
  const results=clips.filter(c=>
   Boolean(c.archived)===archiveMode&&(!language||c.language===language)&&
   (!mood||c.intended_emotion===mood)&&
   (!query||(c.sentence+' '+c.voice+' '+c.intended_emotion+' '+(c.request_id||'')).toLowerCase().includes(query))&&
   (!filter||({Long:isLong(c),Flagged:issues(c).length,Pending:pending(c),Reviewed:c.reviewed,Inactive:!c.active,Failed:c.status==='failed',Queued:c.status==='queued'})[filter]))
  currentBatches=groups(results)
  if(!currentBatches.has(selected))selected=currentBatches.keys().next().value
  const entries=[...currentBatches]
  list.replaceChildren()
  list.scrollTop=list.scrollLeft=0
  const position=entries.findIndex(([id])=>id===selected)
  let offset=Math.max(0,Math.floor(position/40)*40)
  let start=offset
  const earlier=button('Show earlier experiments',()=>{
   const limit=start
   start=Math.max(0,start-40)
   earlier.remove()
   list.prepend(cards(entries.slice(start,limit)))
   if(start)list.prepend(earlier)
  },'link moreBatches')
  if(start)list.append(earlier)
  const more=button('Load more experiments',()=>appendPage(),'link moreBatches')
  function cards(page){
   const fragment=document.createDocumentFragment()
   for(const [id,batch] of page){
    const c=batch[0]
    const b=button('',()=>{
     list.querySelector('.active')?.classList.remove('active')
     b.classList.add('active')
     selected=id;emotion='';render(false,true)
     if(innerWidth<761)panel.scrollIntoView({block:'start'})
    },'batch'+(id===selected?' active':''))
    const labels=[...new Set(batch.map(c=>title(c.intended_emotion)))].join(' · ')
    b.append(node('small',(batch.some(isLong)?'Long · ':'')+labels,'kicker'),node('strong',c.sentence),node('small',voiceName(c.voice)),node('small',quantity(batch.length,'take')+' · '+date(c)))
    fragment.append(b)
   }
   return fragment
  }
  function appendPage(){
   more.remove()
   const fragment=cards(entries.slice(offset,offset+40))
   offset+=40
   if(offset<entries.length){
    more.textContent='Show more · '+(entries.length-offset)+' remaining'
    fragment.append(more)
   }
   list.append(fragment)
  }
  appendPage()
  list.onscroll=()=>{
   if(!more.isConnected)return
   const nearEnd=innerWidth<761?list.scrollWidth-list.scrollLeft-list.clientWidth<400:list.scrollHeight-list.scrollTop-list.clientHeight<500
   if(nearEnd)appendPage()
  }
  if(position>0){
   const target=list.querySelector('.active')
   if(target){
    list.scrollTop=target.offsetTop-list.firstElementChild.offsetTop
    list.scrollLeft=target.offsetLeft-list.firstElementChild.offsetLeft
   }
  }
 }
 const batches=currentBatches
 if(!selected){
  if(archiveMode&&!clips.some(c=>c.archived)){
   panel.append(node('h2','Archive is empty'),node('p','No unselected auditions are archived.'))
   return
  }
  panel.append(node('h2',clips.length?'No matching takes':'Start with one sentence'),button(clips.length?'Clear filters':'Create an experiment',()=>{resetFilters();clips.length?render():show('new')},'link'))
  return
 }
 const batch=batches.get(selected),c=batch[0]
 const heading=node('div','','between')
 heading.append(node('span',voiceName(c.voice)+' · '+data.languages[c.language].name,'kicker'),node('span',c.source==='audition'?auditionLabel(c):local(c)?'Local only':data.remote?'Private Supabase':'Local storage','pill'))
 const text=node('h3',c.sentence)
 text.lang=c.language
 panel.append(heading,text)
 const blockedWording=c.draft_id&&(!c.english_reviewed||c.needs_changes)
 if(c.draft_id){
  const wording=node('div','','tools')
  const badge=creationQueue.reviewBadge({...c,stale:!c.english_reviewed},'Native review needed for voting')
  wording.append(node('small','Wording · v'+c.draft_revision),badge)
  if(blockedWording)wording.append(node('small','Check the current wording in Languages.'))
  panel.append(wording)
 }
 panel.append(node('small',date(c)+' · '+(archiveMode?'Archived · Unreviewed':batch.filter(pending).length+' pending review')))
 const labels=[...new Set(batch.map(x=>x.intended_emotion))]
 if(!labels.includes(emotion))emotion=labels[0]
 const bar=node('div','','tools')
 for(const value of labels)bar.append(button(title(value),()=>{emotion=value;render(false,true)},value===emotion?'selected':''))
 panel.append(bar)
 if(c.comparison||c.source==='audition'){
  const other=clips.find(x=>x.voice!==c.voice&&x.intended_emotion===emotion&&
   (c.comparison?x.comparison===c.comparison:
    x.source==='audition'&&x.active&&x.status==='ready'&&x.language===c.language&&x.sentence===c.sentence))
  if(other)panel.append(button('Compare '+title(emotion)+' with '+voiceName(other.voice)+' →',()=>{
   stop();resetFilters();creationQueue.selectPane(false,!!other.archived);emotion=other.intended_emotion;selected=other.experiment_id;render()
  },'link'))
 }
 const tracks=[]
 for(const item of batch.filter(x=>x.intended_emotion===emotion)){
  if(item.status!=='ready'){
   const row=node('div','','track')
   row.append(node('strong','Take '+item.take_no),node('small',item.error||title(item.status)))
   if(item.source!=='audition'&&!busy&&data.tts&&!blockedWording&&['failed','queued'].includes(item.status)){
    row.append(button(item.error?'Retry':'Generate',async()=>{
     if(await confirmCost('Generate one take?',item.sentence+'\nOne paid speech request.','Generate'))await generate([item],false)
    },'link'))
   }
   panel.append(row)
   continue
  }
  if(old.has(item.id)){
   const track=old.get(item.id)
   panel.append(track,trace(item))
   tracks.push(track)
   continue
  }
  const track=player(item)
  const action=item.archived?button('Restore to Review',async()=>{
   action.disabled=true
   try{
    await api('archive/'+encodeURIComponent(item.id)+'/restore',{request_id:item.request_id})
    item.archived=false
    counts()
    if(tab==='library')render()
    message('Restored to Review. The take is still unreviewed.')
   }finally{action.disabled=false}
  },'review'):button(!item.active?'Inactive':item.reviewed?reviewedLabel(item):issues(item).length?'Flagged':'Review →',()=>openReview(item),'review'+(item.reviewed?' reviewed':''))
  track.append(action)
  tracks.push(track)
  panel.append(track,trace(item))
 }
 const foot=node('div','','info')
 if(tracks.length>1)foot.append(button('▶  Play all',()=>{
  stop()
  const token=sequence
  let i=0
  function next(){if(i<tracks.length)tracks[i++].playTake(token,next)}
  next()
 },'link'))
 foot.append(node('small',local(c)?'Audio and notes stay on this computer.':''))
 if(local(c))foot.append(button('Blind listen ↗',()=>location.href='/lab'))
 if(c.source!=='audition'&&!c.scene_id&&!blockedWording)foot.append(button('Reuse settings',()=>{
  $('#sentence').value=c.sentence
  clearDraft();selectLanguage(c.language);$('#voicePlan').value='single';$('#voice').value=c.voice
  $('#placement').value=c.per_sentence?'sentence':'passage'
  draftId=c.draft_id||null;draftRevision=c.draft_revision||null;$('#pair').value=c.pair_group||''
  const original=clips.filter(x=>x.experiment_id===selected)
  $('#takes').value=Math.max(...original.map(x=>x.take_no))
  document.querySelectorAll('#emotions input').forEach(i=>i.checked=original.some(x=>x.intended_emotion===i.value))
  preview();show('new')
 }))
 panel.append(foot)
}
const recordingFilters=['#search','#recordingLanguage','#emotion','#state']
function resetFilters(){
 for(const id of recordingFilters)$(id).value=''
 emotion=''
}
for(const id of recordingFilters)$(id).oninput=()=>{emotion='';render()}
for(const e of [...emotions,'confused','lust','whisper','shout'])$('#emotion').add(new Option(title(e),e))
$('#emotion').prepend(new Option('Emotion','',true,true))

$('#scope').onchange=()=>{focusId='';review()}
function review(){
 stop()
 const box=$('#reviewItem'),scope=$('#scope').value
 const list=clips.filter(c=>pending(c)&&(!scope||c.experiment_id===scope||
  (c.source==='audition'&&scope==='audition-'+c.language)))
 // Keep the initial voice probes together before the five-emotion sets.
 if(scope.startsWith('audition-'))list.sort((a,b)=>a.created_at.localeCompare(b.created_at))
 const c=clips.find(x=>x.id===focusId&&!x.archived)||list[0]
 box.replaceChildren()
 box.className='panel'
 if(!c){
  box.append(node('h2','All caught up'),node('p','No active takes are waiting in this selection.'),button('Return to library',()=>show('library'),'link'))
  return
 }
 focusId=c.id
 const top=node('div','','between')
 top.append(node('span',title(c.intended_emotion)+' · '+voiceName(c.voice),'kicker'),node('small',!c.active?'Inactive':c.reviewed?reviewedLabel(c):list.length+' left to review'))
 box.append(top)
 if(c.source==='audition'){
  const name=data.languages[c.language]?.name||c.language
  const origin=data.languages[c.voice.split('_')[1]+'-IN']?.name
  box.append(node('small',name+' · '+auditionLabel(c)+(origin?' · '+origin+' voice preset':'')))
 }
 box.append(node('h3',c.sentence),player(c),trace(c))
 const details=node('details')
 details.append(node('summary','Transcript & recording details'),
   node('p',c.transcript||'No transcript. Listen to check the wording.'),
   node('small',[local(c)?'Local only':date(c),c.latency_ms+' ms'].filter(Boolean).join(' · ')))
 if(!local(c)&&data.stt&&c.duration<=30){
  const transcribe=button('Transcribe',async()=>{
   if(!await confirmCost('Transcribe this take?','Send this recording to Sarvam for one paid transcription.','Transcribe'))return
   transcribe.disabled=true
   try{
    const r=await api('clips/'+c.id+'/transcribe?paid=true',{})
    if(r.error){message(r.error);return}
    Object.assign(c,r,{stt_error:null})
    details.querySelector('p').textContent=c.transcript
    warnings.textContent=issues(c).join(' · ')
    counts()
   }finally{transcribe.disabled=false}
  },'link')
  details.append(transcribe)
 }
 const warnings=node('p',issues(c).join(' · '),'notice')
 const flags=node('div','','choices')
 flags.append(...data.flags.map(f=>choice(f,c.flags.includes(f))))
 const notes=node('textarea')
 notes.value=c.notes||''
 notes.maxLength=2000
 notes.placeholder='Notes for this take (optional)'
 notes.setAttribute('aria-label','Review notes')
 const actions=node('div','','between')
 const skip=button('Skip',()=>{
  focusId=list[(list.indexOf(c)+1)%list.length].id
  review()
 })
 skip.hidden=list.length<2
 const save=button(c.reviewed||!c.active?'Save changes':'Save & next →',async()=>{
  const edits={flags:checked(flags),notes:notes.value,reviewed:true}
  save.disabled=true
  try{
   await api('clips/'+c.id+'/review',edits,'PUT')
   Object.assign(c,edits)
   counts()
   if(tab==='queue'&&focusId===c.id){focusId='';review()}
   message('Review saved.')
  }finally{save.disabled=false}
 },'primary')
 const toggle=button(c.active?'Deactivate':'Reactivate',async()=>{
  toggle.disabled=true
  try{
   await api('clips/'+c.id+'/active?active='+!c.active,{},'PUT')
   c.active=!c.active
   counts()
   if(tab==='queue'&&focusId===c.id){focusId='';review()}
   message(c.active?'Take reactivated.':'Take removed from the review queue.')
  }finally{toggle.disabled=false}
 })
 actions.append(toggle,skip,save)
 box.append(warnings,details,node('b','Anything to flag?'),node('p','Leave these unchecked if it sounds good.'),flags,notes,actions)
 if(window.dictation)window.dictation(box,notes)
}
$('#emotions').append(...emotions.map(e=>choice(e,e==='happy')))
$('#sample').onclick=()=>{$('#sentence').value='இது ஒரு சோதனை.';preview()}
$('#all').onclick=()=>{
 const all=checked($('#emotions')).length===5
 $('#emotions').querySelectorAll('input').forEach(i=>i.checked=!all)
 preview()
}
function voiceOptions(names){
 return names.map(v=>new Option(voiceName(v),v))
}
function configureVoices(lang){
 const {voices,suggestions={}}=data.languages[lang],plan=$('#voicePlan')
 for(const option of plan.options)option.disabled=option.value!=='single'&&voices.length<2
 plan.value=voices.length>=2&&lang!=='ta-IN'?'pair':'single'
 $('#placement').value=lang==='ta-IN'?'passage':'sentence'
 $('#secondVoice').replaceChildren(...voiceOptions(voices))
 $('#secondVoice').selectedIndex=1
 $('#voicePairs').replaceChildren()
 for(const label of emotions){
  const row=node('div','','pairRow')
  row.dataset.mood=label
  row.append(node('b',title(label)))
  const grid=node('div','','voiceGrid')
  const picks=suggestions[label]||voices.slice(0,2)
  for(const [i,voice] of picks.entries()){
   const input=node('select')
   input.ariaLabel=title(label)+' voice '+(i?'B':'A')
   input.replaceChildren(...voiceOptions(voices));input.value=voice
   grid.append(input)
  }
  row.append(grid);$('#voicePairs').append(row)
 }
}
function planSummary(params){
 if(!params.pairs)return voiceName(params.voice)+' · '+params.emotions.map(title).join(', ')
 const [a,b]=Object.values(params.pairs)[0]
 if(Object.values(params.pairs).every(pair=>pair[0]===a&&pair[1]===b)){
  return voiceName(a)+' + '+voiceName(b)+'\n'+Object.keys(params.pairs).map(title).join(', ')
 }
 return Object.entries(params.pairs).map(([e,pair])=>title(e)+' · '+pair.map(voiceName).join(' + ')).join('\n')
}
function preview(){
 const list=checked($('#emotions')),takes=Number($('#takes').value)
 const plan=$('#voicePlan').value,single=plan==='single',mix=plan==='mix'
 const total=list.length*takes*(single?1:2),pairs={}
 const voice=$('#voice').value,language=$('#language').value
 $('#sharedVoices').hidden=mix;$('#secondLabel').hidden=single
 $('#firstLabel').textContent=single?'Voice':'Voice A'
 $('#voicePairs').hidden=!mix
 for(const row of $('#voicePairs').children){
  const label=row.dataset.mood
  row.hidden=!list.includes(label)
  if(!row.hidden&&!single)pairs[label]=mix?Array.from(row.querySelectorAll('select'),s=>s.value):[voice,$('#secondVoice').value]
 }
 const invalidPair=Object.values(pairs).some(([a,b])=>!a||!b||a===b)
 $('#voiceHint').textContent=!voice?'Add a verified voice for this language in the private catalogue.':
  invalidPair?'Choose two different voices for each emotion.':
  mix?'Suggested by style. Compare voices within each emotion. Switching speakers can affect comparisons across emotions.':
  single?'Use a single voice for a quick audition.':'Both voices receive the same text, emotions and take count. Try one take first to check pronunciation.'
 const sentence=$('#sentence').value.trim().normalize('NFC')
 const per_sentence=$('#placement').value==='sentence'
 const boundary=/(?<=[.!?।॥…])(\s+)(?=\S)/gu
 const long=per_sentence&&[...sentence.matchAll(boundary)].length>1
 let size=Array.from(sentence).length
 $('#taggedLines').replaceChildren()
 for(const e of list){
  const tag=e==='neutral'?'':'<'+e+'>'
  const text=tag+(per_sentence?sentence.replace(boundary,'$1'+tag):sentence)
  size=Math.max(size,Array.from(text).length)
  $('#taggedLines').append(node('b',title(e)),node('code',text))
 }
 const problem=size>500?'Shorten the line to fit the tags.':long?'Use up to two sentences, or select the passage study in Study controls.':
  /[<>\[\]\r\n]/.test(sentence)?'Write one plain line. Use Scenes for sounds and closing tags.':''
 $('#sentence').setCustomValidity(problem)
 $('#wordingTip').textContent=problem||(/\p{Nd}/u.test(sentence)?'Write numbers in words to guide pronunciation. ':
  (per_sentence?'Tag each sentence. ':'One opening tag for the whole passage. '))+'Neutral stays untagged.'
 $('#length').textContent=size+' / 500 incl. tags'
 $('#total').textContent=quantity(total,'take')
 $('#cost').textContent=quantity(single?1:2,'voice')+' × '+quantity(list.length,'emotion')+' × '+quantity(takes,'take')+'\n'+quantity(total,'synthesis call')+' · '+quantity(data.stt&&$('#stt').checked?total:0,'transcription call')
 const blocked=creationQueue.blocker()
 $('#explain').textContent=blocked||(!data.tts?'Generation is disabled. Check the live speech settings on the server.':
  !voice?'A configured voice is required for this language.':invalidPair?'Choose two different voices.':
  !total?'Select at least one emotion.':problem||'Uses Sarvam credits. You’ll confirm the exact batch before generation.')
 const invalid=busy||!total||!voice||invalidPair||!!problem||!sentence
 $('#savePlan').disabled=!!invalid
 $('#run').disabled=!!invalid||!data.tts||!!blocked
 $('#all').textContent=list.length===5?'Clear all':'Select all'
 return {sentence,draft_id:creationQueue.selected?.id||draftId,draft_revision:creationQueue.selected?.revision||draftRevision,pair_group:$('#pair').value,language,per_sentence,takes,live:true,confirm_calls:total,...(single?{voice,emotions:list}:{pairs})}
}
$('#setup').oninput=preview
function setBusy(value){
 busy=value
 $('#setup').inert=value
 sceneReadiness()
 $('#refresh').disabled=value
 $('#logout').disabled=value
 $('#progress').hidden=!value
 preview()
}
async function generate(rows,stt){
 setBusy(true)
 resetFilters()
 selected=rows[0].experiment_id
 try{
  for(const [i,c] of rows.entries()){
   if(i&&selected===rows[i-1].experiment_id)selected=c.experiment_id
   $('#progress').textContent=voiceName(c.voice)+' · Generating '+(i+1)+' of '+rows.length+' · '+title(c.intended_emotion)+' · Take '+c.take_no+'. Keep this page open.'
   const prior=c.status
   c.status='generating'
   if(i===0)show('library')
   else if(tab==='library'&&selected===c.experiment_id)render(true)
   const path='clips/'+c.id+'/'
   let result
   try{result=await api(path+'generate?paid=true',{})}
   catch(err){c.status=prior;throw err}
   Object.assign(c,result,{status:result.error?'failed':'ready'})
   if(result.error){message(result.error+' Batch paused. Review before retrying.',true);return}
   counts()
   if(stt&&c.duration<=30){
    $('#progress').textContent='Transcribing take '+(i+1)+' of '+rows.length+'…'
    const trans=await api(path+'transcribe?paid=true',{})
    if(trans.error)c.stt_error=trans.error
    else Object.assign(c,trans)
   }
  }
  message('Saved '+rows.length+(rows.length===1?' take.':' takes.'))
 }catch(err){
  message((err.message||'Batch interrupted.')+' Refresh the library before retrying any paid request.',true)
 }finally{
  setBusy(false)
  counts()
  if(tab==='library')render(true)
 }
}
$('#setup').onsubmit=async e=>{
 e.preventDefault()
 if(busy||!data.tts)return
 const params=preview(),stt=data.stt&&$('#stt').checked
 if($("#run").disabled)return
 if(!params.sentence||/[<>\[\]\r\n]/.test(params.sentence)){
  message('Use one line of text without tags.');return
 }
 if(!await confirmCost('Generate '+params.confirm_calls+' paid take'+(params.confirm_calls===1?'':'s')+'?',
    params.sentence+'\n\n'+planSummary(params)+'\n'+$('#cost').textContent+'\n\nAudio will be saved '+(data.remote?'in private Supabase.':'on this computer.'),'Use credits & generate'))return
 setBusy(true)
 $('#progress').textContent='Preparing your batch…'
 try{
  const batch=await api(params.pairs?'comparisons':'experiments',params)
  clips.unshift(...batch.clips)
  creationQueue.created(params)
  counts()
  await generate(batch.clips,stt)
 }finally{setBusy(false)}
}
document.addEventListener('DOMContentLoaded',()=>api('session').then(start))

function table(parent,heading,rows,keys){
 const wrap=node('div','','panel reportBlock'),scroller=node('div','','scrollTable')
 wrap.append(node('h2',heading))
 if(!rows.length)wrap.append(node('p','No data in this selection yet.'))
 else{
  const t=node('table'),tr=t.createTHead().insertRow(),body=t.createTBody()
  for(const k of keys)tr.append(node('th',title(k.replaceAll('_',' '))))
  for(const r of rows){
   const row=body.insertRow()
   for(const k of keys){
    const cell=row.insertCell()
    cell.textContent=r[k]==null?'—':r[k]+(k==='recognition'?'%':'')
    if(k==='caution'&&r[k])cell.className='caution'
   }
  }
  scroller.append(t);wrap.append(scroller)
 }
 parent.append(wrap)
}
function researchBrief(box,b){
 const panel=node('div','','panel')
 panel.append(node('small','Offline analysis · cleared public studies · selection through '+new Date(b.captured_at).toLocaleString()+' · '+b.language+' / '+b.audience),
  node('h3','Which target was most often heard as another emotion?'))
 for(const row of b.evidence){
  if(!b.leaders.includes(row.ref))continue
  const detail=node('details')
  detail.append(node('summary',row.target+' · '+row.confused+' of '+row.votes+' votes ('+(100*row.confused/row.votes).toFixed(1)+'%) · '+row.sessions+' sessions'),
   node('p',Object.entries(row.heard).map(([k,n])=>(k==='unsure'?'Can’t tell':k)+' '+n).join(' · ')),
   node('small','Evidence '+row.ref))
  panel.append(detail)
 }
 panel.append(node('p',b.next),node('small','All votes count in the denominator. “Can’t tell” is separate from choosing another emotion. Sessions can contain repeated votes across takes. Wording and speaker mix may differ.'))
 box.append(panel)
}
function originalReport(box,r){
 const cards=node('div','','fields metrics')
 for(const [heading,value] of Object.entries({Sessions:r.total.listeners,Votes:r.total.votes,Recognition:r.total.votes?r.total.recognition+'%':'—'})){
  const metric=node('div','','panel');metric.append(node('small',heading),node('h2',String(value)));cards.append(metric)
 }
 box.replaceChildren(cards,node('p',r.total.votes?r.total.caution:'No eligible votes yet. Pilot responses, owner reviews and scenes stay separate.'))
 if(r.method)box.prepend(node('p',r.method==='self_reported'?
  'Self-reported language understanding · No scored checks. These votes are analysed separately.':
  'Listening checks · Each included listener passed two questions.'))
 if(r.brief)researchBrief(box,r.brief)
 const summary=['group','listeners','votes','recognition','caution']
 if(r.evidence.length)table(box,'Takes to investigate · '+minLabel(r),r.evidence,['request_id','language','intended_emotion','alternative','heard','recognition','listeners','votes','robotic','wrong_word'])
 table(box,'Intended emotion → heard emotion',r.confusion,[...summary,...emotions,'unsure','robotic','wrong_word'])
 table(box,'Language and voice',r.voices,summary)
 table(box,'Playback device',r.devices,summary)
 table(box,'Matched passages by sentence count',r.fading,summary)
 const g=r.generation
 box.append(node('p',g.total+' study takes · '+g.errors+' failures · '+g.warnings+' with warnings · '+g.missing+' missing-word flags · '+(g.latency??'—')+' ms mean latency. Generation metrics include all listener groups.'))
 table(box,'Per-take evidence',r.takes,['experiment','take_no','intended_emotion','listeners','votes','recognition','caution','robotic','wrong_word','request_id','prediction','probabilities','warnings','missing_words_flag','latency_ms','error'])
 table(box,'Public session quality · all listener groups',r.quality,['study_language','quality_status','reason','sessions'])
 for(const h of r.held){
  const row=node('div','','panel tools')
  row.append(node('strong',h.study_language+' · '+h.early_attempts+' early attempts · '+h.id.slice(0,8)))
  for(const value of ['cleared','excluded'])row.append(button(value==='cleared'?'Clear':'Exclude',async()=>{
   if(!confirm('Mark this session '+value+'?'))return
   await api('quality/'+h.id+'?decision='+value,{});await findings()
  }))
  box.append(row)
 }
}
