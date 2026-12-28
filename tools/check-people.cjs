// Browser-only personnel fixture. All API responses are synthetic.
const {chromium}=require('../.vendor/browser/node_modules/playwright-core')
const assert=require('node:assert/strict')
const path=require('node:path')
const areas=Array.from({length:201},(_,i)=>({id:String(i+1),name:'区域'+(i+1),
  type:i?'building':'campus',...(i?{parentId:'1'}:{})}))
const labels={201:{label:'区域1 / 区域201',type:'building'}}
const people=Array.from({length:22},(_,i)=>({id:String(i+1),name:'人员'+(i+1),number:'****',binding:'approved'}))
const applications=[{id:'42',number:'****',areaId:'201',version:1,createdAt:'2030-01-01T03:00:00Z'}]

async function check(browser){
  const page=await browser.newPage({viewport:{width:1440,height:900}})
  page.setDefaultTimeout(6000)
  const errors=[],reads=[]
  page.on('pageerror',error=>errors.push(error.name))
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url()),p=url.searchParams
    if(url.pathname.startsWith('/admin/'))return route.fulfill({path:path.join(__dirname,'../admin-web/dist',url.pathname.slice(7))})
    const key=url.pathname.replace('/api/admin/v1/','')
    const ok=json=>route.fulfill({json})
    if(key==='me')return ok({id:'51',name:'测试管理员',grants:[],permissions:
      ['people:read','people:grant','people:transfer','people:create','binding:review'].map(k=>'campus:'+k)})
    reads.push(key)
    const extra=p.get('withAreas')==='true'?{areaLabels:labels}:{}
    if(key.startsWith('people/'))return ok({...people.find(person=>'people/'+person.id===key),...extra,
      grants:[{role:'inspector',areaId:'201'}],editable:true,version:0,loginRole:''})
    const data=key==='areas'?areas:key==='bindings'?applications:
      people.filter(person=>person.name.includes(p.get('search')||''))
    const page=Number(p.get('page')),size=Number(p.get('size'))
    return ok({page,total:data.length,items:data.slice((page-1)*size,page*size),...extra})
  })
  const click=name=>page.getByRole('button',{name,exact:true}).click()
  const input=page.getByPlaceholder('姓名或档案编号')
  const wait=name=>page.locator('.profile').getByRole('heading',{name,exact:true}).waitFor()
  const row=name=>page.locator('.directory>button').filter({has:page.getByText(name,{exact:true})})
  const search=async name=>{
    await input.fill(name)
    await click('查询')
    await wait(name||'人员1')
  }
  await page.goto('http://127.0.0.1:38198/admin/index.html')
  await wait('人员1')
  for(const name of ['人员12','人员22','人员13','人员15',''])await search(name)
  await click('绑定审核')
  await wait('未匹配可绑定的档案')
  assert.match(await page.locator('.profile').innerText(),/区域1 \/ 区域201/)
  await click('人员档案')
  await wait('人员1')
  assert.match(await page.locator('.profile').innerText(),/区域1 \/ 区域201/)
  const pages=reads.filter(key=>key==='areas').length
  console.log('People initial view, five filters, binding queue and return:',reads.length,'reads,',pages,'area pages')
  assert.equal(pages,0)
  assert.equal(reads.length,15)
  // Repeating the current choice must not reissue a pending read. Selecting someone
  // else should be possible immediately, before the previous response arrives.
  const hold=Promise.withResolvers()
  await page.route('**/people/2?*',async r=>{await hold.promise;await r.fallback()},{times:1})
  await page.evaluate(()=>{
    const fetch=window.fetch
    window.slowReads=[]
    window.fetch=(url,options)=>{
      if(String(url).includes('/people/2?'))window.slowReads.push(options.signal)
      return fetch(url,options)
    }
  })
  try{
    await Promise.all([page.waitForRequest('**/people/2?*'),row('人员2').click()])
    await row('人员2').evaluate(button=>{for(let i=0;i<9;i++)button.click()})
    await row('人员3').click()
    await wait('人员3')
    assert.deepEqual(await page.evaluate(()=>window.slowReads.map(signal=>signal.aborted)),[true])
  }finally{hold.resolve()}
  await page.route('**/people/4?*',r=>r.abort(),{times:1})
  await row('人员4').click()
  await page.getByRole('button',{name:'重试'}).waitFor()
  assert.equal(await page.locator('.profile h2').count(),0)
  await click('重试')
  await wait('人员4')
  await page.route('**/areas?*page=2',r=>r.abort(),{times:1})
  await click('调整授权')
  await page.getByRole('button',{name:'重试'}).waitFor()
  assert.equal(await page.locator('.profile form').count(),0)
  await click('重试')
  const reason=page.getByLabel('变更原因')
  await reason.fill('测试未保存变更')
  assert.equal(await page.getByLabel('辖区',{exact:true}).locator('option').count(),202)
  await input.fill('人员17')
  const before=reads.length
  page.once('dialog',dialog=>dialog.dismiss())
  await click('查询')
  assert.equal(await reason.inputValue(),'测试未保存变更')
  assert.equal(reads.length,before)
  await click('取消')
  const [refresh]=await Promise.all([page.waitForRequest('**/people?*'),click('刷新')])
  assert.equal(new URL(refresh.url()).searchParams.has('search'),false)
  await wait('人员4')
  assert.equal(await input.inputValue(),'人员17')
  await page.route('**/people?*',r=>r.abort(),{times:1})
  await click('查询')
  await page.getByRole('button',{name:'重试'}).waitFor()
  assert.equal(await page.locator('.directory>button').count(),10)
  assert.equal(await page.locator('.profile h2').count(),0)
  await click('重试')
  await wait('人员17')
  await search('')
  await page.locator('.el-pagination .btn-next').click()
  await wait('人员11')
  assert.equal(await page.locator('.el-pager .is-active').textContent(),'2')
  await page.route('**/people?*',r=>r.abort(),{times:1})
  await page.locator('.el-pagination .btn-next').click()
  await page.getByRole('button',{name:'重试'}).waitFor()
  assert.equal(await page.locator('.el-pager .is-active').textContent(),'2')
  await click('重试')
  await wait('人员21')
  people.length=11
  await click('刷新')
  await wait('人员11')
  assert.equal(await page.locator('.el-pager .is-active').textContent(),'2')
  // A lost write response needs an idempotent retry. A lost list response
  // after confirmation must only retry the read, with no obsolete profile.
  const writes=[]
  await page.route('**/csrf',r=>r.fulfill({json:{token:'fixture'}}))
  await page.route('**/people/11/preview',r=>r.fulfill({json:{
    tasks:[],plans:[],orders:[],added:[{role:'worker',areaId:'201'}],removed:[{role:'inspector',areaId:'201'}]
  }}))
  await page.route('**/people/11/grants',r=>{
    writes.push(r.request().postDataJSON())
    return writes.length===1?r.abort():r.fulfill({json:{id:'11',version:1}})
  })
  await click('调整授权')
  await page.getByLabel('岗位',{exact:true}).selectOption('worker')
  await reason.fill('隔离回执测试')
  await click('预览变更')
  await click('确认保存')
  await page.getByRole('alert').filter({hasText:'结果尚未确认'}).waitFor()
  assert.equal(await reason.inputValue(),'隔离回执测试')
  assert.equal(await page.getByRole('status').count(),0)
  await page.route('**/people?*',r=>r.abort(),{times:1})
  await click('确认保存')
  await page.getByRole('button',{name:'重试'}).waitFor()
  await page.getByText('已更新 人员11',{exact:false}).waitFor()
  assert.equal(await page.locator('.directory>button,.profile h2').count(),0)
  assert.ok(writes[0].requestId&&writes[0].requestId===writes[1].requestId)
  assert.deepEqual(writes[0].grants,[{role:'worker',areaId:'201'}])
  assert.deepEqual(writes[1],writes[0])
  await click('重试')
  await wait('人员11')
  assert.equal(writes.length,2)
  await page.route('**/people/11?*',r=>r.fulfill({status:403,json:{message:'已撤权'}}),{times:1})
  await click('刷新')
  await page.locator('#username').waitFor()
  assert.equal(await page.locator('.personnel').count(),0)
  assert.deepEqual(errors,[])
  console.log('PASS pending choice, stale detail, area retry, cancelled filter, failed search, paging, write replay, read retry and revocation')
}
;(async()=>{
  const browser=await chromium.launch({channel:'chrome'})
  try{await check(browser)}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
