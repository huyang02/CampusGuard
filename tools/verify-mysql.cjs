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
