// Synthetic version histories and catalogues only. No running API is required.
const {chromium}=require('../.vendor/browser/node_modules/playwright-core')
const assert=require('node:assert/strict')
const path=require('node:path')
const areas=[{id:'1',type:'campus',name:'校区'},{id:'2',parentId:'1',type:'building',name:'北楼'},
  {id:'3',parentId:'1',type:'building',name:'南楼'}]
const templates=[1,2].map(id=>({id:String(id),name:'检查标准'+id,areaId:String(id+1),version:2,latestVersionId:String(id)}))
const points=Array.from({length:401},(_,i)=>({id:String(i+1),areaId:i<201?'2':'3',name:'站点'+(i+1),
  enabled:i!==200,code:'PT-'+(i+1)}))
const versions=Array.from({length:201},(_,i)=>({id:String(i+1),revision:i+1,templateId:i<150?'1':'2'}))
const routes=[{id:'4',name:'北楼路线',areaId:'2',version:2,status:'active'}]
const stops=Array.from({length:8},(_,i)=>({pointId:String(i+1),templateVersionId:'1',seq:i+1}))
const lines=[{id:'2',revision:2,name:'北楼路线',points:stops},
  {id:'1',revision:1,name:'原路线',points:[{pointId:'201',templateVersionId:'2',seq:1}]}]
async function check(browser){
  const page=await browser.newPage({viewport:{width:1440,height:900}})
  page.setDefaultTimeout(8000)
  const reads=[],errors=[]
  let writes=0
  const pointReads=[]
  page.on('pageerror',e=>errors.push(e.name))
  await page.route('**/*',async r=>{
    const url=new URL(r.request().url()),p=url.searchParams
    if(url.pathname.startsWith('/admin/'))return r.fulfill({path:path.join(__dirname,'../admin-web/dist',url.pathname.slice(7))})
    const key=url.pathname.replace('/api/admin/v1/','')
    const ok=json=>r.fulfill({json})
    if(key==='me')return ok({id:'1',name:'测试员',grants:[],permissions:
      ['standard:read','standard:publish','route:publish','route:retire'].map(k=>'campus:'+k)})
    if(key==='csrf')return ok({token:'fixture'})
    if(r.request().method()==='POST'&&key==='routes/4/versions'){
      const submitted=r.request().postDataJSON()
      writes++
      lines.unshift({id:'3',revision:3,name:submitted.name,points:submitted.points})
      routes[0].version=3
      return ok({id:'4'})
    }
    reads.push(key)
    if(key==='points')pointReads.push(Object.fromEntries(p))
    let data={areas,templates,points,routes,'template-versions':versions,'routes/4/versions':lines}[key]
    if(key.startsWith('templates/'))data=[2,1].map(revision=>({revision,id:String(revision),items:[
      {key:'item',name:'检查项'+revision,category:'消防',standard:'要求'+revision,minAbnormalPhotos:1}]}))
    if(!data)return r.abort()
    if(key==='points')data=data.filter(t=>(!p.has('areaId')||p.get('areaId')==='1'||t.areaId===p.get('areaId'))&&
      (!p.has('enabled')||String(t.enabled)===p.get('enabled')))
    const n=Number(p.get('page')),size=Number(p.get('size'))
    const result={page:n,total:data.length,items:data.slice((n-1)*size,n*size)}
    if(key==='routes/4/versions'&&p.get('withLabels')==='true'){
      result.pointLabels=Object.fromEntries([...points.slice(0,8),points[199],points[200]].map(({id,...t})=>[id,t]))
      result.standardLabels={1:{name:'检查标准1',revision:1},2:{name:'检查标准1',revision:2}}
    }
    return ok(result)
  })
  const click=name=>page.getByRole('button',{name,exact:true}).click()
  const detail=page.locator('.version-info'),edit=page.locator('.version-editor')
  const title=name=>detail.getByRole('heading',{name,exact:true}).waitFor()
  const row=id=>page.locator('.definitions button').nth(id-1)
  await page.goto('http://127.0.0.1:38198/admin/index.html')
  await title('检查标准1')
  const initial=reads.length
  for(let i=0;i<5;i++)await row(1).click()
  await title('检查标准1')
  const repeated=reads.length-initial
  await click('巡检路线')
  await title('北楼路线')
  const browsing=reads.length
  assert.deepEqual({initial,repeated,browsing},{initial:3,repeated:0,browsing:6})
  assert.deepEqual([...reads].sort(),['areas','templates','templates/1/versions','areas','routes','routes/4/versions'].sort())
  await detail.getByLabel('对比基准').selectOption('1')
  await detail.locator('.difference').filter({hasText:'已停用'}).waitFor()
  await page.screenshot({path:'.vendor/standards-compare.png',fullPage:true,animations:'disabled'})
  await click('基于当前版修改')
  await edit.locator('.edit-row').last().waitFor()
  const rows=edit.locator('.edit-row')
  const fields=rows.locator('.el-select')
  await fields.last().waitFor()
  assert.equal(await fields.count(),16)
  for(const width of [320,390,1024,1440]){
    await page.setViewportSize({width,height:900})
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'editor overflow at '+width)
    if(width===390||width===1440)await page.screenshot({path:'.vendor/standards-large-'+width+'.png'})
  }
  assert.deepEqual(pointReads.map(p=>[p.page,p.enabled,p.areaId]),[['1','true','2'],['2','true','2']])
  const first=fields.first()
  const mounted=()=>page.locator('.edit-row option,.el-select-dropdown__item').count()
  const closed=await mounted()
  assert.equal(closed,0)
  await first.click()
  const choices=page.locator('.el-select-dropdown__item:visible')
  await choices.first().waitFor()
  const options=await choices.count()
  assert.ok(options>0&&options<30)
  console.log('Standards fixture:',{initial,repeated,browsing,closed,open:await mounted()})
  await first.locator('input').fill('PT-200')
  await choices.filter({hasText:'PT-200'}).click()
  await rows.first().getByRole('button',{name:'下移'}).click()
  await rows.nth(1).getByText(/PT-200/).first().waitFor()
  await rows.nth(1).getByRole('button',{name:'上移'}).click()
  await rows.first().getByText(/PT-200/).first().waitFor()
  await click('核对内容')
  await edit.locator('ol li').first().filter({hasText:'PT-200'}).waitFor()
  await edit.locator('.difference').filter({hasText:'移除'}).waitFor()
  await page.screenshot({path:'.vendor/standards-confirm.png',fullPage:true,animations:'disabled'})
  await click('返回修改')
  await rows.first().getByText(/PT-200/).first().waitFor()
  await click('核对内容')
  const fail=(pattern,status=503)=>page.route(pattern,r=>r.fulfill({status,json:{}}),{times:1})
  await fail('**/routes?*')
  await click('确认发布路线')
  await page.getByText('发布路线成功',{exact:true}).waitFor()
  await click('重试读取')
  await detail.locator('li').first().filter({hasText:'PT-200'}).waitFor()
  assert.equal(writes,1)
  assert.equal(await detail.getByLabel('查看版本').inputValue(),'3')
  await detail.getByLabel('查看版本').selectOption('1')
  assert.equal(await detail.getByText('基于当前版修改').count(),0)
  const unchanged=reads.length
  await detail.getByLabel('查看版本').selectOption('2')
  await detail.getByLabel('对比基准').selectOption('1')
  await detail.getByText(/已停用/).first().waitFor()
  assert.equal(reads.length,unchanged)

  const delay=async pattern=>{
    const request=page.waitForRequest(pattern)
    const held=Promise.withResolvers()
    await page.route(pattern,async r=>{await held.promise;await r.fallback()},{times:1})
    return {request,release:held.resolve}
  }
  const area=edit.locator('label').filter({hasText:'所属区域'}).locator('select')
  const action=edit.getByRole('button',{name:'核对内容'})
  const name=edit.getByLabel('路线名称')
  await fail('**/points?*page=2')
  await click('新建路线')
  await name.fill('未发布的内容')
  await edit.getByRole('alert').waitFor()
  assert.ok(await action.isDisabled())
  await click('重试读取')
  await first.waitFor()
  assert.equal(await name.inputValue(),'未发布的内容')
  const templatePages=()=>reads.filter(r=>r==='template-versions').length
  const before=templatePages()
  const old=await delay('**/points?*areaId=2*')
  await area.selectOption('2')
  await old.request
  await area.selectOption('3')
  await first.waitFor()
  old.release()
  await first.click()
  await choices.filter({hasText:'南楼'}).first().waitFor()
  await first.locator('input').fill('PT-401')
  await choices.filter({hasText:'PT-401'}).click()
  const native=rows.locator('select')
  await native.selectOption('201')
  await area.selectOption('2')
  await fields.nth(1).waitFor()
  assert.equal(await rows.getByText(/PT-401/).count(),0)
  await action.click()
  await edit.getByRole('alert').filter({hasText:'请为每一站'}).waitFor()
  assert.equal(templatePages(),before)
  page.once('dialog',dialog=>dialog.accept())
  await click('放弃编辑')
  await click('检查标准')
  await title('检查标准1')
  await click('基于当前版修改')
  await click('添加检查项')
  const checkItem=rows.last()
  await checkItem.getByLabel('检查项编号').fill('exit')
  await checkItem.getByLabel('检查项名称').fill('疏散通道')
  await checkItem.getByLabel('分类').fill('消防')
  await checkItem.getByLabel('最少异常照片').fill('2')
  await checkItem.getByLabel('检查标准').fill('检查通道是否堆放杂物')
  await checkItem.getByRole('button',{name:'上移'}).click()
  assert.equal(await rows.first().getByLabel('检查项编号').inputValue(),'exit')
  await click('核对内容')
  assert.equal(await edit.locator('[data-kind="新增"]').count(),1)
  assert.equal(await edit.locator('[data-kind="调序"]').count(),1)
  await edit.locator('li').first().filter({hasText:'异常至少 2 张'}).waitFor()
  await click('返回修改')
  assert.equal(await rows.first().getByLabel('最少异常照片').inputValue(),'2')
  page.once('dialog',d=>d.accept())
  await click('放弃编辑')
  const slow=await delay('**/templates/2/versions?*')
  await row(2).click()
  await slow.request
  await row(2).click()
  await row(1).click()
  await title('检查标准1')
  slow.release()
  await fail('**/templates/2/versions?*')
  await row(2).click()
  await page.getByRole('alert').waitFor()
  assert.equal(await detail.locator('h2').count(),0)
  await click('重试读取')
  await title('检查标准2')
  await fail('**/templates/1/versions?*',403)
  await row(1).click()
  await page.getByRole('heading',{name:'管理端登录'}).waitFor()
  assert.equal(await detail.count(),0)
  assert.deepEqual(errors,[])
  console.log('PASS standards history, virtual choices, retry, scope changes, save and revocation')
}
;(async()=>{
  const browser=await chromium.launch({channel:'chrome'})
  try{await check(browser)}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
