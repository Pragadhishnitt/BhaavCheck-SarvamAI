'use strict'
window.dictation=(parent,notes)=>{
 const el=node('div','','dictate')
 if(!data.dictate){
  el.append(node('small','Optional voice notes · Enable Dictate in local settings.'))
  parent.append(el);return
 }
 let stream,ctx,work,url,observer,serial=0
 const status=node('small');status.setAttribute('role','status')
 const record=button('Dictate a note',start,'link')
 const stop=button('Stop',()=>work?.port.postMessage('stop'))
 const discard=button('Discard',reset,'link')
 const content=node('div')
 function cleanup(){
  stream?.getTracks().forEach(t=>t.stop());stream=null
  work?.disconnect();work=null
  ctx?.close();ctx=null
 }
 function watch(){
  if(document.hidden||!el.isConnected||el.closest('[hidden]'))reset()
 }
 function reset(){
  serial++;observer?.disconnect()
  document.removeEventListener('visibilitychange',watch)
  window.removeEventListener('pagehide',reset)
  cleanup()
  if(url)URL.revokeObjectURL(url)
  url=null;content.replaceChildren();status.textContent=''
  stop.hidden=discard.hidden=true;record.hidden=false
 }
 function review(samples,id){
  cleanup();stop.hidden=true
  const wav=checkRecorder.makeWav(samples,16000)
  const player=node('audio');player.controls=true
  player.src=url=URL.createObjectURL(wav)
  status.textContent='Local preview · Avoid names or confidential details.'
  const send=button('Transcribe note',async()=>{
   if(!await confirmCost('Send this note to Sarvam?','One paid Dictate call. Audio is discarded locally. Review the transcript before appending.','Send note')||id!==serial)return
   send.disabled=true;player.pause()
   try{
    const reader=new FileReader()
    const encoded=await new Promise((ok,fail)=>{reader.onload=()=>ok(reader.result.split(',')[1]);reader.onerror=fail;reader.readAsDataURL(wav)})
    if(id!==serial)return
    const out=await api('dictate',{wav:encoded,confirmed:true})
    if(id!==serial)return
    URL.revokeObjectURL(url);url=null
    status.textContent=out.degraded?'Finishing unavailable · verify the raw transcript.':'Check the text before appending. Save your review separately.'
    const edit=node('textarea');edit.value=out.text;edit.ariaLabel='Editable transcript'
    content.replaceChildren(node('p','Heard · '+out.raw),edit,button('Append to notes',()=>{
     const next=[notes.value,edit.value.trim()].filter(Boolean).join('\n')
     if(next.length>notes.maxLength){status.textContent='Shorten the note before appending.';return}
     notes.value=next;notes.dispatchEvent(new Event('input'));reset();notes.focus()
    }))
   }catch(e){if(id===serial){status.textContent=e.message;send.disabled=false}}
  })
  content.append(player,send)
 }
 async function start(){
  if(checkRecorder.busy)return
  reset()
  const id=serial
  document.querySelectorAll('audio').forEach(a=>a.pause())
  observer=new MutationObserver(watch)
  observer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['hidden']})
  document.addEventListener('visibilitychange',watch)
  window.addEventListener('pagehide',reset)
  record.hidden=true;discard.hidden=false;status.textContent='Waiting for microphone…'
  try{
   const input=await navigator.mediaDevices.getUserMedia({audio:true})
   if(id!==serial){input.getTracks().forEach(t=>t.stop());return}
   stream=input
   ctx=new AudioContext({sampleRate:16000})
   await ctx.audioWorklet.addModule('/static/check-capture.js')
   if(id!==serial)return
   work=new AudioWorkletNode(ctx,'check-capture')
   work.port.onmessage=({data:x})=>{
    if(id!==serial)return
    if(x.samples)review(x.samples,id)
    else status.textContent='Recording · '+Math.floor(x.seconds)+' / 30 s'
   }
   ctx.createMediaStreamSource(stream).connect(work).connect(ctx.destination)
   stop.hidden=false
   await ctx.resume()
  }catch{if(id===serial){reset();status.textContent='Microphone unavailable. Type your note instead.'}}
 }
 el.append(record,stop,discard,status,content);parent.append(el);reset()
}
