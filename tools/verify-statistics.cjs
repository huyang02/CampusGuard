// Only on the disposable database used by verify-mysql.
const assert=require('node:assert/strict')

module.exports=async function({call,run,request,m}){
  const range='?areaId=2&from=2026-12-21&to=2026-12-21'
  const overview='/statistics/overview'+range
  const details='/statistics/details'+range
  const cut='&asOf=2026-12-21T13:00:00Z'
  const tasks=details+cut+'&metric=dueTasks'
  await call(overview,403)
  await call(tasks,403)
  run("INSERT INTO sys_menu(menu_id,menu_name,perms,menu_type) VALUES(2100,'Statistics','campus:statistics:read','F'); INSERT INTO sys_role_menu VALUES(101,2100)")
  for(const path of [overview,tasks]){
    for(const id of [1,3])await call(path.replace('areaId=2','areaId='+id),403)
    await call(path.replace('to=2026-12-21','to=2026-12-20'),422)
  }
  await call(overview+'&asOf=2099-01-01T00:00:00Z',422)
  await call(details+'&metric=dueTasks',422)
  await call(tasks+'&size=101',422)
  await call(details+cut+'&metric=unknown',422)
  const snapshot=await call(overview+cut)
  assert.deepEqual(snapshot,await request(overview+cut,m))
  assert.equal(snapshot.missedPoints,1)
  assert.equal(snapshot.outstandingPoints,0)
  assert.equal((await call(overview+'&asOf=2026-12-21T12:00:00Z')).outstandingPoints,1)
  for(const metric of Object.keys(snapshot).filter(k=>k!=='asOf')){
    const path=details+'&asOf='+encodeURIComponent(snapshot.asOf)+'&metric='+metric
    const data=await call(path)
    assert.equal(data.total,snapshot[metric])
    assert.deepEqual(data,await request(path,m))
  }
  assert.equal((await call(tasks+'&page=2&size=1')).items[0].id,'300')
  const empty=await call(overview.replaceAll('2026-12-21','2020-01-01'))
  assert.ok(Object.entries(empty).every(([k,n])=>k==='asOf'||n===0))
  run("UPDATE sys_menu SET status='1' WHERE menu_id=2100")
  await call(tasks,403)
  run("UPDATE sys_menu SET status='0' WHERE menu_id=2100")
  console.log('PASS statistics: scoped grants, cutoff, nine metrics match mobile, empty day, paging and revocation')
}
