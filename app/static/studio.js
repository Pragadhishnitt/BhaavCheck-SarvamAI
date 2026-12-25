const $ = selector => document.querySelector(selector)
const emotions = ['happy','sad','angry','fear','neutral']
let csrf, data, tab = 'new', active, timer, busy = false
function message(text, persistent=false) {
  clearTimeout(timer)
  $('#message').textContent = text
  if (!persistent) timer = setTimeout(()=>$('#message').textContent='',4500)
}
async function api(path,body,method=body?'POST':'GET') {
  const res = await fetch('/api/admin/'+path,{method,headers:{'Content-Type':'application/json','X-CSRF-Token':csrf||''},body:JSON.stringify(body)})
  if (res.status===401 && path!=='login') location.reload()
  if (!res.ok) throw Error((await res.json().catch(()=>({}))).detail||'Request failed. Check server configuration.')
  return res.json()
}
window.onunhandledrejection = event=>message(event.reason.message,true)
function node(tag,text) {
  const el=document.createElement(tag)
  el.textContent=text
  return el
}
function choice(value,checked) {
  const label=node('label','')
  const input=node('input','')
  input.type='checkbox'
  input.value=value
  input.checked=checked
  label.append(input,value)
  return label
}
function voiceName(v){
  const [name,,...role]=v.split('_')
  return role.length ? name[0].toUpperCase()+name.slice(1)+' · '+role.join(' ') : v
}
function options(el,values,first) {
  const previous=el.value
  el.replaceChildren(...values.map(v=>new Option(['voice','voices'].includes(el.id)?voiceName(v):v,v)))
  if(first) el.prepend(new Option(first,''))
  if (values.includes(previous)||first) el.value=values.includes(previous)?previous:''
}
function selected(el) {
  return Array.from(el.querySelectorAll('input:checked'),e=>e.value)
}
function flagged(c) {
  return c.flags.length||c.warnings.length||c.missing.length||c.extra.length||c.stt_error||c.error
}
async function load() {
  data=await api('library')
  const clips=data.clips
  $('#location').textContent=(data.remote?'Private Supabase':'Local storage')+'　/　'+(data.tts?'Live synthesis enabled':'Mock synthesis')
  $('#stats').replaceChildren(...Object.entries({
    Experiments:new Set(clips.map(c=>c.experiment_id)).size,
    'Ready takes':clips.filter(c=>c.status==='ready').length,
    Flagged:clips.filter(flagged).length,
    'Pending review':clips.filter(c=>!c.reviewed).length
  }).map(([k,v])=>{const div=node('div',k);div.prepend(node('strong',v+' '));return div}))
  options($('#voice'),data.voices)
  options($('#voices'),Array.from(new Set([...data.voices,...clips.map(c=>c.voice)])),'All voices')
  if(data.tts && $('#mode').options.length===1) $('#mode').add(new Option('Live · paid requests','live'))
  $('#import').hidden=!data.importable
  preview()
}
async function start(auth) {
  csrf=auth.csrf
  $('#login').hidden=auth.owner
  if(!auth.owner){$('#password').focus();return}
  await load()
  $('#work').hidden=$('#logout').hidden=false
  show('new')
}
$('#login').onsubmit=async e=>{
  e.preventDefault()
  const auth=await api('login',{password:$('#password').value})
  $('#password').value=''
  message('')
  await start(auth)
}
$('#logout').onclick=async()=>{await api('logout',{});location.reload()}
function show(next){
  active?.pause()
  tab=next
  document.querySelectorAll('nav button').forEach(b=>b.classList.toggle('current',b.dataset.tab===tab))
  $('#new').hidden=tab!=='new'
  $('#collection').hidden=tab==='new'
  if(tab!=='new') render()
}
document.querySelectorAll('nav button').forEach(b=>b.onclick=()=>show(b.dataset.tab))
$('#emotions').append(...emotions.map(e=>choice(e,e==='happy')))
options($('#emotion'),emotions,'All emotions')
$('#all').onclick=()=>{
  const all=selected($('#emotions')).length===5
  $('#emotions').querySelectorAll('input').forEach(i=>i.checked=!all)
  preview()
}
$('#sample').onclick=()=>{$('#sentence').value='இது ஒரு சோதனை.';preview()}
let waveKey=''
function preview(){
  const list=selected($('#emotions')), takes=Number($('#takes').value), total=list.length*takes
  const live=$('#mode').value==='live'
  const stt=$('#stt')
  stt.disabled=live&&!data.stt
  if(stt.disabled)stt.checked=false
  const size=Array.from($('#sentence').value.trim().normalize('NFC')).length+
    Math.max(0,...list.map(e=>e==='neutral'?0:e.length+2))
  $('#length').textContent=size+' / 500 incl. tag'
  $('#total').textContent=total+(total===1?' take':' takes')
  if(waveKey!==list.length+'-'+takes){
  waveKey=list.length+'-'+takes
  const canvas=$('#wave'),ctx=canvas.getContext('2d')
  ctx.clearRect(0,0,680,180)
  for(let layer=0;layer<25;layer++){
    ctx.beginPath()
    for(let x=0;x<=680;x+=2){
      const t=x/680, m=layer/24
      const y=90+Math.sin(t*Math.PI)**1.7*(52+25*Math.cos(11*t+list.length*.2))*Math.sin((t*4+takes*.05)*Math.PI+m*2.8+2*Math.cos(t*10+m))
      ctx.lineTo(x,y)
    }
    ctx.strokeStyle='rgba(216,75,25,.5)'
    ctx.lineWidth=1.6
    ctx.stroke()
  }
  }
  $('#cost').textContent=list.length+(list.length===1?' emotion':' emotions')+' × '+takes+(takes===1?' take':' takes')+'\n'+
    (live?total:0)+' synthesis calls  ·  '+(live&&stt.checked?total:0)+' transcription calls'
  $('#explain').textContent=live?'AI speech from '+ "Sarvam's latest TTS model. Each request may cost credits.":
    'Uses test tones and simulated transcripts. No credits needed.'
  $('#run').textContent=live?'Confirm paid batch →':'Generate mock takes →'
  $('#run').disabled=busy||size>500||!total
  $('#all').textContent=list.length===5?'Clear all':'Select all'
  return {sentence:$('#sentence').value,voice:$('#voice').value,language:$('#language').value,
    emotions:list,takes,live,confirm_calls:live?total:0}
}
$('#setup').oninput=preview
$('#toggle').onclick=()=>{
  const panel=$('.filters')
  panel.hidden=!panel.hidden
  $('#toggle').setAttribute('aria-expanded',String(!panel.hidden))
  $('#toggle').textContent=panel.hidden?'Filters ＋':'Filters −'
}
$('#search').oninput=render
$('#mode').onchange=$('#stt').onchange=preview
$('#setup').onsubmit=async e=>{
  e.preventDefault()
  if(busy)return
  const params=preview(), stt=$('#stt').checked
  if(params.live&&!confirm('Spend credits?\n'+$('#cost').textContent))return
  busy=true
  const progress=$('#progress')
  progress.max=params.emotions.length*params.takes
  progress.value=0
  progress.hidden=false
  $('#setup').inert=true
  $('aside').inert=true
  $('nav').inert=true
  try{
    const {id}=await api('experiments',params)
    const batch=(await api('library')).clips.filter(c=>c.experiment_id===id)
    let errors=0
    for(const c of batch){
      const base='clips/'+c.id+'/'
      const paid='?paid='+params.live
      const result=await api(base+'generate'+paid,{})
      if(result.error)errors++
      else if(stt && (await api(base+'transcribe'+paid,{})).error)errors++
      progress.value++
      if(result.error&&params.live)break
    }
    await load()
    document.querySelectorAll('.filters>*, #search').forEach(e=>e.value='')
    show('library')
    message(errors?'Check failed or queued takes in the library.':'Batch ready for review.')
  }finally{
    busy=false
    $('#setup').inert=$('aside').inert=$('nav').inert=false
    progress.hidden=true
    preview()
  }
}
$('#import').onclick=async()=>{
  if(!confirm('Copy the latest live batch to this local library? No uploads or transcription.'))return
  await api('import',{})
  await load()
  render()
  message('Local batch available.')
}
const peaksCache=new Map()
let observers=[]
function player(el,c){
  const canvas=el.querySelector('canvas'), btn=el.querySelector('.listen')
  const url='/api/admin/clips/'+c.id+'/audio'
  const audio=new Audio()
  let peaks
  el.querySelector('time').textContent=c.duration.toFixed(2)+'s'
  function draw(){
    if(!peaks)return
    const ctx=canvas.getContext('2d')
    canvas.width=400
    canvas.height=96
    peaks.forEach((h,i)=>{
      ctx.fillStyle=i<80*audio.currentTime/c.duration?'#e45122':'#777896'
      ctx.fillRect(5*i,48-h,3,2*h)
    })
  }
  const observer=new IntersectionObserver(async entries=>{
    if(!entries[0].isIntersecting)return
    observer.disconnect()
    if(peaksCache.has(c.id)){
      peaks=peaksCache.get(c.id)
      draw()
      return
    }
    const response=await fetch(url)
    if(!response.ok||!canvas.isConnected)return
    const samples=(await new OfflineAudioContext(1,1,44100).decodeAudioData(await response.arrayBuffer())).getChannelData(0)
    peaks=Array.from({length:80},(_,i)=>{
      let peak=0
      for(let j=Math.floor(i*samples.length/80);j<(i+1)*samples.length/80;j++)peak=Math.max(peak,Math.abs(samples[j]))
      return peak
    })
    const max=Math.max(.001,...peaks)
    peaks=peaks.map(v=>2+43*v/max)
    if(peaksCache.size>=120)peaksCache.delete(peaksCache.keys().next().value)
    peaksCache.set(c.id,peaks)
    draw()
  })
  observers.push(observer)
  observer.observe(canvas)
  btn.onclick=async()=>{
    if(!audio.paused)return audio.pause()
    active?.pause()
    active=audio
    if(!audio.src)audio.src=url
    await audio.play()
  }
  audio.onpause=audio.onplay=()=>btn.textContent=audio.paused?'▶':'Ⅱ'
  audio.ontimeupdate=draw
}
function card(c){
  const el=$('#clip').content.firstElementChild.cloneNode(true)
  const get=s=>el.querySelector(s)
  get('strong').textContent='Take '+c.take_no
  get('.title span').textContent=(c.is_mock?'Mock':'Live')+' · '+(!c.active?'Inactive':c.reviewed?'Reviewed':c.status)+(c.latency_ms!=null?' · '+c.latency_ms+' ms':'')
  const ready=c.status==='ready'
  if(ready)player(el,c)
  else get('.sound').hidden=true
  get('.meta').textContent=c.request_id?'Request '+c.request_id:''
  get('.warning').textContent=[c.error,c.stt_error,...c.warnings,...c.flags,
    c.missing.length?'Missing: '+c.missing.join(' '):'',c.extra.length?'Extra: '+c.extra.join(' '):''].filter(Boolean).join(' · ')
  const base='clips/'+c.id+'/'
  function control(label,path,method='POST',charge=false){
    const btn=node('button',label)
    btn.onclick=async()=>{
      if(charge&&!confirm('Make one paid '+label.toLowerCase()+' request?'))return
      btn.disabled=true
      try{await api(base+path,{},method);await load();render()}finally{btn.disabled=false}
    }
    get('.controls').append(btn)
  }
  control(c.active?'Deactivate':'Activate','active?active='+!c.active,'PUT')
  if(['failed','queued'].includes(c.status)&&(c.is_mock||data.tts))control(c.error?'Retry generation':'Generate','generate?paid='+!c.is_mock,'POST',!c.is_mock)
  if(ready&&(c.is_mock||data.stt))control('Transcribe','transcribe?paid='+!c.is_mock,'POST',!c.is_mock)
  get('.compare').textContent='Original · '+c.sentence+'\n'+(c.is_mock?'Simulated':'Transcript')+' · '+(c.transcript||'Not transcribed')+'\nDifferences are cues for review.'
  get('.flags').append(...data.flags.map(f=>choice(f,c.flags.includes(f))))
  get('textarea').value=c.notes||''
  get('.done').checked=!!c.reviewed
  get('.save').onclick=async()=>{
    await api(base+'review',{flags:selected(get('.flags')),notes:get('textarea').value,reviewed:get('.done').checked},'PUT')
    await load()
    render()
    message('Review saved.')
  }
  return el
}
function render(){
  observers.forEach(o=>o.disconnect())
  observers=[]
  active?.pause()
  const list=data.clips.filter(c=> {
    const filters={voices:c.voice,lang:c.language,emotion:c.intended_emotion,type:c.is_mock?'Mock':'Live',
      state:$('#state').value==='inactive'&&!c.active?'inactive':c.status,
      review:$('#review').value==='Flagged'&&flagged(c)?'Flagged':c.reviewed?'Reviewed':'Pending'}
    return (tab!=='queue'||!c.reviewed)&&c.sentence.includes($('#search').value.trim())&&
      Object.entries(filters).every(([k,v])=>!$('#'+k).value||$('#'+k).value===v)
  })
  const n=Array.from(document.querySelectorAll('.filters select')).filter(e=>e.value).length
  if($('.filters').hidden)$('#toggle').textContent=n?'Filters ('+n+')':'Filters ＋'
  $('#matches').textContent=list.length+' takes'
  const cards=$('#cards')
  cards.replaceChildren()
  if(!list.length) cards.append(node('p',tab==='queue'?'No pending takes match these filters.':'No matching audio. Try a new experiment or adjust the filters.'))
  let group,emotion,grid
  for(const c of list){
    if(c.experiment_id!==group){
      group=c.experiment_id
      emotion=null
      cards.append(node('h2',c.sentence),node('small',voiceName(c.voice)+' · '+c.language+' · '+new Date(c.created_at).toLocaleString()))
    }
    if(c.intended_emotion!==emotion){
      emotion=c.intended_emotion
      grid=node('div','')
      grid.className='grid'
      cards.append(node('h3',emotion),grid)
    }
    grid.append(card(c))
  }
}
$('.filters').oninput=render
api('session').then(start)
