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
  assert.equal(run("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE()"),'26')
  console.log('PASS 26 tables')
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
  assert.equal(query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='rycheck'","rycheck"),'57')
  console.log('PASS 57 tables in rycheck')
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
  const stub=http.createServer((req,res)=>{
    const code=new URL(req.url,'http://localhost').searchParams.get('js_code')
    res.end(JSON.stringify({openid:'fixture-'+code}))
  })
  await new Promise(resolve=>stub.listen(0,'127.0.0.1',resolve))
  try {
    const redis=start(path.join(root,'.vendor/redis-server-5.0.14.1-windows-amd64.exe'),['--bind','127.0.0.1','--port','36379','--save',''])
    await delay(1000)
    assert.equal(redis.exitCode,null)
    const url='http://127.0.0.1:38197'
    const app=start('java',['-Dfile.encoding=UTF-8','-jar',path.join(root,'server/campus-api/target/campus-api.jar'),
      '--server.port=38197','--spring.data.redis.port=36379','--spring.datasource.username=campus_guard',
      '--spring.datasource.url=jdbc:mysql://127.0.0.1:'+port+'/campuscheck?connectionTimeZone=UTC&forceConnectionTimeZoneToSession=true',
      '--campus.public-origin='+url,'--campus.preview-seconds=4','--campus.photos=./photos','--campus.photos-cleanup-ms=500','--campus.missed.delay-ms=700','--campus.missed.initial-ms=500','--campus.dispatch.delay-ms=700','--campus.dispatch.initial-ms=500','--campus.integration-port='+stub.address().port,'--campus.wechat.appid=','--campus.wechat.secret='],
      {CAMPUS_QR_KEY:randomUUID(),CAMPUS_DB_PASSWORD:apiPassword,SPRING_DATASOURCE_PASSWORD:apiPassword})
    for(let i=0;i<180 && app.exitCode===null;i++){
      await delay(1000)
      try{if(await (await fetch(url)).text()==='CampusGuard')break}catch{}
    }
    assert.equal(app.exitCode,null,'CampusGuard startup failed')
    const validate=process.argv.includes('--contract')?await contractCheck():null
    let validated=0
    async function request(route,token,status=200,body){
      const response=await fetch(url+'/api/v1'+route,{method:body?'POST':'GET',
        headers:{Authorization:'Bearer '+(token||''),'Content-Type':'application/json'},body:JSON.stringify(body)})
      const data=await response.json()
      assert.equal(response.status,status,route+' '+(data.code||response.status))
      if(validate)validated=validate(route,body?'post':'get',status,data)
      return data
    }
    const login=async(code,status)=> (await request('/sessions/wechat',null,status,{code,requestId:randomUUID()})).sessionToken
    await request('/me',null,401)
    const applicant=await login('unknown')
    assert.equal((await request('/me',applicant)).binding,'unbound')
    await request('/tasks',applicant,403)
    assert.ok((await request('/bindings/organizations',applicant)).find(a=>a.id==='2'))
    const admin=await login('M1'), outside=await login('M3')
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
    const approved=await login('unknown')
    assert.equal((await request('/me',approved)).id,'99')
    assert.equal((await request('/tasks',approved)).total,0)
    console.log('PASS binding application, scope, rejection, retry, approval, session renewal')
    const i=await login('I1'),other=await login('I2'),m=await login('M1')
    assert.deepEqual((await request('/me',m)).grants,[{role:'admin',areaId:'2'},{role:'inspector',areaId:'3'}])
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
    assert.equal((await request('/tasks/600',m)).total,1)
    await request('/tasks/600?scope=managed',m,403)
    assert.equal((await request(day+'&scope=managed',m)).total,1)
    await testMobile(url)
    await testPlans(request,run,m,i,outside,url)
    {
      const photo=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')
      const upload=async(token,key,bytes,status=200)=>{
        const form=new FormData()
        form.append('requestId',key)
        form.append('file',new Blob([bytes],{type:'image/png'}),'test.png')
        const response=await fetch(url+'/api/v1/attachments',{method:'POST',headers:{Authorization:'Bearer '+token},body:form})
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
      run('DELETE FROM ci_account_area WHERE account_role_id=15 AND area_id=2')
      await image(adminPreview.url,m,403)
      console.log('PASS preview: uploaded, expired, linked, session isolation, wrong ticket, jurisdiction revoked')
      console.log('PASS photo: authentication, scope, format, size, concurrent retry, conflict, expiration')
    }
    if(validate){assert.equal(validated,31); console.log('PASS OpenAPI responses: '+validated+' endpoints')}
    run("UPDATE ci_account SET binding='disabled' WHERE id=2")
    await request('/me',other,401)
    console.log('PASS CampusGuard M1 HTTP: simulated WeChat, grants, dates, ownership, snapshots, revocation')
  } finally {stub.close()}
}

async function testMobile(url) {
  let offline=false
  global.wx={
    login:({success})=>success({code:'I1'}),
    async request(opts){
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
    await first.refreshBinding()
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
  const plan=await write('/plans',weekly)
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
    login:({success})=>success({code:'I1'}),
    async request(opts){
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
    const scan={requestId:randomUUID(),qrContent:first.qrContent,version:point.version}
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
    const next=await write('/points/101/reissue',{version:first.version,reason:'测试换码'})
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
  const body={...post,version:point.version,items:[a,b]}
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
  for(const id of ['5002','5003']){
    const checked=await scan(id)
    if(id==='5002')await send({...body,version:checked.version},422,inspector,id)
    const success=await send({...post,version:checked.version},200,inspector,id)
    assert.deepEqual(success.reports,[])
  }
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

async function testChangePage(url,run,i,admin,other){
  run(`INSERT INTO ci_task(id,plan_id,area_id,service_date,shift_key,start_at,due_at)
        VALUES(701,1,2,CURDATE(),'PAGE',UTC_TIMESTAMP()-INTERVAL 1 HOUR,UTC_TIMESTAMP()+INTERVAL 2 HOUR);
      INSERT INTO ci_task_point(id,task_id,point_id,assignee_id,seq,snapshot_json)
        SELECT 7011,701,point_id,1,seq,snapshot_json FROM ci_task_point WHERE id=5001;`)
  global.wx={
    showToast(){},getStorageSync(){},
    async request(opts){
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

async function contractCheck() {
  const dependency=name=>require(path.join(root,'.vendor/spec-check/node_modules',name))
  const spec=await dependency('@apidevtools/swagger-parser').validate(path.join(root,'docs/openapi.json'))
  const ajv=new (dependency('ajv'))({strict:false,allErrors:true})
  dependency('ajv-formats')(ajv)
  const checked=new Set()
  return (route,method,status,data)=>{
    const key=route.split('?')[0].replace(/\/\d+(?=\/|$)/g,'/{id}')
    const op=spec.paths[key]?.[method]
    assert.ok(op,'Missing endpoint '+method+' '+key)
    const response=op.responses[status].content['application/json'].schema
    assert.ok(ajv.validate(response,data),op.operationId+' '+ajv.errorsText())
    if(status===200)checked.add(op.operationId)
    return checked.size
  }
}
