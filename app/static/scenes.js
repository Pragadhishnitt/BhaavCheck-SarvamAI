'use strict'
let sceneSelection=location.pathname.startsWith('/scene/')?location.pathname.split('/')[2]:''
const scriptLines=()=>$('#scriptText').value.split('\n').map(s=>s.trim()).filter(Boolean)
function editScene(lines){
 const box=$('#scriptLines')
 box.replaceChildren()
 const voices=data.languages[$('#sceneLang').value].voices
 for(const line of lines){
  const el=node('div','','stack'),tools=node('div','','fields')
  const speaker=node('input'),mood=node('select'),voice=node('select')
  speaker.value=line.speaker;speaker.maxLength=50;speaker.ariaLabel='Speaker'
  mood.ariaLabel='Emotion';voice.ariaLabel='Voice'
  mood.replaceChildren(...emotions.map(x=>new Option(title(x),x)));mood.value=line.emotion
  voice.replaceChildren(...voices.map(x=>new Option(voiceName(x),x)))
  tools.append(speaker,mood,voice)
  el.append(node('strong',line.text),tools)
  box.append(el)
 }
 $('#sceneCreate').disabled=!lines.length||!voices.length
 if(lines.length&&!voices.length)message('Configure a verified voice for this language.')
}
$('#scriptText').oninput=$('#sceneLang').onchange=()=>editScene([])
$('#manual').onclick=()=>editScene(scriptLines().map(text=>({text,speaker:'Narrator',emotion:'neutral'})))
$('#suggest').onclick=async()=>{
 const script=$('#scriptText').value
 if(!script||!await confirmCost('Suggest speakers and emotions?', 'Up to 2 chat calls including one retry. No synthesis.','Use credits'))return
 const lines=await api('suggest',{script,confirm_calls:2})
 if(script===$('#scriptText').value)editScene(lines)
}
$('#sceneCreate').onclick=async()=>{
 if(busy)return
 const lines=Array.from($('#scriptLines').children,el=>({
  speaker:el.querySelector('input').value,text:el.querySelector('strong').textContent,
  emotion:el.querySelector('select').value,voice:el.querySelector('select:last-child').value}))
 const takes=Number($('#sceneTakes').value),confirm_calls=takes*lines.length
 const payload={title:$('#sceneName').value,script:$('#scriptText').value,language:$('#sceneLang').value,takes,lines,confirm_calls}
 if(!await confirmCost('Generate a scene?',lines.length+' lines × '+takes+' takes = '+confirm_calls+' synthesis calls. Zero transcription calls.','Use credits'))return
 setBusy(true)
 try{
  const scene=await api('scenes',payload)
  sceneSelection=scene.id;clips.unshift(...scene.clips);$('#scriptBox').open=false
  for(const id of new Set(scene.clips.map(c=>c.experiment_id))){
   const batch=scene.clips.filter(c=>c.experiment_id===id)
   await generate(batch,false)
   if(batch.some(c=>c.status!=='ready'))return
  }
  show('scenes')
 }finally{setBusy(false)}
}
async function loadScenes(){
 const list=await api('scenes')
 $('#sceneList').replaceChildren(...list.map(x=>new Option(x.title+' · '+x.language,x.id)))
 if(list.some(x=>x.id===sceneSelection))$('#sceneList').value=sceneSelection
 if(!list.length)$('#scriptBox').open=true
 await sceneView()
}
async function sceneView(){
 const sid=sceneSelection=$('#sceneList').value,box=$('#sceneLines')
 box.replaceChildren()
 if(!sid)return
 const r=await api('scenes/'+sid)
 if(sid!==sceneSelection)return
 for(const line of r.lines){
  const p=node('div','','panel stack'),first=line.rows[0]
  const choose=node('select')
  choose.add(new Option('Automatic selection',''))
  p.append(node('b',first.line_order+' · '+first.speaker+' · '+title(first.intended_emotion)),node('h3',first.sentence))
  for(const take of line.rows){
   const name='Take '+take.take_no+(line.winner===take.id?' · Selected':'')
   p.append(node('p',name+' · '+(take.recognition==null?'—':take.recognition+'%')+' · '+take.listeners+' listeners · '+take.votes+' votes · '+take.caution))
   const c=clips.find(x=>x.id===take.id)
   if(c&&take.status==='ready'&&take.active){
    p.append(player(c),trace(c));choose.add(new Option('Override · Take '+take.take_no,take.id))
   }
  }
  choose.value=first.override_clip||''
  choose.onchange=async()=>{await api('scenes/'+sid+'/'+first.line_order+'/override?clip='+choose.value,{});await sceneView()}
  p.append(choose);box.append(p)
 }
 const stitch=button('Stitch best takes',async()=>{
  stitch.disabled=true
  try{await api('scenes/'+sid+'/stitch',{});await sceneView()}finally{stitch.disabled=false}
 },'primary')
 stitch.disabled=!data.remote||!r.lines.length||r.lines.some(x=>!x.winner)
 if(stitch.disabled)box.append(node('p','Needs private Supabase storage and a winner per line. Each non-neutral winner needs five eligible votes or a manual selection. Neutral defaults to take 1.'))
 box.append(stitch)
 if(r.current){
  const player=node('audio'),a=node('a','Download scene ↓')
  player.src=a.href='/api/admin/scenes/'+sid+'/audio';player.controls=true;a.download='scene.wav'
  const out=node('div','','panel stack');out.append(player,a);box.append(out)
 }
}
$('#sceneList').onchange=sceneView
