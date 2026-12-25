const test=require('node:test')
const assert=require('node:assert/strict')
const dashboard=require('../miniprogram/api/dashboard')

test('按当日有效点位加权，取消班次不影响进度',()=>{
  const meter=dashboard({inspector:true},null,[
    {status:'completed',checked:1,total:1},
    {status:'cancelled',checked:3,total:4},
    {status:'in_progress',checked:1,total:5}
  ])
  assert.deepEqual([meter.done,meter.total,meter.percent,meter.lit],[2,6,33,16])
  assert.deepEqual(meter.rows.map(r=>r.count),[2,4,1])
})

test('多岗位切换不混算本人、辖区与师生上报，不计作废工单',()=>{
  const overview={admin:{unassigned:1,assigned:2,review:2,closed:1,void:1},
    worker:{assigned:1,closed:1},student:{pending:1,handling:1,resolved:2}}
  const admin=dashboard({managed:true,inspector:true,worker:true,student:true},overview,[])
  assert.deepEqual([admin.done,admin.total,admin.percent],[1,6,17])
  assert.equal(dashboard({worker:true},overview).total,2)
  assert.equal(dashboard({student:true},overview).percent,50)
  assert.equal(dashboard({student:true},{}).total,0)
  assert.equal(dashboard({managed:true},undefined),null)
})

test('空值和接近完成的进度都不会显示为完成',()=>{
  const get=counts=>dashboard({worker:true},{worker:counts})
  assert.equal(get({}).lit,0)
  assert.equal(get({assigned:1,closed:999}).percent,99)
  assert.equal(get({assigned:1,closed:999}).lit,47)
  assert.equal(get({closed:1}).lit,48)
  assert.equal(get({closed:1}).percent,100)
})
