// Only creates a private, short-lived MySQL instance. Never targets the normal service.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path')
const {execFileSync,spawn}=require('node:child_process')
const {randomUUID}=require('node:crypto')
const assert=require('node:assert/strict')
const root=path.resolve(__dirname,'..')
const work=fs.mkdtempSync(path.join(os.tmpdir(),'ci-mysql-'))
const read=file=>fs.readFileSync(path.join(root,file),'utf8')
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const opts={cwd:work,windowsHide:true,encoding:'utf8',stdio:['pipe','pipe','pipe']}
const password=randomUUID()
const port=34179
const recovery=process.argv.includes('--recovery')
const client=['--no-defaults','--protocol=tcp','-h127.0.0.1','-P'+port,'-uroot','--default-character-set=utf8mb4','-NB']
function query(sql,db){
  return execFileSync('mysql',db?[...client,db]:client,{...opts,input:sql,env:{...process.env,MYSQL_PWD:password}}).trim()
}
const children=[]
function start(cmd,args,env={}){
  const log=fs.openSync(path.join(work,cmd.split(/[\\/]/).pop()+'.log'),'w')
  const child=spawn(cmd,args,{...opts,env:{...process.env,...env},stdio:['ignore',log,log]})
  fs.closeSync(log)
  children.push(child)
  return child
}
async function main(){
  for(const option of ['--point-benchmark','--inbox-benchmark']){
    if(process.argv.includes(option)&&
        (!process.argv.includes('--campus')||process.argv.slice(2).some(arg=>!['--campus',option].includes(arg))))
      throw Error('Use '+option+' with --campus alone')
  }
  if(process.argv.includes('--slow-upload')&&!process.argv.includes('--joint'))throw Error('Use --joint with --slow-upload')
  if((recovery || process.argv.includes('--joint')) && !['--campus','--web'].every(flag=>process.argv.includes(flag)))
    throw Error('Use --campus --web with --recovery or --joint')
  console.log('Temporary instance:',work)
  execFileSync('mysqld',['--no-defaults','--initialize-insecure','--datadir='+work+'/data','--console'],opts)
  const init=path.join(work,'init.sql')
  fs.writeFileSync(init,"ALTER USER 'root'@'localhost' IDENTIFIED BY '"+password+"';\n")
  const daemon=start('mysqld',['--no-defaults','--datadir='+work+'/data','--port='+port,'--bind-address=127.0.0.1','--mysqlx=OFF','--skip-log-bin','--init-file='+init,'--console'])
  for(let n=0;n<80;n++){
    if(daemon.exitCode!==null)throw Error('MySQL startup failed')
    await delay(400)
    try{if(query('SELECT 1')==='1')break}catch{}
  }
  const dataDir=query('SELECT @@datadir')
  assert.equal(path.resolve(dataDir),path.join(work,'data'))
  fs.unlinkSync(init)
  console.log('MySQL',query('SELECT VERSION()'))
  const db='campuscheck'
  query('CREATE DATABASE campuscheck CHARACTER SET utf8mb4')
  const run=sql=>query("SET time_zone = '+00:00';\n"+sql,db)
  run(read('sql/01_schema.sql'))
  assert.equal(run("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE()"),'30')
  console.log('PASS 30 tables')
  if(process.argv.includes('--boot')) await boot({root,work,password,port,start,run,read,delay,query})
  run(read('sql/02_demo.sql'))
  const scopes = run("SELECT GROUP_CONCAT(CONCAT(r.role_code, ':', a.area_id) ORDER BY a.area_id) FROM ci_account_role r JOIN ci_account_area a ON a.account_role_id=r.id WHERE r.user_id=5")
  assert.equal(scopes,'admin:2,inspector:3')
  console.log('PASS paired role and area grants')
  verify(run,read)
  if(process.argv.includes('--campus')) await checkCampus({work,password,port,start,run,delay})
}
async function finish(){
  for(const c of children.reverse()){
    if(c.exitCode!==null) continue
    if(c.spawnfile==='mysqld'){
      try{query('SHUTDOWN')}catch{}
    }else c.kill()
    for(let n=0;n<50&&c.exitCode===null&&c.signalCode===null;n++)await delay(200)
    if(c.exitCode===null&&!c.signalCode)c.kill()
  }
  if(fs.existsSync(path.join(work,'init.sql')))fs.unlinkSync(path.join(work,'init.sql'))
  if(!process.exitCode && path.dirname(work)===path.resolve(os.tmpdir()) && /^ci-mysql-[A-Za-z0-9]+$/.test(path.basename(work))){
    fs.rmSync(work,{recursive:true,maxRetries:4,retryDelay:400})
  }
}
main().catch(e=>{console.error(String(e.message).replaceAll(password,'[local]').slice(0,1200));process.exitCode=1}).finally(finish)

function verify(run,read){
  const result=run(read('sql/03_metrics.sql')).split('\t')
  console.log('Counts and rates',result.join(' / '))
  assert.deepEqual(result.map(Number),[2,2,1,1,0,2,1,1,100,50,50])
  const checks=[
    ['次日无实查',"SELECT COUNT(*) FROM ci_inspection i JOIN ci_task_point tp ON tp.id=i.task_point_id WHERE tp.task_id=500",0],
    ['一单多报',"SELECT COUNT(*) FROM ci_report WHERE order_id=620",2],
    ['两轮复查',"SELECT COUNT(*) FROM ci_review r JOIN ci_repair_round t ON r.round_id=t.id WHERE t.order_id=620",2],
    ['同事件两人收件',"SELECT COUNT(*) FROM ci_notice WHERE event_key='review:922'",2],
    ['无未注释字段',"SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND column_comment=''",0],
    ['事务回滚',"START TRANSACTION; UPDATE ci_task SET status='in_progress' WHERE id=500; ROLLBACK; SELECT COUNT(*) FROM ci_task WHERE id=500 AND status='pending'",1]
  ]
  for(const [name,sql,n] of checks){assert.equal(run(sql),String(n),name);console.log('PASS',name)}
  const invalid=[
    ['跨任务挂接事件',1452,"INSERT INTO ci_task_event(task_id,task_point_id,action) VALUES(200,3003,'block')"],
    ['跨点位关联工单',1452,"UPDATE ci_report SET order_id=621 WHERE id=810"],
    ['重复班次',1062,"INSERT INTO ci_task(plan_id,area_id,service_date,shift_key,start_at,due_at) SELECT plan_id,area_id,service_date,shift_key,start_at,due_at FROM ci_task WHERE id=300"],
    ['重复实查',1062,"INSERT INTO ci_inspection(task_point_id,inspector_id,submitted_at) VALUES(3003,2,NOW())"],
    ['重复检查项',1062,"INSERT INTO ci_item_result(inspection_id,item_key,verdict) VALUES(706,'passage','normal')"],
    ['重复漏巡事件',1062,"INSERT INTO ci_task_event(task_id,task_point_id,action) VALUES(300,3003,'missed')"],
    ['同轮重复复查',1062,"INSERT INTO ci_review(round_id,reviewer_id,decision,reviewed_at) VALUES(922,5,'approve',NOW())"],
    ['空白退回意见',3819,"INSERT INTO ci_review(round_id,reviewer_id,decision,reason,reviewed_at) VALUES(923,5,'return','  ',NOW())"],
    ['重复通知',1062,"INSERT INTO ci_notice(recipient_id,event_key,title,target_type,target_id) VALUES(2,'review:922','t','report',810)"],
    ['重复请求',1062,"INSERT INTO ci_request_log(user_id,operation,request_id,payload_summary) VALUES (1,'submit:3003','once','test'),(1,'submit:3003','once','test')"],
    ['无所属任务',1452,"INSERT INTO ci_task_event(task_id,action) VALUES(9999,'cancel')"],
    ['异常缺说明',3819,"INSERT INTO ci_item_result(inspection_id,item_key,verdict) VALUES(706,'other','abnormal')"]
  ]
  for(const [name,code,sql] of invalid){
    assert.throws(()=>run(sql),e=>e.stderr.includes('ERROR '+code),name)
    console.log('PASS',name)
  }
  console.log('PASS all database checks')
}

async function boot({root,work,password,port,start,run,read,delay,query}){
  const rev=execFileSync('git',['-C',path.join(root,'.vendor/ruoyi3'),'rev-parse','HEAD'],opts).trim()
  assert.equal(rev,'72973e0687b1aa371c942cc7d7727c2f4d5635ce','Unexpected upstream version')
  query('CREATE DATABASE rycheck CHARACTER SET utf8mb4')
  const base='.vendor/ruoyi3/'
  for(const file of ['ry_20261117.sql','quartz.sql'])query(read(base+'sql/'+file),'rycheck')
  query(read('sql/01_schema.sql'),'rycheck')
  assert.equal(query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='rycheck'","rycheck"),'58')
  console.log('PASS 58 tables in rycheck')
  const redis=start(path.join(root,'.vendor/redis-server-5.0.14.1-windows-amd64.exe'),['--bind','127.0.0.1','--port','36379','--save',''])
  await delay(1000)
  assert.equal(redis.exitCode,null,'Redis did not start')
  fs.writeFileSync(path.join(work,'logback.xml'),read(base+'ruoyi-admin/src/main/resources/logback.xml').replaceAll('/home/ruoyi/logs','./logs'))
  const java=start('java',['-Dfile.encoding=UTF-8','-jar',path.join(root,base+'ruoyi-admin/target/ruoyi-admin.jar'),'--server.port=38197','--server.address=127.0.0.1','--logging.config=file:./logback.xml','--ruoyi.profile=./uploads','--spring.data.redis.host=127.0.0.1','--spring.data.redis.port=36379','--spring.datasource.druid.master.url=jdbc:mysql://127.0.0.1:'+port+'/rycheck?serverTimezone=UTC&sslMode=PREFERRED','--spring.datasource.druid.master.username=root'],{SPRING_DATASOURCE_DRUID_MASTER_PASSWORD:password})
  for(let i=0;i<100;i++){
    await delay(900)
    if(java.exitCode!==null)break
    try{
      const res=await fetch('http://127.0.0.1:38197/',{signal:AbortSignal.timeout(3500)})
      const msg=await res.text()
      if(res.ok&&msg.includes('3.9.3')){
        console.log('PASS boot',res.status,msg.slice(0,120));return
      }
    }catch{}
  }
  throw Error('RuoYi failed: '+fs.readFileSync(path.join(work,'java.log'),'utf8').split('\n').filter(l=>/ERROR|Caused by:/.test(l)).slice(-4).join('\n'))
}

const sends=[]
const opened=new WeakSet()
let simulate=''
async function waitUntil(check){
  for(let k=0;k<70;k++){
    if(await check())return
    await delay(120)
  }
  throw Error('WeChat fixture timeout: '+sends.length)
}
async function subscribe(request,token,scene){
  const route='/subscriptions'
  const options=await request(route,token)
  const item=options.items.find(row=>row.scene===scene)
  assert.ok(item&&!item.active)
  const choice={scene,version:item.version,templateId:item.templateId,active:true}
  const results=await Promise.all([1,2].map(()=>request(route,token,[200,409],choice)))
  assert.equal(results.filter(r=>r.items?.some(row=>row.scene===scene&&row.active)).length,1)
  assert.equal(results.filter(r=>r.code==='VERSION_CONFLICT').length,1)
}
async function sent(request,token,scene,person,id){
  const match=()=>sends.find(m=>!opened.has(m)&&m.template_id==='fixture-'+scene&&m.touser==='fixture-'+person)
  await waitUntil(match)
  const msg=match()
  opened.add(msg)
  assert.equal(msg.miniprogram_state,'developer')
  assert.match(msg.page,/^pages\/home\/index\?mode=live&reminder=\d+$/)
  assert.deepEqual(Object.keys(msg.data).sort(),['phrase2','thing1','time3'])
  const path='/subscriptions/'+msg.page.split('=').at(-1)
  const target=await request(path,token)
  assert.equal(target.scene,scene)
  if(id)assert.equal(target.targetId,id)
  assert.equal((await request('/subscriptions',token)).items.find(i=>i.scene===scene).active,false)
  return path
}
async function timeoutTest(request,run,admin,student,upload){
  const create=async()=>request('/reports',student,200,{requestId:randomUUID(),pointId:'102',category:'other',
    note:'仅测试提醒',fileIds:[await upload(student)]})
  await subscribe(request,admin,'report')
  const item=(await request('/subscriptions',admin)).items.find(i=>i.scene==='report')
  const {version,scene,templateId}=item
  await request('/subscriptions',admin,200,{scene,version,templateId,active:false})
  const count=sends.length
  await create()
  assert.equal(sends.length,count)
  await subscribe(request,admin,'report')
  simulate='timeout'
  await create()
  await waitUntil(()=>run("SELECT COUNT(*) FROM ci_push_job WHERE state='unknown'")==='1')
  simulate=''
  await delay(400)
  assert.equal(sends.length,count+1)
  // Exercise a delayed worker after withdrawal, expiry and a change of binding.
  await subscribe(request,admin,'report')
  const pending=run("SELECT MAX(id) FROM ci_report WHERE source='student' AND status='pending' AND point_id=102")
  assert.ok(Number(pending)>0)
  const job=(name,target=pending,seconds=0)=>"INSERT INTO ci_push_job(user_id,scene,event_key,target_id,target_version,grant_version,binding_hash,created_at) "+
    "SELECT user_id,scene,'test-"+name+"',"+target+",0,version,binding_hash,UTC_TIMESTAMP(3)-INTERVAL "+seconds+" SECOND "+
    "FROM ci_subscription WHERE user_id=5 AND scene='report'"
  const stale=run("SELECT MAX(id) FROM ci_report WHERE status='withdrawn'")
  assert.ok(Number(stale)>0)
  run(job('withdrawn',stale)+';'+job('expired',pending,601))
  await waitUntil(()=>run("SELECT COUNT(*) FROM ci_push_job WHERE event_key LIKE 'test-%' AND state='skipped'")==='2')
  assert.ok((await request('/subscriptions',admin)).items.find(i=>i.scene==='report').active)
  run("UPDATE ci_subscription SET valid_until=UTC_TIMESTAMP(3)-INTERVAL 1 SECOND WHERE user_id=5 AND scene='report';"+job('consent'))
  await waitUntil(()=>run("SELECT state FROM ci_push_job WHERE event_key='test-consent'")==='skipped')
  await subscribe(request,admin,'report')
  run("START TRANSACTION;"+job('binding')+"; UPDATE ci_push_job SET binding_hash=REPEAT('0',64) WHERE event_key='test-binding'; COMMIT")
  await waitUntil(()=>run("SELECT state FROM ci_push_job WHERE event_key='test-binding'")==='skipped')
  assert.equal(sends.length,count+1)
  console.log('PASS unsubscribe, expired grant, stale job, withdrawal, binding change, 43101 and timeout without duplicate send')
}
async function checkCampus({work,password,port,start,run,delay}) {
  const http=require('node:http')
  run("UPDATE ci_account SET binding_key=CONCAT('fixture-',person_no)")
  const apiPassword=randomUUID()
  run("CREATE USER 'campus_guard'@'127.0.0.1' IDENTIFIED BY '"+apiPassword+"'; GRANT SELECT ON campuscheck.* TO 'campus_guard'@'127.0.0.1';")
  run(read('sql/04_binding_grants.sql').replaceAll('campus_guard.ci_', 'campuscheck.ci_'))
  run(read('sql/05_point_grants.sql').replaceAll('campus_guard.ci_', 'campuscheck.ci_'))
  run(read('sql/06_planning_grants.sql').replaceAll('campus_guard.ci_', 'campuscheck.ci_'))
  run(read('sql/07_verification_grants.sql').replaceAll('campus_guard.ci_', 'campuscheck.ci_'))
  run(read('sql/08_attachment_grants.sql').replaceAll('campus_guard.ci_', 'campuscheck.ci_'))
  run(read('sql/09_inspection_grants.sql').replaceAll('campus_guard.ci_', 'campuscheck.ci_'))
  run(read('sql/10_point_changes_grants.sql').replaceAll('campus_guard.ci_', 'campuscheck.ci_'))
  run(read('sql/11_report_grants.sql').replaceAll('campus_guard.ci_', 'campuscheck.ci_'))
  run(read('sql/12_order_grants.sql').replaceAll('campus_guard.ci_', 'campuscheck.ci_'))
  run(read('sql/13_round_grants.sql').replaceAll('campus_guard.ci_', 'campuscheck.ci_'))
  run(read('sql/14_merge_grants.sql').replaceAll('campus_guard.ci_', 'campuscheck.ci_'))
  run(read('sql/15_notice_grants.sql').replaceAll('campus_guard.ci_', 'campuscheck.ci_'))
  // Exercise the upgrade path as well as an idempotent reinstall.
  run("ALTER TABLE ci_campus_password DROP COLUMN login_role")
  run(read('sql/18_login_role.sql'))
  run(read('sql/18_login_role.sql'))
  run(read('sql/16_campus_login.sql').replaceAll('campus_guard.ci_', 'campuscheck.ci_'))
  run(read('sql/17_field_routes.sql').replaceAll('campus_guard.ci_', 'campuscheck.ci_'))
  for(let n=0;n<2;n++)run(read('sql/19_login_event.sql').replaceAll('campus_guard.ci_', 'campuscheck.ci_'))
  for(let n=0;n<2;n++)run(read('sql/20_subscriptions.sql').replaceAll('campus_guard.ci_', 'campuscheck.ci_'))
  const templates=Object.fromEntries(['report','review','assign','returned','security'].map(scene=>[scene,
    {id:'fixture-'+scene,fields:{thing1:'title',phrase2:'status',time3:'time'}}]))
  fs.writeFileSync(path.join(work,'subscriptions.json'),JSON.stringify({enabled:true,state:'developer',templates}))
  const stub=http.createServer(async(req,res)=>{
    if(req.url==='/cgi-bin/stable_token')return res.end(JSON.stringify({access_token:'test',expires_in:7200}))
    if(req.url==='/cgi-bin/message/subscribe/send?access_token=test'){
      let text=''
      for await(const part of req)text+=part
      const msg=JSON.parse(text)
      sends.push(msg)
      if(simulate==='timeout')return
      return res.end(JSON.stringify({errcode:simulate==='denied'?43101:0}))
    }
    const code=new URL(req.url,'http://localhost').searchParams.get('js_code')
    if(code==='trace-private-wechat')return res.end('trace-private-response')
    if(code==='trace-private-empty')return res.end('{}')
    if(code==='trace-private-number')return res.end('{"openid":123}')
    if(code==='trace-private-type')return res.end('{"errcode":"0","openid":"trace-private-value"}')
    if(code.startsWith('trace-private-code-'))return res.end(JSON.stringify({
      errcode:Number(code.slice('trace-private-code-'.length)),errmsg:'trace-private-details'
    }))
    res.end(JSON.stringify({openid:'fixture-'+code}))
  })
  await new Promise(resolve=>stub.listen(0,'127.0.0.1',resolve))
  try {
    const redis=start(path.join(root,'.vendor/redis-server-5.0.14.1-windows-amd64.exe'),['--bind','127.0.0.1','--port','36379','--save',''])
    await delay(1000)
    assert.equal(redis.exitCode,null)
    const url='http://127.0.0.1:38197'
    const qrKey=randomUUID()
    async function bootApi(db,photos,redisIndex){
      const app=start('java',['-Dfile.encoding=UTF-8','-jar',path.join(root,'server/campus-api/target/campus-api.jar'),
        '--server.port=38197','--campus.subscription-file=./subscriptions.json','--campus.push.delay-ms=130','--campus.support-file=./support.json','--spring.data.redis.port=36379','--spring.datasource.username=campus_guard',
        '--spring.datasource.url=jdbc:mysql://127.0.0.1:'+port+'/'+db+'?connectionTimeZone=UTC&forceConnectionTimeZoneToSession=true',
        '--spring.data.redis.database='+redisIndex,'--campus.public-origin='+url,'--campus.preview-seconds=4','--campus.photos=./'+photos,'--campus.photos-cleanup-ms=500','--campus.missed.delay-ms=700','--campus.missed.initial-ms=500','--campus.dispatch.delay-ms=700','--campus.dispatch.initial-ms=500','--campus.integration-port='+stub.address().port,'--campus.wechat.appid=','--campus.wechat.secret='],
        {CAMPUS_QR_KEY:qrKey,CAMPUS_DB_PASSWORD:apiPassword,SPRING_DATASOURCE_PASSWORD:apiPassword})
      for(let i=0;i<180 && app.exitCode===null;i++){
        await delay(1000)
        try{if(await (await fetch(url)).text()==='CampusGuard')return app}catch{}
      }
      throw Error('CampusGuard startup failed: '+db)
    }
    const app=await bootApi('campuscheck','photos',0)
    const trace=require('./verify-trace.cjs')
    await trace.probe(url)
    let checkWebRestore
    const validate=process.argv.includes('--contract')?await contractCheck():null
    let validated=0
    async function request(route,token,status=200,body){
      const response=await fetch(url+'/api/v1'+route,{method:body?'POST':'GET',
        headers:{Authorization:'Bearer '+(token||''),'Content-Type':'application/json'},body:JSON.stringify(body)})
      trace.check(response,'mobile')
      const data=await response.json()
      assert.ok([].concat(status).includes(response.status),route+' '+response.status+' '+(data.code||''))
      if(validate)validated=validate(route,body?'post':'get',response.status,data)
      return data
    }
    const wxLogin=(code,status=200)=>request('/sessions/wechat',null,status,{code,requestId:randomUUID(),platform:'devtools'})
    const login=async code=>{
      if(!fixtures.has(code))fixtures.set(code,await wxLogin(code))
      return fixtures.get(code).sessionToken
    }
    if(process.argv.includes('--inbox-benchmark')){
      await require('./benchmark-inbox.cjs')({run,request,login,read})
      return
    }
    if(process.argv.includes('--point-benchmark')){
      await require('./benchmark-points.cjs')({run,request,login})
      return
    }
    const confirm=(challenge,status=200)=>request('/sessions/confirm',null,status,{challenge})
    await request('/me',null,401)
    const resume=(ticket,status=200)=>request('/sessions/resume',null,status,{ticket})
    {
      const auth=await wxLogin('M3')
      const race=await Promise.all([resume(auth.resumeTicket,[200,401]),resume(auth.resumeTicket,[200,401])])
      assert.equal(race.filter(r=>r.sessionToken).length,1)
      const restored=race.find(r=>r.sessionToken)
      assert.equal(restored.sessionToken,auth.sessionToken)
      assert.equal(restored.expiresAt,auth.expiresAt)
      assert.notEqual(restored.resumeTicket,auth.resumeTicket)
      assert.equal((await request('/me/security',restored.sessionToken)).items.length,1)
      const again=await resume(restored.resumeTicket)
      await request('/sessions/logout',again.sessionToken,200,{})
      await resume(again.resumeTicket,401)
      console.log('PASS single-use resume, concurrent replay, fixed expiry, history and logout')
    }
    const applicant=await login('unknown')
    assert.equal((await request('/me',applicant)).binding,'unbound')
    await request('/tasks',applicant,403)
    await request('/notices',applicant,403)
    assert.ok((await request('/bindings/organizations',applicant)).find(a=>a.id==='2'))
    let admin=await login('M1'), outside=await login('M3')
    {
      const guide=path.join(work,'support.json')
      const support=token=>request('/me?includeSupport=true',token)
      assert.deepEqual((await support(admin)).support,{})
      fs.writeFileSync(guide,JSON.stringify({qq:'12345678',hours:'工作日',privateField:'ignored',faq:[{question:'进度',answer:'查看回执'},{}]}))
      assert.equal((await support(applicant)).support,undefined)
      assert.equal((await request('/me',admin)).support,undefined)
      assert.deepEqual((await support(admin)).support,{qq:'12345678',hours:'工作日',faq:[{question:'进度',answer:'查看回执'}]})
      fs.writeFileSync(guide,'{"qq":"invalid","hours":"工作日"}')
      assert.deepEqual((await support(admin)).support,{})
      fs.writeFileSync(guide,'{')
      assert.deepEqual((await support(admin)).support,{})
      fs.writeFileSync(guide,read('server/support.example.json'))
      assert.equal((await support(admin)).support.faq.length,4)
      console.log('PASS support guide: opt-in, permission, file reload, allowlist, missing and invalid config')
    }
    {
      const map='/orders/map?scope=managed',mine='/orders/map?scope=mine'
      await request(map,null,401)
      await request('/orders/map?scope=any',admin,422)
      await request(map,await login('S1'),403)
      await request(mine,admin,403)
      assert.deepEqual((await request(map,outside)).items,[])
      assert.deepEqual((await request(mine,await login('W1'))).items,[])
      const emptyAnchor=await request(map,admin)
      assert.equal(emptyAnchor.items.length,1)
      assert.equal(emptyAnchor.items[0].pointId,'101')
      assert.equal(emptyAnchor.items[0].openCount,1)
      assert.equal(emptyAnchor.items[0].x,undefined)
      run("INSERT INTO ci_point_anchor(point_id,model_version,building_key,floor_key,x,y,z) VALUES(101,'mengxi-light-v1','test','F1',-80,0,155),(101,'older','test','F1',0,0,0)")
      const worker=await request(mine,await login('W2'))
      assert.deepEqual(worker,await request(map,admin))
      assert.equal(worker.items[0].x,-80)
      assert.equal(worker.items[0].z,155)
      assert.equal(worker.items[0].openCount,1)
      console.log('PASS map: scope, open orders only, missing and versioned anchors')
    }
    assert.deepEqual((await request('/me',admin)).overview,{admin:{closed:1,review:1}})
    assert.deepEqual((await request('/me',outside)).overview,{})
    assert.deepEqual((await request('/me',await login('W1'))).overview,{worker:{closed:1}})
    assert.deepEqual((await request('/me',await login('S1'))).overview,{student:{handling:1}})
    console.log('PASS live dashboard counts, void exclusion and area isolation')
    {
      const salt=require('node:crypto').randomBytes(16),initial=randomUUID(),newPassword=randomUUID()
      const digest=require('node:crypto').pbkdf2Sync(initial,salt,600000,32,'sha256')
      const hash='pbkdf2-sha256$600000$'+salt.toString('hex')+'$'+digest.toString('hex')
      run(`INSERT INTO ci_account(id,person_no,display_name,binding) VALUES (90,'900090','测试师生','approved');
          INSERT INTO ci_account_role(id,user_id,role_code) VALUES(90,90,'student');
          INSERT INTO ci_account_area(account_role_id,area_id) VALUES(90,1);
          INSERT INTO ci_campus_password(user_id,password_hash) VALUES(90,'${hash}');`)
      const studentLogin=(pass,status=200)=>request('/sessions/student',null,status,{personNo:'900090',password:pass})
      await studentLogin('wrong',401)
      const original=await studentLogin(initial),attempt=await studentLogin(initial,409)
      assert.equal(attempt.code,'SESSION_ACTIVE')
      assert.equal((await request('/sessions/status',original.sessionToken)).pending,true)
      await request('/sessions/revoke-others',original.sessionToken,200,{})
      await confirm(attempt.challenge,409)
      assert.equal((await request('/sessions/status',original.sessionToken)).pending,false)
      const abandoned=await studentLogin(initial,409)
      const cancel=challenge=>request('/sessions/cancel',null,200,{challenge})
      await cancel(abandoned.challenge)
      await confirm(abandoned.challenge,409)
      assert.equal((await request('/sessions/status',original.sessionToken)).pending,false)
      const ticket=await studentLogin(initial,409),newer=await studentLogin(initial,409)
      await cancel(ticket.challenge)
      await confirm(ticket.challenge,409)
      const race=await Promise.all([confirm(newer.challenge,[200,409]),confirm(newer.challenge,[200,409])])
      assert.equal(race.filter(r=>r.sessionToken).length,1)
      const first=race.find(r=>r.sessionToken),second=original
      assert.equal((await request('/me',original.sessionToken,401)).code,'SESSION_REPLACED')
      assert.equal((await request('/sessions/status',original.sessionToken,401)).code,'SESSION_REPLACED')
      await request('/me/password',original.sessionToken,401,{currentPassword:initial,newPassword})
      assert.equal((await resume(original.resumeTicket,401)).code,'SESSION_REPLACED')
      await request('/sessions/logout',original.sessionToken,200,{})
      assert.deepEqual((await request('/subscriptions',first.sessionToken)).items,[])
      await request('/subscriptions',first.sessionToken,403,{scene:'security',active:true,templateId:'fixture-security',version:0})
      const history=await request('/me/security',first.sessionToken)
      assert.deepEqual(history.items.map(r=>[r.current,r.state]),[[true,'active'],[false,'replaced']])
      assert.ok(history.items.every(r=>r.method==='student'&&Math.abs(Date.parse(r.startedAt)-Date.now())<120000))
      await confirm(newer.challenge,409)
      console.log('PASS concurrent confirmation, pending cancellation, old writes denied and history')
      const restored=await resume(first.resumeTicket)
      assert.equal(restored.passwordChangeRecommended,true)
      assert.equal(restored.profile.id,first.profile.id)
      assert.equal(first.passwordChangeRecommended,true)
      assert.equal(first.profile.maskedPersonNo,'****90')
      assert.equal(first.profile.personNo,undefined)
      assert.deepEqual(first.profile.grants.map(x=>x.role),['student'])
      await request('/tasks',first.sessionToken,403)
      const form={currentPassword:initial,newPassword}
      await request('/me/password',admin,403,form)
      await request('/me/password',first.sessionToken,422,{...form,newPassword:'short'})
      const changed=await request('/me/password',first.sessionToken,200,form)
      await resume(restored.resumeTicket,401)
      assert.equal((await resume(changed.resumeTicket)).passwordChangeRecommended,false)
      assert.equal(changed.passwordChangeRecommended,false)
      for(const old of [first,second])await request('/me',old.sessionToken,401)
      await studentLogin(initial,401)
      assert.equal((await studentLogin(newPassword,409)).code,'SESSION_ACTIVE')
      await request('/me',changed.sessionToken)
      run("INSERT INTO ci_account_role(user_id,role_code) VALUES(90,'admin')")
      await request('/me',changed.sessionToken,401)
      await studentLogin(newPassword,401)
      await request('/sessions/logout',changed.sessionToken,200,{})
      run("DELETE FROM ci_account_role WHERE user_id=90 AND role_code='admin'")
      // A role assignment alone must never elevate an old password or an existing session.
      run("UPDATE ci_account_area SET area_id=2 WHERE account_role_id=90; UPDATE ci_account_role SET role_code='inspector' WHERE id=90")
      await studentLogin(newPassword,401)
      for(const role of ['inspector','worker','admin']){
        run("UPDATE ci_account_role SET role_code='"+role+"' WHERE id=90; UPDATE ci_campus_password SET login_role='"+role+"' WHERE user_id=90")
        const auth=await studentLogin(newPassword)
        assert.equal(auth.profile.grants[0].role,role)
        assert.equal(auth.profile.campusAdmin,undefined)
        await request('/me',changed.sessionToken,401)
        await request('/tasks?scope=managed',auth.sessionToken,role==='admin'?200:403)
        await request('/orders?scope=mine',auth.sessionToken,role==='worker'?200:403)
        await request('/tasks',auth.sessionToken,role==='inspector'?200:403)
        run("UPDATE ci_account SET binding_key='test-linked' WHERE id=90")
        await request('/me',auth.sessionToken,401)
        await studentLogin(newPassword,401)
        await request('/sessions/logout',auth.sessionToken,200,{})
        run("UPDATE ci_account SET binding_key=NULL WHERE id=90")
      }
      run("UPDATE ci_account_area SET area_id=1 WHERE account_role_id=90")
      await studentLogin(newPassword,401)
      run("UPDATE ci_account_role SET role_code='student' WHERE id=90; UPDATE ci_campus_password SET login_role='student',version=version+1 WHERE user_id=90")
      const reset=await studentLogin(newPassword)
      const issue=(token,status=200)=>request('/accounts/reset-code',token,status,{personNo:'900090'})
      const recoveredPassword=randomUUID()
      const recover=(code,status=200)=>request('/sessions/recover',null,status,{personNo:'900090',code,newPassword:recoveredPassword})
      await issue(null,401)
      await issue(outside,403)
      await issue(reset.sessionToken,403)
      await issue(admin,403)
      run("INSERT INTO ci_account_area(account_role_id,area_id) SELECT id,1 FROM ci_account_role WHERE user_id=5 AND role_code='admin'")
      assert.equal((await request('/me',admin)).campusAdmin,true)
      const earlier=await issue(admin)
      const latest=await issue(admin)
      assert.equal(latest.expiresIn,600)
      await recover(earlier.code,422)
      await request('/me',reset.sessionToken)
      const results=await Promise.all([recover(latest.code,[200,422]),recover(latest.code,[200,422])])
      assert.equal(results.filter(r=>r.changed).length,1)
      await request('/me',reset.sessionToken,401)
      await resume(reset.resumeTicket,401)
      await studentLogin(newPassword,401)
      const recovered=await studentLogin(recoveredPassword)
      assert.equal(recovered.passwordChangeRecommended,false)
      await request('/sessions/logout',recovered.sessionToken,200,{})
      const revoked=await issue(admin)
      run("DELETE FROM ci_account_area WHERE area_id=1 AND account_role_id=(SELECT id FROM ci_account_role WHERE user_id=5 AND role_code='admin')")
      await recover(revoked.code,422)
      console.log('PASS admin reset scope, rotation, concurrent redemption, revocation, password and session invalidation')
      console.log('PASS campus administrator and single-role password accounts, grant mismatch, revocation and mixed login')
      // The successful login above reset the failure counter.
      for(let i=0;i<5;i++)await studentLogin('wrong',401)
      await studentLogin('wrong',429)
      console.log('PASS student isolation, password rotation and revocation')
    }
    await request('/subscriptions',null,401)
    await request('/subscriptions',admin,403,{scene:'assign',active:true,version:0,templateId:'fixture-assign'})
    const scenes=async(token,role)=>(await request('/subscriptions?role='+role,token)).items.map(i=>i.scene)
    assert.deepEqual(await scenes(admin,'admin'),['report','review','security'])
    assert.deepEqual(await scenes(admin,'inspector'),['security'])
    assert.deepEqual(await scenes(await login('W1'),'worker'),['assign','returned','security'])
    assert.deepEqual(await scenes(await login('S1'),'student'),['security'])
    const combined=await login('M2')
    assert.deepEqual(await scenes(combined,'all'),['report','review','assign','returned','security'])
    assert.deepEqual(await scenes(combined,'worker'),['assign','returned','security'])
    const reportOpt={scene:'report',active:true,version:0,templateId:'fixture-report'}
    await request('/subscriptions?role=worker',combined,403,reportOpt)
    await request('/subscriptions?role=inspector',admin,403,reportOpt)
    await request('/subscriptions?role=worker',admin,403)
    const opt={scene:'security',active:true,version:0,templateId:'fixture-security'}
    const saved=await request('/subscriptions?role=inspector',admin,200,opt)
    assert.deepEqual(saved.items.map(i=>i.scene),['security'])
    assert.equal(saved.items[0].active,true)
    await request('/subscriptions?role=admin',admin,200,{...opt,version:saved.items[0].version,active:false})
    console.log('PASS subscription GET and POST limited to authorized jobs and selected role')
    await subscribe(request,admin,'security')
    const device=await wxLogin('M1',409)
    await request('/sessions/logout',null,401,{})
    assert.equal((await request('/me',admin)).binding,'approved')
    assert.equal(sends.length,0)
    const takeover=await confirm(device.challenge)
    await sent(request,takeover.sessionToken,'security','M1')
    assert.equal((await request('/me',admin,401)).code,'SESSION_REPLACED')
    assert.equal((await request('/notices/read',admin,401,{requestId:randomUUID(),selection:{ids:['1']}})).code,'SESSION_REPLACED')
    await request('/sessions/logout',admin,200,{})
    await request('/sessions/logout',admin,200,{})
    assert.equal((await request('/me/security',takeover.sessionToken)).items[0].platform,'devtools')
    assert.equal((await request('/me/security',outside)).items.length,2)
    const stale=await wxLogin('M1',409)
    await request('/sessions/logout',takeover.sessionToken,200,{})
    await confirm(stale.challenge,409)
    fixtures.delete('M1')
    admin=await login('M1')
    console.log('PASS WeChat takeover, logout isolation, stale confirmation and re-login')
    const apply={requestId:randomUUID(),organizationId:'2',personNo:'NEW'}
    const pending=await request('/bindings',applicant,200,apply)
    assert.equal(pending.status,'pending')
    assert.deepEqual(await request('/bindings',applicant,200,apply),pending)
    await request('/bindings',applicant,409,{...apply,personNo:'OTHER'})
    await request('/bindings',applicant,409,{...apply,requestId:randomUUID()})
    assert.equal((await request('/bindings',outside)).total,0)
    assert.equal((await request('/bindings',admin)).items[0].id,pending.id)
    const decision={requestId:randomUUID(),version:0,decision:'reject',reason:'核对编号'}
    const route='/bindings/'+pending.id+'/review'
    await request(route,outside,403,decision)
    await request(route,applicant,403,decision)
    await request(route,admin,422,{...decision,reason:''})
    await request(route,admin,200,decision)
    await request(route,admin,409,{...decision,requestId:randomUUID()})
    assert.equal((await request('/me',applicant)).binding,'rejected')
    run(`INSERT INTO ci_account(id,person_no,display_name) VALUES(99,'NEW','新巡检员');
      INSERT INTO ci_account_role(id,user_id,role_code) VALUES(99,99,'inspector');
      INSERT INTO ci_account_area(account_role_id,area_id) VALUES(99,2);`)
    const retry=await request('/bindings',applicant,200,{...apply,requestId:randomUUID()})
    const approve={...decision,decision:'approve',reason:'已现场核验',requestId:randomUUID()}
    const second='/bindings/'+retry.id+'/review'
    await request(second,admin,409,{...approve,version:1})
    const done=await request(second,admin,200,approve)
    assert.deepEqual(await request(second,admin,200,approve),done)
    await request('/me',applicant,401)
    fixtures.delete('unknown')
    const approved=await login('unknown')
    assert.equal((await request('/me',approved)).id,'99')
    assert.equal((await request('/tasks',approved)).total,0)
    console.log('PASS binding application, scope, rejection, retry, approval, session renewal')
    const i=await login('I1'),other=await login('I2'),m=await login('M1')
    assert.deepEqual((await request('/me',m)).grants,[{role:'admin',areaId:'2',areaName:'教学楼 A 栋'},{role:'inspector',areaId:'3',areaName:'教学楼 B 栋'}])
    await testStatistics(request,m,i,outside)
    const day='/tasks?from=2026-12-22&to=2026-12-22'
    assert.equal((await request(day,i)).items[0].id,'500')
    assert.equal((await request(day,other)).total,0)
    await request('/tasks/500',other,403)
    await request('/tasks/500',m,403)
    await request('/tasks?scope=managed',i,403)
    await request('/tasks?from=2026-12-22&to=2026-12-21',i,422)
    await request('/tasks/9999',i,404)
    const task=await request('/tasks/500',i)
    assert.deepEqual(task.points.map(p=>p.id),['5001','5002','5003'])
    assert.equal(task.points[0].items.length,2)
    assert.equal(task.checked,0)
    assert.equal((await request('/tasks/300',other)).points[0].id,'3003')
    assert.equal((await request('/tasks/300',other)).total,1)
    assert.equal((await request('/tasks/300?scope=managed',m)).checked,3)
    const areas=await request('/areas',m)
    assert.deepEqual(areas.items.map(a=>a.id),['2','11','12','13'])
    assert.equal(areas.items[0].parentId,undefined)
    assert.equal((await request('/areas?parentId=2',m)).total,3)
    await request('/areas?parentId=3',m,403)
    await request('/points',i,403)
    await request('/points?areaId=3',m,403)
    await request('/points?size=101',m,422)
    const point={requestId:randomUUID(),areaId:'11',code:'CG:TEST:01',name:'东侧楼梯'}
    await request('/points',outside,403,point)
    await request('/points',m,422,{...point,code:'x'.repeat(81)})
    const created=await request('/points',m,200,point)
    assert.equal(created.qrVersion,1)
    assert.equal(created.version,0)
    assert.deepEqual(await request('/points',m,200,point),created)
    await request('/points',m,409,{...point,name:'其他位置'})
    await request('/points',m,409,{...point,requestId:randomUUID()})
    const list=await request('/points?areaId=11&enabled=true',m)
    const selected=list.items.find(p=>p.id===created.id)
    assert.equal(selected.name,point.name)
    assert.equal(selected.enabled,true)
    assert.equal(selected.version,0)
    assert.equal((await request('/points?size=1&page=2',m)).items.length,1)
    const pathQr='/points/'+created.id+'/reissue'
    const reissue={requestId:randomUUID(),version:0,reason:'原标牌损坏'}
    await request(pathQr,outside,403,reissue)
    await request(pathQr,m,422,{...reissue,reason:' '})
    const updated=await request(pathQr,m,200,reissue)
    assert.equal(updated.qrVersion,2)
    assert.equal(updated.version,1)
    assert.notEqual(updated.qrContent,created.qrContent)
    assert.deepEqual(await request(pathQr,m,200,reissue),updated)
    await request(pathQr,m,409,{...reissue,requestId:randomUUID()})
    run('UPDATE ci_point SET enabled=0 WHERE id='+Number(created.id))
    await request(pathQr,m,409,{...reissue,version:1,requestId:randomUUID()})
    assert.equal((await request('/points?enabled=false',m)).total,1)
    console.log('PASS scoped area and point catalog, issuance, duplicate, stale and disabled requests')
    // T23: same person administers A and inspects only one of B's two points.
    run(`INSERT INTO ci_point(id,area_id,code,label) VALUES (201,3,'B1','B1'),(202,3,'B2','B2');
      INSERT INTO ci_plan(id,area_id,owner_id,shift_key,schedule_kind,start_date,end_date,start_local,end_local,status)
        VALUES (4,3,5,'B','once','2026-12-22','2026-12-22','08:00','09:00','active');
      INSERT INTO ci_task(id,plan_id,area_id,service_date,shift_key,start_at,due_at)
        VALUES (600,4,3,'2026-12-22','B','2026-12-22 00:00','2026-12-22 01:00');
      INSERT INTO ci_task_point(task_id,point_id,assignee_id,seq,snapshot_json)
        SELECT 600,201,5,1,snapshot_json FROM ci_task_point WHERE id=5001;
      INSERT INTO ci_task_point(task_id,point_id,assignee_id,seq,snapshot_json)
        SELECT 600,202,2,2,snapshot_json FROM ci_task_point WHERE id=5002;`)
    if(process.argv.includes('--web')) {
      const schema=read('sql/21_web_access.sql').replaceAll('campus_guard.sys_', 'campuscheck.sys_')
      run(schema)
      run(schema)
      run(read('sql/30_login_role_grant.sql').replaceAll('campus_guard.ci_','campuscheck.ci_'))
      run(read('sql/22_people_grants.sql').replaceAll('campus_guard.ci_','campuscheck.ci_'))
      run(read('sql/23_catalog_grants.sql').replaceAll('campus_guard.ci_','campuscheck.ci_'))
      run(read('sql/24_plan_edit_grants.sql').replaceAll('campus_guard.ci_','campuscheck.ci_'))
      run(read('sql/27_people_transfer.sql').replaceAll('campus_guard.ci_','campuscheck.ci_'))
      checkWebRestore=await require('./verify-web.cjs')({url,run,request,m,i,wxLogin,student:await login('S1'),login,subscribe,sent})
    }
    assert.equal((await request('/tasks/600',m)).total,1)
    await request('/tasks/600?scope=managed',m,403)
    assert.equal((await request(day+'&scope=managed',m)).total,1)
    // An assigned stop outside the current scope must not leak its building name.
    run(`INSERT INTO ci_task_point(task_id,point_id,assignee_id,seq,snapshot_json)
      SELECT 600,101,5,3,snapshot_json FROM ci_task_point WHERE id=5001`)
    const areaGrant="SELECT id FROM ci_account_role WHERE user_id=5 AND role_code='inspector'"
    try{
      assert.deepEqual((await request('/tasks/600',m)).buildingNames,['教学楼 B 栋'])
      // A visible shift does not authorize its other stops. Check scope before comparing the QR.
      const hidden=run("SELECT id FROM ci_task_point WHERE task_id=600 AND seq IN (2,3) ORDER BY seq").split(/\r?\n/)
      assert.equal(hidden.length,2)
      for(const stop of hidden){
        const denied=await request('/task-points/'+stop+'/verify',m,403,
          {requestId:randomUUID(),version:0,qrContent:'test-only'})
        assert.equal(denied.code,'OUT_OF_SCOPE')
      }
      run("INSERT INTO ci_account_area(account_role_id,area_id) SELECT id,2 FROM ci_account_role WHERE user_id=5 AND role_code='inspector'")
      const cross=await request('/tasks/600',m)
      assert.deepEqual(cross.buildingNames,['教学楼 B 栋','教学楼 A 栋'])
      assert.deepEqual(cross.points.map(p=>p.pointId),['201','101'])
      assert.deepEqual((await request('/tasks/600?scope=managed',m)).buildingNames,['教学楼 A 栋'])
    }finally{
      // The scheduler may have recorded a missed event for this temporary stop.
      // Lock the same shift as MissedStops.record until both rows are gone.
      run(`START TRANSACTION;
        SELECT id FROM ci_task WHERE id=600 FOR UPDATE;
        DELETE FROM ci_account_area WHERE area_id=2 AND account_role_id=(${areaGrant});
        DELETE FROM ci_task_event WHERE task_id=600 AND action='missed'
          AND task_point_id=(SELECT id FROM ci_task_point WHERE task_id=600 AND point_id=101);
        DELETE FROM ci_task_point WHERE task_id=600 AND point_id=101;
        COMMIT;`)
    }
    await testMobile(url)
    await testPlans(request,run,m,i,outside,url)
    {
      const photo=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')
      const upload=async(token,key,bytes,status=200)=>{
        const form=new FormData()
        form.append('requestId',key)
        form.append('file',new Blob([bytes],{type:'image/png'}),'test.png')
        const response=await fetch(url+'/api/v1/attachments',{method:'POST',headers:{Authorization:'Bearer '+token},body:form})
        trace.check(response,'mobile')
        const data=await response.json()
        assert.equal(response.status,status,JSON.stringify(data))
        if(validate)validated=validate('/attachments','post',status,data)
        return data
      }
      await upload('',randomUUID(),photo,401)
      await upload(outside,randomUUID(),photo,403)
      await upload(i,randomUUID(),Buffer.from('fake'),422)
      await upload(i,randomUUID(),Buffer.alloc(5242881),422)
      const key=randomUUID()
      const [first,second]=await Promise.all([upload(i,key,photo),upload(i,key,photo)])
      assert.deepEqual(first,second)
      await upload(i,key,Buffer.from('changed'),409)
      const image=async(link,token,status)=>{
        const response=await fetch(link,{headers:token?{Authorization:'Bearer '+token}:{}})
        trace.check(response,'mobile')
        assert.equal(response.status,status)
        if(status===200){
          assert.equal(response.headers.get('content-type'),'image/png')
          assert.match(response.headers.get('cache-control'),/no-store/)
          assert.deepEqual(Buffer.from(await response.arrayBuffer()).subarray(0,8),photo.subarray(0,8))
        }
      }
      const preview='/attachments/'+first.fileId
      await request(preview,null,401)
      await request(preview,other,403)
      await request(preview,m,403)
      const info=await request(preview,i)
      assert.ok(info.url.startsWith(url+'/api/v1'+preview+'/image/'))
      assert.ok(Date.parse(info.expiresAt)>Date.now())
      await image(info.url,i,200)
      await delay(4200)
      await image(info.url,i,403)
      const fresh=await request(preview,i)
      await image(info.url,null,401)
      await image(fresh.url,other,403)
      await image(info.url.replace(/[^/]+$/,randomUUID()),i,403)
      const file=path.join(work,'photos',run('SELECT storage_key FROM ci_attachment WHERE id='+first.fileId))
      assert.ok(fs.existsSync(file))
      assert.ok(Date.parse(first.expiresAt)>Date.now())
      run("UPDATE ci_attachment SET expires_at=UTC_TIMESTAMP(3) WHERE id="+first.fileId)
      for(let n=0;n<25 && fs.existsSync(file);n++)await delay(200)
      assert.ok(!fs.existsSync(file))
      assert.equal(run('SELECT status FROM ci_attachment WHERE id='+first.fileId),'expired')
      await image(fresh.url,i,404)
      await request(preview,i,404)
      await request('/inspections/706',outside,403)
      await testInspections(request,run,i,other,m,async token=>(await upload(token,randomUUID(),photo)).fileId,first.fileId)
      await testChangePage(url,run,i,m,other)
      const bound='/attachments/'+run("SELECT file_id FROM ci_attachment_ref WHERE owner_type='item' ORDER BY id DESC LIMIT 1")
      await request(bound,other,403)
      await request(bound,outside,403)
      await image((await request(bound,i)).url,i,200)
      const adminPreview=await request(bound,m)
      await image(adminPreview.url,m,200)
      await image(adminPreview.url,i,403)
      await testChanges(request,run,i,other,m,outside,async token=>(await upload(token,randomUUID(),photo)).fileId)
      await testReports(url,request,run,await login('S1'),await login('S2'),m,outside,i,
        async token=>(await upload(token,randomUUID(),photo)).fileId,image)
      await testIntakePage(url,photo)
      await testDispatch(request,run,login,image,m,outside,async token=>(await upload(token,randomUUID(),photo)).fileId)
      await testNotices(request,run,login)
      run('DELETE FROM ci_account_area WHERE account_role_id=15 AND area_id=2')
      await image(adminPreview.url,m,403)
      console.log('PASS preview: uploaded, expired, linked, session isolation, wrong ticket, jurisdiction revoked')
      console.log('PASS photo: authentication, scope, format, size, concurrent retry, conflict, expiration')
    }
    if(validate){assert.equal(validated,validate.operationCount); console.log('PASS OpenAPI responses: '+validated+' endpoints')}
    run("UPDATE ci_account SET binding='disabled' WHERE id=2")
    await request('/me',other,401)
    trace.verify(work,run)
    console.log('PASS CampusGuard M1 HTTP: simulated WeChat, grants, dates, ownership, snapshots, revocation')
    if(recovery){
      const stopped=require('node:events').once(app,'exit',{signal:AbortSignal.timeout(15000)})
      app.kill()
      await stopped
      await require('./verify-recovery.cjs')({work,run,query,read,client,opts,password,bootApi,checkWebRestore,request,wxLogin,m})
    }
  } finally {stub.close()}
}

// Reuse each fixture's single session when switching between the API and page harnesses.
function mockStorage(){
  const data=new Map([['campus:wechat:remembered',true]])
  return {
    getStorageSync:key=>structuredClone(data.get(key)),
    setStorageSync:(key,value)=>data.set(key,structuredClone(value)),
    removeStorageSync:key=>data.delete(key),
    getStorageInfoSync:()=>({keys:[...data.keys()]})
  }
}
const fixtures=new Map()
async function testMobile(url) {
  let offline=false
  global.wx={
    ...mockStorage(),
    login:({success})=>success({code:'I1'}),
    async request(opts){
      if(opts.url.endsWith('/sessions/wechat')&&fixtures.has(opts.data.code))
        return opts.success({statusCode:200,data:fixtures.get(opts.data.code)})
      if(offline)return opts.fail()
      const response=await fetch(opts.url.replace('http://127.0.0.1:8080',url),{
        method:opts.method,headers:{...opts.header,'Content-Type':'application/json'},
        body:JSON.stringify(opts.data)
      })
      opts.success({statusCode:response.status,data:await response.json()})
    }
  }
  try {
    const page={...require('../miniprogram/api/live'),data:{},setData(d){Object.assign(this.data,d)}}
    await page.startLive()
    assert.equal(page.data.liveName,'林澈')
    const select=value=>page.changeDate({detail:{value}})
    await select('2026-12-22')
    assert.equal(page.data.tasks.length,1)
    await page.loadLive('500')
    assert.equal(page.data.detail.points.length,3)
    offline=true
    await page.retryLive()
    assert.ok(page.data.liveError)
    assert.equal(page.data.detail.id,'500')
    offline=false
    await select('2026-12-23')
    assert.equal(page.data.tasks.length,0)
    assert.equal(page.data.liveError,'')
    page.onUnload()
    assert.equal(page.session,null)
    global.wx.login=({success})=>success({code:'M1'})
    global.wx.pageScrollTo=()=>{}
    const manager={...require('../miniprogram/api/live'),data:{managed:true},setData(d){Object.assign(this.data,d)}}
    await manager.startLive()
    await manager.changeDate({detail:{value:'2026-12-21'}})
    await manager.openStats()
    assert.deepEqual(manager.data.stats.report.rates.map(r=>r.value),['100.0%','50.0%','50.0%'])
    await manager.loadStatsRows('missedPoints',1)
    await manager.statsRecord({currentTarget:{dataset:{id:'3003'}}})
    assert.equal(manager.data.detail.id,'300')
    assert.equal(manager.data.expanded,'3003')
    assert.ok(manager.data.detail.points.find(p=>p.id==='3003').record)
    await manager.backToTasks()
    assert.equal(manager.data.stats.total,1)
    manager.statsBack()
    await manager.statsFilter({currentTarget:{dataset:{field:'area'}},detail:{value:1}})
    assert.equal(manager.data.stats.report.rates[0].value,'暂无数据')
    manager.closeStats()
    manager.onUnload()
    console.log('PASS mobile HTTP statistics -> missed stop -> submitted inspection -> area filter')
    global.wx.login=({success})=>success({code:'first-visit'})
    const first={...require('../miniprogram/api/live'),data:{},setData(d){Object.assign(this.data,d)}}
    await first.startLive()
    assert.equal(first.data.binding,'unbound')
    await first.submitBinding()
    assert.ok(first.data.liveError)
    first.pickOrganization({detail:{value:1}})
    first.editNumber({detail:{value:' I1 '}})
    await first.submitBinding()
    assert.equal(first.data.binding,'pending')
    const pendingSession=first.session
    await first.refreshBinding()
    assert.equal(first.session,pendingSession)
    assert.equal(first.data.binding,'pending')
    first.onUnload()
    console.log('PASS mobile transport: login, date switch, points, offline, retry, empty')
  } finally {delete global.wx}
}

// Publish and read through the HTTP contract with real MySQL and Redis.
async function testPlans(request,run,admin,inspector,outside,url) {
  const write=(route,data,status=200,token=admin)=>request(route,token,status,{requestId:randomUUID(),...data})
  const selected=await request('/assignees?role=inspector&areaId=2',admin)
  assert.ok(selected.items.some(user=>user.id==='1'))
  assert.ok(!selected.items.some(user=>user.id==='5'))
  await request('/assignees?areaId=3',admin,403)
  const draft={areaId:'2',name:'楼道检查',requestId:randomUUID()}
  await write('/templates',draft,403,outside)
  const template=await write('/templates',draft)
  assert.deepEqual(await write('/templates',draft),template)
  const checks=[{key:'exit',name:'安全出口',standard:'保持畅通',category:'fire',minAbnormalPhotos:1}]
  const versions='/templates/'+template.id+'/versions'
  await write(versions,{version:0,items:checks.concat(checks)},422)
  const one=await write(versions,{version:0,items:checks})
  await write(versions,{version:0,items:checks},409)
  const day='2030-01-07'
  const route=[{pointId:'103',seq:2,templateVersionId:one.id},{pointId:'101',seq:1,templateVersionId:one.id}]
  const weekly={areaId:'2',ownerId:'1',shiftKey:'NIGHT',startLocal:'23:30',endLocal:'00:30',
    schedule:{type:'weekly',from:day,to:'2030-01-20',weekdays:[1,3]},points:route}
  await write('/plans',{...weekly,ownerId:'3'},422)
  await write('/plans',{...weekly,points:route.concat(route)},422)
  const before=run('SELECT COUNT(*) FROM ci_plan')
  await write('/plans',{...weekly,points:[route[0],{...route[1],pointId:'201'}]},422)
  assert.equal(run('SELECT COUNT(*) FROM ci_plan'),before)
  const input={name:'综合楼日巡',areaId:'2',version:0,points:route,requestId:randomUUID()}
  await write('/routes',{...input,points:route.concat(route)},422)
  await write('/routes',{...input,points:[{...route[0],pointId:'201'}]},422)
  const saved=await write('/routes',input)
  assert.deepEqual(await write('/routes',input),saved)
  assert.equal((await request('/routes?areaId=2',admin)).items[0].id,saved.id)
  await request('/routes',inspector,403)
  const resource='/routes/'+saved.id
  await request(resource,outside,404)
  assert.equal((await request(resource,admin)).points[0].pointId,'101')
  const using={...weekly,points:undefined,routeId:saved.id,routeVersion:1}
  const plan=await write('/plans',using)
  assert.equal((await request('/plans/'+plan.id,admin)).routeId,saved.id)
  await write(resource+'/versions',{...input,name:'改版后的路线',version:1,points:[route[0]]})
  await write('/plans',using,409)
  assert.equal((await request(resource+'?version=1',admin)).points.length,2)
  assert.equal((await request(resource,admin)).points.length,1)
  await write(resource+'/retire',{version:2,reason:'测试停用'})
  await write('/plans',{...using,routeVersion:2},409)
  console.log('PASS reusable routes, snapshot, authorization and retirement')
  const publish='/plans/'+plan.id+'/publish'
  const window={version:0,from:day,to:'2030-01-13',requestId:randomUUID()}
  await write(publish,window,403,outside)
  await write(publish,{...window,from:'2030-01-06'},422)
  const [first,retry]=await Promise.all([write(publish,window),write(publish,window)])
  assert.deepEqual(first,retry)
  assert.equal(first.taskIds.length,2)
  const again=await write(publish,{version:1,from:day,to:'2030-01-13'})
  assert.deepEqual(again.taskIds,first.taskIds)
  const id=first.taskIds[0]
  const task=await request('/tasks/'+id,inspector)
  assert.equal(task.serviceDate,day)
  assert.equal(task.routeName,input.name)
  assert.deepEqual(task.buildingNames,['教学楼 A 栋'])
  assert.ok(task.points.every(p=>p.buildingId==='2'&&p.buildingName==='教学楼 A 栋'&&!p.abnormal))
  assert.ok(task.points[0].floorName)
  assert.equal(task.startAt,'2030-01-07T15:30:00Z')
  assert.equal(task.dueAt,'2030-01-07T16:30:00Z')
  assert.deepEqual(task.points.map(p=>p.pointId),['101','103'])
  assert.equal(task.points[0].items[0].standard,'保持畅通')
  assert.equal((await request('/tasks/'+first.taskIds[1],inspector)).serviceDate,'2030-01-09')
  const two=await write(versions,{version:one.version,items:[{...checks[0],standard:'新标准'}]})
  const single=await write('/plans',{...weekly,shiftKey:'AM',startLocal:'08:00',endLocal:'09:00',
    schedule:{type:'once',serviceDate:day},points:[{...route[0],templateVersionId:two.id}]})
  const detail=await request('/plans/'+plan.id,admin)
  assert.deepEqual(detail.schedule,weekly.schedule)
  assert.deepEqual(detail.points,[route[1],route[0]])
  await request('/plans/'+plan.id,outside,404)
  await request('/plans',inspector,403)
  const templates=await request('/templates?areaId=2',admin)
  assert.equal(templates.items.find(t=>t.id===template.id).latestVersionId,two.id)
  const versionsList=await request(versions,admin)
  assert.equal(versionsList.total,2)
  assert.equal(versionsList.items[1].items[0].standard,'保持畅通')
  assert.equal((await request(versions,outside)).total,0)
  const summaries=await request('/plans?size=1&areaId=2',admin)
  assert.deepEqual(summaries.items[0].schedule,{type:'once',serviceDate:day})
  assert.equal(summaries.items[0].pointCount,1)
  assert.ok(task.areaName.includes('A'))
  console.log('PASS template history, plan summary and ordered route detail')
  const morning=await write('/plans/'+single.id+'/publish',{version:0,from:day,to:day})
  assert.equal((await request('/tasks/'+morning.taskIds[0],inspector)).points[0].items[0].standard,'新标准')
  assert.deepEqual(await request('/tasks/'+id,inspector),task)
  assert.equal((await request('/tasks?from='+day+'&to='+day,inspector)).total,2)
  global.wx={
    ...mockStorage(),
    login:({success})=>success({code:'I1'}),
    async request(opts){
      if(opts.url.endsWith('/sessions/wechat')&&fixtures.has(opts.data.code))
        return opts.success({statusCode:200,data:fixtures.get(opts.data.code)})
      const reply=await fetch(opts.url.replace('http://127.0.0.1:8080',url),{
        method:opts.method,headers:{...opts.header,'Content-Type':'application/json'},body:JSON.stringify(opts.data)
      })
      opts.success({statusCode:reply.status,data:await reply.json()})
    }
  }
  try {
    const page={...require('../miniprogram/api/live'),data:{},setData(d){Object.assign(this.data,d)}}
    await page.startLive()
    await page.changeDate({detail:{value:day}})
    assert.equal(page.data.tasks.length,2)
    await page.openTask({currentTarget:{dataset:{id}}})
    assert.equal(page.data.detail.hours,'23:30 – 次日 00:30')
    const firstPoint=page.data.detail.points[0]
    page.toggleStop({currentTarget:{dataset:{id:firstPoint.id}}})
    assert.equal(page.data.expanded,firstPoint.id)
    assert.equal(firstPoint.items[0].standard,'保持畅通')
    page.onUnload()
  } finally {delete global.wx}
  console.log('PASS admin publish -> mobile list -> overnight task -> original standard')
  const stop={version:again.version,reason:'停课'}
  await write('/plans/'+plan.id+'/pause',stop)
  await write(publish,{version:3,from:day,to:'2030-01-20'},409)
  assert.deepEqual(await request('/tasks/'+id,inspector),task)
  await write('/tasks/'+id+'/cancel',{version:0,reason:'封楼'},403,outside)
  await write('/tasks/'+id+'/cancel',{version:0,reason:'封楼'})
  assert.equal((await request('/tasks/'+id,inspector)).status,'cancelled')
  await write('/tasks/200/cancel',{version:0,reason:'已完成'},409)
  assert.equal(run("SELECT COUNT(*) FROM ci_task_event WHERE action='publish' AND task_id="+Number(id)),'1')
  const today=new Date(Date.now()+28800000).toISOString().slice(0,10)
  const auto=await write('/plans',{...weekly,shiftKey:'AUTO',schedule:{type:'once',serviceDate:today}})
  run("UPDATE ci_plan SET status='active' WHERE id="+Number(auto.id))
  const count=()=>run("SELECT COUNT(*) FROM ci_task WHERE plan_id="+Number(auto.id))
  for(let n=0;n<20&&count()==='0';n++)await delay(500)
  assert.equal(count(),'1')
  await delay(1250)
  assert.equal(count(),'1')
  const autoId=run("SELECT id FROM ci_task WHERE plan_id="+Number(auto.id))
  assert.equal((await request('/tasks/'+autoId,inspector)).points.length,2)
  {
    const first=await write('/points/101/reissue',{version:0,reason:'发放测试码'})
    const details=()=>request('/tasks/'+autoId,inspector)
    const point=(await details()).points[0]
    const path='/task-points/'+point.id+'/verify'
    const coords={latitude:32.195,longitude:119.468,version:first.version}
    await write('/points/101/location',coords,403,outside)
    await write('/points/101/location',{version:first.version,latitude:32},422)
    const located=await write('/points/101/location',coords)
    assert.equal((await details()).points[0].latitude,coords.latitude)
    const scan={requestId:randomUUID(),qrContent:first.qrContent,version:point.version,accuracy:400,distance:1900}
    const send=(body,status=200,token=inspector)=>request(path,token,status,body)
    run("UPDATE ci_task SET start_at=UTC_TIMESTAMP()+INTERVAL 1 HOUR,due_at=UTC_TIMESTAMP()+INTERVAL 2 HOUR WHERE id="+Number(autoId))
    await send(scan,409)
    run("UPDATE ci_task SET start_at=UTC_TIMESTAMP()-INTERVAL 1 HOUR,due_at=UTC_TIMESTAMP()+INTERVAL 1 HOUR WHERE id="+Number(autoId))
    await send(scan,403,outside)
    await send({...scan,qrContent:'CI:A:1:LOBBY'},422)
    assert.deepEqual((await details()).points[0].actions,['verify','block'])
    assert.deepEqual((await request('/tasks/'+autoId+'?scope=managed',admin)).points[0].actions,['transfer'])
    const [a,b]=await Promise.all([send(scan),send(scan)])
    assert.deepEqual(a,b)
    assert.equal(a.status,'verified')
    assert.deepEqual(a.actions,['fill','block'])
    assert.equal((await details()).status,'in_progress')
    assert.equal((await details()).checked,0)
    await send({...scan,requestId:randomUUID()},409)
    assert.equal(a.distance,1900)
    assert.equal(a.accuracy,400)
    const clearLocation=await write('/points/101/location',{version:located.version,clear:true})
    assert.equal((await details()).points[0].latitude,undefined)
    const next=await write('/points/101/reissue',{version:clearLocation.version,reason:'测试换码'})
    await send(scan,422)
    const refreshed=(await details()).points[0]
    assert.equal(refreshed.status,'pending')
    assert.deepEqual(refreshed.actions,['verify','block'])
    await send({requestId:randomUUID(),version:refreshed.version,qrContent:next.qrContent})
    run("UPDATE ci_point SET enabled=0 WHERE id=101")
    await send({...scan,qrContent:next.qrContent},409)
    console.log('PASS QR: early, scope, wrong, concurrent, progress, stale code, rescan and disabled')
  }
  console.log('PASS daily auto-dispatch exactly once')
  console.log('PASS schedule: assignees, rollback, duplicate publish, snapshots, overnight, pause, cancellation')
}

async function testInspections(request,run,inspector,other,admin,upload,expired) {
  // Only the temporary database contains this fixture. Existing open lighting order 621
  // should send the second report to review without creating a duplicate.
  run("UPDATE ci_point SET enabled=1 WHERE id=101; UPDATE ci_task SET start_at=UTC_TIMESTAMP()-INTERVAL 1 HOUR,due_at=UTC_TIMESTAMP()+INTERVAL 1 HOUR WHERE id=500")
  const seed=await request('/inspections/706',other)
  assert.equal(seed.receipt.remaining,0)
  assert.deepEqual(seed.items[0].fileIds,['901'])
  await request('/inspections/706',inspector,403)
  await request('/inspections/706',admin)
  await request('/inspections/999999',admin,404)
  const task=()=>request('/tasks/500',inspector)
  const stop=async id=>(await task()).points.find(p=>p.id===id)
  const issue=async p=>{
    const version=Number(run('SELECT version FROM ci_point WHERE id='+Number(p.pointId)))
    return request('/points/'+p.pointId+'/reissue',admin,200,{requestId:randomUUID(),version,reason:'提交测试'})
  }
  const scan=async id=>{
    const p=await stop(id)
    const {qrContent}=await issue(p)
    return request('/task-points/'+id+'/verify',inspector,200,{requestId:randomUUID(),version:p.version,qrContent})
  }
  const send=(body,status=200,token=inspector,id='5001')=>request('/task-points/'+id+'/submit',token,status,body)
  const normal=[{key:'passage',verdict:'normal'},{key:'light',verdict:'normal'}]
  const post={requestId:randomUUID(),version:0,items:normal}
  await send(post,409)
  const stale=await scan('5001')
  await issue(stale)
  await send({...post,version:stale.version},409)
  const point=await scan('5001')
  const left=await upload(inspector),right=await upload(inspector),foreign=await upload(other)
  const abnormal=(key,file)=>({key,verdict:'abnormal',note:'现场异常 '+key,fileIds:[file]})
  const a=abnormal('passage',left),b=abnormal('light',right)
  const body={...post,version:point.version,items:[a,b],accuracy:55,distance:210}
  await send({...body,accuracy:undefined},422)
  await send({...body,accuracy:0},422)
  await send(body,403,other)
  await send({...body,version:point.version-1},409)
  for(const items of [[a],[a,a],[a,{...b,key:'extra'}],[a,{...b,note:' '}],[a,{...b,fileIds:[]}],
    [a,abnormal('light',left)],[a,abnormal('light',foreign)],[a,abnormal('light',expired)],
    [a,{...normal[1],fileIds:[right]}]]){
    await send({...body,items},422)
  }
  const counts=()=>run('SELECT '+['inspection','item_result','report','report_event','work_order','order_event',
    'attachment_ref','notice','request_log'].map(t=>'(SELECT COUNT(*) FROM ci_'+t+')').join(','))
  const before=counts()
  run("CREATE TRIGGER reject_report BEFORE INSERT ON ci_report FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='test rollback'")
  try{await send(body,503)}finally{run('DROP TRIGGER reject_report')}
  assert.equal(counts(),before)
  assert.equal((await task()).checked,0)
  assert.equal(run("SELECT COUNT(*) FROM ci_attachment WHERE status='ready' AND id IN ("+left+','+right+')'),'2')
  const [receipt,replay]=await Promise.all([send(body),send(body)])
  assert.deepEqual(receipt,replay)
  assert.equal(run("SELECT CONCAT(location_accuracy,',',location_distance) FROM ci_task_point WHERE id=5001"),'55,210')
  await send({...body,distance:220},409)
  assert.equal((await stop('5001')).abnormal,true)
  assert.equal(receipt.remaining,2)
  assert.equal(receipt.reports.length,2)
  const [created,pending]=receipt.reports
  assert.ok(created.orderId)
  assert.equal(pending.orderId,undefined)
  assert.equal(run("SELECT status FROM ci_report WHERE id="+pending.reportId),'pending')
  for(const [report,file] of [[created,left],[pending,right]]){
    assert.equal(run("SELECT COUNT(*) FROM ci_attachment_ref f JOIN ci_report r ON (f.owner_type='item' AND f.owner_id=r.item_result_id) OR (f.owner_type='report' AND f.owner_id=r.id) WHERE r.id="+report.reportId+" AND f.file_id="+file),'2')
    assert.equal(run("SELECT GROUP_CONCAT(recipient_id ORDER BY recipient_id) FROM ci_notice WHERE event_key='inspection-report:"+report.reportId+"'"),'5,6')
  }
  assert.equal((await task()).checked,1)
  await send({...body,items:normal},409)
  await send({...body,requestId:randomUUID()},409)
  const checked=await scan('5002')
  await send({...body,version:checked.version},422,inspector,'5002')
  const success=await send({...post,version:checked.version},200,inspector,'5002')
  assert.deepEqual(success.reports,[])
  await scan('5003')
  await testLastStop(request,inspector,left,right)
  assert.equal(run('SELECT COUNT(*) FROM ci_inspection WHERE task_point_id=5003'),'1')
  assert.equal((await task()).status,'completed')
  assert.equal((await task()).checked,3)
  assert.deepEqual(await send(body),receipt)
  const record='/inspections/'+receipt.inspectionId
  const detail=await request(record,inspector)
  assert.deepEqual(detail.receipt,receipt)
  assert.deepEqual(detail.items,body.items)
  assert.deepEqual(await request(record,admin),detail)
  await request(record,other,403)
  assert.equal((await request('/inspections/701',inspector)).receipt.remaining,2)
  console.log('PASS inspection: scope, stale QR, checklist, photo ownership, rollback, duplicate review, notices, concurrent replay, completion')
}

// Drop only the first HTTP response, after MySQL has committed the last inspection.
async function testLastStop(request,inspector,left,right){
  const page={...require('../miniprogram/api/live'),session:inspector,data:{},setData(d){Object.assign(this.data,d)}}
  const calls=[],writes=[]
  let failure
  global.wx={...mockStorage(),request(o){
    const route=o.url.split('/api/v1')[1]
    calls.push(route)
    const token=o.header.Authorization.slice('Bearer '.length)
    request(route,token,200,o.data).then(data=>{
      if(route==='/task-points/5003/submit'){
        writes.push({input:o.data,receipt:data})
        if(writes.length===1)return o.fail({errMsg:'timeout'})
      }
      o.success({statusCode:200,data})
    }).catch(err=>{failure=err;o.fail({errMsg:'fixture'})})
  }}
  const select=id=>page.toggleStop({currentTarget:{dataset:{id}}})
  try{
    await page.loadLive('500')
    if(failure)throw failure
    await select('5003')
    const point=page.data.detail.points.find(p=>p.id==='5003')
    point.items.forEach((item,idx)=>page.editCheck({currentTarget:{dataset:{idx,verdict:'normal'}}}))
    calls.length=0
    await page.submitPoint()
    if(failure)throw failure
    assert.equal(point.pendingSync,true)
    await page.resumeConnection()
    if(failure)throw failure
    assert.deepEqual(calls,['/task-points/5003/submit','/task-points/5003/submit','/tasks/500'])
    assert.deepEqual(writes[0],writes[1])
    assert.deepEqual(writes[1].receipt.reports,[])
    assert.equal(page.data.detail.status,'completed')
    assert.equal(page.data.detail.points.find(p=>p.id==='5003').record.remaining,0)
    await select('5001')
    if(failure)throw failure
    const record=page.data.detail.points.find(p=>p.id==='5001').record
    assert.deepEqual(record.entries.map(row=>row.name),['通道','照明'])
    assert.deepEqual(record.entries.map(row=>row.fileIds),[[left],[right]])
    console.log('PASS mobile last stop: lost receipt, replay, one scoped refresh, historical names and photos')
  }finally{page.onUnload();delete global.wx}
}

async function testChangePage(url,run,i,admin,other){
  run(`INSERT INTO ci_task(id,plan_id,area_id,service_date,shift_key,start_at,due_at)
        VALUES(701,1,2,CURDATE(),'PAGE',UTC_TIMESTAMP()-INTERVAL 1 HOUR,UTC_TIMESTAMP()+INTERVAL 2 HOUR);
      INSERT INTO ci_task_point(id,task_id,point_id,assignee_id,seq,snapshot_json)
        SELECT 7011,701,point_id,1,seq,snapshot_json FROM ci_task_point WHERE id=5001;`)
  global.wx={
    ...mockStorage(),
    showToast(){},
    async request(opts){
      if(opts.url.endsWith('/sessions/wechat')&&fixtures.has(opts.data.code))
        return opts.success({statusCode:200,data:fixtures.get(opts.data.code)})
      const res=await fetch(opts.url.replace('http://127.0.0.1:8080',url),{
        method:opts.method,headers:{...opts.header,'Content-Type':'application/json'},body:JSON.stringify(opts.data)
      })
      opts.success({statusCode:res.status,data:await res.json()})
    }
  }
  try{
    const open=async session=>{
      const page={...require('../miniprogram/api/live'),session,data:{},setData(d){Object.assign(this.data,d)}}
      await page.startLive()
      if(page.data.dualRole)await page.switchScope({currentTarget:{dataset:{scope:'managed'}}})
      await page.loadLive('701')
      assert.ok(page.data.detail,page.data.liveError)
      await page.toggleStop({currentTarget:{dataset:{id:'7011'}}})
      return page
    }
    const first=await open(i)
    await first.beginChange()
    assert.equal(first.data.changeForm.action,'block')
    first.editReason({detail:{value:'入口封闭'}})
    await first.confirmChange()
    assert.equal(first.data.detail.points[0].status,'blocked')
    const supervisor=await open(admin)
    assert.equal(supervisor.data.managed,true)
    await supervisor.beginChange()
    assert.equal(supervisor.data.changeForm.action,'makeup')
    assert.ok(supervisor.data.changeForm.choices.find(c=>c.id==='2'))
    supervisor.pickInspector({currentTarget:{dataset:{id:'2'}}})
    supervisor.editReason({detail:{value:'重新开放'}})
    await supervisor.confirmChange()
    assert.equal(supervisor.data.detail.points[0].assigneeId,'2')
    const next=await open(other)
    assert.equal(next.data.detail.points[0].canScan,true)
    assert.equal(next.data.detail.points[0].changeReason,'重新开放')
    await first.retryLive()
    assert.equal(first.data.detail,null)
    console.log('PASS mobile change form -> HTTP block -> admin makeup -> new inspector only')
  }finally{delete global.wx}
}

async function testChanges(request,run,i,j,admin,outside,upload) {
  run(`INSERT INTO ci_task(id,plan_id,area_id,service_date,shift_key,start_at,due_at)
        VALUES(700,1,2,CURDATE(),'EXCEPTIONS',UTC_TIMESTAMP()-INTERVAL 1 HOUR,UTC_TIMESTAMP()+INTERVAL 2 HOUR);
      INSERT INTO ci_task_point(id,task_id,point_id,assignee_id,seq,snapshot_json)
        SELECT id+2000,700,point_id,1,seq,snapshot_json FROM ci_task_point WHERE task_id=500;`)
  const task=()=>request('/tasks/700?scope=managed',admin)
  const point=async id=>(await task()).points.find(p=>p.id===id)
  const post=(id,action,body,token,status=200)=>request('/task-points/'+id+'/'+action,token,status,body)
  const normal=[{key:'passage',verdict:'normal'},{key:'light',verdict:'normal'}]
  const submit=(p,token,status=200)=>post(p.id,'submit',{requestId:randomUUID(),version:p.version,items:normal},token,status)
  const scan=async(id,token)=>{
    const p=await point(id)
    const version=Number(run('SELECT version FROM ci_point WHERE id='+Number(p.pointId)))
    const code=await request('/points/'+p.pointId+'/reissue',admin,200,{requestId:randomUUID(),version,reason:'模拟发码'})
    return post(id,'verify',{requestId:randomUUID(),version:p.version,qrContent:code.qrContent},token)
  }
  const assign={requestId:randomUUID(),version:0,reason:'接班',assigneeId:'2'}
  const a=await scan('7001',i)
  await submit(a,i)
  await post('7001','transfer',{...assign,version:2},admin,409)
  const b=await scan('7002',i)
  const transfer={...assign,version:b.version}
  await post('7002','transfer',transfer,outside,403)
  await post('7002','transfer',transfer,i,403)
  for(const assigneeId of ['1','3','5'])await post('7002','transfer',{...transfer,assigneeId},admin,422)
  const send=()=>post('7002','transfer',transfer,admin)
  const [first,second]=await Promise.all([send(),send()])
  assert.deepEqual(first,second)
  assert.equal(first.status,'pending')
  assert.equal((await point('7002')).assigneeId,'2')
  await submit(b,i,403)
  await submit(first,j,409)
  await submit(await scan('7002',j),j)
  const file=await upload(i)
  const blocked={version:0,requestId:randomUUID(),reason:'防火门封闭',fileIds:[file]}
  const block=(data=blocked,status=200,actor=i)=>post('7003','block',data,actor,status)
  await block(blocked,403,j)
  await block({...blocked,reason:' '},422)
  await block({...blocked,fileIds:[file,file]},422)
  await block({...blocked,fileIds:[await upload(j)]},422)
  const result=await block()
  assert.equal(result.status,'blocked')
  assert.deepEqual(await block(),result)
  assert.equal((await task()).checked,2)
  const last=await point('7003')
  assert.equal(last.changeReason,blocked.reason)
  assert.deepEqual(last.blockFileIds,[file])
  assert.deepEqual(last.actions,['makeup'])
  await request('/attachments/'+file,admin)
  await request('/attachments/'+file,j,403)
  const makeup={...assign,version:result.version,reason:'恢复开放'}
  await post('7003','makeup',makeup,outside,403)
  await post('7003','makeup',{...makeup,assigneeId:'3'},admin,422)
  run("UPDATE ci_task SET due_at=UTC_TIMESTAMP(3)-INTERVAL 10000 MICROSECOND WHERE id=700")
  const due=run('SELECT due_at FROM ci_task WHERE id=700')
  const reassigned=await post('7003','makeup',makeup,admin)
  assert.equal(reassigned.status,'makeup')
  assert.deepEqual(await post('7003','makeup',makeup,admin),reassigned)
  await submit(reassigned,j,409)
  await submit(await scan('7003',j),j)
  assert.equal((await task()).status,'completed')
  assert.equal((await task()).checked,3)
  assert.equal(run('SELECT due_at FROM ci_task WHERE id=700'),due)
  assert.equal(run('SELECT completed_at>due_at FROM ci_task WHERE id=700'),'1')
  assert.equal(run("SELECT COUNT(*) FROM ci_task_event WHERE task_point_id=7003 AND action='missed' AND old_owner=1"),'1')
  assert.equal(run('SELECT GROUP_CONCAT(inspector_id ORDER BY task_point_id) FROM ci_inspection WHERE task_point_id BETWEEN 7001 AND 7003'),'1,2,2')
  assert.equal(run("SELECT COUNT(*) FROM ci_notice WHERE event_key='task-event:"+first.eventId+"'"),'2')
  run("DELETE FROM ci_task_event WHERE task_point_id=7003 AND action='missed'")
  const missed=()=>run("SELECT COUNT(*) FROM ci_task_event WHERE task_point_id=7003 AND action='missed'")
  for(let n=0;n<20&&missed()==='0';n++)await delay(300)
  assert.equal(missed(),'1')
  assert.equal(run("SELECT old_owner FROM ci_task_event WHERE task_point_id=7003 AND action='missed'"),'1')
  console.log('PASS T10/T11: scoped transfer, re-scan, block evidence, late makeup, event recovery, original inspectors')
}

async function testReports(url,request,run,s1,s2,admin,outside,inspector,upload,image){
  const locations=await request('/points?scope=report',s1)
  assert.ok(locations.items.some(p=>p.id==='102'))
  assert.deepEqual(Object.keys(locations.items[0]).sort(),['id','name'])
  await request('/points',s1,403)
  await request('/reports?scope=inbox',s1,403)
  await request('/orders',s1,403)
  const create=async who=>({requestId:randomUUID(),pointId:'102',category:'passage',note:'东侧堆物',fileIds:[await upload(who)]})
  const a=await create(s1),b=await create(s2)
  await request('/reports',s2,422,a)
  await request('/reports',inspector,403,a)
  await request('/reports',s1,422,{...a,fileIds:a.fileIds.concat(a.fileIds)})
  await subscribe(request,admin,'report')
  const reports=await Promise.all([request('/reports',s1,200,a),request('/reports',s1,200,a)])
  assert.deepEqual(reports[0],reports[1])
  const reportLink=await sent(request,admin,'report','M1',reports[0].id)
  await request(reportLink,outside,403)
  assert.equal(run("SELECT COUNT(*) FROM ci_push_job WHERE scene='report'"),'1')
  const first=reports[0],second=await request('/reports',s2,200,b)
  assert.equal(first.progress,'received')
  assert.deepEqual(first.actions,['withdraw'])
  await request('/reports',s1,409,{...a,note:'changed'})
  const path=r=>'/reports/'+r.id
  await request(path(first),s2,403)
  await request(path(first),outside,403)
  await request('/attachments/'+a.fileIds[0],s2,403)
  await image((await request('/attachments/'+a.fileIds[0],admin)).url,admin,200)
  const queue=await request('/reports?scope=inbox&status=pending',admin)
  assert.ok(queue.items.some(r=>r.id===first.id))
  assert.equal((await request('/reports?scope=inbox',outside)).total,0)
  const accept={requestId:randomUUID(),version:0}
  await request(path(first)+'/accept',outside,403,accept)
  const order=await request(path(first)+'/accept',admin,200,accept)
  assert.deepEqual(await request(path(first)+'/accept',admin,200,accept),order)
  const orders=await request('/orders?pointId=102&category=passage&openOnly=true',admin)
  const candidate=orders.items.find(o=>o.id===order.id)
  assert.equal(candidate.originalNote,first.note)
  assert.equal(candidate.originalTime,first.createdAt)
  assert.equal(candidate.pointName,first.pointName)
  const reason={...accept,reason:'现场确认'}
  const link={...reason,orderId:order.id,orderVersion:order.version}
  await request(path(second)+'/link',admin,409,{...link,orderId:'621'})
  await request(path(second)+'/link',admin,409,{...link,orderVersion:999})
  const linked=await request(path(second)+'/link',admin,200,link)
  assert.equal(linked.status,'linked')
  assert.equal(run('SELECT COUNT(*) FROM ci_report WHERE order_id='+order.id),'2')
  assert.equal((await request(path(first),s1)).progress,'accepted')
  assert.deepEqual((await request(path(second),s2)).fileIds,b.fileIds)
  await request(path(first),s2,403)
  await request('/attachments/'+a.fileIds[0],s2,403)
  await request(path(first)+'/withdraw',s1,409,reason)
  const more=async()=>request('/reports',s1,200,await create(s1))
  const r=await more(),w=await more()
  await request(path(r)+'/reject',admin,422,{...reason,reason:' '})
  await request(path(r)+'/reject',admin,200,reason)
  assert.equal((await request(path(r),s1)).publicReply,reason.reason)
  await request(path(w)+'/withdraw',s2,403,reason)
  await request(path(w)+'/withdraw',s1,200,reason)
  assert.equal((await request(path(w),s1)).progress,'withdrawn')
  for(let attempt=0;attempt<5;attempt++){
    const race=await request('/reports',s1,200,{...await create(s1),note:'并发撤回验证'})
    const send=(op,token,data)=>fetch(url+'/api/v1'+path(race)+'/'+op,{method:'POST',
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(data)})
    const results=await Promise.all([send('accept',admin,accept),send('withdraw',s1,reason)])
    assert.deepEqual(results.map(r=>r.status).sort(),[200,409])
    assert.equal(run("SELECT COUNT(*) FROM ci_report_event WHERE report_id="+race.id),"2")
    assert.equal((await request('/reports?status=withdrawn',s1)).items.some(row=>row.id===w.id),true)
  }
  console.log('PASS T12/T13: scoped intake, duplicate receipt, order candidates, link, private evidence, rejection, withdrawal race')
}

async function contractCheck() {
  const dependency=name=>require(path.join(root,'.vendor/spec-check/node_modules',name))
  const spec=await dependency('@apidevtools/swagger-parser').validate(path.join(root,'docs/openapi.json'))
  const ajv=new (dependency('ajv'))({strict:false,allErrors:true})
  dependency('ajv-formats')(ajv)
  const checked=new Set()
  const validate=(route,method,status,data)=>{
    const key=route.split('?')[0].replace(/\/\d+(?=\/|$)/g,'/{id}')
    const op=spec.paths[key]?.[method]
    assert.ok(op,'Missing endpoint '+method+' '+key)
    const response=op.responses[status].content['application/json'].schema
    assert.ok(ajv.validate(response,data),op.operationId+' '+ajv.errorsText())
    if(status===200)checked.add(op.operationId)
    return checked.size
  }
  validate.operationCount=Object.values(spec.paths).flatMap(path=>Object.values(path)).filter(op=>op.operationId).length
  return validate
}

async function testIntakePage(url,photo){
  let template,code
  global.Page=p=>{template=p}
  global.wx={
    ...mockStorage(),
    login:o=>o.success({code}),pageScrollTo(){},
    chooseMedia:o=>o.success({tempFiles:[{size:photo.length,tempFilePath:'test.png'}]}),
    async request(opts){
      if(opts.url.endsWith('/sessions/wechat')&&fixtures.has(opts.data.code))
        return opts.success({statusCode:200,data:fixtures.get(opts.data.code)})
      const res=await fetch(opts.url.replace('http://127.0.0.1:8080',url),{
        method:opts.method,headers:{...opts.header,'Content-Type':'application/json'},body:JSON.stringify(opts.data)
      })
      opts.success({statusCode:res.status,data:await res.json()})
    },
    async uploadFile(opts){
      const form=new FormData()
      form.append('requestId',opts.formData.requestId)
      form.append(opts.name,new Blob([photo],{type:'image/png'}),opts.filePath)
      const res=await fetch(opts.url.replace('http://127.0.0.1:8080',url),{method:'POST',headers:opts.header,body:form})
      opts.success({statusCode:res.status,data:await res.text()})
    }
  }
  const event=dataset=>({currentTarget:{dataset}})
  try{
    require('../miniprogram/pages/intake/index')
    const enter=async (scope,identity)=>{
      code=identity
      const page={...template,data:structuredClone(template.data),setData(d){Object.assign(this.data,d)}}
      await page.onLoad({scope})
      assert.equal(page.data.error,'')
      return page
    }
    const student=await enter('new','S1')
    assert.ok(student.data.locations.some(p=>p.id==='102'))
    student.select(event({field:'pointId',id:'102'}))
    student.select(event({field:'category',id:'passage'}))
    student.input({detail:{value:'小程序现场核对'}})
    await student.photo(event({}))
    await student.submit()
    assert.equal(student.data.error,'')
    const created=student.data.rows.find(r=>r.note==='小程序现场核对')
    assert.equal(created.canWithdraw,true)
    const admin=await enter('inbox','M1')
    assert.ok(admin.data.rows.some(r=>r.id===created.id))
    await admin.open(event({id:created.id}))
    assert.equal(admin.data.detail.canReview,true)
    const order=admin.data.orders.find(o=>o.originalNote==='东侧堆物')
    assert.ok(order,admin.data.error)
    admin.action(event({action:'link'}))
    admin.select(event({field:'orderId',id:order.id}))
    admin.input({detail:{value:'同一处堆物'}})
    await admin.submit()
    assert.equal(admin.data.notice,'已关联工单')
    await student.open(event({id:created.id}))
    assert.equal(student.data.detail.canWithdraw,false)
    assert.equal(student.data.detail.label,'已受理')
    assert.equal(student.data.detail.originalNote,undefined)
    console.log('PASS mobile report -> HTTP upload -> admin comparison and link -> student progress')
    // Create an independent issue so the API concurrency test can use its own unassigned order.
    await student.compose()
    student.select(event({field:'pointId',id:'102'}))
    student.select(event({field:'category',id:'other'}))
    student.input({detail:{value:'独立派单验证'}})
    await student.photo(event({}))
    await student.submit()
    const fresh=student.data.rows.find(r=>r.note==='独立派单验证')
    await admin.open(event({id:fresh.id}))
    admin.action(event({action:'accept'}))
    await admin.submit()
    assert.ok(admin.data.notice.includes('已创建工单'),admin.data.error)

    require('../miniprogram/pages/dispatch/index')
    const manager=await enter('managed','M1')
    // Match the visible order code. The list no longer carries the full source report.
    const found=manager.data.rows.find(o=>admin.data.notice==='已创建工单 '+o.code)
    assert.ok(found)
    await manager.open(event({id:found.id}))
    assert.equal(manager.data.operation,'assign')
    assert.equal(manager.data.detail.evidence[0].note,'独立派单验证')
    await manager.begin()
    manager.choose(event({field:'assigneeId',id:'3'}))
    manager.choose(event({field:'hours',id:'2'}))
    await manager.submit()
    assert.equal(manager.data.operation,'transfer',manager.data.error)
    const first=await enter('mine','W1')
    assert.ok(first.data.rows.some(o=>o.id===found.id))
    await first.open(event({id:found.id}))
    assert.equal(first.data.operation,'submit')
    const due=first.data.detail.due
    first.onHide()
    await manager.begin()
    manager.choose(event({field:'assigneeId',id:'4'}))
    manager.input({currentTarget:{dataset:{field:'reason'}},detail:{value:'晚班换人'}})
    await manager.submit()
    assert.equal(manager.data.detail.assigneeId,'4',manager.data.error)
    await first.onShow()
    assert.equal(first.data.detail,null)
    assert.ok(first.data.error)
    const next=await enter('mine','W2')
    await next.open(event({id:found.id}))
    assert.equal(next.data.detail.due,due)
    assert.equal(next.data.detail.evidence[0].note,'独立派单验证')
    for(const decision of ['return','approve']){
      await next.photo(event({}))
      assert.equal(next.data.error,'','上传 '+next.data.error)
      next.setData({reason:'照片已补齐'})
      await next.finishRound()
      assert.equal(next.data.detail?.status,'review','提交 '+next.data.error)
      await manager.read(found.id)
      assert.equal(manager.data.operation,'review')
      manager.setData({reason:decision==='return'?'请清理角落':''})
      await manager.finishRound(event({id:decision}))
      assert.equal(manager.data.error,'','复查 '+manager.data.error)
      await next.read(found.id)
      assert.equal(next.data.error,'','刷新 '+next.data.error)
    }
    assert.equal(next.data.detail.status,'closed')
    assert.equal(next.data.detail.rounds.length,2)
    // Drive both retirement actions through the real page and HTTP transport.
    const receipts=[]
    for(const note of ['移动端原单','移动端重复单']){
      await student.compose()
      student.select(event({field:'pointId',id:'101'}))
      student.select(event({field:'category',id:'other'}))
      student.input({detail:{value:note}})
      await student.photo(event({}))
      await student.submit()
      const source=student.data.rows.find(r=>r.note===note)
      await admin.open(event({id:source.id}))
      admin.action(event({action:'accept'}))
      await admin.submit()
      assert.ok(admin.data.notice.includes('已创建工单'),admin.data.error)
      receipts.push(admin.data.notice)
    }
    await manager.back()
    const [original,copy]=receipts.map(receipt=>manager.data.rows.find(o=>receipt==='已创建工单 '+o.code))
    assert.ok(original&&copy&&original.id!==copy.id)
    await manager.open(event({id:copy.id}))
    await manager.prepareRetire(event({id:'merge'}))
    assert.ok(manager.data.targets.some(o=>o.id===original.id))
    assert.ok(!manager.data.targets.some(o=>o.id===copy.id))
    manager.choose(event({field:'targetId',id:original.id}))
    manager.setData({reason:'重复工单'})
    wx.showModal=o=>o.success({confirm:true})
    await manager.retire()
    assert.equal(manager.data.detail.status,'void',manager.data.error)
    await manager.read(original.id)
    assert.equal(manager.data.detail.sources.length,2)
    assert.deepEqual(manager.data.detail.evidence.slice(0,2).map(item=>item.note).sort(),['移动端原单','移动端重复单'].sort())
    await manager.prepareRetire(event({id:'void'}))
    manager.setData({reason:'现场确认无隐患'})
    await manager.retire()
    assert.equal(manager.data.detail.status,'void',manager.data.error)
    console.log('PASS mobile HTTP merge -> two sources -> void')
    code='W1'
    const home={...require('../miniprogram/api/live'),...require('../miniprogram/pages/home/navigation'),data:{},
      setData(patch){
        for(const [key,value] of Object.entries(patch)){
          const row=/^messages\[(\d+)\]\.read$/.exec(key)
          if(row)this.data.messages[row[1]].read=value
          else this.data[key]=value
        }
      }}
    await home.startLive()
    await home.openInbox()
    assert.ok(home.data.unreadCount>0,home.data.messageError)
    const old=home.data.messages.find(n=>n.targetType==='order'&&n.targetId===found.id)
    assert.ok(old)
    await home.visitMessage(event({id:old.id}))
    assert.equal(home.data.messages.find(n=>n.id===old.id).read,true)
    assert.equal(home.data.inboxOpen,true)
    assert.equal(home.data.workKind,'')
    assert.equal(home.data.noticeId,old.id)
    assert.deepEqual(home.data.noticeSummary,{error:'记录已变更或无权查看'})
    await home.followMessage(event({id:old.id}))
    assert.equal(home.data.workKind,'dispatch')
    assert.equal(home.data.workTarget,String(old.targetId))
    const stale={...template,data:structuredClone(template.data),setData(d){Object.assign(this.data,d)}}
    await stale.onLoad({scope:home.data.workScope,noticeId:home.data.workTarget})
    assert.equal(stale.data.detail,null)
    assert.ok(stale.data.error.includes('无权'),stale.data.error)
    home.workHome()
    await home.refreshInbox()
    assert.equal(home.data.messages.find(n=>n.id===old.id).read,true)
    await home.readInbox()
    assert.equal(home.data.unreadCount,0,home.data.messageError)
    home.closeInbox()
    home.onUnload()
    console.log('PASS mobile HTTP inbox -> stale order denied -> personal mark all')
    console.log('PASS mobile HTTP dispatch -> transfer -> previous worker refresh denied -> new worker detail')
  }finally{delete global.Page;delete global.wx}
}

async function testDispatch(request,run,login,image,admin,outside,upload){
  const first=await login('W1'),second=await login('W2'),dual=await login('M2')
  const history=await request('/orders/620',admin)
  assert.deepEqual(history.rounds.map(r=>r.decision),['approve','return'])
  assert.deepEqual(history.rounds[0].fileIds,['905'])
  assert.equal(history.sources.length,2)
  assert.deepEqual(history.actions,[])
  await request('/orders/620',outside,403)
  await request('/orders/620',second,403)
  await request('/orders?scope=managed',first,403)
  assert.equal((await request('/orders?scope=mine',dual)).total,0)
  const list=await request('/orders?scope=managed&status=unassigned&size=100',admin)
  const target=list.items.find(o=>o.originalNote==='东侧堆物')
  const search='/orders?scope=managed&keyword='+encodeURIComponent(target.code.toLowerCase())
  assert.ok((await request(search,admin)).items.some(o=>o.id===target.id))
  assert.equal((await request(search,outside)).total,0)
  assert.equal((await request(search+'&to=2000-01-01',admin)).total,0)
  assert.ok((await request('/orders?scope=managed&keyword='+encodeURIComponent(target.pointName),admin)).items.some(o=>o.id===target.id))
  await request(search+'&from=2030-01-02&to=2030-01-01',admin,422)
  await request('/orders?scope=managed&keyword='+'x'.repeat(81),admin,422)
  assert.ok(target)
  const path='/orders/'+target.id
  const detail=await request(path,admin)
  assert.equal(detail.sources.length,3)
  assert.deepEqual(detail.actions,['assign','merge','void'])
  const candidates=await request('/assignees?role=worker&areaId='+detail.areaId,admin)
  assert.ok(candidates.items.some(w=>w.id==='3'))
  const dueAt=new Date(Date.now()+3600000).toISOString()
  const assign={assigneeId:'3',priority:'priority',dueAt,version:detail.version,requestId:randomUUID()}
  await request(path+'/assign',first,403,assign)
  await request(path+'/assign',outside,403,assign)
  await request(path+'/assign',admin,422,{...assign,assigneeId:'1'})
  await request(path+'/assign',admin,422,{...assign,dueAt:'2000-01-01T00:00:00Z'})
  await subscribe(request,first,'assign')
  const contenders=[admin,dual].map(token=>({token,body:{...assign,requestId:randomUUID()}}))
  const outcomes=await Promise.all(contenders.map(c=>request(path+'/assign',c.token,[200,409],c.body)))
  assert.equal(outcomes.filter(o=>o.status==='assigned').length,1)
  const win=outcomes.findIndex(o=>o.status==='assigned')
  const winner=contenders[win],loser=contenders[1-win]
  assert.equal(outcomes[1-win].code,'VERSION_CONFLICT')
  await request(path+'/assign',loser.token,409,loser.body)
  assert.deepEqual(await request(path+'/assign',winner.token,200,winner.body),outcomes[win])
  await request(path+'/assign',winner.token,409,{...winner.body,priority:'regular'})
  const original=await sent(request,first,'assign','W1',target.id)
  const assigned=await request(path,first)
  assert.equal(assigned.priority,'priority')
  assert.equal(Date.parse(assigned.dueAt),Date.parse(dueAt))
  assert.deepEqual(assigned.actions,['submit'])
  assert.ok((await request('/orders?scope=mine&status=assigned',first)).items.some(r=>r.id===target.id))
  assert.equal(assigned.sources[0].reporterId,undefined)
  const photo='/attachments/'+assigned.sources[0].fileIds[0]
  await request(photo,second,403)
  const transfer={assigneeId:'4',version:assigned.version,requestId:randomUUID(),reason:'换班交接'}
  await request(path+'/transfer',first,403,transfer)
  await request(path+'/transfer',admin,422,{...transfer,assigneeId:'3'})
  await request(path+'/transfer',admin,422,{...transfer,reason:' '})
  await request(path+'/transfer',admin,409,{...transfer,version:0})
  await request('/orders/621/transfer',admin,409,{...transfer,version:3})
  const link=(await request(photo,first)).url
  await image(link,first,200)
  await subscribe(request,second,'assign')
  const result=await request(path+'/transfer',admin,200,transfer)
  await sent(request,second,'assign','W2',target.id)
  await request(original,first,403)
  await image(link,first,403)
  assert.deepEqual(await request(path+'/transfer',admin,200,transfer),result)
  await request(path,first,403)
  await request(photo,first,403)
  await image((await request(photo,second)).url,second,200)
  const moved=await request(path,second)
  assert.equal(moved.version,detail.version+2)
  assert.equal(moved.dueAt,assigned.dueAt)
  assert.equal(moved.priority,assigned.priority)
  assert.equal(moved.assigneeId,'4')
  assert.equal(moved.events[0].oldAssigneeName,assigned.assigneeName)
  assert.equal(moved.events[0].assigneeName,moved.assigneeName)
  assert.equal(moved.events[0].reason,transfer.reason)
  assert.deepEqual((await request(path,admin)).actions,['transfer'])
  assert.equal(run("SELECT COUNT(*) FROM ci_order_event WHERE action IN ('assign','transfer') AND order_id="+target.id),'2')
  assert.equal(run("SELECT COUNT(*) FROM ci_notice WHERE target_type='order' AND event_key LIKE 'order-event:%' AND target_id="+target.id),'3')
  run('DELETE FROM ci_account_area WHERE account_role_id=14 AND area_id=2')
  await request(path,second,403)
  await request(photo,second,403)
  run('INSERT INTO ci_account_area(account_role_id,area_id) VALUES(14,2)')
  const submit=path+'/rounds'
  const body={requestId:randomUUID(),version:moved.version,note:'移走纸箱',fileIds:[await upload(second)]}
  await request(submit,null,401,body)
  await request(submit,first,403,body)
  await request(submit,second,422,{...body,fileIds:body.fileIds.concat(body.fileIds)})
  await request(submit,second,422,{...body,fileIds:body.fileIds.concat(await upload(first))})
  await subscribe(request,admin,'review')
  const r1=await request(submit,second,200,body)
  const reviewLink=await sent(request,admin,'review','M1',target.id)
  assert.equal(r1.roundNo,1)
  assert.deepEqual(await request(submit,second,200,body),r1)
  await request(submit,second,409,{...body,note:'不同内容'})
  const review=r=>'/rounds/'+r.roundId+'/review'
  const decision=(version,decision,reason)=>({version,requestId:randomUUID(),review:{decision,reason}})
  await request(review(r1),null,401,decision(r1.version,'approve'))
  await request(review(r1),admin,422,decision(r1.version,'return',' '))
  await request(review(r1),outside,403,decision(r1.version,'approve'))
  await image((await request('/attachments/'+body.fileIds[0],admin)).url,admin,200)
  const reject=decision(r1.version,'return','补拍远景')
  await subscribe(request,second,'returned')
  const returned=await request(review(r1),admin,200,reject)
  await sent(request,second,'returned','W2',target.id)
  await request(reviewLink,admin,403)
  // W5 adds one Web-originated assignment to the six mobile events.
  assert.equal(sends.length,process.argv.includes('--joint')?7:6)
  console.log('PASS WeChat push: takeover, report, assignment, transfer, review, return, owner and version checks')
  assert.equal(returned.status,'assigned')
  assert.deepEqual(await request(review(r1),admin,200,reject),returned)
  const again={...body,version:returned.version,requestId:randomUUID()}
  await request(submit,second,422,again)
  await subscribe(request,admin,'review')
  simulate='denied'
  const r2=await request(submit,second,200,{...again,fileIds:[await upload(second)]})
  await waitUntil(()=>run("SELECT COUNT(*) FROM ci_push_job WHERE state='failed' AND result_code=43101")==='1')
  simulate=''
  assert.equal(r2.roundNo,2)
  await request(review(r1),admin,409,decision(r2.version,'approve'))
  const votes=await Promise.all([request(review(r2),admin,[200,409],decision(r2.version,'approve')),
    request(review(r2),dual,[200,409],decision(r2.version,'return','继续清理'))])
  assert.equal(votes.filter(v=>v.code==='VERSION_CONFLICT').length,1)
  assert.equal(run('SELECT COUNT(*) FROM ci_review WHERE round_id='+r2.roundId),'1')
  const after=await request(path,admin)
  assert.equal(after.version,r2.version+1)
  assert.equal(after.rounds[1].reason,'补拍远景')
  assert.deepEqual(after.rounds[1].fileIds,body.fileIds)
  assert.equal(after.rounds.length,2)
  const student=await login('S1')
  const report=await request('/reports',student,200,{requestId:randomUUID(),pointId:'102',category:'other',
    note:'独立复查验证',fileIds:[await upload(student)]})
  await timeoutTest(request,run,admin,student,upload)
  const other=await request('/reports/'+report.id+'/accept',admin,200,{requestId:randomUUID(),version:report.version})
  const otherPath='/orders/'+other.id
  await request(otherPath+'/assign',admin,200,{...assign,assigneeId:'6',version:other.version,requestId:randomUUID()})
  const mine=await request(otherPath+'/rounds',dual,200,{...body,version:other.version+1,fileIds:[await upload(dual)]})
  assert.deepEqual((await request(otherPath,dual)).actions,[])
  await request(review(mine),dual,403,decision(mine.version,'approve'))
  const back=await request(review(mine),admin,200,decision(mine.version,'return','再拍一张'))
  const movedAgain=await request(otherPath+'/transfer',admin,200,{...transfer,version:back.version,requestId:randomUUID()})
  const final=await request(otherPath+'/rounds',second,200,{...body,version:movedAgain.version,fileIds:[await upload(second)]})
  await request(review(final),dual,403,decision(final.version,'approve'))
  const approve=decision(final.version,'approve')
  run("CREATE TRIGGER fail_review_notice BEFORE INSERT ON ci_notice FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='test rollback'")
  try{await request(review(final),admin,503,approve)}
  finally{run('DROP TRIGGER fail_review_notice')}
  assert.equal((await request(otherPath,admin)).status,'review')
  assert.equal(run('SELECT COUNT(*) FROM ci_review WHERE round_id='+final.roundId),'0')
  assert.equal((await request(review(final),admin,200,approve)).status,'closed')
  assert.equal((await request('/reports/'+report.id,student)).progress,'resolved')
  await testRetire(request,run,admin,outside,student,first,upload,assign)
  console.log('PASS T15-T18 transfer, photo ownership, rounds, historical separation and concurrent review')
  console.log('PASS dispatch: concurrent assignment, replay, transfer, evidence revocation, deadlines and history')
}

async function testRetire(request,run,admin,outside,student,worker,upload,assign){
  async function create(category='light',pointId='102'){
    const report=await request('/reports',student,200,{requestId:randomUUID(),pointId,category,
      note:'合并测试',fileIds:[await upload(student)]})
    const order=await request('/reports/'+report.id+'/accept',admin,200,{requestId:randomUUID(),version:report.version})
    return {...order,path:'/orders/'+order.id,report}
  }
  const a=await create(),b=await create(),c=await create('other'),d=await create('light','101')
  const body={requestId:randomUUID(),version:a.version,reason:'核对现场'}
  const merge={...body,targetOrderId:b.id,targetVersion:b.version}
  const path=a.path+'/merge'
  await request(path,worker,403,merge)
  await request(path,outside,403,merge)
  await request(path,admin,422,{...merge,targetOrderId:a.id})
  for(const targetOrderId of [c.id,d.id])await request(path,admin,409,{...merge,targetOrderId})
  await request(path,admin,409,{...merge,targetVersion:99})
  await request(path,admin,409,{...merge,version:99})
  run("CREATE TRIGGER fail_merge BEFORE INSERT ON ci_notice FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='test rollback'")
  try{await request(path,admin,503,merge)}finally{run('DROP TRIGGER fail_merge')}
  assert.deepEqual((await request(a.path,admin)).reportIds,[a.report.id])
  const result=await request(path,admin,200,merge)
  assert.equal(result.status,'void')
  assert.deepEqual(await request(path,admin,200,merge),result)
  await request(path,admin,409,{...merge,reason:'变更'})
  const from=await request(a.path,admin),to=await request(b.path,admin)
  assert.deepEqual(from.reportIds,[])
  assert.equal(from.events[0].targetCode,b.code)
  assert.equal(to.events[0].sourceCode,a.code)
  assert.deepEqual(to.reportIds,[a.report.id,b.report.id])
  assert.equal(to.version,b.version+1)
  assert.equal((await request('/reports/'+a.report.id,student)).progress,'accepted')
  await request(b.path+'/void',admin,409,body)
  const assigned=await request(b.path+'/assign',admin,200,{...assign,version:to.version,requestId:randomUUID()})
  await request(b.path+'/merge',admin,409,{...merge,targetOrderId:d.id,version:assigned.version})
  await request(b.path+'/void',admin,409,{...body,version:assigned.version})
  const v=c.path+'/void'
  await request(v,outside,403,body)
  await request(v,admin,422,{...body,reason:' '})
  const receipt=await request(v,admin,200,body)
  assert.deepEqual(await request(v,admin,200,body),receipt)
  assert.equal((await request('/reports/'+c.report.id,student)).progress,'rejected')
  const race=await Promise.all([request(d.path+'/void',admin,[200,409],body),
    request(d.path+'/assign',admin,[200,409],{...assign,requestId:randomUUID(),version:d.version})])
  assert.equal(race.filter(r=>r.code==='VERSION_CONFLICT').length,1)
  console.log('PASS T14 merge, event history, rollback, void and assignment race')
}

async function testNotices(request,run,login){
  const a=await login('S1'),b=await login('S2')
  const read='/notices/read'
  const mark=selection=>({requestId:randomUUID(),selection})
  await request('/notices',null,401)
  await request(read,null,401,mark({ids:['1']}))
  await request('/notices?size=101',a,422)
  const insert="INSERT IGNORE INTO ci_notice(recipient_id,event_key,title,target_type,target_id) VALUES(8,'t19','同一事件','report',810),(9,'t19','同一事件','report',812)"
  run(insert)
  run(insert)
  assert.equal(run("SELECT COUNT(*) FROM ci_notice WHERE event_key='t19'"),'2')
  const list=await request('/notices?unread=true&size=100',a)
  const other=await request('/notices?unread=true&size=100',b)
  assert.equal(list.items.filter(n=>n.title==='同一事件').length,1)
  const date=new Date(Date.parse(list.items.find(n=>n.title==='同一事件').createdAt)+28800000).toISOString().slice(0,10)
  const search='/notices?keyword='+encodeURIComponent('同一事件')+'&from='+date+'&to='+date
  assert.equal((await request(search+'&type=report',a)).total,1)
  assert.equal((await request(search+'&type=task',a)).total,0)
  await request('/notices?from=2030-01-02&to=2030-01-01',a,422)
  assert.equal(other.items.filter(n=>n.title==='同一事件').length,1)
  assert.ok(list.items.length>1&&list.items.every(n=>!n.read))
  assert.equal(list.total,(await request('/me',a)).unreadCount)
  assert.equal((await request('/notices?page=2&size=1',a)).items[0].id,list.items[1].id)
  const id=list.items[0].id,through=list.items[0].createdAt
  for(const selection of [{},{ids:[]},{ids:[id],through},{through:'2099-01-01T00:00:00Z'}])
    await request(read,a,422,mark(selection))
  await request(read,a,404,mark({ids:[id,other.items[0].id]}))
  assert.equal((await request('/notices?unread=true',a)).total,list.total)
  const one=mark({ids:[id]})
  const results=await Promise.all([request(read,a,200,one),request(read,a,200,one)])
  assert.deepEqual(results,[{changed:1},{changed:1}])
  await request(read,a,409,{...one,selection:{through}})
  assert.equal((await request(read,a,200,mark({ids:[id]}))).changed,0)
  assert.equal((await request('/notices?unread=false',a)).items[0].read,true)
  run("INSERT INTO ci_notice(recipient_id,event_key,title,target_type,target_id) VALUES(8,'t19-late','新消息','report',810)")
  const all=mark({through})
  const changed=await request(read,a,200,all)
  assert.equal(changed.changed,list.total-1)
  assert.deepEqual(await request(read,a,200,all),changed)
  const left=await request('/notices?unread=true',a)
  assert.equal(left.total,1)
  assert.equal(left.items[0].title,'新消息')
  const full=await request('/notices?size=100',a)
  assert.equal(full.unreadCount,left.total)
  assert.equal(full.total,list.total+1)
  assert.equal(full.items[0].id,left.items[0].id)
  assert.equal((await request(search+'&unread=true',a)).unreadCount,left.total)
  const beyond=await request('/notices?size=100&page=2',a)
  assert.deepEqual(beyond,{page:2,total:full.total,items:[],unreadCount:left.total})
  assert.equal((await request('/notices?unread=true',b)).total,other.total)
  console.log('PASS T19 personal inbox, duplicate event, scoped read, concurrent receipt, cutoff and pagination')
}

async function testStatistics(request,admin,inspector,outside){
  const query='areaId=2&from=2026-12-21&to=2026-12-21'
  const path='/statistics/overview?'+query
  const detail='/statistics/details?'+query
  const cut='2026-12-21T13:00:00Z'
  const at='&asOf='+cut
  await request(path,null,401)
  await request(path,inspector,403)
  await request(path,outside,403)
  await request(path.replace('areaId=2','areaId=3'),admin,403)
  await request(path.replace('areaId=2','areaId=1'),admin,403)
  await request(path.replace('to=2026-12-21','to=2026-12-20'),admin,422)
  await request(path+'&asOf=2099-01-01T00:00:00Z',admin,422)
  await request(detail+'&metric=dueTasks',admin,422)
  await request(detail+at+'&metric=other',admin,422)
  await request(detail+at+'&metric=dueTasks&size=101',admin,422)
  await request(detail+at+'&metric=dueTasks',outside,403)
  const snapshot=await request(path+at,admin)
  const expected={dueTasks:2,completedTasks:2,onTimeTasks:1,missedPoints:1,outstandingPoints:0,
    validOrders:2,closedOrders:1,overdueOrders:1,unassignedOrders:0}
  assert.equal(Date.parse(snapshot.asOf),Date.parse(cut))
  for(const [metric,count] of Object.entries(expected)){
    assert.equal(snapshot[metric],count,metric)
    const rows=await request(detail+'&asOf='+encodeURIComponent(snapshot.asOf)+'&metric='+metric,admin)
    assert.equal(rows.total,count,metric)
    assert.equal(rows.items.length,count)
    if(metric==='missedPoints')assert.deepEqual([rows.items[0].id,rows.items[0].taskId],['3003','300'])
    if(metric==='overdueOrders')assert.equal(rows.items[0].id,'621')
  }
  const second=await request(detail+at+'&metric=dueTasks&size=1&page=2',admin)
  assert.equal(second.items[0].id,'300')
  const before=await request(path+'&asOf=2026-12-21T12:00:00Z',admin)
  assert.equal(before.completedTasks,1)
  assert.equal(before.outstandingPoints,1)
  assert.equal(before.closedOrders,0)
  const pending=await request(path+'&asOf=2026-12-21T12:20:00Z',admin)
  assert.equal(pending.validOrders,3)
  assert.equal(pending.unassignedOrders,2)
  const floor=await request(path.replace('areaId=2','areaId=11')+at,admin)
  assert.equal(floor.validOrders,1)
  assert.equal(floor.dueTasks,0)
  const empty=await request(path.replaceAll('2026-12-21','2020-01-01'),admin)
  for(const metric of Object.keys(expected))assert.equal(empty[metric],0)
  console.log('PASS T20/T23 admin metrics, historical cutoff, area isolation, pagination, drilldown and empty day')
}
