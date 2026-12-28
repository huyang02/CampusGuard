const assert=require('node:assert/strict')
const {randomUUID}=require('node:crypto')

module.exports=async function verifyIntake({url,run,request,call,student}){
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')
  async function upload(token,bytes=png){
    const form=new FormData()
    form.append('requestId',randomUUID())
    form.append('file',new Blob([bytes],{type:'image/png'}),'sample.png')
    const r=await fetch(url+'/api/v1/attachments',{method:'POST',headers:{Authorization:'Bearer '+token},body:form})
    assert.equal(r.status,200)
    return (await r.json()).fileId
  }
  async function submit(note,pointId='101',category='W4',bytes){
    const fileId=await upload(student,bytes)
    return request('/reports',student,200,{requestId:randomUUID(),pointId,category,note,fileIds:[fileId]})
  }
  const a=await submit('入口处照明故障'),b=await submit('同一盏灯未亮'),c=await submit('需补充具体位置')
  const outside={id:run("INSERT INTO ci_report(reporter_id,source,point_id,category,note) VALUES(8,'student',201,'W4','outside'); SELECT LAST_INSERT_ID()"),version:0,fileIds:a.fileIds}
  const path=r=>'/reports/'+r.id
  async function checkListDetail(r){
    const list=await call('/reports?id='+r.id)
    assert.equal(list.total,1)
    assert.deepEqual(list.items,[await call(path(r))])
  }
  const photo=r=>path(r)+'/files/'+r.fileIds[0]
  const post=(r,action,params={},status=200)=>call(path(r)+'/'+action,status,{requestId:randomUUID(),version:r.version,...params})
  await call('/reports',403)
  for(const [n,op] of ['read','evidence','decide'].entries()){
    const id=2060+n
    run(`INSERT INTO sys_menu(menu_id,menu_name,perms,menu_type) VALUES(${id},'Reports','campus:report:${op}','F');
      INSERT INTO sys_role_menu VALUES(101,${id})`)
    if(!n){
      assert.equal((await call(path(a))).note,a.note)
      await call(photo(a),403)
      await call(path(a)+'/candidates',403)
      await post(a,'accept',{},403)
    }
  }
  assert.equal((await call('/reports?id='+outside.id)).total,0)
  await call(path(outside),404)
  await call(photo(outside),404)
  await post(outside,'accept',{},403)
  run("DELETE FROM ci_report WHERE point_id=201 AND id="+outside.id)
  await call('/reports?status=nope',422)
  await checkListDetail(a)
  assert.equal((await call('/reports?status=pending&size=1')).items.length,1)
  await call(path(b)+'/files/'+a.fileIds[0],404)
  const file=await call(photo(a))
  assert.equal(file.type,'image/png')
  assert.deepEqual(file.bytes.subarray(0,8),png.subarray(0,8))
  run("UPDATE sys_menu SET status='1' WHERE menu_id=2061")
  await call(photo(a),403)
  run("UPDATE sys_menu SET status='0' WHERE menu_id=2061")
  assert.equal((await call(path(a)+'/candidates')).total,0)
  const key=randomUUID()
  const [order,replay]=await Promise.all([post(a,'accept',{requestId:key}),post(a,'accept',{requestId:key})])
  assert.deepEqual(replay,order)
  await call(path(a)+'/candidates',409)
  assert.equal((await call(path(a))).orderId,order.id)
  const list=await call(path(b)+'/candidates')
  assert.deepEqual(list.items.map(x=>x.id),[order.id])
  const link={orderId:order.id,orderVersion:order.version,reason:'同一现场'}
  await post(b,'link',{...link,orderVersion:order.version+1},409)
  assert.equal((await call(path(b))).status,'pending')
  await post(b,'link',link)
  assert.equal((await request(path(b),student)).progress,'accepted')
  await post(b,'reject',{reason:'重复操作'},409)
  await post(c,'reject',{reason:'   '},422)
  await post(c,'reject',{reason:'请说明位置'})
  assert.equal((await request(path(c),student)).publicReply,'请说明位置')
  assert.equal((await call('/reports?status=invalid&id='+c.id)).total,1)
  for(const item of [a,b,c])await checkListDetail(item)
  if(process.argv.includes('--web-browser')){
    for(const width of [390,1024,1440])await submit('现场照明异常 '+width)
  }
  console.log('PASS W4 mobile reports, scoped evidence, replay, link conflict, rejection and mobile receipts')
  return {submit,upload}
}
