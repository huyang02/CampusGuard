const test = require('node:test')
const assert = require('node:assert/strict')
const api = require('../miniprogram/api/inspection')
let stored
global.wx={
  getStorageSync:()=>structuredClone(stored),
  setStorageSync:(_,value)=>{stored=structuredClone(value)},
  removeStorageSync:()=>{stored=undefined}
}
const ok={a:1,b:1,verified:true}
const abnormal={...ok,b:2,note:'照明损坏',photo:'before.jpg'}
test.beforeEach(()=>{api.reset();api.select('inspect')})

test('未核验、漏填、缺说明或照片时不保存记录',()=>{
  assert.throws(()=>api.submit(1,{}),/核对/)
  assert.throws(()=>api.submit(1,{...ok,b:0}),/两项/)
  assert.throws(()=>api.submit(1,{...abnormal,note:' '}),/说明/)
  assert.throws(()=>api.submit(1,{...abnormal,photo:''}),/照片/)
  assert.equal(api.dashboard().count,0)
})
test('草稿按点位隔离，提交后清理对应草稿',()=>{
  api.draft(1,abnormal)
  api.draft(0,ok)
  api.submit(0,ok)
  assert.equal(api.read().drafts[0],undefined)
  assert.deepEqual(api.read().drafts[1],abnormal)
  assert.throws(()=>api.draft(0,ok))
})
test('同一点位两个异常分别建单，重复提交不重复建单',()=>{
  api.submit(2,{...abnormal,a:2})
  api.submit(2,abnormal)
  assert.equal(api.dashboard().issues,2)
  assert.equal(new Set(api.read().records[2].ids).size,2)
})
test('完成全部点位不自动关闭工单',()=>{
  api.submit(0,ok);api.submit(2,abnormal);api.submit(1,ok)
  assert.equal(api.dashboard().complete,true)
  assert.equal(api.dashboard().closed,0)
})
test('不允许跳过派单、重复派单或自行关闭',()=>{
  api.submit(0,abnormal)
  assert.throws(()=>api.advance('A201','assign'))
  api.select('admin')
  assert.throws(()=>api.advance('A201','close'))
  api.advance('A201','assign')
  assert.throws(()=>api.advance('A201','assign'))
  api.select('repair')
  assert.throws(()=>api.advance('A201','repair','修复'))
  api.advance('A201','repair','修复','after.jpg')
  assert.throws(()=>api.advance('A201','close'))
})
test('退回需原因，再次整改保留两轮凭证和处理人',()=>{
  api.sample();api.advance('A201','assign')
  api.select('repair');api.advance('A201','repair','首次','1.jpg')
  api.select('admin');assert.throws(()=>api.advance('A201','reject'),/原因/)
  api.advance('A201','reject','请核实')
  api.select('repair');api.advance('A201','repair','再次','2.jpg')
  api.select('admin');api.advance('A201','close')
  const d=api.dashboard()
  assert.equal(d.closed,1)
  assert.equal(d.pending.length,0)
  assert.deepEqual(d.orders[0].history.map(e=>e.action),['close','repair','reject','repair','assign'])
  assert.deepEqual(d.orders[0].history.filter(e=>e.photo).map(e=>e.photo),['2.jpg','1.jpg'])
  assert.throws(()=>api.advance('A201','close'))
})
test('师生上报、巡检记录、未派工单分开显示',()=>{
  api.submit(0,abnormal)
  api.select('student');assert.equal(api.dashboard().orders.length,0)
  assert.throws(()=>api.submit(1,ok))
  api.report(1,'通道占用','纸箱','test.jpg')
  api.select('repair');assert.equal(api.dashboard().orders.length,0)
  api.select('admin');assert.equal(api.dashboard().pending.length,2)
  api.advance('A202','assign')
  api.select('inspect');assert.equal(api.dashboard().orders.length,1)
  api.select('repair');assert.equal(api.dashboard().orders[0].id,'A202')
})
test('工单已读与全部已读只影响当前身份',()=>{
  api.submit(0,{...abnormal,a:2});api.select('admin')
  assert.equal(api.dashboard().unread,2)
  api.markRead('A201');assert.equal(api.dashboard().unread,1)
  api.advance('A201','assign');api.markRead()
  assert.equal(api.dashboard().unread,0)
  api.select('repair');assert.equal(api.dashboard().unread,1)
})
test('载入示例不覆盖已有数据，重置仅删除演示记录',()=>{
  api.submit(0,ok)
  assert.throws(()=>api.sample())
  assert.equal(api.dashboard().count,1)
  api.reset();assert.equal(api.dashboard().count,0)
  assert.equal(api.dashboard().role,'')
})
