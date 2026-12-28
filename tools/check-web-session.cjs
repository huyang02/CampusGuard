// Simulate a delayed session response and another tab changing the cookie.
const {chromium}=require('../.vendor/browser/node_modules/playwright-core')
const assert=require('node:assert/strict')
const path=require('node:path')
async function check(browser){
  const context=await browser.newContext()
  const page=await context.newPage(),other=await context.newPage()
  const errors=[],logs=[]
  page.setDefaultTimeout(5000)
  page.on('pageerror',e=>errors.push(e.name))
  page.on('console',m=>{if(['info','warning'].includes(m.type()))logs.push(m.text())})
  let logout=0,access=0
  const me=Promise.withResolvers(),started=Promise.withResolvers()
  const root='http://127.0.0.1:38198'
  await context.route('**/*',async r=>{
    const route=new URL(r.request().url()).pathname
    if(route==='/other')return r.fulfill({contentType:'text/html',body:'<title>fixture</title>'})
    if(route.startsWith('/admin/'))return r.fulfill({path:path.join(__dirname,'../admin-web/dist',route.slice(7))})
    if(route.endsWith('/me')){
      started.resolve()
      await me.promise
      return r.fulfill({json:{id:'1',name:'测试员',grants:[],permissions:['campus:audit:read']}})
    }
    if(route.endsWith('/csrf'))return r.fulfill({json:{token:'fixture'}})
    if(route.endsWith('/sessions/logout')){
      logout++
      return r.fulfill({status:503,json:{}})
    }
    if(route.endsWith('/sessions'))return r.fulfill({status:204})
    if(route.endsWith('/audit')){
      access++
      return r.fulfill({json:{page:1,total:0,items:[],asOf:'2026-12-22T00:00:00Z'}})
    }
    return r.abort()
  })
  await other.goto(root+'/other')
  const change=kind=>other.evaluate(k=>{
    const c=new BroadcastChannel('campus-admin-session')
    c.postMessage(k)
    c.close()
  },kind)
  await page.goto(root+'/admin/index.html')
  await started.promise
  const notice=page.getByText('管理端登录已在其他标签页变化，请刷新')
  await change('logout')
  try{await notice.waitFor({timeout:1800})}finally{me.resolve()}
  const login=async()=>{
    await page.locator('#username').fill('fixture')
    await page.locator('#password').fill('fixture')
    await page.getByRole('button',{name:'登录',exact:true}).click()
  }
  await page.route('**/sessions',r=>r.fulfill({status:403,contentType:'application/json',body:'invalid-private',
    headers:{'X-Trace-Id':'a'.repeat(32)}}),{times:1})
  await login()
  await page.getByText(/权限已变化/).waitFor()
  assert.equal(access,0)
  assert.ok(logs.some(x=>x.includes('traceId='+'a'.repeat(32))))
  assert.ok(logs.some(x=>x.includes('response.invalid')&&x.includes('403')))
  assert.ok(logs.every(x=>!x.includes('invalid-private')))
  await login()
  await page.locator('.audit-list[aria-busy=false]').waitFor()
  assert.equal(access,1)
  await page.getByRole('button',{name:'退出登录'}).click()
  await page.getByRole('button',{name:'重试退出'}).waitFor()
  await change('login')
  await notice.waitFor()
  assert.equal(await page.getByRole('button',{name:'重试退出'}).count(),0)
  assert.equal(logout,1)
  assert.deepEqual(errors,[])
  console.log('PASS cross-tab invalidation, stale resume, malformed error trace and logout retry isolation')
}
;(async()=>{
  const browser=await chromium.launch({channel:'chrome'})
  try{await check(browser)}finally{await browser.close()}
})().catch(e=>{console.error(e.name,e.message.split('\n')[0]);process.exitCode=1})
