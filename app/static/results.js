'use strict'
let reportSeq=0, activeView='Overview', reportData, focusTarget='sad', rawNumbers=false
const chartNames=[...emotions,'unsure']
const ink='#20223b', sea='#14765f', rust='#c4481d', stone='#aaa6ba'
const labelOf=k=>k==='unsure'?'Can’t tell':title(k)
const langName=k=>data.languages[k+'-IN']?.name||k
const rate=(n,d)=>d?(100*n/d).toFixed(1)+'%':'—'
const metricText=(n,d)=>rawNumbers?String(n):rate(n,d)
function pauseResults(){
 reportSeq++
 document.querySelectorAll('#report audio,#inspectEvidence audio').forEach(a=>a.pause())
 $('#inspectEvidence').close()
}
$('#closeInspect').onclick=()=>$('#inspectEvidence').close()
$('#inspectEvidence').onclose=()=>document.querySelectorAll('#inspectEvidence audio').forEach(a=>a.pause())
function saveFile(name,blob){
 const link=node('a')
 link.download=name; link.href=URL.createObjectURL(blob);link.click()
 setTimeout(()=>URL.revokeObjectURL(link.href),30000)
}
function card(heading,description,cls='panel'){
 const el=node('div','',cls)
 if(heading)el.append(node('h2',heading))
 if(description)el.append(node('p',description,'sub'))
 return el
}
function rowBar(key,pieces,denom,description,action){
 const b=button('',action,'rline'),line=node('span','','trackBar')
 b.disabled=!action
 for(const [n,color] of pieces){
  const segment=node('i');segment.style.width=denom?100*n/denom+'%':'0%'
  segment.style.background=color;line.append(segment)
 }
 b.append(node('span',key),line,node('small',description))
 return b
}
function scoreCards(rows){
 const el=node('div','','measurements')
 for(const [label,n] of rows){
  const item=node('div');item.append(node('small',label),node('b',String(n)));el.append(item)
 }
 return el
}
function openRecording(cid){
 const c=clips.find(x=>x.id===cid)
 if(!c)return message('Recording unavailable in this library.',true)
 pauseResults();resetFilters();selected=c.experiment_id;emotion=c.intended_emotion;show('library')
 const track=[...document.querySelectorAll('#experiment [data-clip]')].find(t=>t.dataset.clip===cid)
 if(track){
  track.scrollIntoView({block:'center'})
  track.tabIndex=-1;track.focus({preventScroll:true})
 }
}
function examineClip(clip,blind=false){
 const wrap=node('details')
 const audio=node('audio')
 audio.controls=true;audio.preload='none'
 audio.onplay=()=>document.querySelectorAll('audio').forEach(a=>{if(a!==audio)a.pause()})
 const body=node('div')
 wrap.append(node('summary',blind?'Listen to recording':clip.wording+' · Take '+clip.take_no+' · '+clip.votes+' judgments'),audio,body)
 wrap.ontoggle=()=>{
  if(!wrap.open){audio.pause();return}
  if(!audio.getAttribute('src'))audio.src='/api/admin/clips/'+encodeURIComponent(clip.group)+'/audio'
 }
 const describe=()=>{
  body.replaceChildren(node('p',clip.sentence),node('p',voiceName(clip.voice)+' · '+labelOf(clip.intended_emotion)+' · '+clip.duration.toFixed(1)+' s'),
   node('small',clip.supported?rate(clip.correct,clip.votes)+' recognized':'Too few to conclude'),
   node('p',Object.entries(clip.heard).map(([k,n])=>labelOf(k)+' '+n).join(' · ')),
   node('small',(clip.per_sentence?'Per sentence':'Passage')+' · '+clip.protocols.map(x=>x==='2'?'Early answers':'Full playback').join(', ')),
   node('small',clip.bulk?'Bulk approved · individual review unverified':clip.reviewed?'Owner reviewed':'Review pending'),node('code',clip.request_id||'Trace unavailable'),
   button('Open in Library →',()=>openRecording(clip.group),'link'))
 }
 if(blind)body.append(button('Reveal details',describe,'link'));else describe()
 return wrap
}
function investigate(target,tool='get_emotion_breakdown',heard=''){
 focusTarget=target
 $('#inspectEvidence').close()
 window.initialInvestigation={tool,heard}
 showReport('Research Agent')
}
function inspectCell(w,row,heard){
 const dialog=$('#inspectEvidence'),body=dialog.querySelector('div')
 const recordings=Object.values(w.details).filter(c=>c.intended_emotion===row.group&&(!heard||c.heard[heard]))
 body.replaceChildren(node('small','OWNER EVIDENCE · '+row.ref,'kicker'),
  node('h2',labelOf(row.group)+(heard?' → '+labelOf(heard):'')+' · '+(heard?row.heard[heard]+' of ':'')+row.votes+' votes'),
  node('p',row.sessions+' sessions for this target · '+recordings.length+' contributing takes. '+(row.supported?'':'Too few to conclude.')),
  button('Investigate this pattern →',()=>investigate(row.group,'get_emotion_breakdown',heard),'primary'))
 for(const c of recordings)body.append(examineClip(c))
 dialog.showModal()
}
function recognition(w){
 const panel=card('How often was the emotion heard?','Recognition includes every eligible answer in the denominator.')
 const legend=node('div','','legend')
 for(const [name,color] of [['Recognized',sea],['Confused',rust],['Can’t tell',stone]]){
  const tag=node('span',name),dot=node('i');dot.style.background=color;tag.prepend(dot);legend.append(tag)
 }
 panel.append(legend)
 for(const r of w.matrix){
  const b=rowBar(labelOf(r.group),[[r.correct,sea],[r.confused,rust],[r.unsure,stone]],r.votes,
   r.votes?rate(r.correct,r.votes)+' · '+r.votes+(r.supported?'':' *'):'No votes',()=>inspectCell(w,r))
  b.title=r.correct+' recognized · '+r.confused+' confused · '+r.unsure+' uncertain';b.ariaLabel=labelOf(r.group)+' '+b.title
  panel.append(b)
 }
 panel.append(node('small','* Limited evidence. Select a row for counts and recordings.'))
 return panel
}
function svgEl(tag,attrs={},text){
 const el=document.createElementNS('http://www.w3.org/2000/svg',tag)
 for(const [key,val] of Object.entries(attrs))el.setAttribute(key,val)
 if(text!==undefined)el.textContent=text
 return el
}
// Keep label columns legible on phones by shortening only the ribbons.
function fitFlow(svg,available){
 const width=Math.min(615,Math.max(345,Math.round(available)))
 const shift=615-width
 svg.setAttribute('viewBox',`0 0 ${width} 382`)
 svg.setAttribute('width',width)
 svg.querySelector('.responses').setAttribute('transform',`translate(${-shift} 0)`)
 const transform=`translate(114 0) scale(${(357-shift)/357} 1) translate(-114 0)`
 for(const ribbon of svg.querySelectorAll('path'))ribbon.setAttribute('transform',transform)
}
function chartPanel(heading,svg,rows,keys,w){
 const wrap=card(),top=node('div','','chartTitle'),actions=node('div','','tools')
 const canvas=node('div','','chartBox'),tabular=node('div')
 canvas.append(svg);tabular.hidden=true
 const selected=id=>$(id).selectedOptions[0].textContent
 const context=[selected('#studyLanguage'),selected('#audience'),w.total.votes+' votes'].join(' · ')
 const filters=[selected('#protocol'),selected('#cohort')].join(' · ')
 const source=node('div','','chartSource'),details=node('details')
 details.append(node('summary','Source details'),node('div',filters),node('code','Snapshot '+w.snapshot))
 source.append(node('span',context),details)
 table(tabular,'Data',rows,keys)
 const toggle=button('Table',()=>{canvas.hidden=!canvas.hidden;tabular.hidden=!canvas.hidden;toggle.textContent=canvas.hidden?'Chart':'Table'},'link')
 const exportSvg=async ext=>{
  const copy=svg.cloneNode(true)
  if(copy.classList.contains('flow'))fitFlow(copy,615)
  const {width,height}=copy.viewBox.baseVal
  copy.setAttribute('height',height+58)
  copy.setAttribute('viewBox',`0 0 ${width} ${height+58}`)
  copy.append(svgEl('line',{x1:8,x2:width-8,y1:height,y2:height,stroke:'#dddbe0'}),
   svgEl('text',{x:8,y:height+21},context),
   svgEl('text',{x:8,y:height+42,fill:'#625e73','font-size':11},'BhaavCheck · '+filters+' · Snapshot '+w.snapshot))
  const file=new Blob([new XMLSerializer().serializeToString(copy)],{type:'image/svg+xml'})
  if(ext==='svg')return saveFile(heading+'.svg',file)
  const image=new Image(),url=URL.createObjectURL(file)
  try{
   image.src=url;await image.decode()
   const c=node('canvas');c.width=width*3;c.height=(height+58)*3
   const g=c.getContext('2d');g.fillStyle='#fffefa';g.fillRect(0,0,c.width,c.height);g.drawImage(image,0,0,c.width,c.height)
   c.toBlob(blob=>saveFile(heading+'.png',blob))
  }finally{URL.revokeObjectURL(url)}
 }
 actions.append(toggle,...['svg','png'].map(x=>button(x.toUpperCase()+' ↓',()=>exportSvg(x),'link')))
 top.append(node('h2',heading),actions);wrap.append(top,canvas,tabular,source)
 return wrap
}
function matrixChart(w,flow=false){
 const width=flow?615:585,height=flow?382:300
 const svg=svgEl('svg',{viewBox:`0 0 ${width} ${height}`,width,height,class:'graphic heat','font-family':'system-ui','font-size':13,fill:ink,role:'group','aria-label':flow?'Flow from target to response':'Judgments by target'})
 const text=(x,y,t,fill=ink,anchor='middle')=>svg.append(svgEl('text',{x,y,fill,'text-anchor':anchor},t))
 const inspect=(group,r,k)=>{
  const desc=labelOf(r.group)+' heard as '+labelOf(k)+' · '+r.heard[k]+' of '+r.votes+' · '+rate(r.heard[k],r.votes)
  group.setAttribute('aria-label',desc);group.append(svgEl('title',{},desc))
  group.onclick=()=>inspectCell(w,r,k)
  group.onkeydown=e=>{if(['Enter',' '].includes(e.key)){e.preventDefault();group.onclick()}}
 }
 const to=chartNames.map(k=>w.matrix.reduce((n,r)=>n+r.heard[k],0))
 if(flow){
  svg.classList.add('flow')
  const responses=svgEl('g',{class:'responses'})
  svg.append(responses)
  const step=220/(w.total.votes||1)
  // Reserve the same 100 units of whitespace across five targets and six responses.
  let start=40,end=40
  const offsets=to.map(n=>{const v=end;end+=step*n+20;return v})
  chartNames.forEach((k,j)=>{
   responses.append(svgEl('text',{x:487,y:offsets[j]+step*to[j]/2+4},labelOf(k)+' '+to[j]))
   responses.append(svgEl('rect',{x:471,y:offsets[j],width:7,height:step*to[j],fill:ink}))
  })
  w.matrix.forEach(r=>{
   text(98,start+step*r.votes/2+4,labelOf(r.group)+' '+r.votes,ink,'end')
   svg.append(svgEl('rect',{x:107,y:start,width:7,height:step*r.votes,fill:ink}))
   chartNames.forEach((k,j)=>{
    const width=step*r.heard[k];if(!width)return
    const a=start,b=offsets[j]
    const d=`M114 ${a} C270 ${a} 315 ${b} 471 ${b} V${b+width} C315 ${b+width} 270 ${a+width} 114 ${a+width} Z`
    const curve=svgEl('path',{d,fill:k===r.group?sea:k==='unsure'?stone:rust,'fill-opacity':.52,tabindex:0,role:'button'})
    inspect(curve,r,k);svg.append(curve);start+=width;offsets[j]+=width
   })
   start+=25
  })
  text(98,17,'Requested',ink,'end')
  responses.append(svgEl('text',{x:487,y:17},'Heard'))
  new ResizeObserver(([entry])=>{
   if(entry.contentRect.width)fitFlow(svg,entry.contentRect.width)
  }).observe(svg)
 }else{
  chartNames.forEach((k,j)=>text(128+82*j,22,labelOf(k)))
  w.matrix.forEach((r,i)=>{
   const y=35+i*51
   text(78,y+19,labelOf(r.group),ink,'end');text(78,y+36,'n = '+r.votes,'#777380','end')
   chartNames.forEach((k,j)=>{
    const x=89+j*82,fraction=r.votes?r.heard[k]/r.votes:0
    const g=svgEl('g',{tabindex:0,role:'button'})
    g.append(svgEl('rect',{x,y,width:78,height:47,rx:8,fill:k===r.group?sea:k==='unsure'?'#54516b':rust,'fill-opacity':.05+.95*Math.sqrt(fraction)}),
     svgEl('text',{x:x+39,y:y+28,'text-anchor':'middle',fill:fraction>.4?'white':ink,'font-weight':600},r.votes?metricText(r.heard[k],r.votes):'—'))
    inspect(g,r,k);svg.append(g)
   })
  })
 }
 const panel=chartPanel(flow?'Where judgments flow':'Requested ↓   Heard →',svg,w.matrix.map(r=>({target:r.group,votes:r.votes,...r.heard})),['target','votes',...chartNames],w)
 if(!flow)panel.append(button(rawNumbers?'Show percentages':'Show counts',()=>{rawNumbers=!rawNumbers;showReport(activeView)},'link'))
 panel.append(node('p','Teal = recognized · Orange = another emotion · Slate = uncertain. Select a mark to inspect evidence.','sub'))
 return panel
}
function coverage(w){
 const panel=card('Research coverage','Votes by language · Current selection below ten votes per take')
 const max=Math.max(1,...w.coverage.map(c=>c.votes))
 for(const c of w.coverage){
  const btn=rowBar(langName(c.group),[[c.votes,ink]],max,c.votes?c.votes+' votes':'Awaiting votes',()=>{
   $('#studyLanguage').value=c.group;$('#cohort').value='all';findings()
  })
  panel.append(btn,node('small',(c.paused?'Paused · ':'')+c.ready+' of '+c.selected+' takes at 10+ · '+c.gap+' judgments needed in this slice'))
 }
 if(w.scope.language!=='all'&&w.scope.language!=='self'){
  const deficits=w.coverage[0]?.deficits||[]
  if(deficits.length){
   const fold=node('details')
   fold.append(node('summary','Which recordings need votes? · '+deficits.length))
   for(const d of deficits.slice().sort((x,y)=>y.needed-x.needed)){
    const c=clips.find(x=>x.id===d.clip)
    if(c)fold.append(button(title(c.intended_emotion)+' · '+c.sentence.slice(0,32)+' · Take '+c.take_no+' · '+d.needed+' needed ↗',()=>openRecording(d.clip),'link'))
   }
   panel.append(fold)
  }
 }
 if(!w.coverage.length)panel.append(node('p','No registered selection in this scope.'))
 return panel
}
function timeline(w){
 const panel=card('Study activity','Eligible votes by session completion date · India time')
 const peak=Math.max(...w.timeline.map(r=>r.votes),1)
 for(const r of w.timeline)panel.append(rowBar(r.group,[[r.votes,rust]],peak,r.sessions+' sessions · '+r.votes))
 return panel
}
function overview(w){
 const grid=node('div','','rgrid'),t=w.total
 const leader=w.matrix.filter(r=>r.supported).sort((a,b)=>b.confused/b.votes-a.confused/a.votes)[0]
 const single=!['all','self'].includes(w.scope.language)
 const feature=card('','','feature')
 feature.append(node('small',single?'RESEARCH NOTE':'START EXPLORING','kicker'))
 if(single&&w.matrix.every(r=>r.supported)&&leader?.confused){
  const ties=w.matrix.filter(r=>r.confused*leader.votes===leader.confused*r.votes)
  feature.append(node('h2',ties.map(r=>labelOf(r.group)).join(' & ')+(ties.length===1?' was':' were')+' most often heard as another emotion.'),
   node('p',leader.confused+' of '+leader.votes+' '+leader.group+' judgments · '+leader.unsure+' uncertain. This is an observation within this sample.'),
   button('Investigate '+leader.group+' →',()=>investigate(leader.group)))
 }else{
  feature.append(node('h2',single?'We need more evidence.':'Which feelings come through?'),
   node('p',single?'Aim for ten judgments and five sessions for each requested emotion.':'Select a language to investigate its most common confusions. Pooled results reflect the number of votes, not equal weights per language.'),
   button('Explore emotions →',()=>showReport('Emotions')))
 }
 grid.append(feature,coverage(w),matrixChart(w),recognition(w))
 const map=card('Coverage by requested emotion','A check marks at least 10 votes from 5 sessions. Numbers are votes.')
 table(map,'Language coverage',w.coverage.map(c=>Object.fromEntries([['language',langName(c.group)],...c.targets.map(t=>[t.group,t.votes+(t.supported?' ✓':'')])])),['language',...emotions])
 const low=node('div','','rgrid');low.append(timeline(w),map)
 const languages=node('div','','languageIndex')
 for(const flag of [true,false]){
  const column=node('div')
  column.append(node('small',flag?'Listening checks':'Self-reported understanding'))
  for(const x of w.index.filter(x=>x.checked===flag)){
   const b=button('',()=>{
    $('#studyLanguage').value=x.language
    for(const selector of ['#audience','#cohort','#protocol'])$(selector).value='all'
    findings()
   })
   b.append(node('b',langName(x.language)),node('small',x.votes?x.votes+' votes':x.published?'Awaiting votes':'No study'))
   b.setAttribute('aria-pressed',w.scope.language===x.language)
   column.append(b)
  }
  languages.append(column)
 }
 const navigator=node('details','','studyIndex')
 navigator.open=!single
 navigator.append(node('summary','All '+w.index.length+' languages · overall participation · choosing one clears filters'),languages)
 $('#report').append(navigator,scoreCards([['Eligible votes',t.votes],['Sessions',t.sessions],['Recognition',rate(t.correct,t.votes)],['Can’t tell',rate(t.unsure,t.votes)]]),grid,low)
}
function axis(items,current,action){
 const box=node('div','','axis')
 for(const key of items){
  const btn=button(title(key),()=>action(key));btn.setAttribute('aria-pressed',key===current);box.append(btn)
 }
 return box
}
function comparisons(w,view){
 const tools=w.tools[focusTarget],box=$('#report')
 box.append(axis(emotions,focusTarget,k=>{focusTarget=k;showReport(view)}))
 const grid=node('div','','rgrid')
 for(const name of view==='Voices & Takes'?['check_take_consistency','compare_voices','compare_voice_languages','compare_languages','compare_wordings','analyze_text_cues']:['analyze_naturalness','analyze_word_errors','analyze_duration','analyze_fading','compare_audiences']){
  const list=tools[name],panel=card(w.names[name],
   name==='analyze_fading'?'Requires matched legacy end judgments for 1, 2, 4 and 6 sentences, each at least ten seconds.':
   name==='analyze_text_cues'?'Prism predicts wording alone. No additional provider requests.':
   name==='compare_languages'?'Same source and target. Voices and translations can differ.':
   name==='compare_voice_languages'?'Voice ID language code. Style and identity may differ.':'Observed recognition · * insufficient support')
  if(!list.length)panel.append(node('p','No matched data in this selection.'))
  const renderRow=r=>{
   const el=node('div')
   const b=rowBar(r.group,[[r.correct,sea]],r.votes,rate(r.correct,r.votes)+' · '+r.votes+(r.supported?'':' *'),()=>{
    const dialog=$('#inspectEvidence'),body=dialog.querySelector('div')
    body.replaceChildren(node('small',w.snapshot+' · '+w.names[name]),node('h2',r.group+' · '+r.correct+' of '+r.votes+' recognized'),
     node('p',r.sessions+' sessions. These recordings show their full counts in this selection.'),
     ...r.clips.map(cid=>examineClip(w.details[cid])))
    dialog.showModal()
   })
   el.append(b)
   return el
  }
  if(list.some(r=>r.block)){
   for(const id of new Set(list.map(r=>r.block))){
    const group=list.filter(r=>r.block===id),fold=node('details')
    const recordings=group.flatMap(r=>r.clips.map(cid=>w.details[cid]))
    fold.append(node('summary','Set '+id+' · '+recordings.length+' takes'+(group.every(r=>r.supported)?'':' · too few to conclude')))
    const blind=node('div')
    blind.append(button('Blind compare',()=>{
     const shuffled=recordings.slice()
     for(let i=shuffled.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[shuffled[i],shuffled[j]]=[shuffled[j],shuffled[i]]}
     blind.replaceChildren(...shuffled.map(r=>examineClip(r,true)))
    },'link'))
    fold.append(blind,...group.map(renderRow));panel.append(fold)
   }
  }else for(const r of list)panel.append(renderRow(r))
  panel.append(button('Investigate →',()=>investigate(focusTarget,name),'link'))
  grid.append(panel)
 }
 box.append(grid)
}
function showReport(view){
 pauseResults()
 const box=$('#report'),r=reportData,w=r.workbench
 activeView=view
 $('#views').replaceChildren(...['Overview','Emotions','Voices & Takes','Quality','Research Agent','Findings','Data & Exports'].map(key=>{
  const btn=button(key,()=>showReport(key));btn.setAttribute('aria-pressed',key===view);return btn
 }))
 const pill=$('#views [aria-pressed=true]')
 $('#views').scrollLeft=Math.max(0,pill.offsetLeft-$('#views').offsetLeft-8)
 const method=r.method==='self_reported'?'Self-reported · no listening checks':'Two listening checks passed'
 box.replaceChildren(node('span',method+'  /  '+new Date(w.captured).toLocaleString()+'  /  '+w.protocols.map(x=>(x.group==='2'?'Early answers':'Full playback')+' '+x.votes).join(' · '),'stamp'))
 if(!w.total.votes)box.append(node('p','No eligible votes in this selection yet.'))
 else if(!w.total.supported)box.append(node('p','Too few to conclude. At least 10 judgments and 5 sessions are needed.'))
 if(view==='Overview')overview(w)
 if(view==='Emotions'){
  const grid=node('div','','rgrid');grid.append(matrixChart(w),recognition(w));box.append(grid,matrixChart(w,true))
  if(w.matrix.every(r=>r.supported))researchBrief(box,r.brief)
 }
 if(view==='Voices & Takes'){
  comparisons(w,view)
  const lookup=card('Inspect a recording')
  const input=node('input');input.type='search';input.placeholder='Search recording text, voice or request ID';input.ariaLabel=input.placeholder
  const list=node('div')
  const choices=Object.values(w.details).map(x=>({x,key:[x.voice,x.sentence,x.request_id].join(' ').toLowerCase()}))
  input.oninput=()=>{
   const query=input.value.toLowerCase()
   const hits=choices.filter(c=>c.key.includes(query))
   let count=0
   list.replaceChildren(node('small',quantity(hits.length,'recording')))
   const more=button('Show more',append,'link')
   function append(){
    more.remove()
    list.append(...hits.slice(count,count+30).map(c=>examineClip(c.x)))
    count+=30
    if(count<hits.length)list.append(more)
   }
   append()
  }
  lookup.append(input,list);input.oninput();box.append(lookup)
 }
 if(view==='Quality'){
  const g=r.generation
  box.append(scoreCards([['Robotic flags',w.total.robotic],['Word errors',w.total.wrong_word],['Generation failures',g.errors],['Mean generation',g.latency==null?'—':g.latency+' ms']]),node('p','Generation covers all study takes in this language. Flags reflect the vote filters. Neither measures playback latency.','sub'))
  const annotations=card('Owner annotations','Current study takes in the Library · excluded from listener votes')
  const ids=new Set(r.takes.map(t=>t.experiment+'-'+t.intended_emotion+'-'+t.take_no))
  const reviewed=clips.filter(c=>c.reviewed&&ids.has(c.experiment_id+'-'+c.intended_emotion+'-'+c.take_no))
  for(const f of data.flags)annotations.append(rowBar(f,[[reviewed.filter(c=>c.flags.includes(f)).length,rust]],reviewed.length,reviewed.filter(c=>c.flags.includes(f)).length+' / '+reviewed.length))
  box.append(annotations)
  table(box,'Playback device',r.devices,['group','votes','recognition','robotic','wrong_word','caution'])
  comparisons(w,view)
 }
 if(view==='Data & Exports'){
  const detail=node('div');box.append(detail);originalReport(detail,r)
 }
 if(view==='Research Agent'||view==='Findings')researchAgent.open(view,box,w)
}
// Cache navigation only. Agent verification, explicit refresh and exports read fresh data.
const reports=new Map()
window.clearReports=()=>reports.clear()
function snapshotFor(path,force=false){
 const previous=reports.get(path)
 if(!force&&previous&&performance.now()-previous.created<30000)return previous.result
 reports.delete(path)
 const entry={created:performance.now(),result:api(path+'&workbench=true')}
 reports.set(path,entry)
 if(reports.size>5)reports.delete(reports.keys().next().value)
 entry.result.catch(()=>{if(reports.get(path)===entry)reports.delete(path)})
 return entry.result
}
function reportPath(){
 return 'results?'+new URLSearchParams({language:$('#studyLanguage').value,audience:$('#audience').value,protocol:$('#protocol').value,cohort:$('#cohort').value})
}
window.prepareOverview=()=>snapshotFor(reportPath())
async function findings(force=false){
 const seq=++reportSeq,box=$('#report')
 const path=reportPath()
 for(const id of ['#csv','#md'])$(id).removeAttribute('href')
 $('#views').replaceChildren()
 box.replaceChildren(node('p','Loading results…'))
 try{
  const result=await snapshotFor(path,force===true)
  if(seq!==reportSeq||tab!=='results')return
  for(const ext of ['csv','md'])$('#'+ext).href='/api/admin/'+path+'&download='+ext
  if(!result.workbench)return originalReport(box,result)
  reportData=result
  const cohort=$('#cohort'),prior=cohort.value
  cohort.replaceChildren(new Option('All rounds','all'),...result.workbench.rounds.map(k=>new Option('Round '+k.slice(0,7),k)))
  if([...cohort.options].some(o=>o.value===prior))cohort.value=prior
  showReport(activeView)
 }catch(e){
  if(seq===reportSeq)box.replaceChildren(node('p',e.message),button('Retry',()=>findings(true),'link'))
  else throw e
 }
}
for(const id of ['#audience','#studyLanguage','#protocol','#cohort'])$(id).onchange=()=>{
 if(['#audience','#studyLanguage'].includes(id))$('#cohort').value='all'
 findings()
}
$('#reloadResults').onclick=()=>findings(true)
