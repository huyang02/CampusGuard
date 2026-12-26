const assert=require('node:assert/strict')
const {randomUUID}=require('node:crypto')

module.exports=async function verifyPlanning({run,call,request,m,i}){
  const points=['101','103'].map((pointId,n)=>({pointId,seq:n+1,templateVersionId:'11'}))
  const from='2031-01-06',to='2031-01-12'
  const plan={areaId:'2',ownerId:'1',shiftKey:'WEB-NIGHT',startLocal:'23:30',endLocal:'00:30',
    schedule:{type:'weekly',from,to,weekdays:[1,3]}}
  const write=(path,body,status=200)=>call(path,status,{requestId:randomUUID(),...body})
  await call('/plans',403)
  await write('/plans',{...plan,points},403)
  const rights=['plan:read','plan:create','plan:publish','plan:pause','task:cancel']
  for(const [index,key] of rights.entries()){
    const id=2010+index
    run(`INSERT INTO sys_menu(menu_id,menu_name,perms,menu_type) VALUES(${id},'Planning','campus:${key}','F');
         INSERT INTO sys_role_menu VALUES(101,${id})`)
  }
  assert.equal((await call('/me')).permissions.length,6)
  await call('/assignees?areaId=3',403)
  assert.ok((await call('/assignees?areaId=2')).items.some(x=>x.id==='1'))
  assert.ok((await call('/points')).items.some(x=>x.id==='101'))
  assert.ok((await call('/templates')).items.some(x=>x.latestVersionId==='11'))
  const route={name:'Web 跨端测试',areaId:'2',version:0,points,requestId:randomUUID()}
  const saved=await request('/routes',m,200,route)
  const ref={routeId:saved.id,routeVersion:saved.version}
  assert.equal((await call('/routes')).items[0].id,saved.id)
  assert.deepEqual((await call('/routes/'+saved.id+'?version=1')).points,points)
  await write('/plans',{...plan,points,areaId:'3'},403)
  await write('/plans',{...plan,points,ownerId:'3'},422)
  await write('/plans',{...plan,points:[]},422)
  const input={...plan,...ref,requestId:randomUUID()}
  const draft=await write('/plans',input)
  assert.deepEqual(await write('/plans',input),draft)
  await write('/plans',{...input,shiftKey:'changed'},409)
  const path='/plans/'+draft.id
  await request('/routes/'+saved.id+'/versions',m,200,{...route,requestId:randomUUID(),version:1,points:points.slice(0,1)})
  await write('/plans',{...plan,...ref},409)
  assert.deepEqual((await call(path)).points,points)
  assert.equal((await call('/plans?areaId=2')).items[0].id,draft.id)
  const publish={from,to,version:draft.version,requestId:randomUUID()}
  run("UPDATE sys_menu SET status='1' WHERE menu_id=2012")
  await write(path+'/publish',publish,403)
  run("UPDATE sys_menu SET status='0' WHERE menu_id=2012")
  const receipt=await write(path+'/publish',publish)
  assert.equal(receipt.taskIds.length,2)
  assert.deepEqual(await write(path+'/publish',publish),receipt)
  await write(path+'/publish',{from,to,version:0},409)
  const mine=await request('/tasks?from='+from+'&to='+to,i)
  assert.deepEqual(mine.items.map(t=>t.id).sort(),[...receipt.taskIds].sort())
  assert.deepEqual(mine.items.map(t=>t.serviceDate).sort(),[from,'2031-01-08'])
  const first=await request('/tasks/'+receipt.taskIds[0],i)
  assert.equal(first.dueAt,'2031-01-06T16:30:00Z')
  assert.deepEqual(first.points.map(p=>p.pointId),['101','103'])
  const manual=await write('/plans',{...plan,points})
  const overlaps=await call('/plans/'+manual.id+'/overlaps?from='+from+'&to='+to)
  assert.equal(overlaps.length,2)
  const cancel={version:first.version,reason:'测试撤销'}
  await write('/tasks/600/cancel',cancel,403)
  await write('/tasks/300/cancel',cancel,409)
  const task='/tasks/'+first.id
  await write(task+'/cancel',cancel)
  const again=await write(path+'/publish',{from,to,version:receipt.version})
  assert.deepEqual(again.taskIds,receipt.taskIds)
  assert.equal((await call(task)).status,'cancelled')
  await write(path+'/pause',{version:again.version,reason:'测试结束'})
  assert.equal((await call(path)).status,'paused')
  assert.equal((await request('/tasks/'+receipt.taskIds[1],i)).points.length,2)
  await write(path+'/publish',{from,to,version:again.version+1},409)
  console.log('PASS W2 Web → inspector, pinned route, schedule, permissions, replay, pause and cancellation')
}
