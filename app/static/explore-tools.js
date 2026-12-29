'use strict'
// All charts and exports use released aggregates only.
let chartMode='matrix',showRates=false,compare='',reviewFile=''
const states=new Map()
const responseLabel=k=>k==='unsure'?'Can’t tell':label(k)
const rowFor=k=>group().find(r=>r.target===k)
const released=k=>rowFor(k)?.recognized!=null
function otherOptions(input,primary,previous,optional){
 const options=moods.filter(k=>k!==primary&&released(k)&&(!optional||rowFor(k).research_ready))
 input.replaceChildren()
 if(optional||!options.length)input.add(new Option(optional?'One emotion only':'No second rate',''))
 for(const k of options)input.add(new Option(label(k),k))
 if(options.includes(previous))input.value=previous
 input.disabled=!options.length
 return input.value
}
function difference(a,b){
 const gap=100*(a.recognized/a.votes-b.recognized/b.votes)
 return (Math.abs(gap)<0.05?'Rates are equal to one decimal place.':label(a.target)+' was '+Math.abs(gap).toFixed(1)+' percentage points '+(gap>0?'higher':'lower')+' than '+label(b.target)+'.')+' Sessions can overlap. This comparison is descriptive.'
}
function pairView(){
 const a=$('emotionA'),b=$('emotionB'),delta=$('delta')
 a.replaceChildren(...moods.map(k=>new Option(label(k)+(released(k)?'':' · no votes'),k)))
 a.value=target
 otherOptions(b,target,compare||b.value,false)
 const supported=!!(selected()?.research_ready&&rowFor(b.value)?.research_ready)
 $('investigatePair').disabled=!supported
 $('investigatePair').textContent=supported?'Investigate comparison →':'More votes needed for research'
 delta.replaceChildren()
 for(const k of [target,b.value].filter(Boolean)){
  const r=rowFor(k),box=el('div','')
  box.append(el('b',label(k)+' · '+(released(k)?pct(r):'No votes')),
   el('small',r?(released(k)?r.recognized+' of ':'')+r.votes+' votes · '+r.sessions+' sessions':'No released evidence'))
  delta.append(box)
 }
 delta.append(el('p',released(target)&&b.value?difference(selected(),rowFor(b.value)):'Choose two emotions with responses to compare their recognition rates.'))
}
function saveBlob(name,blob){
 const a=el('a','')
 a.download='BhaavCheck-'+name
 a.href=URL.createObjectURL(blob)
 a.click()
 setTimeout(()=>URL.revokeObjectURL(a.href),3000)
}
function releaseRows(){
 return moods.map(k=>{
  const row=rowFor(k)
  const cells=[...moods,'unsure'].map(heard=>{
   return row?row.breakdown[heard]:null
  })
  return {target:k,row,cells}
 })
}
function inspectGuestCell(r,k,n){
 const box=$('cellInfo')
 const what=label(r.target)+' → '+responseLabel(k)
 box.replaceChildren(el('b',what+' · '+n+' of '+r.votes+' votes ('+(100*n/r.votes).toFixed(1)+'%)'),
  el('p',r.sessions+' sessions contributed to this row. '+(r.research_ready?'':'Small sample. Treat this result as preliminary.')),
  action((r.research_ready?'Investigate ':'View results for ')+label(r.target)+' →',()=>{compare='';selectMood(r.target);go(r.research_ready?'research':'results')}),
  fold('View published row',{source,snapshot:data.snapshot,captured:data.results.captured,...r}))
}
function shape(parent,name,attrs={},text){
 const element=document.createElementNS('http://www.w3.org/2000/svg',name)
 for(const [key,value] of Object.entries(attrs))element.setAttribute(key,value)
 if(text!==undefined)element.textContent=text
 parent.append(element)
 return element
}
function mark(node,r,k,n){
 const desc=label(r.target)+' → '+responseLabel(k)+' · '+n+' / '+r.votes
 node.setAttribute('aria-label',desc)
 node.setAttribute('role','button')
 node.setAttribute('tabindex',0)
 shape(node,'title',{},desc)
 node.onclick=()=>inspectGuestCell(r,k,n)
 node.onkeydown=e=>{if(['Enter',' '].includes(e.key)){e.preventDefault();node.onclick()}}
}
function plotEmotions(){
 const plot=$('plot'),rows=releaseRows(),cols=[...moods,'unsure']
 const flow=chartMode==='flow',table=chartMode==='table'
 const visible=rows.filter(r=>r.row?.recognized!=null)
 const total=visible.reduce((s,x)=>s+x.row.votes,0)
 const heard=cols.map((_,i)=>visible.reduce((s,x)=>s+x.cells[i],0))
 const percent=(n,r)=>n===null?('No votes'):showRates?(100*n/r.votes).toFixed(1)+'%':String(n)
 const context=names[lang]+' · '+total+' votes · Cleared sessions'
 const ink='#20223b',teal='#116f5c',rust='#bd491e'
 plot.replaceChildren()
 $('chartScope').textContent=context+' · Snapshot '+data.snapshot
 $('cellInfo').textContent=flow?'Select a ribbon to inspect its source.':'Select any count to inspect its source. Each row adds up to its vote total.'
 $('legend').textContent='Teal = matched · Orange = a different emotion · Slate = can’t tell. '+(visible.some(x=>!x.row.research_ready)?'Small samples are preliminary.':'')
 $('units').hidden=flow
 $('units').textContent=showRates?'Show counts':'Show percentages'
 $('png').hidden=$('svg').hidden=table||!group().length||(flow&&!total)
 $('csv').disabled=!group().length
 if(!group().length||(flow&&!total)){
  plot.append(el('p','No eligible votes yet for '+names[lang]+'.'),action('View Tamil →',()=>chooseLanguage('ta')))
  $('cellInfo').textContent='Completed, cleared sessions will appear here automatically.'
  return
 }
 const keys=['requested','votes','sessions',...cols]
 if(table){
  const grid=el('table',''),header=grid.insertRow()
  for(const k of keys)header.append(el('th',responseLabel(k)))
  for(const {target:k,row:r,cells} of rows){
   const tr=grid.insertRow()
   tr.append(el('th',label(k)),el('td',r?.votes??'—'),el('td',r?.sessions??'—'))
   cells.forEach((n,i)=>{
    const cell=tr.insertCell()
    if(n==null)cell.textContent=percent(n,r)
    else cell.append(action(percent(n,r),()=>inspectGuestCell(r,cols[i],n)))
   })
  }
  plot.append(grid)
 }else{
  const width=flow?690:820,height=flow?340:336
  const svg=shape(plot,'svg',{width,height,viewBox:'0 0 '+width+' '+height,class:flow?'flowDiagram':'matrixDiagram',fill:ink,'font-family':'system-ui','font-size':15,role:'group','aria-label':flow?'Requested emotion to listener response':'Requested versus heard emotions'})
  const text=(x,y,v,anchor='middle',fill=ink,size=15)=>shape(svg,'text',{x,y,fill,'text-anchor':anchor,'font-size':size},v)
  if(flow){
   text(104,22,'Requested','end');text(531,22,'Heard','start')
   const unit=176/total,offsets=[]
   let top=46
   heard.forEach((n,i)=>{
    offsets.push(top)
    shape(svg,'rect',{x:510,y:top,width:9,height:n*unit,fill:ink})
    text(531,top+n*unit/2+5,responseLabel(cols[i])+' · '+n,'start')
    top+=n*unit+19
   })
   let y=46
   for(const {row:r,cells} of visible){
    text(104,y+r.votes*unit/2+5,label(r.target)+' '+r.votes,'end')
    shape(svg,'rect',{x:115,y,width:9,height:r.votes*unit,fill:ink})
    cells.forEach((n,i)=>{
     if(!n)return
     const z=offsets[i],h=n*unit,key=cols[i]
     const d='M124 '+y+' C295 '+y+' 337 '+z+' 510 '+z+' V'+(z+h)+' C337 '+(z+h)+' 295 '+(y+h)+' 124 '+(y+h)+' Z'
     mark(shape(svg,'path',{d,fill:key===r.target?teal:key==='unsure'?'#54516b':rust,'fill-opacity':.56}),r,key,n)
     y+=h; offsets[i]+=h
    })
    y+=95/Math.max(1,visible.length-1)
   }
  }else{
   cols.forEach((k,j)=>text(172+j*116,24,responseLabel(k)))
   rows.forEach(({row:r,target:k,cells},i)=>{
    const y=40+i*55
    text(96,y+18,label(k),'end')
    text(96,y+37,r?'n = '+r.votes:'Pending','end','#66647b',12)
    cells.forEach((n,j)=>{
     const x=116+116*j
     const g=shape(svg,'g')
     const intensity=n==null?0:Math.sqrt(n/r.votes)
     shape(g,'rect',{x,y,width:111,height:49,rx:8,fill:n==null?'#efede7':cols[j]===k?teal:cols[j]==='unsure'?'#54516b':rust,'fill-opacity':n==null?1:.08+.92*intensity})
     shape(g,'text',{x:x+55,y:y+30,fill:n==null?'#6b6777':intensity>.66?'white':ink,'text-anchor':'middle','font-size':n==null?13:16},percent(n,r))
     if(n!=null)mark(g,r,cols[j],n)
    })
   })
  }
  $('svg').onclick=()=>exportPlot(svg,context,'svg')
  $('png').onclick=()=>exportPlot(svg,context,'png')
 }
 $('csv').onclick=()=>{
  const lines=[['snapshot','language',...keys],...rows.map(({target:k,row:r,cells})=>[data.snapshot,lang,k,r?.votes??'pending',r?.sessions??'pending',...cells.map(n=>n??'no votes')])]
  saveBlob(lang+'-matrix.csv',new Blob([lines.map(row=>row.join(',')).join('\r\n')],{type:'text/csv'}))
 }
}
async function exportPlot(original,context,format){
 const svg=original.cloneNode(true)
 const w=svg.width.baseVal.value,h=svg.height.baseVal.value
 const filename=lang+'-'+chartMode+'.'+format
 svg.setAttribute('viewBox','0 0 '+w+' '+(h+64))
 svg.setAttribute('height',h+64)
 svg.prepend(shape(svg,'rect',{width:w,height:h+64,fill:'#fffefa'}))
 shape(svg,'text',{x:16,y:h+13},'BhaavCheck · '+context+' · '+(chartMode==='flow'?'Requested → Heard':showRates?'Row percentages':'Counts'))
 shape(svg,'text',{x:16,y:h+40,'font-size':13},'Snapshot '+data.snapshot+' · '+date(data.results.captured)+' · '+(chartMode==='flow'?'Teal = match · Slate = uncertain':'Requested ↓   Heard →'))
 const file=new Blob([new XMLSerializer().serializeToString(svg)],{type:'image/svg+xml'})
 if(format==='svg')return saveBlob(filename,file)
 const img=new Image(),url=URL.createObjectURL(file)
 try{
  img.src=url;await img.decode()
  const canvas=el('canvas','');canvas.width=w*3;canvas.height=(h+64)*3
  canvas.getContext('2d').drawImage(img,0,0,canvas.width,canvas.height)
  canvas.toBlob(blob=>saveBlob(filename,blob))
 }finally{URL.revokeObjectURL(url)}
}
function installTools(){
 $('emotionA').onchange=()=>{compare='';selectMood($('emotionA').value)}
 $('emotionB').onchange=()=>{compare=$('emotionB').value;render()}
 $('investigatePair').onclick=()=>{compare=$('emotionB').value;render();go('research')}
 $('against').onchange=()=>{compare=$('against').value;render()}
 $('units').onclick=()=>{showRates=!showRates;plotEmotions()}
 for(const b of $('chartModes').children)b.onclick=()=>{chartMode=b.dataset.mode;if(data)plotEmotions()}
}

function exportOptions(f){
 const {cowork,redacted,total,...publicRun}=f
 const box=el('div','','handoff')
 const file=f.language+'-'+f.target+'-'+f.snapshot
 const zip=action('Cowork package ↓',()=>{
  const bytes=Uint8Array.from(atob(cowork),c=>c.charCodeAt(0))
  saveBlob(file+'-cowork.zip',new Blob([bytes],{type:'application/zip'}))
 },'zip')
 box.append(zip,el('p','Unzip the 10 files and open START-HERE.md for the Cowork instructions, evidence tables and review checklist.'),
  action('Redacted JSON ↓',()=>download(file+'-redacted.json',redacted)),
  action('Public reproduction file ↓',()=>download(file+'-reproduction.json',{
   source,snapshot:f.snapshot,captured:f.captured,language:f.language,
   input:{language:f.language,target:f.target,compare:f.compare,mode:f.mode,snapshot:f.snapshot},
   releasedCounts:redacted.matrix,run:publicRun,
   instructions:'Divide correct by votes per target. Omitted values are withheld. Live data may change. A rerun can return a different hypothesis.'
  })),el('p','The redacted snapshot can be imported in owner Findings. The reproduction file includes the public inputs and tool results. No private recordings or notes are included.'))
 return box
}
function guestReview(clip){
 reviewFile=clip.file
 if(clip.lang!==lang)chooseLanguage(clip.lang)
 else reviewDesk()
 go('review')
}
function reviewDesk(){
 const box=$('reviewDesk'),pool=localClips()
 box.replaceChildren()
 if(!pool.length){box.append(el('p','No public sample loaded for this language.'));return}
 const c=pool.find(x=>x.file===reviewFile)||pool.find(x=>!states.get(x.file)?.done)||pool[0]
 reviewFile=c.file
 const saved=states.get(c.file)||{flags:[],done:false}
 states.set(c.file,saved)
 const card=el('article','','panel'),queue=el('article','','panel')
 const sound=el('audio','');sound.src='/static/samples/'+c.file;sound.preload='metadata';sound.controls=true
 const line=el('h3',c.sentence);line.lang=c.lang==='od'?'or':c.lang
 const flags=el('div','','choices')
 const dirty=()=>{
  if(saved.done){saved.done=false;updateQueue();save.textContent='Save & next →'}
 }
 for(const name of ['Missing word','Extra word','Unexpected sound','Pronunciation issue','Robotic delivery','Weak emotion','Audio artifact']){
  const tag=el('label',''),input=el('input','')
  input.type='checkbox';input.checked=saved.flags.includes(name)
  input.onchange=()=>{saved.flags=input.checked?[...saved.flags,name]:saved.flags.filter(x=>x!==name);dirty()}
  tag.append(input,name);flags.append(tag)
 }
 const wrap=el('label','Review notes'),field=el('textarea','')
 field.rows=3;field.maxLength=2000;field.placeholder='What did you hear?';field.value=notes[c.file]||''
 field.oninput=()=>{notes[c.file]=field.value;dirty()}
 wrap.append(field)
 const next=()=>{
  const index=samples.indexOf(c)
  const after=[...samples.slice(index+1),...samples.slice(0,index)]
  return after.find(x=>!states.get(x.file)?.done)
 }
 const save=action(saved.done?'Save changes':'Save & next →',()=>{
  saved.done=true
  const x=next()
  if(x)guestReview(x)
  else reviewDesk()
 },'primary')
 const controls=el('div','','between')
 controls.append(action('Skip',()=>guestReview(next()||samples[(samples.indexOf(c)+1)%samples.length])),save)
 card.append(el('div',names[c.lang]+' · '+label(c.target)+' · Take '+c.take_no,'kicker'),line,
  el('p',c.voice+' · '+c.duration.toFixed(1)+' s','voice'),sound,el('b','Anything to flag?'),flags,wrap,controls)
 function updateQueue(){
  const completed=samples.filter(x=>states.get(x.file)?.done)
  const progress=el('progress','')
  progress.max=samples.length;progress.value=completed.length;progress.setAttribute('aria-label','Samples reviewed')
  queue.replaceChildren(el('h2',completed.length+' of '+samples.length+' samples reviewed'),progress,
   el('p','Across all languages · In this tab only'))
  const dl=action('Download my reviews ↓',()=>download('sample-reviews.json',samples.filter(x=>states.get(x.file)?.done).map(x=>({...x,flags:states.get(x.file).flags,notes:notes[x.file]||''}))))
  dl.disabled=!completed.length
  queue.append(dl)
  for(const x of samples){
   const status=states.get(x.file)
   const item=action(names[x.lang]+' · '+label(x.target),()=>guestReview(x),'queueItem')
   item.setAttribute('aria-current',x===c)
   item.append(el('small',status?.done?(status.flags.length?'✓ Flagged':'✓ Reviewed'):'Pending'))
   queue.append(item)
  }
 }
 updateQueue()
 box.append(card,queue)
}
