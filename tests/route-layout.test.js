const test=require('node:test')
const assert=require('node:assert/strict')
const layout=require('../miniprogram/api/route-layout')
const {routeMap}=require('../miniprogram/api/geo')
test('工单搜索匹配楼栋简称和带空格的完整楼名',()=>{
  const {searchPlace}=require('../miniprogram/api/campus')
  for(const term of ['综','综合','综合楼'])assert.equal(searchPlace(term),'教学楼')
  assert.equal(searchPlace('综合楼 B'),'教学楼A栋')
  assert.equal(searchPlace('综合楼c'),'教学楼B栋')
  assert.equal(searchPlace('QA26-04'),'QA26-04')
})
const make=()=>['三楼','二楼','十楼','地下一楼','一楼'].map((floorName,i)=>({
  id:String(i+1),buildingId:i===1?'2':'1',buildingName:i===1?'教学楼 B 栋':'教学楼 A 栋',
  floorName,name:'通道',canScan:true,status:'pending',latitude:32,longitude:i<2?119:119+i/100
}))
test('按楼层展示，返回前栋、跳过阻塞及回绕均按路线站号',()=>{
  const detail={points:make()}
  layout.arrange(detail,false)
  assert.deepEqual(detail.points.map(p=>p.id),['4','5','1','3','2'])
  assert.equal(detail.nextStop.id,'1')
  assert.equal(detail.folded.b2,true)
  assert.equal(layout.nextStop(detail.points,1).id,'2')
  assert.equal(layout.nextStop(detail.points,2).id,'3')
  layout.reveal(detail,'2')
  assert.equal(detail.folded.b2,false)
  assert.equal(detail.folded.b1,true)
  detail.points.find(p=>p.id==='3').status='blocked'
  assert.equal(layout.nextStop(detail.points,2).id,'4')
  assert.equal(layout.nextStop(detail.points,5).id,'1')
  for(const p of detail.points)p.status='inspected'
  assert.equal(layout.nextStop(detail.points),null)
})
test('管理端不出现巡检提示，同址点位保留所有编号并优先显示异常',()=>{
  const detail={points:make()}
  detail.points[0].abnormal=true
  detail.points[0].status=detail.points[3].status='inspected'
  const map=routeMap(detail)
  layout.arrange(detail,true)
  assert.equal(detail.nextStop,null)
  assert.deepEqual(map.markerStops[1],['1','2'])
  assert.deepEqual(map.markers.map(m=>m.callout.content),['异常 1、2','待查 3','已查 4','待查 5'])
})
