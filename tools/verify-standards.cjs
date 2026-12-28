const assert=require('node:assert/strict')
const {randomUUID}=require('node:crypto')

module.exports=async function verifyStandards({call,run,request,i}){
  const post=(path,body,status=200)=>call(path,status,{requestId:randomUUID(),...body})
  const base={areaId:'2',name:'标准回归'}
  await call('/template-versions',403)
  await post('/templates',base,403)
  for(const [n,op] of ['standard:read','standard:publish','route:publish','route:retire'].entries()){
    const id=2050+n
    run(`INSERT INTO sys_menu(menu_id,menu_name,perms,menu_type) VALUES(${id},'Standards','campus:${op}','F');
         INSERT INTO sys_role_menu VALUES(101,${id})`)
  }
  await post('/templates',{...base,areaId:'3'},403)
  const t=await post('/templates',base)
  const versions='/templates/'+t.id+'/versions'
  assert.equal((await call(versions)).total,0)
  const check={key:'exit',name:'安全出口',standard:'出口通畅',category:'消防',minAbnormalPhotos:1}
  await post(versions,{version:0,items:[check,check]},422)
  await post(versions,{version:0,items:[{...check,minAbnormalPhotos:7}]},422)
  const first={version:0,items:[check],requestId:randomUUID()}
  const [v1,again]=await Promise.all([post(versions,first),post(versions,first)])
  assert.deepEqual(again,v1)
  const stops=[{pointId:'101',seq:1,templateVersionId:v1.id}]
  const route={...base,name:'路线版本回归',points:stops,version:0}
  await post('/routes',{...route,points:[...stops,...stops]},422)
  await post('/routes',{...route,areaId:'3'},403)
  const r=await post('/routes',route)
  const path='/routes/'+r.id
  const day='2033-03-01'
  const plan={areaId:'2',ownerId:'1',schedule:{type:'once',serviceDate:day},shiftKey:'VERSION-CHECK',
    startLocal:'09:00',endLocal:'10:00',routeId:r.id,routeVersion:1}
  const old=await post('/plans',plan)
  const newer={...check,standard:'通畅且指示灯亮',minAbnormalPhotos:2}
  const v2=await post(versions,{version:1,items:[newer]})
  await post(versions,{version:1,items:[newer]},409)
  assert.deepEqual((await call(versions+'?size=1&page=2')).items[0].items,[check])
  assert.equal((await call('/template-versions')).items.find(x=>x.id===v2.id).templateId,t.id)
  const updated={...route,version:1,points:[{pointId:'103',seq:1,templateVersionId:v2.id}]}
  run("UPDATE sys_menu SET status='1' WHERE menu_id=2052")
  await post(path+'/versions',updated,403)
  run("UPDATE sys_menu SET status='0' WHERE menu_id=2052")
  await post(path+'/versions',updated)
  await post(path+'/versions',updated,409)
  const plain=await call(path+'/versions')
  assert.deepEqual(plain.items.map(x=>x.points),[updated.points,stops])
  assert.ok(!('pointLabels' in plain)&&!('standardLabels' in plain))
  const labeled=path+'/versions?withLabels=true'
  const history=await call(labeled)
  assert.deepEqual(history.items,plain.items)
  assert.deepEqual(Object.keys(history.pointLabels),['101','103'])
  assert.deepEqual(history.pointLabels['101'],{areaId:'11',code:'CI:A:1:LOBBY',name:'一楼大厅',enabled:true})
  assert.deepEqual(history.standardLabels,{[v1.id]:{name:base.name,revision:1},[v2.id]:{name:base.name,revision:2}})
  const second=await call(labeled+'&size=1&page=2')
  assert.deepEqual(Object.keys(second.pointLabels),['101'])
  assert.deepEqual(Object.keys(second.standardLabels),[v1.id])
  const empty={page:1,items:[],total:0,pointLabels:{},standardLabels:{}}
  assert.deepEqual(await call('/routes/999999/versions?withLabels=true'),empty)
  run('UPDATE ci_account_area SET area_id=11 WHERE account_role_id=15 AND area_id=2')
  try{assert.deepEqual(await call(labeled),empty)}
  finally{run('UPDATE ci_account_area SET area_id=2 WHERE account_role_id=15 AND area_id=11')}
  assert.deepEqual((await call('/plans/'+old.id)).points,stops)
  await post('/plans',plan,409)
  const next=await post('/plans',{...plan,routeVersion:2,shiftKey:'VERSION-NEXT'})
  assert.deepEqual((await call('/plans/'+next.id)).points,updated.points)
  const stop={version:2,reason:'测试停用'}
  run("UPDATE sys_menu SET status='1' WHERE menu_id=2053")
  await post(path+'/retire',stop,403)
  run("UPDATE sys_menu SET status='0' WHERE menu_id=2053")
  await post(path+'/retire',stop)
  await post('/plans',{...plan,routeVersion:2},409)
  assert.equal((await call(path+'/versions?size=1')).total,2)
  for(const [draft,expected] of [[old,check],[next,newer]]){
    const receipt=await post('/plans/'+draft.id+'/publish',{version:0,from:day,to:day})
    const task=await request('/tasks/'+receipt.taskIds[0],i)
    assert.equal(task.points[0].items[0].standard,expected.standard)
  }
  console.log('PASS Web standards, route versions, replay, revocation, retirement and mobile plan snapshots')
}
