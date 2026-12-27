// Only invoked after verify-mysql has stopped its disposable CampusGuard JVM.
const assert=require('node:assert/strict')
const {execFileSync}=require('node:child_process')
const {createHash,randomUUID}=require('node:crypto')
const fs=require('node:fs')
const path=require('node:path')

const digest=bytes=>createHash('sha256').update(bytes).digest('hex')
const keyPattern=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/

// MySQL 8 can spell an inherited charset explicitly after re-import.
function schemaAndRows(bytes){
  return digest(bytes.toString('utf8').replace(/^(  `\w+` [^\r\n]*?) CHARACTER SET utf8mb4 COLLATE utf8mb4_/gm,'$1 COLLATE utf8mb4_'))
}

function prepareFixtures(run,dir){
  // 02_demo contains only metadata. Materialize exactly those six placeholders,
  // leaving every real upload and its original database record untouched.
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')
  assert.equal(run("SELECT COUNT(*) FROM ci_attachment WHERE id BETWEEN 901 AND 906 AND storage_key LIKE 'demo/%'"),'6')
  for(let id=901;id<=906;id++){
    const key=randomUUID()
    fs.writeFileSync(path.join(dir,key),png,{flag:'wx'})
    run("UPDATE ci_attachment SET storage_key='"+key+"',size_bytes="+png.length+" WHERE id="+id)
  }
  // Undo the last permission revocations in the integration suite before the cutoff.
  run('INSERT INTO ci_account_area(account_role_id,area_id) VALUES(15,2); UPDATE ci_account SET sys_user_id=101 WHERE id=5')
}

function inventory(sql,dir){
  assert.equal(sql(`SELECT COUNT(*) FROM ci_attachment_ref r
    LEFT JOIN ci_attachment f ON f.id=r.file_id
    LEFT JOIN ci_item_result i ON r.owner_type='item' AND i.id=r.owner_id
    LEFT JOIN ci_report p ON r.owner_type='report' AND p.id=r.owner_id
    LEFT JOIN ci_task_event e ON r.owner_type='task_event' AND e.id=r.owner_id
    LEFT JOIN ci_repair_round t ON r.owner_type='round' AND t.id=r.owner_id
    WHERE f.id IS NULL OR f.status<>'bound' OR COALESCE(i.id,p.id,e.id,t.id) IS NULL`),'0','dangling evidence')
  assert.equal(sql(`SELECT COUNT(*) FROM ci_attachment f WHERE status='bound'
    AND NOT EXISTS(SELECT 1 FROM ci_attachment_ref r WHERE r.file_id=f.id)`),'0','unreferenced bound file')
  const rows=sql("SELECT id,storage_key,size_bytes FROM ci_attachment WHERE status<>'expired' ORDER BY id")
  const files=rows.split('\n').map(row=>{
    const [id,key,size]=row.split('\t')
    assert.match(key,keyPattern)
    const file=path.join(dir,key)
    assert.ok(fs.lstatSync(file).isFile(),'invalid file '+id)
    const data=fs.readFileSync(file)
    assert.equal(data.length,Number(size),'size '+id)
    return {id,key,size,sha256:digest(data)}
  })
  assert.deepEqual(fs.readdirSync(dir).sort(),files.map(f=>f.key).sort(),'photo directory mismatch')
  return files
}

function checkBackup(dir,manifest){
  for(const {key,sha256} of manifest){
    const file=path.join(dir,key)
    assert.ok(fs.lstatSync(file).isFile())
    assert.equal(digest(fs.readFileSync(file)),sha256,'backup checksum '+key)
  }
}

module.exports=async function({work,run,query,read,client,opts,password,bootApi,checkWebRestore,request,wxLogin,m}){
  const source=path.join(work,'photos'),backup=path.join(work,'backup'),target=path.join(work,'restored-photos')
  fs.mkdirSync(backup)
  fs.mkdirSync(target)
  prepareFixtures(run,source)
  const dump=db=>execFileSync('mysqldump',[...client.filter(x=>x!=='-NB'),'--single-transaction',
    '--no-tablespaces','--skip-comments','--skip-add-drop-table','--order-by-primary','--hex-blob',
    '--set-gtid-purged=OFF',db],{...opts,encoding:'buffer',maxBuffer:32*1024*1024,env:{...process.env,MYSQL_PWD:password}})
  const files=inventory(run,source)
  assert.ok(files.length>6,'missing API uploads')
  const metrics=read('sql/03_metrics.sql')
  const expected=run(metrics)
  const data=dump('campuscheck')
  const sqlFile=path.join(backup,'database.sql')
  fs.writeFileSync(sqlFile,data)
  for(const {key} of files)fs.copyFileSync(path.join(source,key),path.join(backup,key))
  const manifest=[{key:'database.sql',sha256:digest(data)},...files]
  checkBackup(backup,manifest)

  // Test failures on copies only. Refuse to start the JVM until both checks pass.
  const probe=path.join(backup,files[0].key)
  const bytes=fs.readFileSync(probe)
  fs.renameSync(probe,probe+'.missing')
  assert.throws(()=>checkBackup(backup,manifest),{code:'ENOENT'})
  fs.renameSync(probe+'.missing',probe)
  fs.writeFileSync(probe,Buffer.alloc(bytes.length))
  assert.throws(()=>checkBackup(backup,manifest),/backup checksum/)
  fs.writeFileSync(probe,bytes)
  checkBackup(backup,manifest)
  console.log('PASS recovery: missing and same-size corrupted photo rejected')

  query('CREATE DATABASE campusrestore CHARACTER SET utf8mb4')
  const restored=sql=>query("SET time_zone='+00:00';\n"+sql,'campusrestore')
  restored(fs.readFileSync(sqlFile,'utf8'))
  for(const {key} of files)fs.copyFileSync(path.join(backup,key),path.join(target,key))
  const tables=run('SHOW TABLES').split('\n')
  assert.equal(tables.filter(t=>t.startsWith('ci_')).length,33,'30 initial + 2 route tables + personnel transfers')
  assert.equal(tables.filter(t=>t.startsWith('sys_')).length,5,'Web authorization tables')
  assert.deepEqual(restored('SHOW TABLES').split('\n'),tables)
  assert.equal(schemaAndRows(dump('campusrestore')),schemaAndRows(data),'restored schema and data')
  assert.deepEqual(inventory(restored,target),files)
  assert.equal(restored(metrics),expected)
  const refs=restored('SELECT COUNT(*) FROM ci_attachment_ref')
  console.log('PASS recovery:',tables.length,'tables,',files.length,'photos,',refs,'references, matching SQL metrics')
  // Database accounts are instance-level, outside the application dump.
  const grants=query("SHOW GRANTS FOR 'campus_guard'@'127.0.0.1'").split('\n')
  for(const grant of grants){
    if(grant.includes('`campuscheck`.'))query(grant.replace('`campuscheck`.','`campusrestore`.'))
  }
  await bootApi('campusrestore','restored-photos',1)
  await request('/me',m,401)
  // Redis tokens are gone, but unexpired login events still require confirmation.
  async function signIn(code){
    const conflict=await wxLogin(code,409)
    assert.equal(conflict.code,'SESSION_ACTIVE')
    const body={challenge:conflict.challenge}
    const login=await request('/sessions/confirm',null,200,body)
    await request('/sessions/confirm',null,409,body)
    return login.sessionToken
  }
  const admin=await signIn('M1')
  const outside=await signIn('M3')
  const route='/statistics/overview?areaId=2&from=2026-12-21&to=2026-12-21&asOf=2026-12-21T13:00:00Z'
  const snapshot=await request(route,admin)
  assert.equal(snapshot.completedTasks,2)
  const photos=new Map()
  for(const id of ['901','904','905']){
    const link='/attachments/'+id
    // A denied inspection is explicit. Hidden repair material has no readable owner.
    await request(link,outside,id==='901'?403:404)
    const {url}=await request(link,admin)
    const res=await fetch(url,{headers:{Authorization:'Bearer '+admin}})
    assert.equal(res.status,200)
    const image=Buffer.from(await res.arrayBuffer())
    assert.equal(digest(image),files.find(f=>f.id===id).sha256)
    photos.set(id,image)
  }
  await checkWebRestore({route,snapshot},photos)
  console.log('PASS recovery: fresh sessions, scope, A201 evidence, two rounds, five events and Web/mobile statistics')
}
