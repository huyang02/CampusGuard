// Runs exclusively on verify-mysql's disposable instance. Measure successful first scans.
const assert=require('node:assert/strict')
const {randomUUID}=require('node:crypto')

module.exports=async function benchmark({run,request,login}){
  const admin=await login('M1'), inspector=await login('I1')
  run(`
    INSERT INTO ci_point(id,area_id,code,label)
    WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n<100)
    SELECT 9000+n,11,CONCAT('BENCH-',n),CONCAT('Point ',n) FROM seq;
    INSERT INTO ci_task(id,plan_id,area_id,service_date,shift_key,start_at,due_at)
    VALUES(900,1,2,UTC_DATE(),'BENCH',UTC_TIMESTAMP()-INTERVAL 1 HOUR,UTC_TIMESTAMP()+INTERVAL 1 HOUR);
    INSERT INTO ci_task_point(id,task_id,point_id,assignee_id,seq,snapshot_json)
    SELECT 10000+p.id,900,p.id,1,p.id-9000,
      JSON_OBJECT('name',p.label,'templateVersionId','11','items',v.items_json)
    FROM ci_point p JOIN ci_template_version v ON v.id=11 WHERE p.id BETWEEN 9001 AND 9100;
  `)
  const details=async()=>(await request('/tasks/900',inspector)).points
  const points=await details()
  assert.equal(points.length,100)
  const scans=[]
  for(const point of points){
    const {qrContent}=await request('/points/'+point.pointId+'/reissue',admin,200,
      {requestId:randomUUID(),version:0,reason:'隔离测试'})
    scans.push({requestId:randomUUID(),version:point.version,qrContent})
  }
  // Only the scoped point reads use the allowed/visible CTE during the timed loop.
  const counters=()=>run(`SELECT SUM(COUNT_STAR),SUM(SUM_ROWS_SENT),SUM(SUM_ROWS_EXAMINED)
    FROM performance_schema.events_statements_summary_by_digest
    WHERE SCHEMA_NAME=DATABASE() AND DIGEST_TEXT LIKE 'WITH RECURSIVE %allowed%visible%'`).split('\t').map(Number)
  const warmup=20, times=[], results=[]
  let before
  for(const [i,point] of points.entries()){
    if(i===warmup)before=counters()
    const start=performance.now()
    const result=await request('/task-points/'+point.id+'/verify',inspector,200,scans[i])
    if(i>=warmup)times.push(performance.now()-start)
    assert.equal(result.id,point.id)
    assert.equal(result.status,'verified')
    assert.equal(result.version,point.version+1)
    results.push(result)
  }
  const [queries,sent,examined]=counters().map((value,i)=>value-before[i])
  assert.deepEqual(await details(),results)
  assert.equal(queries,times.length*2,'Expected scoped reads before and after each scan')
  times.sort((a,b)=>a-b)
  const ms=q=>times[Math.ceil(times.length*q)-1].toFixed(2)
  console.log('100 scans with matching detail. Timed scans:',times.length,
    'HTTP p50/p95 ms:',ms(.5),ms(.95),'point queries:',queries,'rows sent:',sent,'examined:',examined)
  assert.equal(sent,queries,'Single-stop reads must return only the scanned stop')
  console.log('PASS one row per scoped read')
}
