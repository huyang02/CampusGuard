const assert=require('node:assert/strict')
const {randomUUID}=require('node:crypto')

module.exports=async function verifyTransfers({run,call,asOperator,request,wxLogin}){
  const login=await wxLogin('transfer-user')
  const id=login.profile.id,base='/people/'+id
  const start=(version=0)=>({version,targetId:'3',receiverId:'7',reason:'楼栋调动',requestId:randomUUID()})
  const decide=action=>({action,reason:'核对移交',requestId:randomUUID()})
  const post=(body,status=200)=>call(base+'/transfers',status,body)
  const action=(ticket,body,status=200)=>call('/transfers/'+ticket.id+'/decision',status,body)
  const list=async()=>(await call('/transfers')).items
  await call('/transfers',403)
  await post(start(),403)
  run(`INSERT INTO sys_user(user_id,user_name,nick_name,password) SELECT 102,'receiver','Receiver',password FROM sys_user WHERE user_id=101;
    INSERT INTO sys_role(role_id,role_name,role_key,role_sort,status) VALUES(102,'Receiver','receive',1,'0');
    INSERT INTO sys_user_role VALUES(102,102);
    INSERT INTO sys_menu(menu_id,menu_name,perms,menu_type) VALUES(2035,'Transfer','campus:people:transfer','F');
    INSERT INTO sys_role_menu VALUES(101,2035),(102,2030),(102,2035);
    UPDATE ci_account SET sys_user_id=102 WHERE id=7;
    UPDATE ci_account SET binding='approved',display_name='移交样本' WHERE id=${id};
    INSERT INTO ci_account_role(user_id,role_code) VALUES(${id},'inspector'),(${id},'worker');
    INSERT INTO ci_account_area(account_role_id,area_id) SELECT id,2 FROM ci_account_role WHERE user_id=${id}`)
  const person=await call(base),v=person.version
  assert.equal(person.grants.length,2)
  for(const patch of [{receiverId:'5'},{receiverId:'6'},{targetId:'2'},{targetId:'11'},{targetId:'9999999999999999999'},{reason:' '}]){
    await post({...start(v),...patch},422)
  }
  for(const k of [5,6,999999])await call('/people/'+k+'/transfers',403,start())
  for(const [k,key,number] of [[1,'tasks','500'],[4,'orders','621']]){
    const body=start((await call('/people/'+k)).version)
    assert.ok((await call('/people/'+k+'/transfer-preview',200,body)).impact[key].includes(number))
    await call('/people/'+k+'/transfers',409,body)
  }
  const first=start(v)
  assert.equal((await call(base+'/transfer-preview',200,first)).impact.removed.length,2)
  assert.equal((await list()).length,0)
  const [a,b]=await Promise.all([post(first),post(first)])
  assert.deepEqual(a,b)
  await post(start(v),409)
  await post({...first,reason:'改内容'},409)
  await action(a,decide('accept'),403)
  assert.equal((await action(a,decide('withdraw'))).status,'withdrawn')
  const reject=await post(start(v))
  await asOperator('receiver')
  await call(base,403)
  assert.deepEqual((await list())[0].roles,['inspector','worker'])
  await action(a,decide('accept'),409)
  await action(reject,decide('withdraw'),403)
  assert.equal((await action(reject,decide('reject'))).status,'rejected')
  await asOperator('reviewer')
  const expired=await post(start(v))
  run("UPDATE ci_person_transfer SET created_at=DATE_SUB(UTC_TIMESTAMP(),INTERVAL 8 DAY) WHERE id="+expired.id)
  assert.equal((await list())[0].state,'expired')
  const stale=await post(start(v))
  run("UPDATE ci_account SET version=version+1 WHERE id="+id)
  assert.equal((await list())[0].state,'stale')
  const ticket=await post(start(v+1))
  await asOperator('receiver')
  const accept=decide('accept')
  await action(stale,accept,409)
  await action(expired,accept,409)
  run('DELETE FROM sys_role_menu WHERE role_id=101 AND menu_id=2035')
  await action(ticket,accept,409)
  run("INSERT INTO sys_role_menu VALUES(101,2035); DELETE FROM sys_role_menu WHERE role_id=102 AND menu_id=2035")
  await action(ticket,accept,403)
  run(`INSERT INTO sys_role_menu VALUES(102,2035);
       INSERT INTO ci_plan(area_id,owner_id,shift_key,schedule_kind,start_date,end_date,start_local,end_local,status)
       VALUES(2,${id},'MOVE','once','2099-01-01','2099-01-01','07:00','08:00','active')`)
  await action(ticket,accept,409)
  assert.equal((await list())[0].state,'pending')
  run("UPDATE ci_plan SET status='paused' WHERE owner_id="+id)
  const saved=await Promise.all([action(ticket,accept),action(ticket,accept)])
  assert.deepEqual(saved[0],saved[1])
  assert.equal(saved[0].status,'accepted')
  await action(ticket,decide('reject'),409)
  assert.deepEqual((await call(base)).grants,person.grants.map(g=>({...g,areaId:'3'})))
  assert.deepEqual((await request('/me',login.sessionToken)).grants.map(g=>g.areaId),['3','3'])
  await asOperator('reviewer')
  await call(base,403)
  assert.equal((await list())[0].state,'accepted')
  assert.equal(run("SELECT COUNT(*) FROM ci_request_log WHERE operation='acceptTransfer/"+id+"'"),'1')
  console.log('PASS Web two-party transfer, scope, withdrawal, rejection, expiry, stale grants, new work, replay and mobile access')
}
