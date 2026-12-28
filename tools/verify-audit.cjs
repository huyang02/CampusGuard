// Only run against the disposable integration schema.
const assert=require('node:assert/strict')
module.exports=async function({call,run}){
  const path='/audit?kind=order&number=A201'
  await call(path,403)
  run("INSERT INTO sys_menu(menu_id,menu_name,perms,menu_type) VALUES(2110,'Audit','campus:audit:read','F'); INSERT INTO sys_role_menu VALUES(101,2110)")
  const history=await call(path)
  assert.equal(history.total,5)
  assert.deepEqual(history.items.map(x=>x.action),['approve','submit','return','submit','assign'])
  assert.equal(history.items[0].actorId,'5')
  assert.equal(history.items[0].at,'2026-12-21T12:55:00Z')
  assert.equal(history.items[0].after,'closed')
  const at='&asOf='+encodeURIComponent(history.asOf)
  assert.deepEqual((await call('/audit?kind=order&number=620'+at)).items,history.items)
  assert.deepEqual((await call(path+at+'&page=2&size=2')).items,history.items.slice(2,4))
  const beyond=await call(path+at+'&page=9&size=2')
  assert.equal(beyond.total,5)
  assert.deepEqual(beyond.items,[])
  assert.equal((await call(path+'&asOf=2026-12-21T12:35:00Z')).total,3)
  assert.equal((await call(path+'&from=2026-12-22')).total,0)
  assert.equal((await call('/audit?kind=order&number=A20')).total,0)
  assert.equal((await call('/audit?kind=task&number=600')).total,0)
  const task=await call('/audit?kind=task&number=300')
  const missed=task.items.find(x=>x.action==='missed')
  assert.equal(missed.taskPointId,'3003')
  assert.equal(missed.actorId,undefined)
  assert.ok(task.items.some(x=>x.action==='inspect'))
  // Every single-kind projection must agree with the combined history at one cutoff.
  async function collect(kind){
    const entries=[]
    for(let page=1;;page++){
      const data=await call('/audit?size=100&page='+page+at+(kind?'&kind='+kind:''))
      assert.equal(data.asOf,history.asOf)
      entries.push(...data.items)
      if(entries.length===data.total)return entries
      assert.ok(data.items.length&&entries.length<data.total)
    }
  }
  const all=await collect()
  const kinds=new Set(all.map(e=>e.kind))
  assert.equal(kinds.size,10)
  for(const kind of kinds){
    const selected=await collect(kind)
    const expected=all.filter(e=>e.kind===kind)
    assert.equal(selected.length,expected.length,kind)
    assert.ok(require('node:util').isDeepStrictEqual(selected,expected),'history differs for '+kind)
  }
  for(const k of ['plan','area','point','route','template','report','binding','person']){
    const data=await call('/audit?kind='+k+'&size=100')
    assert.ok(data.total>0,k)
    assert.ok(data.items.every(x=>x.kind===k))
    if(k==='plan')for(const action of ['editPlan','resumePlan'])assert.ok(data.items.some(x=>x.action===action),action)
    assert.doesNotMatch(JSON.stringify(data),/qrContent|snapshot|requestId|personNo|reason|payload|W3-00001|UNMATCHED/i)
  }
  const grants=await call('/audit?kind=person')
  assert.ok(grants.items.some(x=>x.action==='createPerson'&&x.before==='0'&&x.after==='2'))
  assert.ok(grants.items.some(x=>x.action==='disablePerson'&&x.before==='1'&&x.after==='0'))
  assert.ok(grants.items.some(x=>x.before==='1'&&x.after==='2'))
  const mixed=grants.items[0].objectId
  run("INSERT INTO ci_request_log(user_id,operation,request_id,payload_summary,result_id,response_snapshot) VALUES(5,'grantPerson/"+mixed+"','scope-test','fixture',"+mixed+",JSON_OBJECT('before',JSON_ARRAY(JSON_OBJECT('areaId','3')),'after',JSON_ARRAY(JSON_OBJECT('areaId','2'))))")
  assert.equal((await call('/audit?kind=person')).total,grants.total,'outside grant before change')
  run("UPDATE ci_request_log SET response_snapshot=JSON_OBJECT('before',JSON_ARRAY(JSON_OBJECT('areaId','2')),'after',JSON_ARRAY(JSON_OBJECT('areaId','2'),JSON_OBJECT('areaId','3'))) WHERE request_id='scope-test'")
  assert.equal((await call('/audit?kind=person')).total,grants.total,'outside grant after change')
  for(const arg of ['kind=unknown','page=0','size=101','from=2026-12-22&to=2026-12-21','asOf=2099-01-01T00:00:00Z'])await call('/audit?'+arg,422)
  run("UPDATE sys_menu SET status='1' WHERE menu_id=2110")
  await call(path,403)
  run("UPDATE sys_menu SET status='0' WHERE menu_id=2110")
  console.log('PASS audit: ten kinds, exact object history, scoped grants, cutoff, paging, redaction and revocation')
}
