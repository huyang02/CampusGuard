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

  run(`INSERT INTO ci_account(person_no,display_name) VALUES('W3-00001','授权测试档案');
       SET @who=LAST_INSERT_ID();
       INSERT INTO ci_account_role(user_id,role_code) VALUES(@who,'student');
       INSERT INTO ci_account_area(account_role_id,area_id) VALUES(LAST_INSERT_ID(),2);`)
  const record=(await call('/people?search='+encodeURIComponent('授权测试档案'))).items[0]
  const path='/people/'+record.id
  assert.equal(record.number,'****0001')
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
  const audit=run("SELECT COUNT(*) FROM ci_request_log WHERE operation='grantPerson/"+record.id+"' AND JSON_LENGTH(response_snapshot->'$.after')=2")
  assert.equal(audit,'1')
  await call(path+'/grants',200,change(await call(path),[student]))
  assert.equal((await request('/me',active)).grants.length,1)
  console.log('PASS W3 scoped grants, pending work, approvals, replay, revocation, audit and mobile session')
}
