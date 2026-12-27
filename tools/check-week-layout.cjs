// Deterministic visual and network-race checks against the production Web build.
const {chromium}=require('../.vendor/browser/node_modules/playwright-core')
const assert=require('node:assert/strict')
const path=require('node:path')
const start=Date.parse('2030-01-07T00:00:00+08:00')
const week=Array.from({length:22},(_,i)=>{
  const n=i%7,h=[8,14,18,23][Math.floor(i/7)]
  const at=start+n*86400000+h*3600000
  const status=i===15?'pending':i===9?'in_progress':n<=1||i===2?'completed':'pending'
  return {id:String(1000+i),version:0,serviceDate:'2030-01-'+String(7+n).padStart(2,'0'),
    shiftKey:'班次'+i,startAt:new Date(at).toISOString(),dueAt:new Date(at+5400000).toISOString(),
    status,overdue:i===15,checked:status==='completed'?4:i===9?2:0,total:4,
    areaName:'教学楼',buildingNames:[i%3?'综合楼 C':'综合楼 B'],assigneeNames:[i%3?'林澈':'周宁']}
})
async function check(browser,width){
  const page=await browser.newPage({viewport:{width,height:900},reducedMotion:width===1024?'reduce':'no-preference'})
  page.setDefaultTimeout(5000)
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.clock.setFixedTime(new Date('2030-01-09T07:00:00Z'))
  const main='http://127.0.0.1:38198/admin/index.html'
  await page.route('**/*',async route=>{
    const u=new URL(route.request().url()),key=u.pathname.split('/').pop()
    if(u.pathname.startsWith('/admin/'))return route.fulfill({path:path.join(__dirname,'../admin-web/dist',u.pathname.slice(7))})
    const ok=json=>route.fulfill({json})
    if(key==='me')return ok({name:'测试管理员',id:'5',permissions:['campus:task:read','campus:plan:read'],grants:[{role:'admin',areaName:'梦溪校区',areaId:'2'}]})
    if(key==='areas')return ok({page:1,total:1,items:[{id:'2',name:'梦溪校区',type:'campus'}]})
    if(key==='tasks'){
      const date=u.searchParams.get('from')
      if(date==='2030-01-14')await new Promise(resolve=>setTimeout(resolve,550))
      const items=date==='2030-01-07'?week:[]
      return ok({page:1,total:items.length,items})
    }
    const task=week.find(x=>x.id===key)
    if(!task)return route.abort()
    if(task.id==='1000')await new Promise(resolve=>setTimeout(resolve,450))
    return ok({...task,points:['一楼大厅','二层走廊','三层西楼梯口','四层连廊'].map((name,i)=>({
      id:String(i+1),seq:i+1,name,status:i<task.checked?'inspected':'pending',assigneeName:task.assigneeNames[0],items:[]
    }))})
  })
  const click=name=>page.getByRole('button',{name,exact:true}).click()
  await page.goto(main)
  await page.locator('aside details').first().waitFor()
  assert.equal(await page.locator('.shift').count(),22)
  assert.equal(await page.locator('.day').count(),7)
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
  assert.match(await page.locator('aside').innerText(),/#1009/)
  assert.equal(await page.locator('.shift').filter({hasText:'次日'}).count(),1)
  if(width===1024)assert.equal(await page.locator('.task-detail').evaluate(e=>getComputedStyle(e).animationName),'none')
  if([1440,1024,390].includes(width))await page.screenshot({path:'.vendor/web-week-fixture-'+width+'.png',fullPage:true,animations:'disabled'})
  if(width===1440){
    const select=id=>page.locator('.shift').filter({hasText:'#'+id}).click()
    await select('1000')
    await select('1001')
    await page.locator('aside .bar').filter({hasText:'#1001'}).waitFor()
    await page.waitForTimeout(500)
    assert.match(await page.locator('aside').innerText(),/#1001/)
    await click('下一周')
    await click('本周')
    await page.waitForTimeout(650)
    assert.equal(await page.locator('.shift').count(),22)
    await page.goto(main+'?week=2030-01-07&task=1001&area=2&view=list')
    await page.locator('.task.selected').filter({hasText:'#1001'}).waitFor()
    await page.route('**/tasks?*',route=>route.fulfill({status:403,json:{message:'权限变更'}}),{times:1})
    await click('刷新')
    await page.getByText('整周数据未齐',{exact:false}).waitFor()
    await page.waitForTimeout(150)
    assert.equal(await page.locator('.task,.shift,.week-counts,aside details').count(),0)
    assert.equal(new URL(page.url()).searchParams.has('area'),false)
    await click('重试')
    await page.locator('.task.selected').waitFor()
    await click('周历')
    await page.locator('.shift.selected').waitFor()
  }
  assert.deepEqual(errors,[])
  await page.close()
  console.log('PASS weekly layout',width)
}
;(async()=>{
  const browser=await chromium.launch({channel:'chrome'})
  try{for(const width of [1440,1221,1024,841,768,390,320])await check(browser,width)}
  finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
