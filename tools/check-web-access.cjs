// Exercise the bundled personnel page and a missing lazy module without touching the development database.
const {chromium}=require('../.vendor/browser/node_modules/playwright-core')
const assert=require('node:assert/strict')
const path=require('node:path')
const origin='http://127.0.0.1:38198'

async function check(browser,width){
  const page=await browser.newPage({viewport:{width,height:width<600?740:900},reducedMotion:width<600?'reduce':'no-preference'})
  page.setDefaultTimeout(5500)
  const failures=[]
  page.on('pageerror',e=>failures.push(e.name))
  let logged=false,attempts=0,blocked=0,reads=0
  await page.route('**/*',r=>{
    const name=new URL(r.request().url()).pathname
    if(name.startsWith('/admin/')){
      if(name.includes('/People-'))throw Error('Personnel must open even when optional chunks fail')
      if(name.includes('/Dispatch-')&&name.endsWith('.js')){blocked++;return r.abort()}
      return r.fulfill({path:path.join(__dirname,'../admin-web/dist',name.slice(7))})
    }
    const send=(json,status=200)=>r.fulfill({status,json})
    if(name.endsWith('/me'))return logged?send({id:'51',name:'管理测试员',grants:[],
      permissions:['people','audit','report','order','point','standard','statistics'].map(s=>'campus:'+s+':read')}):send({},401)
    if(name.endsWith('/csrf'))return send({token:'fixture'})
    if(name.endsWith('/sessions')){
      if(++attempts===1)return send({},401)
      logged=true
      return r.fulfill({status:204})
    }
    if(name.endsWith('/people')){
      if(++reads===1)return r.abort()
      return send({page:1,total:0,items:[]})
    }
    return r.abort()
  })
  const button=name=>page.getByRole('button',{name,exact:true})
  const checkWidth=()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)
  await page.goto(origin+'/admin/index.html')
  const submit=button('登录')
  await submit.waitFor()
  await page.evaluate(()=>Promise.all(document.getAnimations().map(a=>a.finished)))
  assert.ok(await checkWidth())
  await page.screenshot({path:'.vendor/access-'+width+'.png'})
  const start=await submit.boundingBox()
  await page.fill('#username','fixture')
  await page.fill('#password','not-a-real-password')
  await submit.click()
  await page.getByRole('alert').waitFor()
  assert.equal(await page.inputValue('#password'),'')
  assert.equal((await submit.boundingBox()).y,start.y)
  await page.fill('#password','fixture')
  await page.locator('#password').press('Enter')
  await button('重试').click()
  await page.getByText('没有匹配的人员').waitFor()
  assert.ok(await checkWidth())
  const position=await button('人员与授权').boundingBox()
  await button('工单管理').click()
  await button('刷新页面').waitFor()
  assert.ok(blocked>0)
  await button('人员与授权').click()
  await page.getByText('没有匹配的人员').waitFor()
  assert.equal(await button('人员与授权').getAttribute('aria-current'),'page')
  assert.deepEqual(await button('人员与授权').boundingBox(),position)
  assert.equal(reads,3)
  assert.deepEqual(failures,[])
  await page.close()
  console.log('PASS login, validation, people retry, missing chunk and navigation',width)
}
;(async()=>{
  const browser=await chromium.launch({channel:'chrome'})
  try{for(const width of [1440,1024,390,320])await check(browser,width)}
  finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
