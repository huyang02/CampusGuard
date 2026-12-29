const test=require('node:test')
const assert=require('node:assert/strict')
const gestures=require('../miniprogram/utils/page-navigation')
const home=require('../miniprogram/pages/home/navigation')
const workPanel=require('../miniprogram/utils/work-panel')

test('上滑只发一次折叠状态，轻微回弹不闪动，点击展开保留滚动位置和未读数',()=>{
  for(const initial of [{person:{},live:false},{live:true,liveName:'测试',binding:'approved'},{live:true,liveName:'测试',binding:'noTasks'}]){
    const updates=[]
    const p={...home,data:{...initial,unreadCount:7,dockFolded:false},
      setData(patch){updates.push(patch);Object.assign(this.data,patch)}}
    const scroll=scrollTop=>p.onPageScroll({scrollTop})
    for(let i=0;i<=500;i++)scroll(i)
    scroll(495)
    scroll(499)
    assert.deepEqual(updates,[{dockFolded:true}])
    p.expandDock()
    assert.equal(p.scrollTop,499)
    assert.equal(p.data.unreadCount,7)
    scroll(507)
    assert.equal(p.data.dockFolded,false)
    scroll(550)
    scroll(534)
    scroll(-5)
    assert.equal(p.scrollTop,0)
    assert.deepEqual(updates.map(u=>u.dockFolded),[true,false,true,false])
  }
})

test('详情、子页面和登录前滚动不折叠底栏，卸载后忽略迟到事件',()=>{
  const p={...home,setData(){assert.fail('隐藏的导航不应更新')}}
  for(const field of ['workNested','detail','personal','stats','security','help','reminders','signedOut']){
    p.data={live:true,binding:'approved',liveName:'测试',[field]:true}
    p.onPageScroll({scrollTop:0})
    p.onPageScroll({scrollTop:200})
    assert.equal(p.scrollTop,200)
  }
  p.data={live:false,person:{},choosing:true}
  p.onPageScroll({scrollTop:500})
  p.unloaded=true
  p.onPageScroll({scrollTop:0})
  assert.equal(p.scrollTop,500)
})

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
