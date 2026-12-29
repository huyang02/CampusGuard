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
  const slowDetail=Promise.withResolvers()
  page.on('pageerror',e=>errors.push(e.message))
  await page.clock.setFixedTime(new Date('2030-01-09T07:00:00Z'))
  const main='http://127.0.0.1:38198/admin/index.html'
  await page.route('**/*',async route=>{
    const u=new URL(route.request().url()),key=u.pathname.split('/').pop()
    if(u.pathname.startsWith('/admin/'))return route.fulfill({path:path.join(__dirname,'../admin-web/dist',u.pathname.slice(7))})
    const ok=json=>route.fulfill({json})
    if(key==='me')return ok({name:'测试管理员',id:'5',permissions:['campus:task:read','campus:task:cancel','campus:plan:read'],grants:[{role:'admin',areaName:'梦溪校区',areaId:'2'}]})
    if(key==='areas')return ok({page:1,total:1,items:[{id:'2',name:'梦溪校区',type:'campus'}]})
    if(key==='tasks'){
      const date=u.searchParams.get('from')
      if(date==='2030-01-14')await new Promise(resolve=>setTimeout(resolve,550))
      const items=date==='2030-01-07'?week:[]
      return ok({page:1,total:items.length,items})
    }
    const task=week.find(x=>x.id===key)
    if(!task)return route.abort()
    if(task.id==='1000'&&width===1440)await slowDetail.promise
    return ok({...task,points:['一楼大厅','二层走廊','三层西楼梯口','四层连廊'].map((name,i)=>({
      id:String(i+1),seq:i+1,name,status:i<task.checked?'inspected':'pending',assigneeName:task.assigneeNames[0],items:[{key:'door',name:'安全出口',standard:'保持通畅'}]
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
  const first=page.locator('.itinerary summary').first()
  await first.click()
  await page.locator('.itinerary details[open]').getByText('保持通畅',{exact:false}).waitFor()
  await first.click()
  assert.equal(await page.locator('.itinerary .sequence').count(),4)
  await click('列表')
  await page.locator('.task.selected').filter({hasText:'#1009'}).waitFor()
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'list overflow '+width)
  await click('周历')
  await page.locator('.shift.selected').filter({hasText:'#1009'}).waitFor()
  if(width===1440){
    const select=id=>page.locator('.shift').filter({hasText:'#'+id}).click()
    // Count calls made by the page, including fetches cancelled before they reach Chrome's router.
    await page.evaluate(stamps=>{
      const parse=Date.parse,fetch=window.fetch,known=new Set(stamps)
      window.counts={details:0,parsed:0}
      Date.parse=value=>{
        if(known.has(value))window.counts.parsed++
        return parse(value)
      }
      window.fetch=(url,options)=>{
        if(String(url).endsWith('/tasks/1000')){
          window.counts.details++
          window.slowDetailSignal=options.signal
        }
        return fetch(url,options)
      }
    },week.flatMap(t=>[t.startAt,t.dueAt]))
    await page.locator('.shift').filter({hasText:'#1000'}).evaluate(async button=>{
      for(let i=0;i<10;i++){
        button.click()
        await new Promise(requestAnimationFrame)
      }
    })
    await page.locator('.shift.selected').filter({hasText:'#1000'}).waitFor()
    const counts=await page.evaluate(()=>window.counts)
    console.log('Repeated choice before detail response:',counts)
    assert.deepEqual(counts,{details:1,parsed:0})
    assert.equal(await page.locator('.shift.selected').count(),1)
    try{await select('1001')}finally{slowDetail.resolve()}
    await page.locator('aside .bar').filter({hasText:'#1001'}).waitFor()
    assert.equal(await page.evaluate(()=>window.slowDetailSignal.aborted),true)
    assert.match(await page.locator('aside').innerText(),/#1001/)
    await page.route('**/tasks/1001',route=>route.abort(),{times:1})
    await select('1001')
    await page.locator('aside [role=alert]').waitFor()
    assert.equal(await page.locator('.shift.selected').count(),1)
    await click('重试')
    await page.locator('aside .bar').filter({hasText:'#1001'}).waitFor()
    await select('1008')
    await page.locator('aside .bar').filter({hasText:'#1008'}).waitFor()
    assert.equal(await page.locator('.shift.selected').count(),1)
    assert.match(await page.locator('.shift.selected').innerText(),/#1008/)
    await select('1003')
    await click('取消班次')
    const reason=page.getByLabel('取消班次原因')
    await reason.fill('保留原输入')
    const original=page.url()
    const dialogs=[]
    const stay=async d=>{dialogs.push(d.message());await d.dismiss()}
    page.on('dialog',stay)
    await select('1003')
    await click('列表')
    await page.locator('.el-pagination .btn-next').click()
    await page.locator('.task.selected').filter({hasText:'#1003'}).waitFor()
    await click('周历')
    await select('1001')
    await click('刷新')
    await click('下一周')
    await click('巡检计划')
    await click('退出登录')
    await click('返回')
    await page.locator('.controls .el-select').last().click()
    await page.getByRole('option',{name:'已完成',exact:true}).click()
    assert.equal(dialogs.length,8)
    assert.ok(dialogs.every(text=>text.includes('取消班次原因')))
    assert.equal(page.url(),original)
    assert.equal(await reason.inputValue(),'保留原输入')
    assert.match(await page.locator('.controls .el-select').last().innerText(),/全部状态/)
    page.off('dialog',stay)
    const sent=[],hold=Promise.withResolvers()
    await page.route('**/csrf',r=>r.fulfill({json:{token:'fixture'}}))
    await page.route('**/tasks/1003/cancel',async r=>{
      sent.push(r.request().postDataJSON())
      await hold.promise
      return sent.length===1?r.abort():r.fulfill({json:{}})
    })
    try{
      await Promise.all([page.waitForRequest('**/tasks/1003/cancel'),click('确认取消班次')])
      await click('下一周')
      await click('巡检计划')
      assert.equal(page.url(),original)
      assert.ok(await reason.isDisabled())
    }finally{hold.resolve()}
    await page.locator('.stop-action [role=alert]').filter({hasText:'尚未确认'}).waitFor()
    assert.equal(await reason.inputValue(),'保留原输入')
    await click('确认取消班次')
    await reason.waitFor({state:'hidden'})
    assert.equal(sent.length,2)
    assert.ok(sent[0].requestId)
    assert.deepEqual(sent[0],sent[1])
    await page.locator('aside .bar').filter({hasText:'#1003'}).waitFor()
    await click('下一周')
    await click('本周')
    await page.waitForTimeout(650)
    assert.equal(await page.locator('.shift').count(),22)
    await page.goto(main+'?week=2030-01-07&task=1001&area=2&view=list')
    await page.locator('.task.selected').filter({hasText:'#1001'}).waitFor()
    await page.evaluate(()=>{
      const fetch=window.fetch
      window.fetch=(url,options)=>{
        if(String(url).includes('/areas?'))window.areaSignal=options.signal
        return fetch(url,options)
      }
    })
    const slowAreas=Promise.withResolvers()
    await page.route('**/areas?*',async route=>{
      await slowAreas.promise
      return route.fallback()
    },{times:1})
    await page.route('**/tasks?*',route=>route.fulfill({status:403,json:{message:'权限变更'}}),{times:1})
    await click('刷新')
    try{
      await page.getByText('整周数据未齐',{exact:false}).waitFor()
      assert.equal(await page.evaluate(()=>window.areaSignal.aborted),true)
    }finally{slowAreas.resolve()}
    assert.equal(await page.locator('.task,.shift,.week-counts,aside details').count(),0)
    assert.equal(new URL(page.url()).searchParams.has('area'),false)
    await click('重试')
    await page.locator('.task.selected').waitFor()
    await click('周历')
    await page.locator('.shift.selected').waitFor()
  }
  if(width===390){
    await page.locator('.shift').filter({hasText:'#1001'}).click()
    await page.locator('aside .bar').filter({hasText:'#1001'}).waitFor()
    assert.equal(await page.locator('.schedule aside:focus').count(),1)
    await click('返回班次')
    assert.equal(await page.locator('.shift.selected:focus').count(),1)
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
