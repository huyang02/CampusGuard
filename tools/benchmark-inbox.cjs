// Only called by verify-mysql on its private instance. Keep the same rows and HTTP query.
const assert=require('node:assert/strict')
module.exports=async function({run,request,login,read}){
  assert.equal(run('SELECT DATABASE()'),'campuscheck')
  const token=await login('S1')
  run("INSERT INTO ci_notice(recipient_id,event_key,title,target_type,target_id,created_at,read_at) "+
    "WITH RECURSIVE seq(n) AS (SELECT 0 UNION ALL SELECT n+1 FROM seq WHERE n<99) "+
    "SELECT 8,CONCAT('fixture-',a.n,'-',b.n),'测试消息','report',810,"+
    "UTC_TIMESTAMP()-INTERVAL a.n SECOND,IF(MOD(b.n,2)=0,NULL,UTC_TIMESTAMP()) FROM seq a CROSS JOIN seq b")
  run('ALTER TABLE ci_notice DROP INDEX ix_notice_timeline')
  const counters=()=>run("SELECT SUM(COUNT_STAR),SUM(SUM_ROWS_EXAMINED),SUM(SUM_SORT_ROWS) "+
    "FROM performance_schema.events_statements_summary_by_digest WHERE SCHEMA_NAME=DATABASE() "+
    "AND DIGEST_TEXT LIKE 'SELECT %targetType%targetId%readAt%'").split('\t').map(Number)
  async function measure(){
    run('ANALYZE TABLE ci_notice')
    const explain=run("EXPLAIN ANALYZE SELECT /*+ INDEX(n ix_notice_timeline) */ n.id FROM ci_notice n WHERE n.recipient_id=8 ORDER BY n.created_at DESC,n.id DESC LIMIT 20 OFFSET 0")
    console.log(explain.match(/(?:ix_\w+|sort|rows=\d+ loops=\d+)/gi))
    const io=()=>Number(run("SELECT COUNT_FETCH FROM performance_schema.table_io_waits_summary_by_table WHERE OBJECT_SCHEMA=DATABASE() AND OBJECT_NAME='ci_notice'"))
    const first=await request('/notices?size=20',token)
    assert.ok(first.total>=10000)
    const before=counters(),reads=io()
    for(let i=0;i<10;i++)assert.deepEqual(await request('/notices?size=20',token),first)
    const [queries,examined,sorted]=counters().map((n,i)=>n-before[i])
    assert.equal(queries,10)
    const fetches=io()-reads
    console.log('10 first pages:',{examined,sorted,fetches})
    return {first,examined,sorted,fetches}
  }
  const old=await measure()
  for(let n=0;n<2;n++)run(read('sql/29_notice_timeline.sql'))
  const current=await measure()
  assert.deepEqual(current.first,old.first)
  assert.ok(current.fetches<old.fetches)
  assert.ok(current.sorted<=200)
  console.log('PASS inbox timeline on 10000 mixed notices')
}
