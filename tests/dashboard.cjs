const assert=require('node:assert/strict')
const {chromium}=require('playwright')
async function test(){
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH})
 try{
  const p=await browser.newPage({viewport:{width:375,height:860}})
  const errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  let mode='progress'
  const languages={ta:'Tamil',te:'Telugu',en:'English',hi:'Hindi',kn:'Kannada',ml:'Malayalam',bn:'Bengali',mr:'Marathi',gu:'Gujarati',pa:'Punjabi',od:'Odia'}
  await p.route('**/*',r=>{
   const path=new URL(r.request().url()).pathname
   if(path==='/api/results'){
    if(mode==='judge'&&!r.request().headers().authorization)return r.fulfill({status:401,json:{}})
    const rows=mode==='judge'?[{lang:'ta',target:'sad',sessions:10,votes:10,recognized:5,breakdown:{neutral:5,sad:5}}]:[{lang:'ta',sessions:1,votes:15}]
    return r.fulfill({json:{mode,languages,rows,captured:new Date().toISOString(),approved:[]}})
   }
   if(path==='/'||path.startsWith('/static/'))return r.fulfill({path:'dashboard'+(path==='/'?'/static/index.html':path)})
   return r.abort()
  })
  await p.goto('https://report.invalid/')
  await p.getByText('15 votes').waitFor()
  assert.equal(await p.locator('article').count(),11)
  assert(!/sad|neutral/i.test(await p.innerText('main')))
  mode='judge'
  await p.reload()
  await p.fill('input','x'.repeat(42))
  await p.click('form button')
  await p.getByText('50.0%').waitFor()
  await p.click('summary')
  await p.getByText('neutral · 5').waitFor()
  await p.selectOption('#language','kn')
  assert.equal(await p.getByText('Awaiting sufficient evidence').count(),5)
  await p.click('#leave')
  assert.equal(await p.innerText('#report'),'')
  assert.deepEqual(errors,[])
  console.log('Dashboard isolation, access, counts and drill-down passed')
 }finally{await browser.close()}
}
test().catch(e=>{console.error(e);process.exitCode=1})
