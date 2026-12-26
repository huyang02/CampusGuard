const test=require('node:test')
const assert=require('node:assert/strict')
const dashboard=require('../miniprogram/api/dashboard')
const feedback=require('../miniprogram/utils/feedback')
const dispatch=require('../miniprogram/pages/dispatch/controller')

function mock(methods){
  return {data:{},...methods,setData(values){Object.assign(this.data,values)}}
}
function touch(y,timeStamp){
  const touches=[{clientY:y,clientX:40}]
  return {touches,changedTouches:touches,timeStamp}
}

test('分位滚动保留相同位，进位、减数和跨岗位更新只引用当前统计',()=>{
  const meter=(closed,last)=>dashboard({worker:true},{worker:{closed}},[],last)
  const prev=meter(19),next=meter(20,prev),down=meter(18,prev)
  assert.deepEqual(next.digits.map(d=>[d.from,d.digit,d.move]),[['1','2','climb'],['9','0','climb']])
  assert.deepEqual(down.digits.map(d=>d.move),['','fall'])
  assert.ok(meter(19,prev).rows.every(row=>row.digits.every(d=>!d.move)))
  const other=dashboard({student:true},{student:{resolved:8}},[],prev)
  assert.equal(other.digits[0].from,'0')
  assert.equal(other.percent,100)
})

test('提示短拖回弹，快速上滑收起，后续确认不会被旧计时器清除',async()=>{
  const p=mock(feedback.methods)
  try{
    feedback.success(p,'已核验')
    p.cueDown(touch(130,100))
    p.cueMove(touch(119,200))
    assert.equal(p.data.cue.offset,-11)
    p.cueEnd(touch(115,400))
    assert.equal(p.data.cue.offset,0)
    p.cueDown(touch(130,500))
    p.cueEnd(touch(109,530))
    assert.ok(p.data.cue.closing)
    feedback.success(p,'已提交')
    await new Promise(resolve=>setTimeout(resolve,220))
    assert.equal(p.data.cue.text,'已提交')
    p.cueDown(touch(120,800))
    p.cueCancel()
    assert.equal(p.data.cue.drag,false)
  }finally{feedback.dispose(p)}
})

test('筛选抽屉区分慢速短拖、取消和快速下滑，收起保留筛选条件',async()=>{
  const p=mock(dispatch())
  p.data.criteria={late:true}
  let dismissed=false
  global.wx={hideKeyboard:()=>{dismissed=true}}
  try{p.toggleQuery()}finally{delete global.wx}
  assert.ok(dismissed)
  p.sheetStart(touch(100,0))
  p.sheetMove(touch(140,300))
  p.sheetEnd(touch(140,400))
  assert.equal(p.data.sheetOffset,0)
  assert.equal(p.data.sheetClosing,false)
  p.sheetStart(touch(100,500))
  p.sheetMove(touch(220,550))
  p.sheetCancel()
  assert.equal(p.data.sheetDrag,false)
  p.sheetStart(touch(100,600))
  p.sheetEnd(touch(130,640))
  assert.ok(p.data.sheetClosing)
  await new Promise(resolve=>setTimeout(resolve,240))
  assert.equal(p.data.queryOpen,false)
  assert.deepEqual(p.data.criteria,{late:true})
})
