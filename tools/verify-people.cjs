const assert=require('node:assert/strict')
const {randomUUID}=require('node:crypto')

module.exports=async function verifyPeople({run,call,request,wxLogin}){
  await call('/people',403)
  await call('/bindings',403)
  for(const [i,key] of ['people:read','binding:review','people:grant'].entries()){
    const id=2030+i
    run(`INSERT INTO sys_menu(menu_id,menu_name,perms,menu_type) VALUES(${id},'People','campus:${key}','F');
         INSERT INTO sys_role_menu VALUES(101,${id})`)
  }
  const pair=(role,areaId)=>({role,areaId})
  const change=(person,grants)=>({version:person.version,requestId:randomUUID(),reason:'核验授权',grants})
  const student=pair('student','2')
  const original=await call('/people/1')
  const building={type:'building',label:'教学楼 A 栋'}
  assert.equal(Object.hasOwn(original,'areaLabels'),false)
  assert.deepEqual(await call('/people/1?withAreas=true'),{...original,areaLabels:{2:building}})
  assert.deepEqual((await call('/people/5?withAreas=true')).areaLabels,{2:building})
  await call('/people/7?withAreas=true',403)
  assert.equal(original.editable,true)
  assert.equal((await call('/people/5')).editable,false)
  assert.equal((await call('/people/6')).editable,false)
  await call('/people/7',403)
  assert.equal((await call('/people?size=1')).items.length,1)
  await call('/people/5/grants',403,change(original,[student]))
  await call('/people/6/grants',403,change(original,[student]))
  await call('/people/1/grants',403,change(original,[pair('student','3')]))
  await call('/people/1/grants',422,change(original,[pair('admin','2')]))
  await call('/people/1/grants',422,change(original,[student,student]))
  const removing=change(original,[student])
  const impact=await call('/people/1/preview',200,removing)
  assert.ok(impact.tasks.includes('500'))
  await call('/people/1/grants',409,removing)
  const worker=change(await call('/people/4'),[student])
  assert.ok((await call('/people/4/preview',200,worker)).orders.includes('621'))
  await call('/people/4/grants',409,worker)

  const roster={name:'授权测试档案',personNo:'W3-00001',areaId:'2',roles:['student'],requestId:randomUUID(),reason:'核实新人员'}
  const create=(input,status=200)=>call('/people',status,input)
  await create(roster,403)
  run("INSERT INTO sys_menu(menu_id,menu_name,perms,menu_type) VALUES(2034,'Create','campus:people:create','F'); INSERT INTO sys_role_menu VALUES(101,2034)")
  await create({...roster,areaId:'3'},403)
  for(const patch of [{roles:['admin']},{roles:[]},{roles:['student','student']},{areaId:'11'},
      {personNo:'wx:reserved'},{name:' '},{reason:' '},{name:'无效\n姓名'}]){
    await create({...roster,...patch},422)
  }
  const [created,retry]=await Promise.all([create(roster),create(roster)])
  assert.deepEqual(created,retry)
  assert.equal(created.status,'unbound')
  await create({...roster,name:'另一人'},409)
  await create({...roster,requestId:randomUUID()},409)
  run("UPDATE sys_menu SET status='1' WHERE menu_id=2034")
  await create(roster,403)
  run("UPDATE sys_menu SET status='0' WHERE menu_id=2034")
  const multi=await create({...roster,name:'多岗建档测试',personNo:'W3-00002',roles:['inspector','worker'],requestId:randomUUID()})
  const pendingPerson=await call('/people/'+multi.id)
  assert.deepEqual(pendingPerson.grants,[pair('inspector','2'),pair('worker','2')])
  assert.equal((await call('/assignees?areaId=2')).items.some(p=>p.id===multi.id),false)
  await call('/people/'+multi.id+'/grants',422,change(pendingPerson,[student,pair('worker','11')]))
  assert.equal(run("SELECT COUNT(*) FROM ci_account u LEFT JOIN ci_campus_password p ON p.user_id=u.id WHERE u.id IN ("+created.id+","+multi.id+") AND u.binding='unbound' AND u.binding_key IS NULL AND u.sys_user_id IS NULL AND p.user_id IS NULL"),'2')
  console.log('PASS W3 roster creation, scope, revocation, replay, duplicate number and unbound multi-role grants')
  const record=(await call('/people?search='+encodeURIComponent('授权测试档案'))).items[0]
  const path='/people/'+record.id
  assert.equal(record.number,'****0001')
  assert.equal(record.id,created.id)
  assert.equal(record.binding,'unbound')
  const code='w3-test'
  const applicant=(await wxLogin(code)).sessionToken
  async function apply(personNo){
    return request('/bindings',applicant,200,{requestId:randomUUID(),personNo,organizationId:'2'})
  }
  const bad=await apply('UNMATCHED')
  const reject={decision:'reject',requestId:randomUUID(),reason:'请核对',version:0}
  await call('/bindings/'+bad.id+'/review',200,reject)
  const entry=await apply('W3-00001')
  const match=(await call('/bindings')).items.find(row=>row.id===entry.id)
  const inbox=await call('/bindings?withAreas=true')
  assert.deepEqual(Object.keys(inbox.areaLabels).sort(),[...new Set(inbox.items.map(row=>row.areaId))].sort())
  assert.deepEqual(inbox.areaLabels['2'],building)
  assert.equal(match.candidate.id,record.id)
  assert.equal(match.number,'****0001')
  const endpoint='/bindings/'+entry.id+'/review'
  const approve={...reject,decision:'approve',requestId:randomUUID(),candidateId:record.id,candidateVersion:match.candidate.version}
  await call(endpoint,409,{...approve,candidateVersion:999})
  const result=await call(endpoint,200,approve)
  assert.deepEqual(await call(endpoint,200,approve),result)
  await request('/me',applicant,401)
  const active=(await wxLogin(code)).sessionToken
  assert.equal((await request('/me',active)).id,record.id)
  const person=await call(path)
  const edit=change(person,[student,pair('inspector','11')])
  assert.equal((await call(path+'/preview',200,edit)).added[0].areaId,'11')
  run("UPDATE sys_menu SET status='1' WHERE menu_id=2032")
  await call(path+'/grants',403,edit)
  run("UPDATE sys_menu SET status='0' WHERE menu_id=2032")
  const [a,b]=await Promise.all([call(path+'/grants',200,edit),call(path+'/grants',200,edit)])
  assert.deepEqual(a,b)
  await call(path+'/grants',409,{...edit,reason:'另一个内容'})
  await call(path+'/grants',409,{...edit,requestId:randomUUID()})
  assert.equal((await request('/me',active)).grants.length,2)
  assert.deepEqual((await call(path+'?withAreas=true')).areaLabels,
    {2:building,11:{label:'教学楼 A 栋 / 一楼',type:'floor'}})
  run('UPDATE ci_account_area SET area_id=11 WHERE account_role_id=15 AND area_id=2')
  try{
    const scoped=await call(path+'?withAreas=true')
    assert.deepEqual(scoped.areaLabels,{11:{label:'一楼',type:'floor'}})
    assert.equal(scoped.editable,false)
    assert.equal(scoped.grants.length,1)
  }finally{run('UPDATE ci_account_area SET area_id=2 WHERE account_role_id=15 AND area_id=11')}
  console.log('PASS personnel labels: optional, page scoped, protected grants and hidden parent')
  const audit=run("SELECT COUNT(*) FROM ci_request_log WHERE operation='grantPerson/"+record.id+"' AND JSON_LENGTH(response_snapshot->'$.after')=2")
  assert.equal(audit,'1')
  await call(path+'/grants',200,change(await call(path),[student]))
  assert.equal((await request('/me',active)).grants.length,1)
  const stop=p=>({version:p.version,requestId:randomUUID(),reason:'隔离库离岗测试'})
  await call(path+'/disable-preview',403,stop(person))
  await call(path+'/disable',403,stop(person))
  run("INSERT INTO sys_menu(menu_id,menu_name,perms,menu_type) VALUES(2033,'Disable','campus:people:disable','F'); INSERT INTO sys_role_menu VALUES(101,2033)")
  for(const id of [5,6,7,999999])await call('/people/'+id+'/disable',403,stop(original))
  for(const [id,key,number] of [[1,'tasks','500'],[4,'orders','621']]){
    const target='/people/'+id
    const body=stop(await call(target))
    assert.ok((await call(target+'/disable-preview',200,body))[key].includes(number))
    await call(target+'/disable',409,body)
  }
  const login=await wxLogin('disable-target')
  const id=login.profile.id
  const target='/people/'+id
  run(`UPDATE ci_account SET display_name='隔离停用测试',binding='approved' WHERE id=${id};
       INSERT INTO ci_account_role(user_id,role_code) VALUES(${id},'inspector');
       INSERT INTO ci_account_area(account_role_id,area_id) VALUES(LAST_INSERT_ID(),2)`)
  const body=stop(await call(target))
  const before=await call(target+'/disable-preview',200,body)
  assert.deepEqual(before.removed,[pair('inspector','2')])
  assert.deepEqual(before.plans,[])
  await call(target+'/disable',422,{...body,reason:' '})
  await call(target+'/disable',409,{...body,version:999})
  run(`INSERT INTO ci_plan(area_id,owner_id,shift_key,schedule_kind,start_date,end_date,start_local,end_local,status)
       VALUES(2,${id},'HANDOVER','once','2099-01-01','2099-01-01','07:00','08:00','active')`)
  await call(target+'/disable',409,body)
  assert.equal((await call(target+'/disable-preview',200,body)).plans.length,1)
  assert.equal((await request('/me',login.sessionToken)).id,id)
  run(`UPDATE ci_plan SET status='paused' WHERE owner_id=${id};
       INSERT INTO ci_account_area(account_role_id,area_id) SELECT id,3 FROM ci_account_role WHERE user_id=${id}`)
  await call(target+'/disable',403,body)
  run(`DELETE a FROM ci_account_area a JOIN ci_account_role r ON r.id=a.account_role_id WHERE r.user_id=${id} AND a.area_id=3;
       UPDATE sys_menu SET status='1' WHERE menu_id=2033`)
  await call(target+'/disable',403,body)
  run("UPDATE sys_menu SET status='0' WHERE menu_id=2033")
  const pending=await wxLogin('disable-target',409)
  const disable=()=>call(target+'/disable',200,body)
  const results=await Promise.all([disable(),disable()])
  assert.deepEqual(results[0],{id,status:'disabled',version:body.version+1})
  assert.deepEqual(results[0],results[1])
  await call(target+'/disable',409,{...body,reason:'改变原因'})
  await call(target+'/disable',409,{...body,requestId:randomUUID()})
  const archived=await call(target)
  assert.equal(archived.editable,false)
  assert.deepEqual(archived.grants,before.removed)
  await call(target+'/grants',403,change(archived,[student]))
  await request('/me',login.sessionToken,401)
  await request('/sessions/resume',null,401,{ticket:login.resumeTicket})
  await request('/sessions/confirm',null,409,{challenge:pending.challenge})
  await wxLogin('disable-target',403)
  assert.equal(run("SELECT COUNT(*) FROM ci_request_log WHERE operation='disablePerson/"+id+"'"),'1')
  const crypto=require('node:crypto')
  const password=randomUUID(),salt=crypto.randomBytes(16)
  const hash='pbkdf2-sha256$600000$'+salt.toString('hex')+'$'+crypto.pbkdf2Sync(password,salt,600000,32,'sha256').toString('hex')
  run(`INSERT INTO ci_account(person_no,display_name,binding) VALUES('99007651','学号停用测试','approved');
       SET @uid=LAST_INSERT_ID();
       INSERT INTO ci_account_role(user_id,role_code) VALUES(@uid,'student');
       INSERT INTO ci_account_area(account_role_id,area_id) VALUES(LAST_INSERT_ID(),2);
       INSERT INTO ci_campus_password(user_id,password_hash) VALUES(@uid,'${hash}')`)
  const signIn=status=>request('/sessions/student',null,status,{personNo:'99007651',password})
  const campus=await signIn(200)
  const studentPath='/people/'+campus.profile.id
  const leave=stop(await call(studentPath))
  run(`INSERT INTO ci_plan(area_id,owner_id,shift_key,schedule_kind,start_date,end_date,start_local,end_local,status)
       VALUES(3,${campus.profile.id},'LEGACY','once','2099-01-01','2099-01-01','07:00','08:00','active')`)
  await call(studentPath+'/disable',409,leave)
  run(`UPDATE ci_plan SET status='paused' WHERE owner_id=${campus.profile.id}`)
  await call(studentPath+'/disable',200,leave)
  await request('/me',campus.sessionToken,401)
  await signIn(401)
  console.log('PASS W3 student deactivation and legacy out-of-scope work protection')
  console.log('PASS W3 disable scope, pending work after preview, replay, history, old session, resume, takeover and login')
  console.log('PASS W3 scoped grants, pending work, approvals, replay, revocation, audit and mobile session')
}
