const assert=require('node:assert/strict')
const {randomUUID}=require('node:crypto')

module.exports=async function verifyDispatch({run,request,call,submit,login}){
  const create=async note=>{
    const report=await submit(note,'102','light')
    return call('/reports/'+report.id+'/accept',200,{version:report.version,requestId:randomUUID()})
  }
  const order=await create('走廊应急照明故障')
  const path='/orders/'+order.id
  const post=(op,body,status=200)=>call(path+'/'+op,status,{requestId:randomUUID(),...body})
  const assign={version:order.version,priority:'priority',assigneeId:'3',dueAt:new Date(Date.now()+86400000).toISOString()}
  await call('/orders',403)
  await call(path,403)
  for(const [n,op] of ['read','evidence','assign','transfer'].entries()){
    const id=2070+n
    run(`INSERT INTO sys_menu(menu_id,menu_name,perms,menu_type) VALUES(${id},'Dispatch','campus:order:${op}','F');
      INSERT INTO sys_role_menu VALUES(101,${id})`)
    if(!n){
      const row=await call(path)
      assert.deepEqual(row.actions,[])
      await call(path+'/files/'+row.sources[0].fileIds[0],403)
      await call(path+'/workers',403)
      await post('assign',assign,403)
    }
  }
  const external=run("INSERT INTO ci_work_order(code,point_id,category) VALUES('EXTERNAL-ONLY',201,'light'); SELECT LAST_INSERT_ID()")
  await call('/orders/'+external,404)
  await call('/orders/'+external+'/workers',404)
  await call('/orders/'+external+'/assign',403,{...assign,requestId:randomUUID()})
  assert.equal((await call('/orders?keyword=EXTERNAL-ONLY')).total,0)
  run('DELETE FROM ci_work_order WHERE id='+external+' AND point_id=201')
  await call('/orders?from=2030-01-02&to=2030-01-01',422)
  const listing=await call('/orders?status=unassigned&keyword='+order.code+'&size=1')
  assert.equal(listing.items[0].id,order.id)
  assert.deepEqual(listing.items[0].actions,['assign'])
  assert.deepEqual((await call('/orders/620')).rounds.map(r=>r.decision),['approve','return'])
  await call('/orders/620/workers',409)
  const detail=await call(path)
  const file=detail.sources[0].fileIds[0]
  const image=path+'/files/'+file
  const initial=await call(image)
  assert.equal(initial.type,'image/png')
  assert.match(initial.etag,/^"[a-f0-9]{64}"$/)
  await call(image,304,undefined,initial.etag)
  assert.deepEqual(await call(image,200,undefined,'"changed"'),initial)
  await call('/orders/620/files/'+file,404)
  await call('/orders/620/files/'+file,404,undefined,initial.etag)
  run("UPDATE sys_menu SET status='1' WHERE menu_id=2071")
  await call(image,403)
  await call(image,403,undefined,initial.etag)
  run("UPDATE sys_menu SET status='0' WHERE menu_id=2071")
  const workers=(await call(path+'/workers')).items
  assert.ok(workers.some(w=>w.id==='3')&&workers.some(w=>w.id==='4')&&workers.every(w=>w.role==='worker'))
  await post('assign',{...assign,assigneeId:'1'},422)
  await post('assign',{...assign,dueAt:'2020-01-01T00:00:00Z'},422)
  const body={...assign,requestId:randomUUID()}
  const results=await Promise.all([post('assign',body),post('assign',body)])
  assert.deepEqual(results[0],results[1])
  await post('assign',assign,409)
  const first=await login('W1'),second=await login('W2')
  const before=await request(path,first)
  const link=(await request('/attachments/'+file,first)).url
  const readPhoto=async()=> (await fetch(link,{headers:{Authorization:'Bearer '+first}})).status
  assert.equal(await readPhoto(),200)
  const transfer={version:before.version,assigneeId:'4',reason:'夜间值班交接'}
  await post('transfer',{...transfer,reason:'  '},422)
  await post('transfer',{...transfer,assigneeId:'3'},422)
  run("UPDATE sys_menu SET status='1' WHERE menu_id=2073")
  await post('transfer',transfer,403)
  assert.deepEqual((await call(path)).actions,[])
  run("UPDATE sys_menu SET status='0' WHERE menu_id=2073")
  await post('transfer',transfer)
  await request(path,first,403)
  await request('/attachments/'+file,first,403)
  assert.equal(await readPhoto(),403)
  const after=await request(path,second)
  assert.equal(after.dueAt,before.dueAt)
  assert.equal(after.priority,'priority')
  assert.equal(after.events[0].reason,transfer.reason)
  assert.equal((await call(path)).assigneeId,'4')
  if(process.argv.includes('--web-browser')){
    for(const width of [390,1024,1440])await create('走廊顶灯闪烁，请检查线路 · '+width)
  }
  console.log('PASS W4 Web dispatch, replay, scope, evidence, transfer, worker revocation and preserved deadline')
}
