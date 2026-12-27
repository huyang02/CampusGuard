// Only used with the isolated Web database.
const assert=require('node:assert/strict')
const {randomUUID}=require('node:crypto')

async function samples(){
  if(!process.argv.includes('--web-browser'))return {}
  const {chromium}=require('../.vendor/browser/node_modules/playwright-core')
  const browser=await chromium.launch({channel:'chrome'})
  try{
    const page=await browser.newPage({viewport:{width:720,height:360}})
    const images={}
    for(const name of ['before','after']){
      const svg=require('fs').readFileSync(require('path').join(__dirname,'../miniprogram/assets/'+name+'.svg'),'utf8')
      await page.setContent('<style>body{margin:0}</style>'+svg)
      images[name]=await page.screenshot()
    }
    return images
  }finally{await browser.close()}
}

module.exports=async function verifyReview({run,request,call,submit,upload,login,m,student}){
  const worker=await login('W1')
  const other=await login('M2')
  const {before,after}=await samples()
  const dueAt=new Date(Date.now()+86400000).toISOString()
  const orderPath=o=>'/orders/'+o.id
  const review=r=>'/rounds/'+r.roundId+'/review'
  const input=(r,decision='approve',reason)=>({requestId:randomUUID(),version:r.version,review:{decision,reason}})
  async function create(note,assigneeId='3'){
    const report=await submit(note,'103','passage',before)
    const o=await call('/reports/'+report.id+'/accept',200,{requestId:randomUUID(),version:report.version})
    const assigned=await call(orderPath(o)+'/assign',200,{requestId:randomUUID(),version:o.version,assigneeId,dueAt,priority:'priority'})
    return {...assigned,report}
  }
  const repair=async(o,token=worker,note='已移走纸箱，通道恢复畅通')=>request(orderPath(o)+'/rounds',token,200,{
    requestId:randomUUID(),version:o.version,note,fileIds:[await upload(token,after)]})
  const order=await create('楼梯间纸箱占道')
  const first=await repair(order)
  await call(review(first),403,input(first))
  assert.deepEqual((await call(orderPath(order))).actions,[])
  run("INSERT INTO sys_menu(menu_id,menu_name,perms,menu_type) VALUES(2080,'Review','campus:order:review','F'); INSERT INTO sys_role_menu VALUES(101,2080)")
  assert.deepEqual((await call(orderPath(order))).actions,['review'])
  run("UPDATE sys_menu SET status='1' WHERE menu_id=2071")
  assert.deepEqual((await call(orderPath(order))).actions,[])
  await call(review(first),403,input(first))
  run("UPDATE sys_menu SET status='0' WHERE menu_id=2071")
  await call(review(first),422,input(first,'return','   '))
  await call(review(first),409,input(order))
  const reject=input(first,'return','请补充楼梯口全景')
  const returned=await call(review(first),200,reject)
  assert.deepEqual(await call(review(first),200,reject),returned)
  const readback=await request(orderPath(order),worker)
  assert.equal(Date.parse(readback.dueAt),Date.parse(dueAt))
  assert.equal(readback.priority,'priority')
  assert.equal(readback.status,'assigned')
  assert.equal(readback.rounds[0].reason,reject.review.reason)
  const second=await repair(returned)
  await call(review(first),409,input(second))
  const pending=await call(orderPath(order))
  assert.deepEqual(pending.rounds.map(r=>r.id),[second.roundId,first.roundId])
  assert.notDeepEqual(pending.rounds[0].fileIds,pending.rounds[1].fileIds)
  await call(orderPath(order)+'/files/'+pending.rounds[0].fileIds[0])
  const approval=input(second)
  const accepted=await call(review(second),200,approval)
  assert.equal(accepted.status,'closed')
  assert.deepEqual(await call(review(second),200,approval),accepted)
  assert.equal((await request('/reports/'+order.report.id,student)).progress,'resolved')

  // The same person submitted an earlier round, even though another worker owns this one.
  const role=run("INSERT INTO ci_account_role(user_id,role_code) VALUES(5,'worker'); SELECT LAST_INSERT_ID()")
  run('INSERT INTO ci_account_area(account_role_id,area_id) VALUES('+role+',2)')
  const mine=await create('跨轮自审校验','5')
  const own=await repair(mine,m)
  await call(review(own),403,input(own))
  const back=await request(review(own),other,200,input(own,'return','请补充材料'))
  const moved=await call(orderPath(mine)+'/transfer',200,{version:back.version,requestId:randomUUID(),assigneeId:'3',reason:'交接'})
  run('DELETE FROM ci_account_area WHERE account_role_id='+role+'; DELETE FROM ci_account_role WHERE id='+role)
  const last=await repair(moved)
  assert.deepEqual((await call(orderPath(mine))).actions,[])
  await call(review(last),403,input(last))
  await request(review(last),other,200,input(last))

  const race=await repair(await create('并发复查验证'))
  const outcomes=await Promise.all([
    call(review(race),[200,409],input(race)),
    request(review(race),other,[200,409],input(race,'return','复查意见'))
  ])
  assert.equal(outcomes.filter(x=>x?.eventId).length,1)
  assert.equal(run('SELECT COUNT(*) FROM ci_review WHERE round_id='+race.roundId),'1')
  if(before){
    for(const width of [390,1024,1440]){
      const o=await create('东侧楼梯口堆放纸箱 · '+width)
      const r=await repair(o,worker,'纸箱已移至库房')
      const b=await call(review(r),200,input(r,'return','请补充通道全景'))
      await repair(b,worker,'已清空楼梯口，补充全景照片')
    }
  }
  console.log('PASS Web review, evidence rights, return, latest round, replay, cross-round self-review and concurrent mobile decision')
}
