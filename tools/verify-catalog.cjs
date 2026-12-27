const assert=require('node:assert/strict')
const {randomUUID}=require('node:crypto')

module.exports=async function verifyCatalog({call,run,request,m}){
  await call('/catalog/areas',403)
  const update=(version,extra={})=>({version,requestId:randomUUID(),reason:'隔离回归',...extra})
  for(const [i,key] of ['point:read','area:edit','point:edit','point:print','point:reissue'].entries()){
    const id=2040+i
    run(`INSERT INTO sys_menu(menu_id,menu_name,perms,menu_type) VALUES(${id},'Catalog','campus:${key}','F');
         INSERT INTO sys_role_menu VALUES(101,${id})`)
  }
  const areas=await call('/catalog/areas')
  assert.ok(!areas.items.some(a=>a.id==='3'))
  const floor={requestId:randomUUID(),parentId:'2',name:'新增测试层',code:'T-W3'}
  await call('/areas',403,{...floor,parentId:'3'})
  await call('/areas',422,{...floor,parentId:'11'})
  const area=await call('/areas',200,floor)
  assert.deepEqual(await call('/areas',200,floor),area)
  await call('/areas',409,{...floor,requestId:randomUUID()})
  await call('/areas/'+area.id+'/rename',200,update(0,{name:'隔离层'}))
  const add={requestId:randomUUID(),areaId:area.id,name:'测试入口',code:'W3-POINT'}
  await call('/points',422,{...add,areaId:'2'})
  const p=await call('/points',200,add)
  const path='/points/'+p.id
  const label=v=>path+'/label?version='+v
  assert.equal((await call(label(0))).qrContent,p.qrContent)
  run("UPDATE sys_menu SET status='1' WHERE menu_id=2043")
  await call(label(0),403)
  await call(path+'/reissue',403,update(0))
  run("UPDATE sys_menu SET status='0' WHERE menu_id=2043")
  const rename=update(0,{name:'新入口'})
  await call(path+'/rename',200,rename)
  await call(path+'/rename',409,update(0,{name:'过期'}))
  await call(label(0),409)
  assert.equal((await call(label(1))).qrContent,p.qrContent)
  const geo={requestId:randomUUID(),version:1,latitude:32.2,longitude:119.4}
  await call(path+'/location',200,geo)
  const live=await request('/points?areaId='+area.id,m)
  assert.equal(live.items[0].name,'新入口')
  assert.equal(live.items[0].latitude,32.2)
  await call(path+'/location',200,{version:2,requestId:randomUUID(),clear:true})
  const rotate=update(3)
  const [a,b]=await Promise.all([call(path+'/reissue',200,rotate),call(path+'/reissue',200,rotate)])
  assert.deepEqual(a,b)
  assert.notEqual(a.qrContent,p.qrContent)
  assert.equal(a.qrVersion,2)
  const impact=await call('/points/101/impact')
  assert.ok(impact.tasks+impact.plans+impact.routes+impact.orders>0)
  const busy=(await call('/points')).items.find(x=>x.id==='101')
  await call('/points/101/disable',409,update(busy.version))
  await call('/points/999999/impact',403)
  const disable=update(4)
  const receipt=await call(path+'/disable',200,disable)
  assert.deepEqual(await call(path+'/disable',200,disable),receipt)
  await call(label(5),409)
  await call(path+'/reissue',409,update(5))
  await call(path+'/enable',200,update(5))
  assert.equal((await call(label(6))).qrVersion,3)
  await call(path+'/disable',200,update(6))
  console.log('PASS W3 catalog scope, location, impact, label, concurrent issue, retirement and mobile visibility')
}
