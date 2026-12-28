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
  const page={...live,session:'inspector',data:{},setData(patch){
    patches.push(structuredClone(patch))
    for(const [key,value] of Object.entries(patch)){
      const parts=key.replace(/\[(\d+)\]/g,'.$1').split('.')
      const field=parts.pop()
      parts.reduce((obj,k)=>obj[k],this.data)[field]=value
    }
  }}
  t.after(()=>clearTimeout(page.cueTimer))
  const bytes=()=>patches.splice(0).reduce((total,p)=>total+Buffer.byteLength(JSON.stringify(p)),0)
  return {page,points,patches,calls,bytes,event,storage}
}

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
