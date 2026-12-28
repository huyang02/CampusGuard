// Only used against the temporary CampusGuard process started by verify-mysql.
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const seen=new Set()
const failures=new Map()
function check(response,client){
  const id=response.headers.get('x-trace-id')
  assert.match(id||'',/^[0-9a-f]{32}$/,'Missing server trace for '+client+' '+response.status)
  assert.ok(!seen.has(id),'Each HTTP request needs its own trace')
  seen.add(id)
  if(response.status>=400)failures.set(id,{client,status:response.status})
  return id
}
async function probe(url){
  const supplied='1234567890abcdef'.repeat(2)
  const requests=await Promise.all([1,2].map(()=>fetch(url+'/api/v1/me?probe=trace-private-query',{
    headers:{'X-Trace-Id':supplied,Authorization:'Bearer trace-private-auth'}
  })))
  for(const r of requests){
    assert.equal(r.status,401)
    assert.notEqual(check(r,'mobile'),supplied)
    await r.text()
  }
  for(const [suffix,status,expected] of [
    ['wechat',503],['empty',503],['number',503],['type',503],['code--1',503],['code-45011',503],
    ['code-40029',401,'SESSION_REQUIRED'],['code-40226',403,'WECHAT_DENIED']
  ]){
    const response=await fetch(url+'/api/v1/sessions/wechat',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({requestId:supplied,code:'trace-private-'+suffix})})
    check(response,'mobile')
    assert.equal(response.status,status,suffix)
    const body=await response.json()
    if(status===503)assert.deepEqual(body,{code:'SERVICE_UNAVAILABLE',message:'服务暂不可用，请稍后重试'})
    else assert.equal(body.code,expected)
    assert.ok(!JSON.stringify(body).includes('trace-private-'))
  }
}
function verify(work,run){
  const log=fs.readFileSync(path.join(work,'java.log'),'utf8')
  // Do not echo the log when a check fails.
  assert.ok(!/trace-private-|test rollback|js_code=|access_token=|Bearer /i.test(log),'Sensitive diagnostic data in test log')
  const lines=new Map()
  for(const line of log.split(/\r?\n/)){
    const match=/traceId=([0-9a-f]{32}) operation=\S+ status=(\d+)/.exec(line)
    if(match)lines.set(match[1],line)
  }
  const systems=new Set()
  for(const [id,{client,status}] of failures){
    const line=lines.get(id)
    assert.ok(line?.includes(' status='+status+' '),'No matching '+client+' log for '+id+' HTTP '+status)
    if(status===503){
      const external=line.includes('category=external')
      assert.ok(line.includes(external?'WARN':'ERROR')&&line.includes('SERVICE_UNAVAILABLE')&&/ at \w+\.\w+:\d+/.test(line),
        'Missing safe application stack for '+id)
      systems.add(external?'external':client)
    }
  }
  assert.ok(systems.has('mobile'))
  assert.ok(systems.has('external'))
  if(process.argv.includes('--web'))assert.ok(systems.has('web'))
  assert.ok(/traceId=[0-9a-f]{32} operation=support.config.read/.test(log))
  const unknown=run("SELECT id FROM ci_push_job WHERE state='unknown' ORDER BY id DESC LIMIT 1")
  assert.ok(unknown&&log.includes('operation=push.unknown jobId='+unknown+' '),'Cannot correlate uncertain delivery')
  console.log('PASS unique trace IDs for '+seen.size+' requests, '+failures.size+' failures matched, safe stacks and push diagnostics')
}
module.exports={check,probe,verify}
