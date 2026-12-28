// Only on the disposable database used by verify-mysql.
const assert=require('node:assert/strict')

const {execFileSync}=require('node:child_process')
const path=require('node:path')
function checkWorkbook(bytes,expected,day){
  const cells=JSON.parse(execFileSync('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',
    path.join(__dirname,'read-statistics-xlsx.ps1')],{input:bytes.toString('base64'),encoding:'utf8',windowsHide:true}))
  assert.match(cells.A2,/教学楼 A 栋.*#2/)
  assert.ok(cells.A3.includes(day+' 至 '+day))
  assert.ok(cells.A3.includes(new Date(Date.parse(expected.asOf)+28800000).toISOString().slice(0,23).replace('T',' ')))
  for(const [r,key] of Object.entries({11:'dueTasks',12:'completedTasks',13:'onTimeTasks',14:'missedPoints',
    15:'outstandingPoints',18:'validOrders',19:'closedOrders',20:'overdueOrders',21:'unassignedOrders'})){
    assert.equal(cells['B'+r],expected[key])
  }
  for(const [r,n,d] of [[6,12,11],[7,13,11],[8,19,18]]){
    const a=cells['B'+n],b=cells['B'+d]
    assert.equal(cells['B'+r],b?a/b:'—')
    assert.equal(cells['C'+r],a+' / '+b)
  }
  assert.equal(Object.keys(cells).length,64)
  assert.doesNotMatch(JSON.stringify(cells),/CG-R-|A201|林澈|方桐|教学楼 B 栋|personNo|assignee/i)
}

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
    const beyond=path+'&page=1000&size=100'
    assert.deepEqual(await call(beyond),{page:1000,total:snapshot[metric],items:[]})
  }
  assert.equal((await call(tasks+'&page=2&size=1')).items[0].id,'300')
  const empty=await call(overview.replaceAll('2026-12-21','2020-01-01'))
  assert.ok(Object.entries(empty).every(([k,n])=>k==='asOf'||n===0))
  const input=({asOf,...counts},day)=>({areaId:'2',asOf,from:day,to:day,counts})
  const post=(body,status=200)=>call('/statistics/export',status,body)
  const body=input(snapshot,'2026-12-21')
  await post(body,403)
  run("INSERT INTO sys_menu(menu_id,menu_name,perms,menu_type) VALUES(2101,'Export','campus:statistics:export','F'); INSERT INTO sys_role_menu VALUES(101,2101)")
  await post({...body,areaId:'3'},403)
  await post({...body,to:'2026-12-20'},422)
  await post({...body,asOf:'2099-01-01T00:00:00Z'},422)
  await post({...body,counts:{}},422)
  await post({...body,counts:{...body.counts,dueTasks:body.counts.dueTasks+1}},409)
  checkWorkbook((await post(body)).bytes,snapshot,body.from)
  const none=input(empty,'2020-01-01')
  checkWorkbook((await post(none)).bytes,empty,none.from)
  run("UPDATE sys_menu SET status='1' WHERE menu_id=2101")
  await post(body,403)
  run("UPDATE sys_menu SET status='0' WHERE menu_id=2101")
  run("UPDATE sys_menu SET status='1' WHERE menu_id=2100")
  await post(body,403)
  console.log('PASS scoped Excel summary: 9 numeric counts, 3 rates, Beijing cutoff, empty, snapshot conflict and revocation')
  await call(tasks,403)
  run("UPDATE sys_menu SET status='0' WHERE menu_id=2100")
  console.log('PASS statistics: scoped grants, cutoff, nine metrics match mobile, empty day, paging and revocation')
}
