// Deterministic Web fixture. All data and label contents stay inside this browser.
const {chromium}=require('../.vendor/browser/node_modules/playwright-core')
const assert=require('node:assert/strict')
const path=require('node:path')
const areas=[
  {id:'1',type:'campus',name:'校区'},{id:'2',parentId:'1',type:'building',name:'北楼'},
  {id:'3',parentId:'2',type:'floor',name:'一层'},{id:'4',parentId:'2',type:'floor',name:'二层'},
  {id:'5',parentId:'1',type:'building',name:'南楼'},{id:'6',parentId:'5',type:'floor',name:'三层'}
].map(a=>({...a,version:0,code:'A'+a.id}))
const points=Array.from({length:1001},(_,i)=>({
  id:String(i+1),name:'巡查站'+(i+1),code:'PT-'+(i+1),areaId:['3','4','6'][i%3],
  enabled:i%5!==4,version:1,qrVersion:2
}))
function areaPath(id){
  const area=areas.find(a=>a.id===id)
  return (area.parentId?areaPath(area.parentId)+' / ':'')+area.name
}
async function check(browser){
  const page=await browser.newPage({viewport:{width:1440,height:960}})
  const errors=[],queries=[]
  let labels=0,delivered=0,trees=0,writes=0
  page.on('pageerror',e=>errors.push(e.name))
  page.setDefaultTimeout(8000)
  await page.addInitScript(()=>{
    window.draws=window.prints=0
    const encode=HTMLCanvasElement.prototype.toDataURL
    HTMLCanvasElement.prototype.toDataURL=function(...args){window.draws++;return encode.apply(this,args)}
    window.print=()=>{window.prints++}
  })
  await page.route('**/*',async r=>{
    const url=new URL(r.request().url()),p=url.searchParams
    if(url.pathname.startsWith('/admin/'))return r.fulfill({path:path.join(__dirname,'../admin-web/dist',url.pathname.slice(7))})
    const key=url.pathname.replace('/api/admin/v1/','')
    const ok=json=>r.fulfill({json})
    if(key==='me')return ok({id:'1',name:'测试管理员',grants:[{areaName:'校区'}],permissions:
      ['point:read','point:edit','point:print','point:reissue','area:edit'].map(k=>'campus:'+k)})
    if(key==='csrf')return ok({token:'fixture'})
    if(key.endsWith('/reissue')){
      writes++
      const t=points.find(item=>item.id===key.split('/')[1])
      t.version++;t.qrVersion++
      return ok({pointId:t.id,version:t.version,qrVersion:t.qrVersion})
    }
    if(key.endsWith('/label')){
      labels++
      const t=points.find(item=>item.id===key.split('/')[1])
      if(p.get('version')!==String(t.version))return r.fulfill({status:409,json:{message:'版本过期'}})
      return ok({pointId:t.id,version:t.version,qrVersion:t.qrVersion,qrContent:'fixture-'+t.id+'-'+t.qrVersion})
    }
    if(!['points','catalog/areas'].includes(key))return r.abort()
    const page=Number(p.get('page')),size=Number(p.get('size'))
    let data=areas
    if(key==='catalog/areas')trees++
    if(key==='points'){
      queries.push(p)
      const term=(p.get('search')||'').toLowerCase(),area=p.get('areaId')
      data=points.filter(t=>(!p.has('enabled')||String(t.enabled)===p.get('enabled'))&&
        (!area||areaPath(t.areaId).startsWith(areaPath(area)))&&
        [t.name,t.code,areaPath(t.areaId)].some(s=>s.toLowerCase().includes(term)))
      if(p.has('firstId'))data.sort((a,b)=>Number(b.id===p.get('firstId'))-Number(a.id===p.get('firstId')))
    }
    const items=data.slice((page-1)*size,page*size)
    if(key==='points')delivered+=items.length
    return ok({items,page,total:data.length})
  })
  const click=name=>page.getByRole('button',{name,exact:true}).click()
  const rows=page.locator('.directory .nodes button'),modal=page.locator('dialog[open]')
  const heading=name=>page.locator('.info').getByRole('heading',{name,exact:true}).waitFor()
  await page.goto('http://127.0.0.1:38198/admin/index.html')
  await heading('巡查站1')
  const total=n=>page.getByText('共 '+n+' 处',{exact:true}).waitFor()
  const pager=n=>page.locator('.el-pager').getByText(String(n),{exact:true}).click()
  const search=page.getByPlaceholder('地点、名称或编码')
  const failOnce=(pattern,status)=>page.route(pattern,r=>r.fulfill({status,json:{}}),{times:1})
  const prints=()=>page.evaluate(()=>window.prints)
  async function delayOnce(pattern,json){
    const held=Promise.withResolvers()
    const started=page.waitForRequest(pattern)
    await page.route(pattern,async r=>{
      await held.promise
      await r.fulfill({json})
    },{times:1})
    return {started,release:held.resolve}
  }
  await total(1001)
  const regionSearch=page.getByLabel('搜索区域')
  const visibleRegions=()=>page.locator('.tree .nodes button').allTextContents()
  await regionSearch.fill('三层')
  assert.deepEqual(await visibleRegions(),['全部辖区','校区','南楼','三层'])
  await regionSearch.fill('a3')
  assert.deepEqual(await visibleRegions(),['全部辖区','校区','北楼','一层'])
  await regionSearch.fill('北楼')
  assert.deepEqual(await visibleRegions(),['全部辖区','校区','北楼','一层','二层'])
  await regionSearch.fill('不存在的区域')
  await page.getByText('没有匹配的区域').waitFor()
  await regionSearch.clear()
  assert.equal((await visibleRegions()).length,areas.length+1)
  assert.equal(trees,1)
  assert.equal(queries.length,1)
  for(const width of [320,390,768,1024,1121,1440]){
    await page.setViewportSize({width,height:900})
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&
      [...document.querySelectorAll('.el-pagination button,.el-pager li')].every(b=>{
        const box=b.getBoundingClientRect(),panel=b.closest('.directory').getBoundingClientRect()
        return box.left>=panel.left&&box.right<=panel.right
      })), 'pagination overflow at '+width)
    if(width===390||width===1024){
      await rows.nth(1).click()
      await heading('巡查站2')
      assert.ok(await page.locator('.info').evaluate(el=>el===document.activeElement&&el.getBoundingClientRect().bottom<=innerHeight))
      await click('返回点位列表')
      assert.ok(await rows.nth(1).evaluate(el=>el===document.activeElement))
      await rows.first().click()
      await click('返回点位列表')
      await page.evaluate(()=>window.scrollTo(0,0))
    }
    if(width===390||width===1440)await page.screenshot({path:'.vendor/catalog-list-'+width+'.png',fullPage:true})
  }
  await click('查看与打印')
  await modal.locator('img').waitFor()
  await page.emulateMedia({media:'print'})
  assert.equal(await page.locator('header,.layout,dialog .actions').evaluateAll(els=>els.every(e=>!e.getClientRects().length)),true)
  assert.equal(await modal.locator('.ticket img').isVisible(),true)
  assert.match(await modal.locator('.ticket').innerText(),/巡查站1[\s\S]*PT-1[\s\S]*第 2 版/)
  await page.screenshot({path:'.vendor/catalog-label-print.png',animations:'disabled'})
  await page.emulateMedia({media:'screen'})
  await click('打印标签')
  await page.waitForFunction(()=>window.prints===1)
  const counts={requests:queries.length,delivered,buttons:await rows.count(),labels,draws:await page.evaluate(()=>window.draws)}
  console.log('First view and one print:',counts)
  assert.deepEqual(counts,{requests:1,delivered:20,buttons:20,labels:2,draws:1})
  const label={pointId:'1',version:1,qrVersion:2,qrContent:'fixture-1-2'}
  for(const mismatch of [{pointId:'2'},{version:2},{qrVersion:3},{qrContent:''}]){
    await page.route('**/label?*',r=>r.fulfill({json:{...label,...mismatch}}),{times:1})
    await click('打印标签')
    await modal.getByRole('alert').waitFor()
    assert.equal(await modal.locator('img').count(),0)
    assert.equal(await prints(),1)
    await click('重试读取')
    await modal.locator('img').waitFor()
  }
  await page.evaluate(()=>{
    const img=document.querySelector('dialog img')
    img.decode=()=>Promise.reject(new DOMException('fixture','EncodingError'))
  })
  await click('打印标签')
  await modal.getByRole('alert').waitFor()
  assert.equal(await prints(),1)
  await click('重试读取')
  await modal.locator('img').waitFor()
  const print=await delayOnce('**/label?*',label)
  await click('打印标签')
  await print.started
  await click('关闭')
  await rows.nth(1).click()
  await click('查看与打印')
  await modal.locator('img').waitFor()
  print.release()
  await modal.getByText('巡查站2',{exact:true}).waitFor()
  await click('关闭')
  await failOnce('**/impact',503)
  await click('停用点位')
  await modal.getByRole('alert').waitFor()
  assert.ok(await modal.getByRole('button',{name:'确认停用'}).isDisabled())
  await page.route('**/impact',r=>r.fulfill({json:{routes:1,plans:0,tasks:0,reports:0,orders:0,drafts:0}}),{times:1})
  await click('重试读取')
  await modal.getByText(/请先处理关联工作/).waitFor()
  await click('取消')
  assert.equal(await prints(),1)
  await failOnce('**/points?*',503)
  await pager(51)
  await page.getByText(/仍显示上次查询结果/).waitFor()
  assert.equal(await rows.count(),20)
  await click('重试读取')
  await heading('巡查站1001')
  assert.equal(await rows.count(),1)
  assert.equal(trees,1)
  points.pop()
  await click('刷新')
  await heading('巡查站981')
  await total(1000)
  assert.equal(trees,2)
  assert.equal(await rows.count(),20)
  assert.equal(await page.locator('.el-pager .is-active').textContent(),'50')
  await rows.last().scrollIntoViewIfNeeded()
  await pager(1)
  await heading('巡查站1')
  assert.equal(await page.locator('.directory .nodes').evaluate(el=>el.scrollTop),0)
  await click('北楼')
  await total(667)
  await page.getByLabel('点位状态').selectOption('off')
  await heading('巡查站5')
  const before=queries.length
  await search.fill('pt')
  await search.fill('pt-')
  await search.fill('pt-500')
  await total(1)
  assert.equal(queries.length,before+1)
  assert.deepEqual(Object.fromEntries(queries.at(-1)),{page:'1',size:'20',areaId:'2',enabled:'false',search:'pt-500'})
  await heading('巡查站500')
  await click('全部辖区')
  await total(1000)
  const list=await delayOnce('**/points?*',{items:[],page:1,total:0})
  await search.fill('旧条件')
  await list.started
  await search.fill('南楼 / 三层')
  await total(333)
  list.release()
  await heading('巡查站3')
  await search.fill('无结果')
  await page.getByText('当前范围没有匹配点位').waitFor()
  await search.fill('')
  await total(1000)
  assert.equal(trees,2)
  await pager(2)
  await heading('巡查站21')
  await click('换发新码')
  await page.getByLabel('操作原因').fill('模拟换码')
  await failOnce('**/points?*',503)
  await click('确认换发')
  await page.getByText(/已换发第 3 版/).waitFor()
  await click('重试读取')
  await heading('巡查站21')
  assert.equal(writes,1)
  assert.equal(queries.at(-1).get('firstId'),'21')
  assert.match(await rows.first().innerText(),/巡查站21/)
  await pager(2)
  await heading('巡查站20')
  assert.equal(queries.at(-1).get('firstId'),'21')
  assert.ok(!(await rows.allTextContents()).some(text=>text.includes('巡查站21')))
  await rows.nth(1).click()
  await click('查看与打印')
  await modal.locator('img').waitFor()
  await failOnce('**/label?*',403)
  await click('打印标签')
  await page.getByRole('heading',{name:'管理端登录'}).waitFor()
  assert.equal(await rows.count(),0)
  assert.equal(await modal.locator('img').count(),0)
  assert.equal(await prints(),1)
  assert.deepEqual(errors,[])
  console.log('PASS catalog paging, filters, delayed responses, reissue, retry, label guards and revoked access')
}
;(async()=>{
  const browser=await chromium.launch({channel:'chrome'})
  try{await check(browser)}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
