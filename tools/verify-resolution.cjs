const assert=require('node:assert/strict')
const {randomUUID}=require('node:crypto')

module.exports=async function verifyResolution({call,run,submit,request,student}){
  const create=async(note,category='other')=>{
    const report=await submit(note,'103',category)
    const order=await call('/reports/'+report.id+'/accept',200,{requestId:randomUUID(),version:report.version})
    return {...order,path:'/orders/'+order.id,report}
  }
  const a=await create('同地点重复上报'),b=await create('保留工单'),c=await create('另一类别','passage')
  const post=(source,action,body,expected=200)=>call(source.path+'/'+action,expected,{
    requestId:randomUUID(),reason:'核实重复',version:source.version,...body})
  const target={targetOrderId:b.id,targetVersion:b.version}
  const list=a.path+'/merge-targets'
  await call(list,403)
  await post(a,'merge',target,403)
  await post(a,'void',{},403)
  run("INSERT INTO sys_menu(menu_id,menu_name,perms,menu_type) VALUES(2090,'Merge','campus:order:merge','F'); INSERT INTO sys_role_menu VALUES(101,2090)")
  const matches=await call(list)
  assert.deepEqual(matches.items.map(x=>x.id),[b.id])
  await post(a,'void',{},403)
  await post(a,'merge',{...target,reason:' '},422)
  await post(a,'merge',{...target,targetOrderId:a.id},422)
  await post(a,'merge',{...target,targetOrderId:c.id},409)
  await post(a,'merge',{...target,targetVersion:b.version+1},409)
  const file=a.report.fileIds[0]
  await call(a.path+'/files/'+file)
  await call(b.path+'/files/'+file,404)
  const merge={...target,requestId:randomUUID()}
  const result=await post(a,'merge',merge)
  assert.deepEqual(await post(a,'merge',merge),result)
  await call(list,409)
  const source=await call(a.path),dest=await call(b.path)
  assert.deepEqual(source.reportIds,[])
  assert.equal(source.events[0].targetCode,b.code)
  assert.equal(dest.events[0].sourceCode,a.code)
  assert.deepEqual(dest.reportIds,[a.report.id,b.report.id])
  assert.equal(dest.version,b.version+1)
  await call(a.path+'/files/'+file,404)
  await call(b.path+'/files/'+file)
  assert.equal((await call('/reports/'+a.report.id)).orderId,b.id)

  run("INSERT INTO sys_menu(menu_id,menu_name,perms,menu_type) VALUES(2091,'Void','campus:order:void','F'); INSERT INTO sys_role_menu VALUES(101,2091)")
  await post(a,'void',{},409)
  await post(b,'void',{},409)
  await post(c,'void',{reason:'   '},422)
  const input={requestId:randomUUID(),reason:'核实为误报'}
  const receipts=await Promise.all([post(c,'void',input),post(c,'void',input)])
  assert.deepEqual(receipts[0],receipts[1])
  const closed=await call(c.path)
  assert.equal(closed.status,'void')
  assert.deepEqual(closed.reportIds,[c.report.id])
  assert.equal(closed.events.filter(e=>e.action==='void').length,1)
  assert.equal((await request('/reports/'+c.report.id,student)).progress,'rejected')
  if(process.argv.includes('--web-browser')){
    await call(b.path+'/assign',200,{version:dest.version,requestId:randomUUID(),assigneeId:'3',dueAt:new Date(Date.now()+86400000).toISOString(),priority:'regular'})
    for(const width of [390,1024,1440])await create('楼梯扶手松动 · '+width)
  }
  console.log('PASS Web merge, separate permissions, replay, stale target, evidence moves and void retains sources')
}
