// Only called by verify-web inside the disposable MySQL instance.
const assert=require('node:assert/strict')

module.exports=async function verifyWeek({run,call,url,password}){
  const range='/tasks?withAssignees=true&from=2036-01-07&to=2036-01-13&size=100'
  const records=Array.from({length:101},(_,i)=>{
    const date='2036-01-'+String(7+i%7).padStart(2,'0')
    const start=['00:15','06:20','10:40','15:30'][Math.floor(i/7)%4]
    return "("+ (98000+i)+",1,2,'"+date+"','WEEK-"+i+"','"+date+" "+start+"',DATE_ADD('"+date+" "+start+"',INTERVAL 1 HOUR))"
  })
  run("START TRANSACTION;INSERT INTO ci_account_area(account_role_id,area_id) VALUES(15,11);"+
      "INSERT INTO ci_task(id,plan_id,area_id,service_date,shift_key,start_at,due_at) VALUES"+records.join(',')+";"+
      "INSERT INTO ci_task_point(task_id,point_id,assignee_id,seq,snapshot_json) "+
      "SELECT t.id,101,1,1,p.snapshot_json FROM ci_task t JOIN ci_task_point p ON p.id=5001 WHERE t.id BETWEEN 98000 AND 98100;"+
      "INSERT INTO ci_task_point(task_id,point_id,assignee_id,seq,snapshot_json) SELECT 98000,201,5,2,snapshot_json FROM ci_task_point WHERE id=5001;COMMIT;")
  try{
    const first=await call(range),last=await call(range+'&page=2')
    assert.equal(first.total,101)
    assert.equal(first.items.length,100)
    assert.equal(last.items.length,1)
    assert.equal(last.items[0].id,'98000')
    assert.equal(last.items[0].total,1)
    assert.deepEqual(last.items[0].assigneeNames,['林澈'])
    assert.equal(new Set([...first.items,...last.items].map(t=>t.id)).size,101)
    if(process.argv.includes('--web-browser'))await browserChecks(url,password)
    console.log('PASS weekly schedule: 101 shifts, overlapping scope, partial assignment and tail page')
  }finally{
    run("START TRANSACTION;DELETE FROM ci_task_point WHERE task_id BETWEEN 98000 AND 98100;"+
        "DELETE FROM ci_task WHERE id BETWEEN 98000 AND 98100;"+
        "DELETE FROM ci_account_area WHERE account_role_id=15 AND area_id=11;COMMIT;")
  }
}

async function browserChecks(url,password){
  const {chromium}=require('../.vendor/browser/node_modules/playwright-core')
  const browser=await chromium.launch({channel:'chrome'})
  try{
    const page=await browser.newPage({viewport:{width:1440,height:960},reducedMotion:'reduce'})
    page.setDefaultTimeout(10000)
    const click=name=>page.getByRole('button',{name,exact:true}).first().click()
    const root=url+'/admin/index.html?week=2036-01-07&area=2&view=week&task=98000'
    let details=0,tail=0
    page.on('request',req=>{if(/\/tasks\/\d+$/.test(req.url()))details++})
    await page.route('**/tasks?*',async route=>{
      const query=new URL(route.request().url()).searchParams
      if(query.get('page')!=='2')return route.continue()
      tail++
      if(tail===1)return route.abort()
      if(tail===2){
        const res=await route.fetch()
        return route.fulfill({json:{...await res.json(),total:102}})
      }
      return route.continue()
    })
    await page.goto(root)
    await page.fill('#username','reviewer')
    await page.fill('#password',password)
    await page.click('button[type=submit]')
    await page.getByText('整周数据未齐',{exact:false}).waitFor()
    assert.equal(await page.locator('.week-counts,.shift,aside details').count(),0)
    await click('重试')
    await page.locator('aside details').waitFor()
    assert.equal(tail,3)
    assert.equal(details,1)
    await page.getByText('共 101 班',{exact:true}).waitFor()
    assert.ok((await page.locator('.shift.selected').textContent()).includes('#98000'))
    assert.equal(await page.locator('.shift').count(),56)
    await page.locator('.more').first().click()
    assert.equal(await page.locator('.day').first().locator('.shift').count(),15)
    const late=page.locator('.day').first().locator('.shift').last()
    const id=(await late.textContent()).split('#').pop()
    await late.click()
    await page.locator('aside .bar').filter({hasText:'#'+id}).waitFor()
    await click('列表')
    await page.locator('.task.selected').filter({hasText:'#'+id}).waitFor()
    await page.reload()
    await page.locator('.task.selected').filter({hasText:'#'+id}).waitFor()
    assert.equal(new URL(page.url()).searchParams.get('area'),'2')
    await click('周历')
    await page.locator('.shift.selected').filter({hasText:'#'+id}).waitFor()
    const alignment=await page.locator('.day').evaluateAll(days=>days.map(day=>[...day.querySelectorAll('.slot')].map(el=>el.offsetTop).join(',')))
    assert.equal(new Set(alignment).size,1)
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
    await page.screenshot({path:'.vendor/web-week-101.png',fullPage:true})
    await click('收起当日')
    assert.equal(await page.locator('.shift').count(),56)
    await page.locator('.shift.selected').filter({hasText:'#'+id}).waitFor()
    await page.route('**/tasks?*',route=>route.fulfill({status:403,json:{message:'授权已变化'}}),{times:1})
    await click('刷新')
    await page.locator('.schedule [role=alert]').waitFor()
    assert.equal(await page.locator('aside details,.shift,.week-counts').count(),0)
    assert.equal(new URL(page.url()).searchParams.has('task'),false)
    await click('退出登录')
    console.log('PASS weekly UI: partial error, retry after drift, one detail, folding, aligned days, selection, URL, revocation')
  }finally{await browser.close()}
}
