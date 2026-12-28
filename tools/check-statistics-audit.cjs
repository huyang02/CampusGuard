// Chrome loads only local build assets and synthetic responses intercepted below.
const assert=require('node:assert/strict')
const path=require('node:path')
const {chromium}=require('../.vendor/browser/node_modules/playwright-core')
const baseline=process.argv[2]==='--baseline'
const dist=path.resolve(baseline&&process.argv[3]||'admin-web/dist')
const cut='2026-12-20T08:00:00Z'
const counts={dueTasks:9,completedTasks:4,onTimeTasks:3,missedPoints:2,outstandingPoints:1,
  validOrders:7,closedOrders:4,overdueOrders:2,unassignedOrders:1}
const history=Array.from({length:19},(_,i)=>({kind:'order',id:'order-'+(i+1),objectId:String(i%3+1),
  code:'TEST-'+(i%3+1),actorId:'2',action:'assign',at:cut,after:'assigned'}))
async function check(browser){
  const page=await browser.newPage({viewport:{width:1440,height:900}})
  page.setDefaultTimeout(8000)
  const reads={overview:0,details:0},errors=[],exports=[],downloads=[]
  page.on('pageerror',e=>errors.push(e.name))
  page.on('download',d=>downloads.push(d.suggestedFilename()))
  await page.addInitScript(()=>{
    const parse=Date.parse
    window.formatted=0
    Date.parse=s=>{
      if(s==='2026-12-20T08:00:00Z')window.formatted++
      return parse(s)
    }
  })
  await page.route('**/*',r=>{
    const url=new URL(r.request().url()),params=url.searchParams
    if(url.pathname.startsWith('/admin/'))return r.fulfill({path:path.join(dist,url.pathname.slice(7))})
    const key=url.pathname.replace('/api/admin/v1/','')
    const ok=json=>r.fulfill({json})
    const n=Number(params.get('page')),size=Number(params.get('size'))
    const slice=list=>({items:list.slice((n-1)*size,n*size),page:n,total:list.length})
    if(key==='me')return ok({id:'2',name:'测试员',grants:[{areaId:'1',areaName:'东校区',role:'admin'}],
      permissions:['campus:statistics:read','campus:statistics:export','campus:audit:read']})
    if(key==='areas')return ok(slice([{id:'1',name:'东校区'},{id:'2',name:'西校区'}]))
    if(key==='csrf')return ok({token:'fixture'})
    if(key==='statistics/overview'){reads.overview++;return ok({asOf:cut,...counts})}
    if(key==='statistics/details'){
      reads.details++
      const metric=params.get('metric')
      assert.equal(params.get('asOf'),cut)
      const list=Array.from({length:counts[metric]},(_,i)=>({id:String(i+1),
        entity:metric.endsWith('Orders')?'order':'task',label:params.get('areaId')+'-'+metric+'-'+(i+1)}))
      return ok(slice(list))
    }
    if(key==='statistics/export'){
      exports.push(r.request().postDataJSON())
      return r.fulfill({contentType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',body:'fixture'})
    }
    if(key==='audit'){
      const number=params.get('number')
      return ok({...slice(history.filter(e=>!number||e.objectId===number||e.code===number)),asOf:cut})
    }
    return r.abort()
  })
  const click=name=>page.getByRole('button',{name,exact:true}).click()
  const stat=key=>page.locator('[data-stat="'+key+'"]').click()
  const ready=()=>page.locator('.stat-detail[aria-busy=false]').waitFor()
  const records=()=>page.locator('.audit-list[aria-busy=false]').waitFor()
  const row=i=>page.locator('.audit-row').nth(i)
  const active=()=>page.locator('.audit-detail dd').last().innerText()
  const fail=(pattern,status=503)=>page.route(pattern,r=>r.fulfill({status,json:{}}),{times:1})
  async function hold(pattern){
    const gate=Promise.withResolvers(),started=page.waitForRequest(pattern)
    await page.route(pattern,async r=>{await gate.promise;await r.fallback()},{times:1})
    return {started,release:gate.resolve}
  }
  async function widths(section){
    for(const width of [320,390,1024,1440]){
      await page.setViewportSize({width,height:900})
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),section+' overflow at '+width)
    }
  }
  if(!baseline){
    const slow=await hold('**/areas?*')
    const start=page.waitForResponse('**/statistics/overview?*')
    await page.goto('http://127.0.0.1:38198/admin/index.html')
    await slow.started
    await start
    slow.release()
  }else await page.goto('http://127.0.0.1:38198/admin/index.html')
  await ready()
  for(let i=0;i<5;i++){await stat('dueTasks');await ready()}
  for(let i=0;i<3;i++){await click('近 7 天');await ready()}
  await stat('validOrders')
  await ready()
  await click('下一页')
  await ready()
  await page.getByText('1-validOrders-7',{exact:true}).waitFor()
  console.log('Statistics: initial, five repeated metrics, three current presets, switch and page',reads)
  assert.deepEqual(reads,baseline?{overview:4,details:11}:{overview:1,details:3})
  if(!baseline){
    await widths('statistics')
    const slow=await hold('**/statistics/details?*metric=completedTasks*')
    await stat('completedTasks')
    await slow.started
    await stat('completedTasks')
    await stat('missedPoints')
    await ready()
    slow.release()
    await page.getByText('1-missedPoints-1',{exact:true}).waitFor()
    await fail('**/statistics/details?*')
    await stat('validOrders')
    await click('重试')
    await ready()
    await page.getByText('1-validOrders-1',{exact:true}).waitFor()
    const exportButton=page.getByRole('button',{name:'导出汇总'})
    const same=await hold('**/statistics/export')
    const file=page.waitForEvent('download')
    await exportButton.click()
    await same.started
    await click('下一页')
    await ready()
    same.release()
    await (await file).delete()
    assert.deepEqual(exports[0].counts,counts)
    assert.equal(exports[0].asOf,cut)
    assert.equal(exports[0].areaId,'1')
    const changing=await hold('**/statistics/export')
    await exportButton.click()
    await changing.started
    await page.getByLabel('统计辖区').selectOption('2')
    await ready()
    changing.release()
    await page.getByText('2-validOrders-1',{exact:true}).waitFor()
    await fail('**/statistics/export',409)
    await exportButton.click()
    await page.getByText('统计结果已变化，请重新读取概览').waitFor()
    const before=reads.details
    await stat('dueTasks')
    assert.ok(await exportButton.isDisabled())
    assert.equal(reads.details,before)
    await click('重新统计')
    await ready()
    assert.ok(await exportButton.isEnabled())
    assert.equal(downloads.length,1)
    await page.route('**/statistics/details?*',r=>r.fulfill({json:{items:[],total:0,page:1}}),{times:1})
    await stat('dueTasks')
    await page.getByText('记录已变化，请重新读取概览').waitFor()
    await stat('validOrders')
    assert.ok(await exportButton.isDisabled())
    await click('重新统计')
    await ready()
    // A range change can also happen before the CSRF response reaches the caller.
    const csrf=await hold('**/csrf')
    const posted=exports.length
    await exportButton.click()
    await csrf.started
    await click('今日')
    await ready()
    csrf.release()
    await fail('**/statistics/overview?*')
    await click('更新统计')
    await page.getByRole('alert').waitFor()
    assert.ok(await exportButton.isDisabled())
    await click('重试')
    await ready()
    assert.equal(exports.length,posted)
    const count=reads.details
    const inFlight=await hold('**/statistics/details?*metric=completedTasks*')
    await stat('completedTasks')
    await inFlight.started
    await stat('completedTasks')
    inFlight.release()
    await ready()
    assert.equal(reads.details,count+1)
    await page.getByText('2-completedTasks-1',{exact:true}).waitFor()
    assert.equal(downloads.length,1)
  }
  await click('操作记录')
  await records()
  await page.evaluate(()=>window.formatted=0)
  for(const i of [2,3,6,0,2])await row(i).click()
  const formatted=await page.evaluate(()=>window.formatted)
  console.log('Audit: timestamp parses across five row selections',formatted)
  if(baseline)return
  assert.equal(formatted,0)
  await widths('audit')
  await fail('**/audit?*')
  await click('下一页')
  await page.getByRole('alert').waitFor()
  assert.equal(await active(),'order-3')
  assert.equal(await page.locator('.audit-row').count(),8)
  await click('重试')
  await records()
  await row(3).click()
  assert.equal(await active(),'order-12')
  await page.route('**/audit?*',r=>r.fulfill({json:{page:3,total:19,items:history.slice(16),asOf:'2026-12-19T08:00:00Z'}}),{times:1})
  await click('下一页')
  await page.getByRole('alert').waitFor()
  assert.equal(await active(),'order-12')
  await click('查看该对象的全部记录')
  await records()
  await fail('**/audit?*')
  await click('返回原查询')
  await page.getByRole('alert').waitFor()
  await click('重试')
  await records()
  assert.equal(await active(),'order-12')
  assert.equal(await row(3).getAttribute('aria-pressed'),'true')
  assert.ok(await row(3).evaluate(el=>document.activeElement===el))
  const delayed=await hold('**/audit?*page=3*')
  await click('下一页')
  await delayed.started
  await click('重置')
  await records()
  delayed.release()
  assert.equal(await active(),'order-1')
  // Do not render a partial area list if a grant changed between pages.
  const areas=Array.from({length:100},(_,i)=>({id:String(i+1),name:'区域'+i}))
  await page.route('**/areas?*',r=>{
    const n=Number(new URL(r.request().url()).searchParams.get('page'))
    return r.fulfill({json:{page:n,total:n===1?101:100,items:n===1?areas:[]}})
  },{times:2})
  await click('统计概览')
  await page.locator('.stats [role=alert]').waitFor()
  assert.equal(await page.locator('.stat-detail').count(),0)
  await click('重试')
  await ready()
  assert.equal(await page.locator('.stats select option').count(),2)
  await click('操作记录')
  await records()
  await fail('**/audit?*',403)
  await click('下一页')
  await page.getByRole('heading',{name:'管理端登录'}).waitFor()
  assert.equal(await page.locator('.audit-row').count(),0)
  assert.deepEqual(errors,[])
  console.log('PASS scope and download race, stale counts, retries, selection restoration and revocation')
}
;(async()=>{
  const browser=await chromium.launch({channel:'chrome'})
  try{await check(browser)}finally{await browser.close()}
})().catch(e=>{console.error(e.name,e.message.split('\n')[0]);process.exitCode=1})
