const assert=require('node:assert/strict')
const {randomUUID}=require('node:crypto')

module.exports=async function verifyPlanning({run,call,request,m,i}){
  const points=['101','103'].map((pointId,n)=>({pointId,seq:n+1,templateVersionId:'11'}))
  const from='2031-01-06',to='2031-01-12'
  const plan={areaId:'2',ownerId:'1',shiftKey:'WEB-NIGHT',startLocal:'23:30',endLocal:'00:30',
    schedule:{type:'weekly',from,to,weekdays:[1,3]}}
  const write=(path,body,status=200)=>call(path,status,{requestId:randomUUID(),...body})
  await call('/plans',403)
  await call('/plans/1?withLabels=true',403)
  await write('/plans',{...plan,points},403)
  const rights=['plan:read','plan:create','plan:publish','plan:pause','task:cancel']
  for(const [index,key] of rights.entries()){
    const id=2010+index
    run(`INSERT INTO sys_menu(menu_id,menu_name,perms,menu_type) VALUES(${id},'Planning','campus:${key}','F');
         INSERT INTO sys_role_menu VALUES(101,${id})`)
  }
  assert.equal((await call('/me')).permissions.length,6)
  await call('/assignees?areaId=3',403)
  await call('/plans/4?withLabels=true',404)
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
  await write('/plans/4/draft?version=0',{...plan,points},403)
  await write('/plans/4/resume',{version:0,reason:'跨区'},403)
  const input={...plan,...ref,requestId:randomUUID()}
  const planCount=run('SELECT COUNT(*) FROM ci_plan')
  run("CREATE TRIGGER fail_web_plan BEFORE INSERT ON ci_plan_point FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='trace-private-plan'")
  try{await write('/plans',input,503)}finally{run('DROP TRIGGER fail_web_plan')}
  assert.equal(run('SELECT COUNT(*) FROM ci_plan'),planCount)
  const draft=await write('/plans',input)
  assert.deepEqual(await write('/plans',input),draft)
  await write('/plans',{...input,shiftKey:'changed'},409)
  const path='/plans/'+draft.id
  await request('/routes/'+saved.id+'/versions',m,200,{...route,name:'新版路线',requestId:randomUUID(),version:1,points:points.slice(0,1)})
  await write('/plans',{...plan,...ref},409)
  assert.deepEqual((await call(path)).points,points)
  assert.equal((await call('/plans?areaId=2')).items[0].id,draft.id)
  const change=path+'/draft?version='+draft.version
  const revised={...plan,...ref,shiftKey:'WEB-EDIT',requestId:randomUUID()}
  const edited=await write(change,revised)
  assert.deepEqual(edited,{id:draft.id,status:'draft',version:draft.version+1})
  assert.deepEqual(await write(change,revised),edited)
  await write(change,{...revised,shiftKey:'other'},409)
  await write(change,{...plan,...ref},409)
  const pinned=await call(path)
  assert.equal(pinned.routeVersion,1)
  assert.deepEqual(pinned.points,points)
  const labeled=await call(path+'?withLabels=true')
  assert.deepEqual(labeled,{plan:pinned,ownerName:'林澈',routeName:route.name,pointNames:{101:'一楼大厅',103:'二楼东侧楼梯口'}})
  run("UPDATE ci_account_area SET area_id=11 WHERE account_role_id=11 AND area_id=2")
  try{
    const restricted=await call(path+'?withLabels=true')
    assert.equal(Object.hasOwn(restricted,'ownerName'),false)
    assert.deepEqual(restricted.plan,pinned)
  }finally{run("UPDATE ci_account_area SET area_id=2 WHERE account_role_id=11 AND area_id=11")}
  const publish={from,to,version:edited.version,requestId:randomUUID()}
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
  const other='/plans/'+manual.id
  const edit=other+'/draft?version='+manual.version
  const original=await call(other)
  assert.equal(Object.hasOwn(await call(other+'?withLabels=true'),'routeName'),false)
  const replacement={...plan,points:[{...points[1],seq:1}],ownerId:'2',schedule:{type:'once',serviceDate:from}}
  await write(edit,{...replacement,ownerId:'3'},422)
  await write(edit,{...replacement,areaId:'3'},422)
  await write(edit,{...replacement,points:[points[0],{...points[1],pointId:'999999'}]},422)
  assert.deepEqual(await call(other),original)
  run("UPDATE sys_menu SET status='1' WHERE menu_id=2011")
  await write(edit,replacement,403)
  run("UPDATE sys_menu SET status='0' WHERE menu_id=2011")
  const retry={...replacement,requestId:randomUUID()}
  const [a,b]=await Promise.all([write(edit,retry),write(edit,retry)])
  assert.deepEqual(a,b)
  const changed=await call(other)
  assert.equal(changed.version,manual.version+1)
  assert.equal(changed.ownerId,'2')
  assert.equal(changed.schedule.type,'once')
  assert.deepEqual(changed.points,replacement.points)
  assert.equal((await request('/tasks?from='+from+'&to='+to,i)).items.length,2)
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
  const paused=await call(path)
  await write(path+'/draft?version='+paused.version,replacement,409)
  const resume=path+'/resume'
  const reason={version:paused.version,reason:'重新执行',requestId:randomUUID()}
  await write(resume,{...reason,reason:''},422)
  run("UPDATE sys_menu SET status='1' WHERE menu_id=2012")
  await write(resume,reason,403)
  run("UPDATE sys_menu SET status='0' WHERE menu_id=2012; UPDATE ci_point SET enabled=0 WHERE id=101")
  await write(resume,reason,422)
  assert.deepEqual(await call(path),paused)
  run("UPDATE ci_point SET enabled=1 WHERE id=101")
  const active=await write(resume,reason)
  assert.deepEqual(active,{id:draft.id,status:'active',version:paused.version+1})
  assert.deepEqual(await write(resume,reason),active)
  await write(resume,{...reason,reason:'不同原因'},409)
  await write(resume,{version:active.version,reason:'重复恢复'},409)
  await write(path+'/draft?version='+active.version,replacement,409)
  assert.deepEqual((await write(path+'/publish',{from,to,version:active.version})).taskIds,receipt.taskIds)
  assert.equal((await call(task)).status,'cancelled')
  assert.equal((await request('/tasks/'+receipt.taskIds[1],i)).points.length,2)
  console.log('PASS W2 draft editing, pinned route, rollback, permissions, replay, pause, resume and cancellation')
}
