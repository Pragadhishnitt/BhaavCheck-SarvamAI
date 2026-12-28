// Run against a disposable, isolated Studio. No live provider calls.
const {chromium}=require('playwright')
const assert=require('node:assert/strict')
async function main(){
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']})
 try{
  const page=await browser.newPage({viewport:{width:1350,height:960}})
  const errors=[]
  page.on('pageerror',e=>{errors.push(e.message);console.log(e.message)})
  page.on('console',x=>{if(x.type()==='error') console.log(x.text().slice(0,120))})
  page.setDefaultTimeout(20000)
  await page.goto('http://127.0.0.1:'+process.env.TEST_PORT+'/results')
  await page.fill('#password',process.env.TEST_OWNER)
  await page.press('#password','Enter')
  const click=name=>page.getByRole('button',{name,exact:true}).first().click()
  const view=name=>page.locator('#views').getByText(name,{exact:true}).click()
  const fit=async()=>assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'horizontal overflow at '+page.viewportSize().width)
  await page.waitForSelector('.languageIndex button')
  assert.equal(await page.locator('.languageIndex button').count(),11)
  await fit()
  if(process.env.TEST_SCREEN)await page.screenshot({path:process.env.TEST_SCREEN+'home.png'})
  await page.selectOption('#studyLanguage','kn')
  await page.getByText(/No eligible votes in/).waitFor()
  await page.selectOption('#studyLanguage','ta')
  await page.locator('svg [aria-label^="Sad heard as Neutral"]').first().waitFor()
  await view('Emotions')
  const cell=page.locator('svg [aria-label^="Sad heard as Neutral"]').first()
  await cell.click()
  await page.waitForSelector('#inspectEvidence[open] details')
  await click('Investigate this pattern →')
  await click('Preview investigation →')
  await click('Run offline')
  await click('Verify counts ↗')
  await page.waitForSelector('#inspectEvidence[open] details')
  await click('Close ×')
  if(process.env.TEST_SCREEN)await page.screenshot({path:process.env.TEST_SCREEN+'finding.png'})
  {
   await click('Dictate a note')
   await page.waitForSelector('.dictate button:not([hidden])')
   await page.waitForTimeout(1450)
   await click('Stop')
   await click('Transcribe note')
   await click('Send note')
   await click('Append to notes')
   assert.equal(await page.inputValue('#report textarea'),'Edited test note')
  }
  page.on('dialog',d=>d.accept())
  await click('Approve and save privately')
  await page.getByText('Cowork package ↓').first().waitFor()
  await click('Verify counts ↗')
  await click('Close ×')
  const dl=page.waitForEvent('download')
  await page.getByText('Cowork package ↓').first().click()
  assert((await dl).suggestedFilename().endsWith('.zip'))
  for(const width of [1350,375]){
   await page.setViewportSize({width,height:890})
   for(const name of ['Overview','Emotions','Voices & Takes','Quality','Research Agent','Findings','Data & Exports']){
    await view(name)
    if(name==='Findings')await page.getByText('Cowork package ↓').first().waitFor()
    if(name==='Emotions'){
     const flow=page.locator('svg.flow')
     await flow.waitFor()
     await page.waitForFunction(()=>{
      const svg=document.querySelector('svg.flow')
      return svg&&svg.viewBox.baseVal.width===Math.max(345,Math.min(615,Math.round(svg.getBoundingClientRect().width)))
     })
     assert(await flow.evaluate(svg=>{
      const box=svg.getBBox(),view=svg.viewBox.baseVal
      return box.x>=0&&box.x+box.width<=view.width&&box.y+box.height<=view.height-10&&
       svg.parentElement.scrollWidth<=svg.parentElement.clientWidth
     }),'flow must leave space below labels and keep both columns visible')
     const source=flow.locator('../..').locator('.chartSource')
     assert.match(await source.innerText(),/Tamil.*All listeners.*votes/)
     assert(!await source.locator('code').isVisible())
     await source.locator('summary').click()
     assert.match(await source.locator('code').innerText(),/Snapshot [a-f0-9]{20}/)
    }
    if(process.env.TEST_SCREEN&&name==='Emotions')await page.screenshot({path:process.env.TEST_SCREEN+width+'.png'})
    await fit()
   }
  }
  await view('Emotions')
  for(const svg of await page.locator('svg.heat').all()){
   const panel=svg.locator('../..')
   const id=await panel.locator('.chartSource code').textContent()
   for(const ext of ['SVG','PNG']){
    const wait=page.waitForEvent('download');await panel.getByText(ext+' ↓').click()
    const file=await wait
    assert(file.suggestedFilename().endsWith('.'+ext.toLowerCase()))
    const bytes=require('node:fs').readFileSync(await file.path())
    if(ext==='SVG')assert(bytes.toString().includes(id))
    else assert.equal(bytes.readUInt32BE(20),3*(await svg.evaluate(el=>el.viewBox.baseVal.height)+58))
   }
  }
  await view('Findings')
  await click('Open draft in Create →')
  await page.locator('#new:visible').waitFor()
  assert((await page.inputValue('#sentence')).length>0)
  assert.deepEqual(errors,[])
  console.log('Workbench passed')
 }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
