// Isolated completion screen. Replaying the animation must never resubmit an answer.
const assert=require('node:assert/strict')
const {chromium}=require('playwright')
;(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH})
 try{
  const page=await browser.newPage({viewport:{width:390,height:800},isMobile:true,hasTouch:true})
  page.setDefaultTimeout(7000)
  let failed=false
  const failures=[],requests=[]
  page.on('pageerror',err=>failures.push(err.name))
  await page.route('**/*',r=>{
   const req=r.request(),url=new URL(req.url()),path=url.pathname
   requests.push(path)
   if(url.hostname!=='finish.invalid'||req.method()!=='GET'){failures.push('Unexpected request');return r.abort()}
   if(path==='/languages')return r.fulfill({path:'voter/listener/languages.html'})
   if(path==='/vote')return r.fulfill({path:'voter/listener/index.html'})
   if(path.startsWith('/listen/'))return r.fulfill({path:'voter/listener/'+path.split('/').at(-1)})
   if(path==='/api/state')return r.fulfill({json:{stage:failed?'failed':'done'}})
   return r.abort()
  })
  const go=async lang=>page.goto('https://finish.invalid/vote?lang='+lang)
  await go('ta')
  await page.waitForSelector('#finish:visible')
  await page.waitForFunction(()=>document.getAnimations().length===0)
  assert.equal(await page.locator('#nativeThanks').textContent(),'நன்றி!')
  assert.equal(await page.locator('#anotherLanguage').getAttribute('href'),'/languages')
  const count=requests.length
  await page.tap('#jumpAgain')
  await page.waitForFunction(()=>document.getAnimations().some(x=>x.animationName==='hop'))
  await page.tap('#celebration')
  await page.waitForFunction(()=>document.getAnimations().length===0)
  assert.equal(count,requests.length)
  await page.emulateMedia({reducedMotion:'reduce'})
  await page.setViewportSize({width:320,height:640})
  for(const lang of ['ta','hi','ml','te','kn','bn','mr','gu','od','pa','en']){
   await go(lang)
   await page.waitForSelector('#finish:visible')
   assert(await page.locator('#jumpAgain').isHidden())
   assert(await page.locator('#anotherLanguage').isVisible())
   assert(await page.evaluate(()=>document.getAnimations().length===0&&innerWidth>=document.documentElement.scrollWidth))
   assert.equal(await page.locator('#nativeThanks').getAttribute('lang'),lang==='od'?'or':lang)
   assert((await page.locator('#nativeThanks').textContent()).length>1)
  }
  const visits=requests.length
  await page.tap('#anotherLanguage')
  await page.waitForURL('https://finish.invalid/languages')
  await page.locator('.picker').waitFor()
  assert(!requests.slice(visits).some(path=>path.startsWith('/api/')))
  failed=true
  await go('ta')
  await page.getByText('Thanks for trying.').waitFor()
  assert(await page.locator('#finish').isHidden())
  assert.deepEqual(failures,[])
  console.log('Completion, replay without network, reduced motion, eleven locales and failed-state isolation passed.')
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
