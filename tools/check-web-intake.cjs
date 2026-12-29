// All reports, files and decisions in this browser are synthetic.
const {chromium}=require('../.vendor/browser/node_modules/playwright-core')
const assert=require('node:assert/strict')
const path=require('node:path')
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')
const createdAt='2026-12-21T08:00:00Z'
const reports=Array.from({length:10},(_,i)=>({
  id:String(i+1),version:0,source:'student',category:'light',pointName:'测试楼 '+(i+1),
  note:'测试记录'+(i+1),status:i===9?'linked':'pending',fileIds:[String(100+i)],createdAt
}))
const orders=[{id:'1',version:0,code:'TEST-1',createdAt,status:'unassigned'}]

async function check(browser){
  const page=await browser.newPage({viewport:{width:1440,height:900}})
  page.setDefaultTimeout(10000)
  const reads={list:0,detail:0,candidates:0,files:0},errors=[]
  const writes=[]
  let denyEvidence=false
  page.on('pageerror',e=>errors.push(e.name))
  await page.addInitScript(()=>{
    const create=URL.createObjectURL,revoke=URL.revokeObjectURL
    window.livePhotos=new Set()
    URL.createObjectURL=blob=>{
      const url=create(blob)
      window.livePhotos.add(url)
      return url
    }
    URL.revokeObjectURL=url=>{window.livePhotos.delete(url);revoke(url)}
  })
  const timed=process.argv.includes('--latency')
  await page.route('**/*',async r=>{
    const url=new URL(r.request().url()),p=url.searchParams
    if(url.pathname.startsWith('/admin/'))return r.fulfill({path:path.join(__dirname,'../admin-web/dist',url.pathname.slice(7))})
    const key=url.pathname.replace('/api/admin/v1/','')
    if(timed&&key.startsWith('reports'))await new Promise(resolve=>setTimeout(resolve,150))
    const ok=json=>r.fulfill({json})
    if(key==='me')return ok({id:'1',name:'测试员',grants:[],permissions:
      (denyEvidence?['read']:['read','evidence','decide']).map(k=>'campus:report:'+k)})
    if(key==='csrf')return ok({token:'fixture'})
    const [,id,action]=key.split('/')
    const report=reports.find(row=>row.id===id)
    if(action==='reject'){
      writes.push(r.request().postDataJSON())
      Object.assign(report,{status:'invalid',version:1,reason:r.request().postDataJSON().reason})
      return writes.length===1?r.abort():ok({id,version:1})
    }
    if(action==='files'){
      reads.files++
      return r.fulfill({contentType:'image/png',body:png})
    }
    if(key==='reports'||action==='candidates'){
      reads[action?'candidates':'list']++
      const rows=action?orders:reports.filter(t=>(!p.has('status')||t.status===p.get('status'))&&(!p.has('id')||t.id===p.get('id')))
      const n=Number(p.get('page')),size=Number(p.get('size'))
      return ok({items:rows.slice((n-1)*size,n*size),total:rows.length,page:n})
    }
    if(report){reads.detail++;return ok(report)}
    return r.abort()
  })
  const click=name=>page.getByRole('button',{name,exact:true}).click()
  const row=id=>page.locator('.queue>button').filter({has:page.getByText('测试记录'+id,{exact:true})})
  const detail=id=>page.locator('.original .statement').filter({hasText:new RegExp('^测试记录'+id+'$')})
  const photo=page.locator('.proofs img').first()
  const ready=async id=>{
    await detail(id).waitFor()
    await photo.waitFor()
    await photo.evaluate(img=>img.decode())
    await page.getByRole('button',{name:'驳回上报',exact:true}).waitFor()
  }
  const live=()=>page.evaluate(()=>window.livePhotos.size)
  await page.goto('http://127.0.0.1:38198/admin/index.html')
  await ready(1)
  if(timed){
    const samples=[]
    for(let i=0;i<7;i++){
      const start=performance.now()
      const refreshed=page.waitForResponse('**/reports?*')
      await click('刷新')
      await refreshed
      await ready(1)
      samples.push(Math.round(performance.now()-start))
    }
    console.log('7 warm refreshes, 150 ms per simulated report request, ms:',samples,'median',samples.slice().sort((a,b)=>a-b)[3])
    assert.deepEqual(errors,[])
    return
  }
  for(const id of [1,1,1,1,1,2,3,1]){
    await row(id).click()
    await ready(id)
    assert.equal(await live(),1)
  }
  console.log('Queue, five repeated clicks and three switches:',reads)
  assert.deepEqual(reads,{list:1,detail:3,candidates:4,files:4})
  for(const width of [320,390,1024,1440]){
    await page.setViewportSize({width,height:900})
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'overflow at '+width)
    if(width===390||width===1440)await page.screenshot({path:'.vendor/intake-queue-'+width+'.png',fullPage:true,animations:'disabled'})
  }
  const fail=(pattern,status=503)=>page.route(pattern,r=>r.fulfill({status,json:{}}),{times:1})
  async function hold(pattern){
    const pause=Promise.withResolvers()
    const started=page.waitForRequest(pattern)
    await page.route(pattern,async r=>{await pause.promise;await r.fallback()},{times:1})
    return {started,release:pause.resolve}
  }
  const slow=await hold('**/reports/2/candidates?*')
  await row(2).click()
  await slow.started
  await photo.waitFor()
  await page.getByText(/正在核对同点位/).waitFor()
  assert.equal(await page.locator('.commit').count(),0)
  await photo.click()
  await page.locator('dialog[open] img').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('dialog[open]').waitFor({state:'hidden'})
  await row(3).click()
  await ready(3)
  slow.release()
  const file=await hold('**/reports/4/files/*')
  await row(4).click()
  await file.started
  await row(5).click()
  await ready(5)
  file.release()
  const old=await hold('**/reports/6')
  await row(6).click()
  await old.started
  const before=reads.detail
  await row(6).click()
  await row(7).click()
  await ready(7)
  old.release()
  assert.equal(reads.detail,before+1)
  assert.equal(await live(),1)
  await fail('**/reports/1')
  await row(1).click()
  await page.getByRole('alert').waitFor()
  assert.equal(await page.locator('.queue>button').count(),8)
  assert.equal(await live(),0)
  await fail('**/reports/1/candidates?*')
  await click('重试读取')
  await detail(1).waitFor()
  await photo.waitFor()
  const beforeRetry={...reads}
  await click('重试读取工单')
  await ready(1)
  assert.deepEqual(reads,{...beforeRetry,candidates:beforeRetry.candidates+1})
  await page.route('**/reports/2/files/*',r=>r.fulfill({contentType:'image/png',body:'broken'}),{times:1})
  await row(2).click()
  await page.getByText('加载失败，重试').waitFor()
  assert.equal(await live(),0)
  const detailCount=reads.detail
  await click('加载失败，重试')
  await ready(2)
  assert.equal(reads.detail,detailCount)
  // A partial list must not be mistaken for a complete duplicate check.
  await page.route('**/reports/3/candidates?*page=1',r=>r.fulfill({json:{page:1,total:101,
    items:Array.from({length:100},(_,i)=>({...orders[0],id:String(i+1)}))}}),{times:1})
  await fail('**/reports/3/candidates?*page=2')
  await row(3).click()
  await page.getByText(/未能取齐同类工单/).waitFor()
  assert.equal(await page.locator('.matches button,.commit').count(),0)
  await click('重试读取工单')
  await ready(3)
  await fail('**/reports/4/candidates?*',409)
  await row(4).click()
  await page.getByText(/上报状态已变化/).waitFor()
  assert.equal(await page.locator('.commit').count(),0)
  reports[3].status='linked'
  await click('重读上报')
  await page.locator('.decision').getByText('已受理',{exact:true}).waitFor()
  reports[3].status='pending'
  await click('待受理')
  await ready(1)
  // Keep successfully decoded photos while retrying only the failed attachment.
  reports[1].fileIds=['101','201','301']
  await fail('**/reports/2/files/201')
  await row(2).click()
  await page.getByText('加载失败，重试').waitFor()
  await page.waitForFunction(()=>window.livePhotos.size===2)
  const files=reads.files
  await click('加载失败，重试')
  await page.waitForFunction(()=>window.livePhotos.size===3)
  assert.equal(reads.files,files+1)
  await page.setViewportSize({width:390,height:860})
  await row(2).click()
  await page.locator('.original:focus').waitFor()
  const viewer=page.locator('dialog[open]')
  await photo.click()
  await viewer.getByText('1 / 3').waitFor()
  assert.ok(await viewer.getByLabel('上一张照片').isDisabled())
  await page.keyboard.press('ArrowRight')
  await viewer.getByText('2 / 3').waitFor()
  assert.equal(await viewer.locator('img').getAttribute('src'),await page.locator('.proofs img').nth(1).getAttribute('src'))
  await click('下一张照片')
  await viewer.getByText('3 / 3').waitFor()
  assert.ok(await viewer.getByLabel('下一张照片').isDisabled())
  await page.keyboard.press('ArrowLeft')
  await viewer.getByText('2 / 3').waitFor()
  await click('关闭预览')
  assert.equal(reads.files,files+1)
  await click('返回上报列表')
  await page.locator('.queue>button[aria-pressed=true]:focus').waitFor()
  await page.setViewportSize({width:1440,height:900})
  await row(1).click()
  await ready(1)
  assert.equal(await live(),1)
  reports[1].fileIds=['101']
  await fail('**/reports?*')
  await click('下一页')
  await page.getByRole('alert').waitFor()
  assert.equal(await page.locator('.queue>button').count(),8)
  await click('重试读取')
  await ready(9)
  reports[8].status='withdrawn'
  await click('刷新')
  await ready(1)
  const list=await hold('**/reports?*status=invalid*')
  await click('已驳回')
  await list.started
  await click('已受理')
  await detail(10).waitFor()
  list.release()
  await click('待受理')
  await ready(1)
  await click('驳回上报')
  const note=page.locator('.intake textarea')
  await note.fill('回归说明')
  await row(1).click()
  page.once('dialog',d=>d.dismiss())
  await row(2).click()
  assert.equal(await note.inputValue(),'回归说明')
  await click('核对结论')
  await click('确认驳回上报')
  await page.getByText(/结果尚未确认/).waitFor()
  await fail('**/reports?*')
  await click('确认驳回上报')
  await page.locator('.receipt').filter({hasText:'#1 已处理'}).waitFor()
  assert.equal(await page.locator('.queue>button').count(),0)
  await click('重试读取')
  await page.locator('.decision').getByText('已驳回',{exact:true}).waitFor()
  assert.equal(writes.length,2)
  assert.deepEqual(writes[0],writes[1])
  await fail('**/reports/2/files/*',403)
  await click('继续受理')
  await page.getByRole('heading',{name:'管理端登录'}).waitFor()
  assert.equal(await live(),0)
  assert.equal(await page.locator('.queue>button').count(),0)
  denyEvidence=true
  const readOnly={...reads}
  await page.reload()
  await page.getByText('当前账号仅可查阅上报').waitFor()
  assert.deepEqual(reads,{...readOnly,list:readOnly.list+1})
  assert.deepEqual(errors,[])
  console.log('PASS report selection, parallel reads, stale answers, photos, retries, replay, permission and read only')
}
;(async()=>{
  const browser=await chromium.launch({channel:'chrome'})
  try{await check(browser)}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
