const test=require('node:test')
const assert=require('node:assert/strict')
const live=require('../miniprogram/api/live')

function fixture(t,count,checks){
  const calls=[],patches=[]
  const event=id=>({currentTarget:{dataset:{id}}})
  const items=Array.from({length:checks},(_,n)=>({key:'item'+n,name:'检查项'+n,standard:'记录现场情况',minAbnormalPhotos:1}))
  const points=Array.from({length:count},(_,n)=>({id:String(n+1),name:'演示点位'+n,version:1,
    status:'pending',actions:['verify','block'],items:structuredClone(items)}))
  const task={id:'888',status:'pending',startAt:'2030-01-01T00:00:00Z',dueAt:'2030-01-01T03:00:00Z',
    total:count,checked:0,points}
  const storage=new Map()
  global.wx={
    getStorageSync:k=>structuredClone(storage.get(k)),
    setStorageSync:(k,v)=>storage.set(k,structuredClone(v)),
    removeStorageSync:k=>storage.delete(k),
    scanCode:o=>o.success({result:'mock'}),
    pageScrollTo(){},
    request({url,success}){
      const route=url.split('/api/v1')[1]
      calls.push(route)
      const data=route==='/me'?{id:'1',name:'测试',binding:'approved',grants:[{role:'inspector'}]}:
        route==='/tasks/888'?task:{...points[0],version:2,status:'verified',actions:['fill','block']}
      success({statusCode:200,data:structuredClone(data)})
    }
  }
  t.after(()=>delete global.wx)
  const page={...live,session:'inspector',data:{},setData(patch,done){
    patches.push(structuredClone(patch))
    for(const [key,value] of Object.entries(patch)){
      const parts=key.replace(/\[(\d+)\]/g,'.$1').split('.')
      const field=parts.pop()
      parts.reduce((obj,k)=>obj[k],this.data)[field]=value
    }
    done?.()
  }}
  t.after(()=>clearTimeout(page.cueTimer))
  const bytes=()=>patches.splice(0).reduce((total,p)=>total+Buffer.byteLength(JSON.stringify(p)),0)
  return {page,task,points,patches,calls,bytes,event,storage}
}

async function submission(t,count,{timeout=true,previous=0,grouped=false}={}){
  const state=fixture(t,count,20)
  const {page,task,points,calls,bytes,event}=state
  task.status='in_progress'
  task.checked=previous
  for(const p of points.slice(1,previous+1))
    Object.assign(p,{status:'inspected',version:3,actions:[],inspectionId:String(800+Number(p.id))})
  if(grouped)points.forEach((p,i)=>Object.assign(p,{
    floorName:i?'一楼':'二楼',buildingId:i<2?'10':'20',latitude:32,longitude:i<2?119:119.01
  }))
  Object.assign(points[0],{status:'verified',version:2,actions:['fill','block']})
  await page.openTask(event('888'))
  await page.toggleStop(event('1'))
  calls.length=0
  bytes()
  const request=wx.request
  const attempts=[]
  wx.request=o=>{
    if(!o.url.endsWith('/submit'))return request(o)
    calls.push('/task-points/1/submit')
    attempts.push(structuredClone(o.data))
    if(timeout&&attempts.length===1)return o.fail({errMsg:'timeout'})
    task.checked=previous+1
    task.status=count===task.checked?'completed':'in_progress'
    Object.assign(points[0],{status:'inspected',version:3,actions:[],inspectionId:'731'})
    o.success({statusCode:200,data:{taskPointId:'1',inspectionId:'731',remaining:count-task.checked,
      submittedAt:'2030-01-01T01:00:00Z',reports:[]}})
  }
  const point=page.data.detail.points.find(p=>p.id==='1')
  const fill=()=>point.items.forEach((item,idx)=>page.editCheck({currentTarget:{dataset:{idx,verdict:'normal'}}}))
  return {...state,attempts,point,fill}
}

test('漏填、提交超时和原样重试的更新量与请求次数',async t=>{
  let local
  for(const count of [1,100]){
    const {page,point,calls,bytes,attempts,patches,fill}=await submission(t,count)
    let selector
    wx.pageScrollTo=o=>{selector=o.selector}
    await page.submitPoint()
    const invalid=bytes()
    assert.equal(selector,'#check-1-0')
    assert.equal(point.items[0].validation,'请选择正常或异常')
    assert.equal(point.missing,20)
    assert.equal(calls.length,0)
    fill()
    bytes()
    await page.submitPoint()
    assert.equal(point.pendingSync,true)
    const timeout=bytes()
    local??={invalid,timeout}
    assert.deepEqual({invalid,timeout},local)
    await page.resumeConnection()
    const refreshes=patches.filter(p=>p.detail).length
    const retry=bytes()
    t.diagnostic(JSON.stringify({count,invalid,timeout,retry,refreshes,calls}))
    assert.equal(refreshes,1)
    assert.deepEqual(calls,['/task-points/1/submit','/task-points/1/submit','/tasks/888'])
    assert.equal(attempts.length,2)
    assert.deepEqual(attempts[0],attempts[1])
    assert.equal(page.data.detail.points[0].record.entries.length,20)
    assert.equal(page.data.detail.checked,1)
    assert.equal(page.data.expanded,'1')
    assert.equal(page.data.detail.nextStop?.id,count===1?undefined:'2')
    const direct=await submission(t,count,{timeout:false})
    direct.fill()
    direct.bytes()
    await direct.page.submitPoint()
    assert.deepEqual(direct.calls,['/task-points/1/submit','/tasks/888'])
    const directBytes=direct.bytes()
    assert.equal(directBytes,retry)
    t.diagnostic(JSON.stringify({count,direct:directBytes,calls:direct.calls}))
  }
})

test('末站提交的页面更新量与历史记录',async t=>{
  const {page,fill,bytes,calls}=await submission(t,100,{timeout:false,previous:99})
  fill()
  bytes()
  await page.submitPoint()
  t.diagnostic(JSON.stringify({last:bytes(),calls}))
  assert.equal(page.data.detail.status,'completed')
  assert.equal(page.data.detail.progress,100)
  assert.equal(page.data.detail.nextStop,null)
  assert.ok(page.data.detail.points.every(p=>p.itemCount===20&&!p.items.length))
  wx.request=o=>o.success({statusCode:200,data:{
    receipt:{inspectionId:'802',taskPointId:'2',remaining:1,reports:[{itemKey:'item7',reportId:'132'}]},
    items:[{key:'item7',verdict:'abnormal',note:'照明',fileIds:['77']},{key:'item3',verdict:'normal'}]
  }})
  await page.toggleStop({currentTarget:{dataset:{id:'2'}}})
  const [bad,good]=page.data.detail.points[1].record.entries
  assert.equal(bad.name,'检查项7')
  assert.match(bad.evidence,/#132/)
  assert.deepEqual(bad.fileIds,['77'])
  assert.equal(good.name,'检查项3')
  assert.deepEqual(good.fileIds,[])
})

test('提交后回读断网或状态滞后仍保留回执、楼栋进度与聚合地图，失权立即清屏',async t=>{
  for(const mode of ['offline','stale','denied']){
    const {page,fill,storage,attempts,patches,bytes}=await submission(t,3,{timeout:false,previous:1,grouped:true})
    const send=wx.request
    const original=page.data.detail
    const same=original.markers[1]
    wx.request=o=>{
      if(o.url.endsWith('/submit'))return send(o)
      if(mode==='offline')return o.fail({errMsg:'timeout'})
      if(mode==='denied')return o.success({statusCode:403,data:{code:'OUT_OF_SCOPE'}})
      o.success({statusCode:200,data:{...original,points:[{id:'1',status:'verified',actions:['fill'],items:[]}]}})
    }
    fill()
    bytes()
    await page.submitPoint()
    assert.equal(storage.size,0)
    assert.equal(page.data.submitting,false)
    if(mode==='denied'){
      assert.equal(page.data.detail,null)
      assert.equal(page.session,null)
      continue
    }
    assert.ok(patches.every(p=>!Object.hasOwn(p,'detail')))
    assert.equal(page.data.detail,original)
    assert.match(page.data.liveError,/已提交/)
    assert.equal(original.points[0].groupProgress,'2 / 2')
    assert.equal(original.points[1].record.entries.length,20)
    assert.equal(original.nextStop.id,'3')
    assert.equal(original.markers[0].callout.content,'已查 1、2')
    assert.equal(original.markers[1],same)
    await page.resumeConnection()
    await page.submitPoint()
    assert.equal(attempts.length,1)
  }
})

test('提交期间切换账号后，迟到的回执不清理新账号草稿也不触发刷新',async t=>{
  const {page,fill,point,storage,calls}=await submission(t,2,{timeout:false})
  fill()
  const send=wx.request
  let complete
  wx.request=o=>{complete=()=>send(o)}
  const pending=page.submitPoint()
  page.draftOwner='next'
  page.session='other'
  storage.set('next:1',{version:2,items:[]})
  complete()
  await pending
  assert.ok(storage.has('next:1'))
  assert.equal(point.status,'verified')
  assert.deepEqual(calls,['/task-points/1/submit'])
})

test('回执已确认但本地展示失败时只提示刷新，不自动重交',async t=>{
  const {page,point,fill,attempts}=await submission(t,2,{timeout:false})
  const apply=page.setData.bind(page)
  fill()
  page.setData=(patch,done)=>{
    if(patch['detail.points[0]']?.record)throw new Error('fixture')
    apply(patch,done)
  }
  await page.submitPoint()
  assert.match(page.data.liveError,/已收到实查回执/)
  assert.equal(point.pendingSync,false)
  assert.equal(point.editable,false)
  await page.resumeConnection()
  await page.submitPoint()
  assert.equal(attempts.length,1)
})

test('班次首开、展开和扫码的请求与页面更新量',async t=>{
  let single
  for(const count of [1,100]){
    const {page,event,calls,bytes,patches}=fixture(t,count,20)
    await page.openTask(event('888'))
    const load=bytes()
    assert.ok(page.data.detail.points.every(p=>p.itemCount===20&&p.items.length===0))
    await page.toggleStop(event('1'))
    const open=bytes()
    assert.equal(page.data.detail.points[0].items.length,20)
    assert.equal(page.data.detail.points[0].items[0].standard,'记录现场情况')
    await page.scanLive(event('1'))
    assert.ok(patches.every(p=>!Object.hasOwn(p,'detail')))
    const scan=bytes()
    t.diagnostic(JSON.stringify({count,load,open,scan,calls}))
    assert.deepEqual(calls,['/me','/tasks/888','/task-points/1/verify'])
    single??={open,scan}
    assert.deepEqual({open,scan},single)
    assert.equal(page.data.detail.status,'in_progress')
    assert.equal(page.data.detail.points[0].status,'verified')
    assert.ok(page.data.detail.points[0].items.every(item=>item.editable))
  }
})

test('断网扫码可填写，恢复后保留原稿与请求号，不重传整班',async t=>{
  const {page,event,patches,storage,bytes}=fixture(t,3,2)
  await page.openTask(event('888'))
  await page.toggleStop(event('1'))
  bytes()
  const request=wx.request
  let id
  wx.request=o=>{id=o.data.requestId;o.fail({errMsg:'timeout'})}
  await page.scanLive(event('1'))
  const point=page.data.detail.points[0]
  assert.equal(point.provisional,true)
  page.editCheck({currentTarget:{dataset:{idx:0}},detail:{value:'门口有杂物'}})
  const key=page.draftOwner+':1'
  assert.equal(storage.get(key).items[0].note,'门口有杂物')
  let retried
  wx.request=o=>{retried=o.data.requestId;request(o)}
  await page.resumeConnection()
  assert.ok(id)
  assert.equal(retried,id)
  assert.equal(page.data.detail.points[0].items[0].note,'门口有杂物')
  assert.equal(storage.get(key).version,2)
  assert.ok(patches.every(p=>!Object.hasOwn(p,'detail')))
})

test('楼栋排序和个人入口按点位匹配标准，刷新后使用新的班次快照',async t=>{
  const {page,event,points}=fixture(t,3,2)
  for(const [index,p] of points.entries()){
    p.items[0].standard='标准'+p.id
    p.buildingId=index===2?'2':'1'
    p.floorName=index===0?'二楼':'一楼'
  }
  await page.openTask(event('888'))
  const detail=page.data.detail
  assert.deepEqual(detail.points.map(p=>p.id),['2','1','3'])
  await page.jumpStop('3')
  assert.equal(detail.points[2].items[0].standard,'标准3')
  page.revealStop('1')
  assert.equal(detail.points[1].items[0].standard,'标准1')
  points[0].items[0].standard='新版本'
  points[0].version++
  page.data.personal={rows:[{id:'888',stop:'1'}]}
  await page.continuePersonal({currentTarget:{dataset:{index:0}}})
  assert.equal(page.data.detail.points[1].items[0].standard,'新版本')
  assert.equal(detail.points[1].items[0].standard,'标准1')
})

test('相机和核验回执迟到时不覆盖新班次或写入原点位草稿',async t=>{
  for(const phase of ['camera','success','offline']){
    const {page,event,points,storage}=fixture(t,2,2)
    await page.openTask(event('888'))
    await page.toggleStop(event('1'))
    const started=new Promise(resolve=>{
      if(phase==='camera')wx.scanCode=resolve
      else wx.request=resolve
    })
    const pending=page.scanLive(event('1'))
    const callback=await started
    const next={id:'new',points:[]}
    page.data.detail=next
    if(phase==='camera')callback.success({result:'mock'})
    else if(phase==='offline')callback.fail({errMsg:'timeout'})
    else callback.success({statusCode:200,data:{...points[0],version:2,status:'verified',actions:['fill']}})
    await pending
    assert.equal(page.data.detail,next)
    assert.equal(page.data.cue,undefined)
    assert.equal(page.data.scanning,false)
    assert.equal(storage.size,0)
  }
})
