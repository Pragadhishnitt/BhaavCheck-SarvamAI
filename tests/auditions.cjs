// Run from the repository root. All network requests are intercepted.
const assert=require('node:assert/strict')
const {chromium}=require('playwright')
async function run(){
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH})
 try{
  const page=await browser.newPage({viewport:{width:360,height:740}})
  page.setDefaultTimeout(5000)
  const errors=[],saved=[]
  page.on('pageerror',e=>errors.push(e.message))
  const languages=Object.fromEntries(['Tamil','Kannada','Malayalam','Hindi'].map((name,i)=>
   [['ta','kn','ml','hi'][i]+'-IN',{name,native:name,voices:[]}]))
  const clips=['kn','ml','ml','ml'].map((lang,i)=>({
   id:String(i),experiment_id:'batch'+i,source:i===2?'studio':'audition',sentence:'Line '+i,
   language:lang+'-IN',voice:'test_hi_example',intended_emotion:'sad',take_no:1,
   status:'ready',active:true,flags:[],warnings:[],missing:[],extra:[],duration:1,created_at:'2026-01-0'+(i+1)
  }))
  await page.route('**/*',route=>{
   const req=route.request(),path=new URL(req.url()).pathname
   const file=path==='/admin'?'studio.html':path.match(/^\/static\/([a-z-]+\.(?:css|js|svg))$/)?.[1]
   if(file)return route.fulfill({path:'app/static/'+file})
   if(req.method()==='PUT'&&path.endsWith('/review')){
    saved.push(path)
    return route.fulfill({json:{}})
   }
   const api={session:{owner:true},local:[],library:{languages,clips,flags:[]}}
   const name=path.split('/').at(-1)
   return name in api?route.fulfill({json:api[name]}):route.abort()
  })
  await page.goto('https://studio.invalid/admin#audition-ml')
  await page.waitForSelector('#reviewItem h3')
  assert.equal(await page.inputValue('#scope'),'audition-ml-IN')
  assert.match(await page.innerText('#reviewItem'),/2 left to review/)
  assert.match(await page.innerText('#reviewItem'),/Hindi voice preset/)
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  await page.click('#reviewItem .primary')
  await page.getByText('Line 3',{exact:true}).waitFor()
  await page.click('#reviewItem .primary')
  await page.getByText('All caught up').waitFor()
  assert.deepEqual(saved,['/api/admin/clips/1/review','/api/admin/clips/3/review'])
  await page.selectOption('#scope','audition-kn-IN')
  await page.getByText('Line 0',{exact:true}).waitFor()
  assert.deepEqual(errors,[])
  console.log('Private audition queue passed')
 }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
