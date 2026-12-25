'use strict';
const $=s=>document.querySelector(s),form=$('form'),audio=$('audio')
const token=new URLSearchParams(location.hash.slice(1)).get('invite')||sessionStorage.getItem('review')
if(token)sessionStorage.setItem('review',token)
history.replaceState(null,'','/review')
async function call(operation,item={},extra={}){
 const response=await fetch('/api/review',{method:'POST',headers:{'Content-Type':'application/json','X-Invitation':token||''},
 body:JSON.stringify({operation,target:item.target,kind:item.kind,...extra})})
 if(!response.ok)throw Error('This invitation may have expired or the item changed. Refresh or ask for a new link.')
 return operation==='audio'?response.blob():response.json()
}
function warn(e){$('#notice').textContent=e.message;$('#notice').hidden=false}
let busy=false,src
async function display(){
 const {items,language}=await call('list')
 const local=lexicon[language.slice(0,2)]
 $('#copyCheck').hidden=!local
 if(local)$('#copyCheck p').textContent=local.join(' · ')+' — Happy / Sad / Angry / Fear / Neutral / Can’t tell. Include any wording issues in your notes.'
 const item=items.find(x=>!x.decision)
 form.hidden=true
 if(src)URL.revokeObjectURL(src)
 if(!item){
  $('h1').textContent='Review complete'
  $('#intro').textContent='No more items in this invitation. Your reviews are separate from listener votes.'
  return
 }
 const clip=item.kind==='clip'
 $('#position').textContent=language+' · '+(items.indexOf(item)+1)+' of '+items.length
 $('h1').textContent=clip?'Check this recording':'Check the wording'
 $('#intro').textContent=clip?'Check pronunciation, missing words and audio quality. Note weak emotion, but keep an intelligible recording even if it sounds different from the target.':'Check the meaning against the English reference, natural phrasing and emotional neutrality.'
 $('#reference').textContent=clip?'Requested emotion · '+item.emotion:'English reference · '+item.reference
 $('h2').textContent=item.wording
 $('h2').lang=language
 form.reset()
 audio.hidden=!clip
 form.querySelectorAll('button').forEach(b=>b.disabled=clip)
 if(clip){
  src=URL.createObjectURL(await call('audio',item));audio.src=src
  audio.onended=()=>form.querySelectorAll('button').forEach(b=>b.disabled=false)
 }
 form.hidden=false
 form.onsubmit=async e=>{
  e.preventDefault()
  if(busy||!e.submitter||e.submitter.disabled)return
  const decision=e.submitter.value,note=$('textarea').value.trim()
  if(decision==='revise'&&!note)return warn(Error('Please describe the change needed.'))
  busy=true
  try{
   await call('save',item,{decision,note})
   $('#notice').hidden=true
   await display()
   window.scrollTo(0,0)
  }catch(e){warn(e)}finally{busy=false}
 }
}
display().catch(e=>{$('#intro').textContent='Private invite required.';warn(e)})
