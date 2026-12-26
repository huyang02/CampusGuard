const test=require('node:test')
const assert=require('node:assert/strict')
const gestures=require('../miniprogram/utils/page-navigation')
const home=require('../miniprogram/pages/home/navigation')
const workPanel=require('../miniprogram/utils/work-panel')

function setup(t){
  let stops=0
  global.wx={stopPullDownRefresh(){stops++}}
  t.after(()=>delete global.wx)
  return ()=>stops
}

test('首页下拉刷新只更新当前可见列表，刷新中不并发，异常后也停止原生动画',async t=>{
  const stops=setup(t)
  const calls=[]
  const p={...gestures,...home,session:'token',data:{live:true}}
  for(const method of ['loadLive','loadPersonal','refreshBinding','loadReminders','loadStats','refreshInbox','loadStatsRows'])
    p[method]=(...args)=>calls.push([method,...args])
  for(const [data,action] of [
    [{},['loadLive']],[{liveTab:3},['loadLive']],[{inboxOpen:true},['refreshInbox']],
    [{binding:'pending'},['refreshBinding']],[{personal:{}},['loadPersonal']],
    [{reminders:{}},['loadReminders']],[{stats:{}},['loadStats']],
    [{stats:{metric:'missedPoints'}},['loadStatsRows','missedPoints',1]]
  ]){
    p.data={live:true,...data}
    await p.onPullDownRefresh()
    assert.deepEqual(calls.pop(),action)
  }
  const before=stops()
  let done
  p.data={live:true}
  p.loadLive=()=>new Promise(resolve=>{calls.push('load');done=resolve})
  const pending=p.onPullDownRefresh()
  await p.onPullDownRefresh()
  assert.deepEqual(calls,['load'])
  assert.equal(stops(),before)
  done()
  await pending
  assert.equal(stops(),before+1)
  p.loadLive=async()=>{throw Error('offline')}
  await assert.rejects(p.onPullDownRefresh(),/offline/)
  assert.equal(stops(),before+2)
  assert.equal(p.pulling,false)
})

test('登录和编辑操作不刷掉本地内容，工单和上报详情不退回列表',async t=>{
  const stops=setup(t)
  const p={...gestures,...home,session:'token',loadLive:()=>assert.fail('意外刷新首页')}
  const cases=[{busy:true},{signedOut:true},{detail:{}},{changeForm:{}},{security:{}},{help:{}},
    {workTarget:'1'},{changingPassword:true},{personal:{editing:true}},{binding:'unbound'},
    {binding:'rejected'},{inboxOpen:true,messageWriting:true},{inboxOpen:true,searchOpen:true}]
  for(const data of cases){
    p.data={live:true,...data}
    await p.onPullDownRefresh()
  }
  assert.equal(stops(),cases.length)
  const slots=['direct','detail','compose','writing','uploading','queryOpen','sheetClosing','loading','opening','operation','action','editing']
  for(const kind of ['dispatch','intake']){
    assert.equal(require('../miniprogram/pages/'+kind+'/index.json').enablePullDownRefresh,true)
    const controller=require('../miniprogram/pages/'+kind+'/controller')()
    let count=0
    const panel={...workPanel(controller).methods,retry(){count++}}
    p.selectComponent=()=>panel
    p.data={live:true,workKind:kind}
    for(const slot of slots){
      panel.data={[slot]:true}
      await p.onPullDownRefresh()
    }
    assert.equal(count,0)
    panel.data={}
    await p.onPullDownRefresh()
    assert.equal(count,1)
    controller.data={loading:false}
    controller.retry=()=>{count++}
    await controller.onPullDownRefresh()
    assert.equal(count,2)
  }
  assert.equal(stops(),cases.length+2*(slots.length+2))
  assert.equal(require('../miniprogram/pages/home/index.json').enablePullDownRefresh,true)
})
