const {test}=require('node:test')
const assert=require('node:assert/strict')
const {presentation,actions}=require('../miniprogram/api/order-map')
const item=(pointId,pointName,extra={})=>({pointId,pointName,openCount:2,overdueCount:1,...extra})
const sample=items=>({modelVersion:'mengxi-light-v1',items})
test('微信地图按标定坐标合并，保留区域参考和缺坐标列表',()=>{
  const a={latitude:32.19,longitude:119.46}
  const model=presentation(sample([item('1','教学楼 A 栋 · 一楼 · 一楼大厅'),item('2','教学楼 B 栋 · 门厅'),item('3','未知楼 · 101'),
    item('4','实训楼',a),item('5','实训楼',{...a,latitude:32.19001})]))
  assert.deepEqual([model.total,model.overdue,model.nativeMissing,model.markers.length],[10,5,2,2])
  assert.equal(model.markers[0].callout.content,'区域 · 4 单 · 逾期 2')
  assert.equal(model.points[0].spot,'一楼大厅')
  assert.equal(model.points[2].marker,undefined)
  assert.equal(model.points[3].marker,model.points[4].marker)
  assert.equal(presentation(sample([])).center,null)
  assert.equal(presentation(sample([item('6','实验楼',{x:0,z:0})])).center,null)
})
test('地图响应晚于返回操作时丢弃，错误不会吞掉已授权列表入口',async t=>{
  let reply
  global.wx={pageScrollTo(){},request:o=>{reply=o}}
  t.after(()=>delete global.wx)
  const page={...actions,session:'fixture',seq:0,scope:'managed',finishListFade(){},data:{},setData(p){Object.assign(this.data,p)},back(){this.seq++},fail(){this.setData({loading:false,error:'offline'})}}
  const pending=page.showOrderMap()
  assert.match(reply.url,/orders\/map\?scope=managed$/)
  page.exitOrderMap()
  reply.success({statusCode:200,data:sample([item('1','楼栋')])})
  await pending
  assert.equal(page.data.orderMap,null)
  assert.equal(page.data.mapView,false)
  const failed=page.showOrderMap()
  reply.success({statusCode:503,data:{}})
  await failed
  assert.equal(page.data.error,'offline')
  page.exitOrderMap()
  assert.equal(page.data.mapView,false)
})
