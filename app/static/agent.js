'use strict'
const researchAgent=(()=>{
 const prefix='research-agent/'
 function field(text,input){
  const wrap=node('label',text);wrap.append(input);return wrap
 }
 function select(label,options,value){
  const input=node('select');input.ariaLabel=label
  for(const [key,text] of Object.entries(options))input.add(new Option(text,key))
  if(value in options)input.value=value
  return input
 }
 function design(result,clip){
  const voices=data.languages[clip.study_language+'-IN'].voices
  if(result.design==='voice'&&voices.length<2)return message('Configure two eligible voices before opening this comparison.',true)
  if($('#sentence').value&&!confirm('Replace the current Create draft?'))return
  clearDraft()
  const locale=clip.study_language+'-IN'
  selectLanguage(locale)
  $('#voicePlan').value=result.design==='voice'?'pair':'single'
  $('#voice').value=clip.voice
  if(result.design==='voice')$('#secondVoice').value=voices.find(v=>v!==clip.voice)
  $('#sentence').value=clip.sentence
  $('#placement').value=clip.per_sentence?'sentence':'passage'
  $('#pair').value=''
  $('#takes').value='3'
  const moods=[result.target]
  if(result.design==='contrast')moods.push(result.alternative&&emotions.includes(result.alternative)&&result.alternative!==result.target?result.alternative:result.target==='neutral'?'sad':'neutral')
  for(const option of $('#emotions').querySelectorAll('input'))option.checked=moods.includes(option.value)
  preview();show('new')
  message($('#voice').value?'Draft only. Review the wording, placement and voices before generating.':'Original voice unavailable for this language. Choose an authorized voice.',true)
 }
 function sourceView(item,ref,entry){
  const r=entry.source,dialog=$('#inspectEvidence'),body=dialog.querySelector('div')
  const rows=item.recordings.filter(c=>r.clips?r.clips.includes(c.group):
   r.group==='All'||(r.group===c.intended_emotion))
  body.replaceChildren(node('small',item.snapshot+' / '+ref,'kicker'),node('h2',reportData.workbench.names[entry.tool]),
   node('p',langName(item.scope.language)+' · '+item.scope.method.replaceAll('_',' ')+' · '+item.scope.audience+' · '+item.scope.protocol+' · round '+item.scope.cohort))
  if(r.heard){
   body.append(node('h3',r.group+' · '+r.votes+' votes from '+r.sessions+' sessions'))
   for(const [k,n] of Object.entries(r.heard)){
    const b=rowBar(labelOf(k),[[n,sea]],r.votes,n+' / '+r.votes+' · '+rate(n,r.votes))
    body.append(b)
   }
   body.append(node('p','Robotic flags · '+r.robotic+'   /   Word errors · '+r.wrong_word))
  }
  if(r.coverage)table(body,'Exposure gaps',r.coverage,['group','selected','ready','gap'])
  if(entry.shared)body.append(node('small','Exact aggregate sent to 105B'),node('pre',JSON.stringify(entry.shared,null,2)))
  if(rows.length)body.append(node('h3','Contributing recordings · '+rows.length),
    node('small','Each recording shows its full counts in this snapshot. Group counts above may be a subset.'),...rows.map(c=>examineClip(c)))
  dialog.showModal()
 }
 function render(el,item,w,runId){
  const takes=item.recordings.filter(c=>c.intended_emotion===item.target)
  const panel=card(item.barriers.length?'More evidence needed':'Exploratory finding')
  panel.append(node('small',item.engine+' · '+item.calls+' model calls · '+new Date(item.captured).toLocaleString()),
   node('p',item.scope.language+' / '+item.scope.audience+' · '+w.names[item.tool]+' · '+item.ref,'sub'))
  if(item.snapshot!==w.snapshot)panel.append(node('b','Historical snapshot · different from the current selection'))
  const focus=item.sources[item.ref].source
  const proof=node('div','','findingProof')
  const response=item.alternative
  proof.append(node('small','OBSERVED  /  '+langName(item.scope.language).toUpperCase()),
   node('h2',labelOf(item.target)+(response?' → '+labelOf(response):'')+' · '+(response?focus.heard[response]:focus.correct)+' of '+focus.votes),
   node('p',item.observed))
  const distribution=node('div')
  for(const k of chartNames){
   const n=focus.heard[k]
   distribution.append(rowBar(labelOf(k),[[n,k===item.target?sea:k==='unsure'?stone:rust]],focus.votes,n+' · '+rate(n,focus.votes),()=>{
    const subset=item.recordings.filter(c=>c.intended_emotion===item.target&&c.heard[k])
    const dialog=$('#inspectEvidence')
    dialog.querySelector('div').replaceChildren(node('small',item.ref),node('h2',labelOf(item.target)+' → '+labelOf(k)+' · '+n+' of '+focus.votes),
     node('p',subset.length+' contributing takes · '+focus.sessions+' sessions for the requested emotion'),
     ...subset.map(c=>examineClip(c)))
    dialog.showModal()
   }))
  }
  const split=node('div','','rgrid')
  split.append(proof,distribution)
  panel.append(split)
  const links=node('div','','tools')
  for(const id of new Set([item.ref,...item.refs])){
   const entry=item.sources[id]
   links.append(button(id===item.ref?'Verify counts ↗':id+' · '+w.names[entry.tool]+' ↗',()=>sourceView(item,id,entry),'link'))
  }
  panel.append(links)
  if(item.tool==='get_confusion_matrix'||item.tool==='get_coverage'){
   for(const r of item.matrix)panel.append(rowBar(labelOf(r.group),[[r.confused,rust]],r.votes,r.confused+' / '+r.votes+' confused',()=>sourceView(item,r.ref,{source:r,tool:item.tool})))
  }
  if(item.tool==='get_coverage_gaps')table(panel,'Current selection',item.coverage,['group','selected','ready','gap'])
  for(const reason of item.barriers)panel.append(node('b',reason+' '))
  if(item.groups.length){
   panel.append(node('h3','Supporting groups · select to verify'))
   item.groups.forEach((r,i)=>panel.append(rowBar('G'+(i+1)+' · '+(r.block?'Set '+r.block+' · ':'')+r.group,[[r.correct,sea]],r.votes,r.correct+' / '+r.votes+' recognized'+(r.supported?'':' · limited'),()=>sourceView(item,'G'+(i+1),{source:r,tool:item.tool}))))
  }
  panel.append(node('h3','Limitations'),node('p',item.limits.join(' ')),node('h3','Hypothesis'),node('p',item.hypothesis),
   node('h3','Next experiment'),node('p',item.experiment))
  if(!item.barriers.length&&item.design!=='coverage'){
   panel.append(node('p','Keep language and playback rules fixed. Randomize exposure across fresh sessions. Measure recognition and uncertainty per condition, including every eligible answer. Review at least 10 judgments from 5 sessions per condition before interpreting descriptive rates.','sub'))
  }
  const evidence=node('details');evidence.append(node('summary','Inspect evidence · '+takes.length+' takes'))
  for(const c of takes)evidence.append(examineClip(c))
  panel.append(evidence)
  const steps=node('details')
  steps.append(node('summary','Investigation history · '+item.engine),node('p',item.steps.map(k=>w.names[k]).join(' → ')))
  if(item.refs.length)steps.append(node('p','Cited · '+item.refs.join(', ')),node('pre',JSON.stringify(item.issued,null,2)))
  panel.append(steps)
  if(takes.length&&!item.barriers.length&&item.design!=='coverage'){
   const pick=select('Source take',Object.fromEntries(takes.map((r,i)=>[i,r.wording+' · '+voiceName(r.voice)+' · Take '+r.take_no])),0)
   panel.append(field('Base a draft on',pick),button('Open draft in Create →',()=>design(item,takes[pick.value]),'link'))
  }
  if(runId&&!item.barriers.length){
   const notes=node('textarea');notes.maxLength=2000
   const save=button('Approve and save privately',async()=>{
    if(!confirm('I reviewed the evidence and limitations. Save this snapshot?'))return
    save.disabled=true
    try{await api(prefix+'findings',{token:runId,approved:true,notes:notes.value});showReport('Findings')}
    finally{save.disabled=false}
   },'primary')
   panel.append(field('Private review notes',notes))
   if(window.dictation)window.dictation(panel,notes)
   panel.append(save)
  }else if(item.id){
   if(item.notes)panel.append(node('p',item.notes))
   const bar=node('div','','tools')
   for(const [k,name] of Object.entries({redacted:'Redacted JSON',private:'Private reproduction file',cowork:'Cowork package'})){
    const link=node('a',name+' ↓')
    link.href='/api/admin/'+prefix+'findings/'+item.id+'/export?format='+k
    bar.append(link)
   }
   panel.append(bar,node('small','Keep reproduction files private. Inspect the redacted export before sharing.'))
  }
  el.append(panel)
 }
 async function archive(box,w){
  const area=card('Saved findings','Approved snapshots remain separate from the live report.')
  const importFile=node('input')
  importFile.type='file';importFile.accept='.json'
  const imported=node('div')
  importFile.onchange=async()=>{
   const f=importFile.files[0]
   if(!f)return
   if(f.size>500000)return message('Choose a redacted snapshot under 500 KB.')
   const x=await api(prefix+'import',JSON.parse(await f.text()))
   imported.replaceChildren(node('h3','Imported · read only · '+x.language+' · '+x.snapshot),
    node('p',new Date(x.captured).toLocaleString()+' · '+x.method+' · '+x.audience),
    node('p',w.names[x.tool]+' · '+x.engine),node('p',x.cautions.join(' ')),
    node('p',x.hypothesis+' '+x.proposal))
   if(x.response)imported.append(node("p",x.count+" heard "+x.target+" as "+x.response))
   for(const r of x.matrix)if(r.confused!=null)imported.append(rowBar(title(r.target),[[r.confused,rust]],r.votes,rate(r.confused,r.votes)+' confused'))
   table(imported,'Supported targets · dashes are suppressed',x.matrix,['target','sessions','votes','correct','confused','unsure'])
  }
  area.append(field('Explore redacted JSON from another installation',importFile),imported)
  box.append(area)
  const list=await api(prefix+'findings')
  if(!list.length)area.append(node('p','No approved investigations yet.'))
  if(!list.length)return
  const filter=node('input');filter.type='search';filter.placeholder='Search language, target, snapshot or note';filter.ariaLabel='Search saved findings'
  const rows=node('div')
  filter.oninput=()=>{
   rows.replaceChildren()
   for(const x of list){
    if(![x.target,x.alternative,x.snapshot,x.notes,x.engine,w.names[x.tool],langName(x.scope.language)].join(' ').toLowerCase().includes(filter.value.trim().toLowerCase()))continue
    const fold=node('details')
    fold.open=!rows.childElementCount
    fold.append(node('summary',langName(x.scope.language)+' · '+labelOf(x.target)+' · '+w.names[x.tool]+' · '+new Date(x.captured).toLocaleDateString()))
    render(fold,x,w)
    rows.append(fold)
   }
   if(!rows.childElementCount)rows.append(node('p','No saved findings match.'))
  }
  area.append(filter,rows);filter.oninput()
 }
 function open(view,box,w){
  if(view==='Findings')return archive(box,w)
  const first=window.initialInvestigation||{};window.initialInvestigation=null
  const panel=card('What should we test next?','The model can choose read-only analyses and a follow-up. Counts always come from the selected research snapshot.')
  const tool=select('Research question',w.names,first.tool||'get_confusion_matrix')
  const target=select('Requested emotion',Object.fromEntries(emotions.map(k=>[k,title(k)])),focusTarget)
  const heard=select('Response',{ '':'Most common alternative',...Object.fromEntries(chartNames.map(k=>[k,labelOf(k)]))},first.heard)
  const mode=select('Mode',{offline:'Offline · free',quick:'105B · one call',agent:'105B · up to four calls'},'offline')
  if(!data.research){
   mode.options[1].disabled=mode.options[2].disabled=true
   panel.append(node('p','Local analysis is ready. Enable CHAT and RESEARCH for Sarvam 105B.'))
  }
  const search=node('input');search.placeholder='e.g. Why does sadness sound neutral?'
  const prompt=node('small','Only approved aggregate evidence and scope can leave Studio. Your question stays on this device.')
  search.oninput=()=>{
   const t=search.value.toLowerCase()
   const matches=emotions.filter(k=>t.includes(k)).sort((a,b)=>t.indexOf(a)-t.indexOf(b))
   if(matches.length)target.value=matches[0]
   heard.value=matches[1]||''
   const topics=[['voice origin|cross.language voice','compare_voice_languages'],['language|translation','compare_languages'],['take|repeat|consistent','check_take_consistency'],['voice|speaker','compare_voices'],['word error|pronunci','analyze_word_errors'],['word|sentence','compare_wordings'],['robot','analyze_naturalness'],['prism|cue','analyze_text_cues'],['long|duration','analyze_duration'],['fad','analyze_fading'],['native|audience','compare_audiences'],['gap|need|recruit','get_coverage_gaps'],['most|worst|matrix','get_confusion_matrix'],['test|experiment','design_followup']]
   const topic=topics.find(([pattern])=>new RegExp(pattern).test(t))
   tool.value=topic?.[1]||'get_emotion_breakdown'
   prompt.textContent='Local suggestion · '+w.names[tool.value]+'. Only selected options are used.'
  }
  const controls=node('div','','scopeFilters')
  controls.append(field('Question',tool),field('Target',target),field('Heard',heard),field('Analysis',mode))
  const result=node('div'),action=button('Preview investigation →',async()=>{
   const input={scope:w.scope,snapshot:w.snapshot,tool:tool.value,target:target.value,heard:heard.value,mode:mode.value}
   const response=await api(prefix+'preview',input)
   if(!panel.isConnected||tool.value!==input.tool||target.value!==input.target||heard.value!==input.heard||mode.value!==input.mode)return
   result.replaceChildren()
   const {token,budget,preview}=response
   const summary=card('Evidence check',preview.observed)
   if(preview.barriers.length)summary.append(node('p',preview.barriers.join(' ')))
   if(input.mode!=='offline'&&!budget)summary.append(node('p','Offline only. Check support and the CHAT and RESEARCH switches.'))
   if(budget){
    const out=node('details')
    out.append(node('summary','Inspect allowed evidence before sending'),node('pre',JSON.stringify({scope:w.scope,tools:preview.safe},null,2)))
    summary.append(out,node('p','Maximum '+budget+' calls · 1,200 output tokens each · no retries. Pricing depends on your Sarvam plan.'))
   }
   const launch=button(budget?'Confirm up to '+budget+' paid calls':'Run offline',async()=>{
    launch.disabled=action.disabled=true
    for(const el of [search,tool,target,heard,mode])el.disabled=true
    try{
     const {id}=await api(prefix+'runs',{token,confirm_calls:budget})
     const status=node('p'),cancel=button('Stop further calls',()=>api(prefix+'runs/'+id+'/cancel',{}),'link')
     summary.replaceChildren(status,cancel)
     while(true){
      if(!result.isConnected){await api(prefix+'runs/'+id+'/cancel',{});break}
      const run=await api(prefix+'runs/'+id)
      status.textContent=run.status+' · '+run.calls+' requests · '+run.events.map(k=>w.names[k]).join(' → ')
      if(!['running','checking'].includes(run.status)){
       cancel.remove()
       if(run.warning)summary.append(node('p',run.warning))
       if(run.result)render(result,run.result,w,id)
       break
      }
      await new Promise(resolve=>setTimeout(resolve,1000))
     }
    }finally{action.disabled=false;for(const el of [search,tool,target,heard,mode])el.disabled=false}
   },'primary')
   summary.append(launch);result.append(summary)
  },'primary')
  controls.onchange=()=>result.replaceChildren()
  search.addEventListener('input',()=>result.replaceChildren())
  panel.append(field('Ask in your own words · matched locally',search),prompt,controls,action)
  box.append(panel,result)
 }
 return {open}
})()
