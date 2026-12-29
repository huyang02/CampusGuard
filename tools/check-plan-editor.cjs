// Production Web build, deterministic data only. No requests leave the browser.
const {chromium}=require('../.vendor/browser/node_modules/playwright-core')
const assert=require('node:assert/strict')
const path=require('node:path')
const make=(n,entry)=>Array.from({length:n},(_,i)=>entry(String(i+1)))
const points=make(201,id=>({id,name:'点位'+id,code:'P'+id,enabled:true,areaId:'2'}))
const templates=make(101,id=>({id,name:'标准'+id,areaId:'2',latestVersionId:id}))
const inspectors=make(101,id=>({id,name:'巡检员'+id}))
const routes=make(2,id=>({id,name:'路线'+id,version:2,status:'active',areaId:'2'}))
const stop=id=>({pointId:id,templateVersionId:'1',seq:1})
const plan={id:'5',shiftKey:'夜巡',version:1,areaId:'2',ownerId:'101',status:'draft',pointCount:1,
  schedule:{type:'weekly',from:'2032-01-01',to:'2032-01-31',weekdays:[1,2,3,4,5,6,7]},
  startLocal:'23:30',endLocal:'00:30',points:[stop('201')]}
const slots=make(300,id=>({id,startAt:'2032-01-02T00:30:00+08:00',dueAt:'2032-01-02T23:30:00+08:00'}))
slots.push({id:'301',startAt:'2032-01-02T00:29:00+08:00',dueAt:'2032-01-02T00:31:00+08:00'},
  {id:'302',startAt:'2032-01-31T23:31:00+08:00',dueAt:'2032-02-01T01:00:00+08:00'})

async function check(browser){
  const page=await browser.newPage({viewport:{width:1440,height:960}})
  page.setDefaultTimeout(7000)
  const errors=[],calls=[]
  page.on('pageerror',error=>errors.push(error.name))
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url())
    if(url.pathname.startsWith('/admin/'))return route.fulfill({path:path.join(__dirname,'../admin-web/dist',url.pathname.slice(7))})
    const key=url.pathname.replace('/api/admin/v1/',''),params=url.searchParams
    const ok=json=>route.fulfill({json})
    if(key==='me')return ok({name:'排班测试',id:'1',permissions:['task:read','plan:read','plan:create','plan:publish','plan:pause'].map(p=>'campus:'+p),grants:[]})
    calls.push(key)
    const lists={areas:[{id:'2',name:'A 区'},{id:'3',name:'B 区'}],plans:[plan],points,templates,routes,tasks:[],
      assignees:params.get('areaId')==='2'?inspectors:[{id:'102',name:'巡检员102'}]}
    if(Object.hasOwn(lists,key)){
      const items=lists[key],page=Number(params.get('page')),size=Number(params.get('size'))
      return ok({page,total:items.length,items:items.slice((page-1)*size,page*size)})
    }
    if(key==='plans/5')return ok(params.get('withLabels')==='true'
      ?{plan,ownerName:'巡检员101',pointNames:{201:'点位201'}}:plan)
    if(key==='plans/5/overlaps')return ok(slots)
    if(key.startsWith('routes/'))return ok({points:[stop(key.split('/')[1])]})
    return route.abort()
  })
  const click=name=>page.getByRole('button',{name,exact:true}).click()
  const ready=selector=>page.locator(selector).first().waitFor()
  await page.goto('http://127.0.0.1:38198/admin/index.html')
  await ready('.schedule .el-empty')
  calls.length=0
  await click('巡检计划')
  await ready('.plan-info h2')
  assert.match(await page.locator('.plan-info').innerText(),/巡检员101[\s\S]*点位201/)
  const initial=calls.length
  assert.deepEqual(calls.slice().sort(),['areas','plans','plans/5'])
  await page.evaluate(()=>{
    const parse=Date.parse
    window.parses=0
    Date.parse=value=>{if(String(value).includes('T'))window.parses++;return parse(value)}
  })
  async function layout(name){
    for(const width of [320,390,768,1024,1440]){
      await page.setViewportSize({width,height:900})
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),name+' overflow at '+width)
      if(width===1440||width===390)await page.screenshot({path:'.vendor/'+name+'-'+width+'.png',fullPage:true,animations:'disabled'})
    }
  }
  await click('核对发布')
  await page.getByRole('button',{name:'确认发布'}).waitFor()
  const parses=await page.evaluate(()=>window.parses)
  assert.match(await page.locator('.publish .error').innerText(),/重叠班次 #301、#302，/)
  await layout('publish-review')
  await page.locator('.publish-days summary').click()
  assert.equal(await page.locator('.publish-days time:visible').count(),31)
  await click('返回修改')
  assert.equal(await page.getByRole('button',{name:'确认发布'}).count(),0)
  await click('核对发布')
  await page.getByRole('button',{name:'确认发布'}).waitFor()
  await page.getByLabel('发布截止日').fill('2032-01-15')
  await page.getByRole('button',{name:'核对发布'}).waitFor()
  assert.equal(await page.getByRole('button',{name:'确认发布'}).count(),0)
  await page.route('**/overlaps?*',r=>r.fulfill({json:[{...slots[0],dueAt:'invalid'}]}),{times:1})
  await click('核对发布')
  await page.getByText('候选班次时间无效，请重新核对').waitFor()
  assert.equal(await page.getByRole('button',{name:'确认发布'}).count(),0)
  await page.route('**/templates?*',r=>r.abort(),{times:1})
  await click('编辑草稿')
  await ready('.planning [role=alert]')
  assert.equal(await page.locator('.editor').count(),0)
  assert.match(await page.locator('.plan-info').innerText(),/点位201/)
  await page.route('**/assignees?*',r=>r.abort(),{times:1})
  await click('编辑草稿')
  await page.getByRole('button',{name:'重试读取巡检员'}).waitFor()
  assert.ok(await page.getByRole('button',{name:'保存修改'}).isDisabled())
  await page.selectOption('[aria-label="巡检点位"]','17')
  await click('重试读取巡检员')
  await ready('#plan-owner:enabled')
  assert.equal(await page.inputValue('#plan-owner'),'101')
  assert.equal(await page.inputValue('[aria-label="巡检点位"]'),'17')
  calls.length=0
  for(const id of ['1','2','1']){
    await page.selectOption('#plan-route',id)
    await ready('.editor ol li')
    assert.match(await page.locator('.editor ol li').innerText(),new RegExp('点位'+id+' '))
  }
  const repeats=calls.filter(key=>key==='assignees').length
  console.log('Plan detail reads, inspector pages for 3 route changes, overlap timestamp parses:',initial,repeats,parses)
  assert.equal(repeats,0)
  assert.equal(parses,2*(31+slots.length))
  await page.route('**/routes/2?*',r=>r.abort(),{times:1})
  await page.selectOption('#plan-route','2')
  await page.getByRole('button',{name:'重试读取路线'}).waitFor()
  assert.ok(await page.getByRole('button',{name:'保存修改'}).isDisabled())
  assert.equal(await page.inputValue('#plan-owner'),'101')
  await click('重试读取路线')
  await ready('.editor ol li')
  assert.match(await page.locator('.editor ol li').innerText(),/点位2 /)
  await page.selectOption('#plan-route','')
  assert.equal(await page.inputValue('[aria-label="巡检点位"]'),'17')
  await click('添加点位')
  const stops=page.locator('.editor .stop')
  const ids=()=>stops.locator('[aria-label="巡检点位"]').evaluateAll(nodes=>nodes.map(n=>n.value))
  await stops.last().getByLabel('巡检点位').selectOption('23')
  await stops.first().getByRole('button',{name:'下移'}).click()
  assert.deepEqual(await ids(),['23','17'])
  await layout('plan-manual')
  await stops.last().getByRole('button',{name:'上移'}).click()
  assert.deepEqual(await ids(),['17','23'])
  const drafts=[]
  await page.route('**/csrf',r=>r.fulfill({json:{token:'fixture'}}))
  await page.route('**/plans/5/draft?*',r=>{
    drafts.push(r.request().postDataJSON())
    return r.abort()
  })
  for(let i=0;i<2;i++){
    await click('保存修改')
    await page.getByRole('alert').filter({hasText:'结果尚未确认'}).waitFor()
    assert.deepEqual(await ids(),['17','23'])
  }
  assert.deepEqual(drafts[0].points.map(t=>[t.pointId,t.seq]),[['17',1],['23',2]])
  assert.ok(drafts[0].requestId)
  assert.deepEqual(drafts[1],drafts[0])
  page.once('dialog',d=>d.dismiss())
  await click('巡检班次')
  assert.deepEqual(await ids(),['17','23'])
  page.once('dialog',d=>d.dismiss())
  await click('放弃编辑')
  assert.deepEqual(await ids(),['17','23'])
  page.once('dialog',d=>d.accept())
  await click('放弃编辑')
  assert.match(await page.locator('.plan-info').innerText(),/点位201/)
  await click('新建计划')
  const hold=Promise.withResolvers()
  await page.route('**/assignees?*',async r=>{await hold.promise;await r.fallback()},{times:1})
  try{
    await Promise.all([page.waitForRequest('**/assignees?*'),page.selectOption('#plan-area','2')])
    await page.selectOption('#plan-route','')
    await page.selectOption('[aria-label="巡检点位"]','17')
    await page.selectOption('#plan-area','3')
    await ready('#plan-owner:enabled')
  }finally{hold.resolve()}
  await page.selectOption('#plan-owner','102')
  assert.equal(await page.locator('#plan-owner option[value="101"]').count(),0)
  assert.equal(await page.locator('[aria-label="巡检点位"]').count(),0)
  await page.selectOption('#plan-area','2')
  await ready('#plan-owner:enabled')
  await page.selectOption('#plan-route','')
  assert.equal(await page.inputValue('[aria-label="巡检点位"]'),'')
  assert.equal(await page.inputValue('#plan-owner'),'')
  page.once('dialog',d=>d.accept())
  await click('放弃编辑')
  for(const [status,title] of [['active','暂停计划'],['paused','恢复计划']]){
    await page.route('**/plans/5?*',r=>r.fulfill({json:{plan:{...plan,status},ownerName:'巡检员101',pointNames:{201:'点位201'}}}),{times:1})
    await click('刷新')
    await click(title)
    const reason=page.getByLabel(title+'原因')
    await reason.fill('保留编辑')
    const unload=page.waitForEvent('dialog')
    await page.evaluate(()=>setTimeout(()=>location.reload(),0))
    const dialog=await unload
    await dialog.dismiss()
    assert.equal(dialog.type(),'beforeunload')
    assert.equal(await reason.inputValue(),'保留编辑')
    const dialogs=[]
    const stay=async d=>{dialogs.push(d.message());await d.dismiss()}
    page.on('dialog',stay)
    await click('新建计划')
    await click('返回班次')
    await click('巡检班次')
    await click('退出登录')
    await click('刷新')
    await page.getByLabel('计划区域').selectOption('3')
    assert.equal(await page.getByLabel('计划区域').inputValue(),'')
    assert.equal(await reason.inputValue(),'保留编辑')
    assert.equal(dialogs.length,6)
    assert.ok(dialogs.every(text=>text.includes(title+'原因')))
    page.off('dialog',stay)
    page.once('dialog',d=>d.accept())
    await click('刷新')
    await ready('.plan-info h2')
    assert.equal(await reason.count(),0)
  }
  await page.route('**/plans/5?*',r=>r.fulfill({status:403,json:{message:'已撤权'}}),{times:1})
  await click('刷新')
  await ready('#username')
  assert.equal(await page.locator('.planning').count(),0)
  assert.deepEqual(errors,[])
  console.log('PASS date change, invalid candidate, resource retry, manual stops, area isolation and revocation')
}
;(async()=>{
  const browser=await chromium.launch({channel:'chrome'})
  try{await check(browser)}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
