// Called only by verify-mysql against its disposable database.
const assert=require('node:assert/strict')
const {randomUUID}=require('node:crypto')
const bcrypt=require('../admin-web/node_modules/bcryptjs')

module.exports=async function verifyWeb({url,run,request,m,i,wxLogin,student,login:mobileLogin,subscribe,sent}){
  const password=randomUUID()
  const hash=bcrypt.hashSync(password,10)
  run(`INSERT INTO sys_user(user_id,user_name,nick_name,password) VALUES(101,'reviewer','Reviewer','${hash}');
       INSERT INTO sys_role(role_id,role_name,role_key,role_sort,status) VALUES(101,'Read','read',1,'0');
       INSERT INTO sys_menu(menu_id,menu_name,perms,menu_type) VALUES(2001,'Tasks','campus:task:read','F');
       INSERT INTO sys_user_role VALUES(101,101);
       INSERT INTO sys_role_menu VALUES(101,2001);`)
  const contract=process.argv.includes('--contract')?await require('./web-contract.cjs')():null
  let cookie='',token=''
  async function call(route,status=200,body,ifNoneMatch){
    const headers={cookie}
    if(ifNoneMatch)headers['If-None-Match']=ifNoneMatch
    if(body && token)headers['X-CSRF-TOKEN']=token
    if(body && !(body instanceof URLSearchParams)){
      headers['Content-Type']='application/json'
      body=JSON.stringify(body)
    }
    const r=await fetch(url+'/api/admin/v1'+route,{headers,body,method:body?'POST':'GET',redirect:'manual'})
    require('./verify-trace.cjs').check(r,'web')
    if(r.status===503)assert.deepEqual(await r.json(),{code:'SERVICE_UNAVAILABLE',message:'服务暂不可用，请稍后重试'})
    const next=r.headers.get('set-cookie')
    if(next){
      assert.match(next,/HttpOnly/i)
      assert.match(next,/SameSite=Strict/i)
      cookie=next.split(';')[0]
    }
    assert.ok([].concat(status).includes(r.status),route.split('?')[0]+' returned '+r.status+', expected '+status)
    status=r.status
    const type=r.headers.get('content-type')?.split(';')[0]
    const workbook=type==='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    if(workbook)assert.match(r.headers.get('content-disposition'),/^attachment; filename="campusguard-[0-9-]+\.xlsx"$/)
    const binary=workbook||type?.startsWith('image/')
    if(binary)assert.match(r.headers.get('cache-control'),/no-store/)
    const data=status===200?(binary?{type,bytes:Buffer.from(await r.arrayBuffer())}:await r.json()):undefined
    if(status===200&&binary&&route.startsWith('/orders/'))data.etag=r.headers.get('etag')
    if(status===304){
      assert.ok(ifNoneMatch)
      assert.equal(r.headers.get('etag'),ifNoneMatch)
      assert.match(r.headers.get('cache-control'),/no-store/)
      assert.equal((await r.arrayBuffer()).byteLength,0)
    }
    if(r.ok||status===304)contract?.check(route,status,data,body?'post':'get')
    return data
  }
  async function csrf(){token=(await call('/csrf')).token}
  const login=(status=204,pw=password)=>call('/sessions',status,new URLSearchParams({username:'reviewer',password:pw}))
  const tasks='/tasks?from=2026-12-21&to=2026-12-22'
  await call('/me',401)
  await login(403)
  await csrf()
  await login(401)
  run("UPDATE ci_account SET sys_user_id=101 WHERE id=5")
  await login(401,'incorrect')
  const old=cookie
  await login()
  assert.notEqual(cookie,old)
  assert.deepEqual((await call('/me')).grants.map(g=>g.areaId),['2'])
  assert.equal((await call('/areas')).items.some(x=>x.id==='3'),false)
  const mobile=await request(tasks+'&scope=managed',m)
  assert.deepEqual(await call(tasks+'&scope=mine'),mobile)
  assert.equal((await call(tasks+'&size=1&page=2')).items.length,1)
  await call(tasks+'&areaId=3',403)
  await call('/tasks/600',403)
  await call('/tasks?from=2026-01-01&to=2026-02-01',422)
  const detailed=await call(tasks+'&withAssignees=true')
  assert.deepEqual(detailed.items.find(t=>t.id==='300').assigneeNames,['林澈','贺明'])
  assert.deepEqual(detailed.items.map(({assigneeNames,...rest})=>rest),mobile.items)
  assert.equal((await request(tasks+'&scope=managed&withAssignees=true',m)).items.some(t=>t.assigneeNames),false)
  const detail=await call('/tasks/300')
  assert.equal(detail.points.length,3)
  assert.equal(detail.points[2].assigneeId,'2')
  await call('/sessions/logout',403,new URLSearchParams())
  await csrf()
  await require('./verify-planning.cjs')({run,call,request,m,i})
  await require('./verify-people.cjs')({run,call,request,wxLogin})
  async function asOperator(username){
    await call('/sessions/logout',204,new URLSearchParams())
    await csrf()
    await call('/sessions',204,new URLSearchParams({username,password}))
    await csrf()
  }
  await require('./verify-transfers.cjs')({run,call,asOperator,request,wxLogin})
  await require('./verify-catalog.cjs')({call,run,request,m})
  await require('./verify-standards.cjs')({call,run,request,i})
  const {submit,upload}=await require('./verify-intake.cjs')({url,run,request,call,student})
  await require('./verify-dispatch.cjs')({run,request,call,submit,login:mobileLogin})
  await require('./verify-review.cjs')({run,request,call,submit,upload,login:mobileLogin,m,student})
  await require('./verify-resolution.cjs')({call,run,submit,request,student})
  await require('./verify-statistics.cjs')({call,run,request,m})
  await require('./verify-audit.cjs')({call,run})
  await require('./verify-week.cjs')({run,call,url,password})
  if(process.argv.includes('--joint'))await require('./verify-joint.cjs')({url,call,run,inspector:i,worker:await mobileLogin('W1'),subscribe,sent})
  await call('/sessions/logout',204,new URLSearchParams())
  await call('/me',401)
  for(const [table,col,off,on] of [['sys_role','status',1,0],['sys_user','status',1,0],['ci_account','binding','disabled','approved']]){
    await csrf()
    await login()
    const where=table==='ci_account'?' WHERE id=5':''
    run(`UPDATE ${table} SET ${col}='${off}'${where}`)
    // The console reads areas and content in parallel. Every request sharing
    // this revoked session must see a login challenge, regardless of order.
    try{
      const results=await Promise.allSettled(Array.from({length:8},(_,i)=>call(i%2?tasks:'/areas',401)))
      const failed=results.find(result=>result.status==='rejected')
      if(failed)throw failed.reason
    }finally{run(`UPDATE ${table} SET ${col}='${on}'${where}`)}
    await call('/me',401)
  }
  console.log('PASS concurrent Web revocation: 3 sessions, 8 reads each, no session reuse after access restoration')
  await csrf()
  if(process.argv.includes('--web-browser'))await require('./check-web.cjs')(url,password,run,async width=>{
    const applicant=(await wxLogin('browser-w3-'+width)).sessionToken
    const personNo=width===390?'MATCH-390':'UNMATCHED-'+width
    return request('/bindings',applicant,200,{personNo,organizationId:'2',requestId:randomUUID()})
  })
  console.log('PASS Web permission changes, checking five failed attempts')
  for(let i=0;i<5;i++)await login(401,'wrong')
  await login(429)
  assert.equal((await request('/me',m)).id,'5')
  contract?.finish()
  console.log('PASS Web session, CSRF, lockout, scope, shared tasks, per-point assignee, logout and revocation')
  run("UPDATE ci_account SET sys_user_id=NULL WHERE id=5")
  // Keep the random password inside this fixture. The restored server needs a new session.
  return async function checkWebRestore(stats,photos){
    await call('/me',401)
    await csrf()
    await login()
    const order=await call('/orders/620')
    assert.deepEqual(order.rounds.map(r=>r.decision),['approve','return'])
    for(const [id,bytes] of photos)assert.deepEqual((await call('/orders/620/files/'+id)).bytes,bytes)
    const audit=await call('/audit?kind=order&number=A201')
    assert.deepEqual(audit.items.map(e=>e.action),['approve','submit','return','submit','assign'])
    assert.deepEqual(await call(stats.route),stats.snapshot)
    await csrf()
    await call('/sessions/logout',204,new URLSearchParams())
  }
}
