// Isolated browser fixture. No requests leave Playwright.
const {chromium}=require('../.vendor/browser/node_modules/playwright-core')
const assert=require('node:assert/strict')
const path=require('node:path')
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')
const at='2026-12-21T08:00:00Z'
function order(id,status){
  return {id:String(id),code:'TEST-'+id,version:2,category:'light',pointName:'现场 '+id,status,overdue:false,
    actions:status==='unassigned'?['assign','merge']:status==='review'?['review']:['transfer'],
    sources:[{id:'20',createdAt:at,note:'上报材料 '+id,fileIds:[String(id*10)]}],
    rounds:status==='review'?[2,1].map(roundNo=>({id:String(roundNo),roundNo,workerId:'9',workerName:'整改员',
      submittedAt:at,note:'整改说明 '+roundNo,fileIds:roundNo===2?['201','202']:['101'],
      ...(roundNo===1?{decision:'return',reason:'请补充'}:{})})):[],events:[]}
}
async function check(browser){
  const page=await browser.newPage({viewport:{width:1440,height:900}})
  page.setDefaultTimeout(10000)
  const rows=Array.from({length:9},(_,i)=>order(i+1,i<2?'review':'unassigned'))
  rows[2].events=[
    {id:'1',action:'create',actor:'值班员',at},
    {id:'2',action:'assign',actor:'值班员',assigneeName:'整改员',at},
    {id:'3',action:'return',actor:'复查员',reason:'请补充现场全景照片',at}
  ]
  const reads={lists:0,details:0,photos:0,bodies:0},errors=[],writes=[],files=[]
  page.on('pageerror',e=>errors.push(e.name))
  await page.addInitScript(()=>{
    const create=URL.createObjectURL,revoke=URL.revokeObjectURL
    window.live=new Set()
    URL.createObjectURL=blob=>{
      const url=create(blob)
      window.live.add(url)
      return url
    }
    URL.revokeObjectURL=url=>{window.live.delete(url);revoke(url)}
  })
  const timed=process.argv.includes('--latency')
  await page.route('**/*',async r=>{
    const url=new URL(r.request().url()),p=url.searchParams
    if(url.pathname.startsWith('/admin/'))return r.fulfill({path:path.join(__dirname,'../admin-web/dist',url.pathname.slice(7))})
    const key=url.pathname.replace('/api/admin/v1/','')
    if(timed&&key.startsWith('orders'))await new Promise(resolve=>setTimeout(resolve,150))
    const ok=json=>r.fulfill({json})
    if(key==='me')return ok({id:'1',name:'测试员',grants:[],permissions:
      ['read','assign','transfer','review','merge','evidence'].map(k=>'campus:order:'+k)})
    const [,id,action,file]=key.split('/')
    if(key==='orders'){
      reads.lists++
      const page=Number(p.get('page')),size=Number(p.get('size'))
      const list=rows.filter(o=>(!p.has('status')||p.get('status')===o.status)&&(!p.has('keyword')||o.code===p.get('keyword')))
      return ok({page,total:list.length,items:list.slice((page-1)*size,page*size).map(({sources,rounds,events,...o})=>o)})
    }
    if(key==='csrf')return ok({token:'fixture'})
    if(action==='assign'){
      const payload=r.request().postDataJSON()
      writes.push(payload)
      Object.assign(rows[Number(id)-1],{status:'assigned',version:3,actions:['transfer'],assigneeId:'9',
        assigneeName:'整改员',dueAt:payload.dueAt,priority:payload.priority})
      return writes.length===1?r.abort():ok({id,version:3})
    }
    if(action==='files'){
      files.push([id,file])
      reads.photos++
      const etag='"photo-'+id+'-'+file+'"',headers={etag,'cache-control':'no-store'}
      if(r.request().headers()['if-none-match']===etag)return r.fulfill({status:304,headers})
      reads.bodies++
      return r.fulfill({headers,contentType:'image/png',body:png})
    }
    if(action==='workers')return ok({page:1,total:1,items:[{id:'9',name:'整改员'}]})
    if(action==='merge-targets')return ok({page:1,total:1,items:[{...rows[3],createdAt:at}]})
    if(key.startsWith('orders/')){
      reads.details++
      return ok(rows.find(o=>o.id===id))
    }
    return r.abort()
  })
  const click=name=>page.getByRole('button',{name,exact:true}).click()
  const row=id=>page.locator('.order-list>button').filter({hasText:'TEST-'+id+' ·'})
  const ready=id=>page.locator('.order-card .pair small').filter({hasText:'TEST-'+id}).waitFor()
  const decoded=async img=>{await img.waitFor();await img.evaluate(el=>el.decode())}
  const live=()=>page.evaluate(()=>window.live.size)
  const dialog=page.locator('dialog[open]')
  const close=async()=>{await click('关闭照片');await dialog.waitFor({state:'hidden'})}
  const original=page.locator('.original-proof img'),round=page.locator('.round-proof img')
  await page.goto('http://127.0.0.1:38198/admin/index.html')
  await ready(1)
  if(timed){
    const samples=[]
    for(const id of [2,3,1,2,3,1,2]){
      // Timestamp the DOM change inside Chrome, excluding Playwright's polling delay.
      await page.evaluate(id=>{
        window.elapsed=null
        document.addEventListener('click',()=>{
          const start=performance.now()
          const observer=new MutationObserver(()=>{
            if(document.querySelector('.order-card .pair small')?.textContent!=='TEST-'+id)return
            window.elapsed=Math.round(performance.now()-start)
            observer.disconnect()
          })
          observer.observe(document.querySelector('.order-grid'),{childList:true,subtree:true,characterData:true})
        },{capture:true,once:true})
      },id)
      await row(id).click()
      await page.waitForFunction(()=>window.elapsed!==null)
      samples.push(await page.evaluate(()=>window.elapsed))
    }
    console.log('7 switches, 150 ms per order request, ms:',samples,'median',samples.slice().sort((a,b)=>a-b)[3])
    assert.deepEqual(errors,[])
    return
  }
  for(const id of [1,1,1,1,1,2,3,1]){
    await row(id).click()
    await ready(id)
  }
  await click('复查整改')
  await decoded(original)
  await decoded(round)
  for(const key of ['放大原始上报','放大第2轮整改','放大原始上报']){
    await click(key)
    await decoded(dialog.locator('img'))
    await close()
  }
  console.log('Open, repeat five times, switch three times, review and zoom three times:',reads)
  assert.deepEqual(reads,{lists:1,details:4,photos:5,bodies:2})
  const fail=(pattern,status=503)=>page.route(pattern,r=>r.fulfill({status,json:{}}),{times:1})
  async function hold(pattern){
    const gate=Promise.withResolvers(),started=page.waitForRequest(pattern)
    await page.route(pattern,async r=>{await gate.promise;await r.fallback()},{times:1})
    return {started,release:gate.resolve}
  }
  const noPhotos=()=>page.waitForFunction(()=>window.live.size===0)
  const selectRound=page.getByLabel('选择整改轮次')
  assert.equal(await live(),2)
  for(const width of [320,390,1024,1440]){
    await page.setViewportSize({width,height:900})
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'comparison overflow at '+width)
    if(width===390||width===1440)await page.screenshot({path:'.vendor/dispatch-compare-'+width+'.png',fullPage:true,animations:'disabled'})
  }
  await click('放大第2轮整改')
  await decoded(dialog.locator('img'))
  await page.keyboard.press('ArrowRight')
  await dialog.getByText('2 / 2').waitFor()
  await decoded(dialog.locator('img'))
  assert.deepEqual(files.at(-1),['1','202'])
  assert.equal(await live(),3)
  await click('上一张照片')
  await decoded(dialog.locator('img'))
  assert.equal(await dialog.locator('img').getAttribute('src'),await round.getAttribute('src'))
  await page.keyboard.press('Escape')
  await dialog.waitFor({state:'hidden'})
  assert.equal(await live(),2)
  const initial=await original.getAttribute('src')
  await click('退回整改')
  await page.getByLabel('复查意见').fill('补充材料')
  const slow=await hold('**/orders/1/files/202')
  await click('第2轮整改下一张')
  await slow.started
  await selectRound.selectOption('1')
  await decoded(round)
  assert.equal(await page.locator('.verdict textarea').count(),0)
  slow.release()
  await click('返回最新一轮')
  await decoded(round)
  assert.equal(await page.getByLabel('复查意见').inputValue(),'补充材料')
  assert.equal(await original.getAttribute('src'),initial)
  assert.equal(await live(),2)
  await page.route('**/orders/1/files/202',r=>r.fulfill({contentType:'image/png',body:'damaged'}),{times:1})
  await click('第2轮整改下一张')
  await page.getByText('照片暂时不可用').waitFor()
  assert.equal(await live(),1)
  await click('重试')
  await decoded(round)
  assert.equal(await round.getAttribute('alt'),'第2轮整改 · 照片 2')
  const delayed=await hold('**/orders/1/files/202')
  await click('放大第2轮整改')
  await delayed.started
  await close()
  delayed.release()
  await click('放大原始上报')
  await decoded(dialog.locator('img'))
  assert.equal(await dialog.locator('img').getAttribute('src'),initial)
  await close()
  // An inconsistent conditional response cannot authorize reuse of the visible image.
  await page.route('**/orders/1/files/10',r=>r.fulfill({status:304,headers:{etag:'"unexpected"'}}),{times:1})
  await click('放大原始上报')
  await dialog.getByText(/照片暂时不可用/).waitFor()
  assert.equal(await dialog.locator('img').count(),0)
  assert.equal(await original.getAttribute('src'),initial)
  const retryRequest=page.waitForRequest('**/orders/1/files/10')
  await click('重新加载')
  assert.equal((await retryRequest).headers()['if-none-match'],undefined)
  await decoded(dialog.locator('img'))
  await close()
  await page.waitForFunction(()=>window.live.size===2)
  await page.route('**/orders/1/files/10',r=>r.fulfill({headers:{etag:'"changed"'},contentType:'image/png',body:png}),{times:1})
  await click('放大原始上报')
  await decoded(dialog.locator('img'))
  assert.notEqual(await dialog.locator('img').getAttribute('src'),initial)
  await close()
  await page.waitForFunction(()=>window.live.size===2)
  page.once('dialog',d=>d.accept())
  await click('返回工单')
  await noPhotos()
  const beforeInvalid=reads.lists
  await page.getByLabel('开始日期').fill('2030-10-02')
  await page.getByLabel('结束日期').fill('2030-10-01')
  await click('查询')
  await page.getByRole('alert').filter({hasText:'开始日期不能晚于结束日期'}).waitFor()
  await page.getByLabel('结束日期').fill('2030-10-03')
  await page.getByRole('alert').waitFor({state:'hidden'})
  assert.equal(reads.lists,beforeInvalid)
  await ready(1)
  await click('处理记录')
  await row(1).click()
  await page.getByText('暂无处理记录').waitFor()
  const delayedDetail=await hold('**/orders/2')
  await row(2).click()
  await delayedDetail.started
  const count=reads.details
  await row(2).click()
  await row(3).click()
  await ready(3)
  assert.equal(reads.details,count+1)
  delayedDetail.release()
  await fail('**/orders/4')
  await row(4).click()
  await page.getByRole('alert').waitFor()
  assert.equal(await page.locator('.order-list>button').count(),8)
  await click('重试读取')
  await ready(4)
  assert.equal(reads.lists,1)
  await fail('**/orders?*')
  await click('下一页')
  await page.getByRole('alert').waitFor()
  assert.equal(await page.locator('.order-list>button').count(),8)
  await click('重试读取')
  await ready(9)
  rows.pop()
  await click('刷新')
  await ready(1)
  // A concurrent review can remove the first result after the list was read.
  const beforeChange=reads.lists
  await page.route('**/orders/1',r=>r.fulfill({json:{...rows[0],status:'closed',actions:[]}}),{times:1})
  await click('待复查')
  await page.getByRole('alert').filter({hasText:'工单状态已变化'}).waitFor()
  assert.equal(reads.lists,beforeChange+1)
  assert.equal(await page.locator('.order-card').count(),0)
  await click('重试读取')
  await ready(1)
  await click('全部')
  await ready(1)
  const lateList=await hold('**/orders?*status=review*')
  await click('待复查')
  await lateList.started
  await click('待派单')
  await ready(3)
  lateList.release()
  await click('合并工单')
  await page.locator('.destinations button').filter({hasText:'TEST-4'}).click()
  await fail('**/orders/4/files/40')
  await page.locator('.destinations .files button').first().click()
  await click('重新加载')
  await decoded(dialog.locator('img'))
  assert.deepEqual(files.at(-1),['4','40'])
  await close()
  await click('返回工单')
  await noPhotos()
  await click('安排整改')
  const editor=page.locator('.order-editor')
  await editor.getByLabel('整改员',{exact:true}).selectOption('9')
  await editor.locator('input').fill('2020-01-09T21:30')
  await click('核对派单')
  await editor.getByText('请选择将来的整改期限').waitFor()
  await click('24 小时后')
  assert.equal(await editor.getByRole('button',{name:'24 小时后'}).getAttribute('aria-pressed'),'true')
  const due=Date.parse((await editor.locator('input').inputValue())+':00+08:00')
  assert.ok(Math.abs(due-Date.now()-86400000)<65000)
  await editor.locator('input').fill('2035-01-09T21:30')
  await editor.getByRole('alert').waitFor({state:'hidden'})
  assert.equal(await editor.locator('.preset-hours [aria-pressed=true]').count(),0)
  await row(3).click()
  await click('处理记录')
  await page.locator('.timeline [data-action=return]').filter({hasText:'请补充现场全景照片'}).waitFor()
  for(const width of [320,390,1024,1440]){
    await page.setViewportSize({width,height:900})
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'assignment overflow '+width)
    if(width===390){
      await row(3).click()
      await page.locator('.order-card:focus').waitFor()
      await click('返回工单列表')
      await page.locator('.order-list>button[aria-pressed=true]:focus').waitFor()
    }
    if(width===1440||width===390)await page.screenshot({path:'.vendor/dispatch-events-'+width+'.png',fullPage:true,animations:'disabled'})
  }
  page.once('dialog',d=>d.dismiss())
  await row(4).click()
  assert.equal(await editor.locator('select').first().inputValue(),'9')
  await click('核对派单')
  await click('确认派单')
  await page.getByText(/结果尚未确认/).waitFor()
  await fail('**/orders?*')
  await click('确认派单')
  await page.locator('.dispatch .result').filter({hasText:'已指派'}).waitFor()
  // A partial keyword match must never place another order under the receipt.
  await page.route('**/orders?*',r=>r.fulfill({json:{page:1,total:1,items:[{...rows[3],code:'TEST-30'}]}}),{times:1})
  const beforeRetry=reads.details
  await click('重试读取')
  await page.getByRole('alert').filter({hasText:'未找到原工单'}).waitFor()
  assert.equal(reads.details,beforeRetry)
  assert.equal(await page.locator('.order-card').count(),0)
  await page.locator('.dispatch .result').filter({hasText:'已指派'}).waitFor()
  await click('重试读取')
  await ready(3)
  assert.equal(writes.length,2)
  assert.deepEqual(writes[0],writes[1])
  await page.getByRole('button',{name:'转派工单'}).waitFor()
  await click('查看全部')
  await ready(1)
  // A 409 followed by a failed detail read must not offer a second decision.
  await click('复查整改')
  await click('通过关闭')
  await click('核对结论')
  let decisions=0
  await page.route('**/rounds/2/review',r=>{
    decisions++
    return r.fulfill({status:409,json:{}})
  })
  await fail('**/orders/1')
  await click('确认通过并关闭')
  await page.getByRole('alert').filter({hasText:'暂时无法核对最新状态'}).waitFor()
  assert.equal(await page.locator('.review-submit').count(),0)
  await click('重读工单')
  await ready(1)
  await noPhotos()
  assert.equal(decisions,1)
  await click('复查整改')
  await decoded(original)
  await decoded(round)
  await fail('**/orders/1/files/10',403)
  await click('放大原始上报')
  await page.getByRole('heading',{name:'管理端登录'}).waitFor()
  await noPhotos()
  assert.equal(await dialog.count(),0)
  assert.deepEqual(errors,[])
  console.log('PASS selection, stale reads, comparison, decode, zoom validation, target retry, replay and revocation')
}
;(async()=>{
  const browser=await chromium.launch({channel:'chrome'})
  try{await check(browser)}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
