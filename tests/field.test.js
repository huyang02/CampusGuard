const test=require('node:test')
const assert=require('node:assert/strict')
const geo=require('../miniprogram/api/geo')
const live=require('../miniprogram/api/live')
const account=require('../miniprogram/api/account')
const event={currentTarget:{dataset:{id:'201'}}}
function fixture(t){
  const storage=new Map()
  global.wx={getStorageSync:k=>storage.get(k),setStorageSync:(k,v)=>storage.set(k,structuredClone(v)),
    removeStorageSync:k=>storage.delete(k),scanCode:r=>r.success({result:'demo-qr'})}
  t.after(()=>delete global.wx)
  const p={id:'201',canScan:true,status:'pending',version:1,items:[{key:'exit',photos:[],note:''}],latitude:32,longitude:119}
  const page={...live,session:'mock',draftOwner:'mock:1',seq:1,checks:{},attempts:{},
    data:{expanded:p.id,detail:{id:'1',status:'pending',points:[p]}},setData(d){Object.assign(this.data,d)}}
  return {page,p,storage}
}
test('定位只附距离和精度，拒绝、过期、跨点位及迟到结果均不复用',t=>{
  const {page,p}=fixture(t)
  wx.getLocation=o=>o.success({latitude:32.01,longitude:119,horizontalAccuracy:400})
  page.locateExpanded()
  assert.deepEqual(geo.evidence(page,p),{accuracy:400,distance:1112})
  assert.deepEqual(geo.evidence(page,{...p,id:'202'}),{})
  page.fix.at-=61000
  assert.deepEqual(geo.evidence(page,p),{})
  wx.getLocation=o=>o.fail()
  page.locateExpanded()
  assert.deepEqual(geo.evidence(page,p),{})
  let late
  wx.getLocation=o=>{late=o.success}
  page.locateExpanded()
  page.seq++
  late({latitude:32,longitude:119,accuracy:1})
  assert.deepEqual(geo.evidence(page,p),{})
})
test('断网扫码保留待核验草稿，恢复时原号重试且不自动提交实查',async t=>{
  const {page,p,storage}=fixture(t)
  let first
  wx.request=o=>{first=o.data;o.fail({errMsg:'timeout'})}
  await page.scanLive(event)
  assert.equal(p.provisional,true)
  p.items[0].verdict='normal'
  await page.submitPoint()
  assert.equal(p.status,'pending')
  assert.equal(JSON.stringify([...storage]).includes('demo-qr'),false)
  let requests=0
  wx.request=o=>{
    requests++
    assert.deepEqual(o.data,first)
    o.success({statusCode:200,data:{id:p.id,status:'verified',version:2,actions:['fill'],items:[{key:'exit'}]}})
  }
  await page.resumeConnection()
  const next=page.data.detail.points[0]
  assert.equal(requests,1)
  assert.equal(next.items[0].verdict,'normal')
  assert.equal(next.status,'verified')
  assert.equal(next.editable,true)
  assert.equal(page.pendingScan,null)
})
test('缺失坐标不连线，同坐标合并，保留真实站序',()=>{
  const point={latitude:32,longitude:119}
  const result=geo.routeMap({points:[point,point,{}, {...point,longitude:119.01},{...point,longitude:119.02}]})
  assert.equal(result.markers.length,3)
  assert.equal(result.lines.length,1)
  assert.equal(result.markers[1].id,4)
  assert.equal(geo.routeMap({points:[{}]}).markers.length,0)
})
test('本机头像按账号隔离，重置后恢复姓名',t=>{
  const {page}=fixture(t)
  wx.getFileSystemManager=()=>({readFile:o=>o.success({data:'iVBORw0KGgo='})})
  page.changeAvatar({detail:{avatarUrl:'wxfile://tmp'}})
  assert.ok(account.avatarFor(page.draftOwner).startsWith('data:image/png'))
  assert.equal(account.avatarFor('mock:2'),'')
  page.resetAvatar()
  assert.equal(account.avatarFor(page.draftOwner),'')
})

const drafts=require('../miniprogram/api/drafts')
function reopen(page){
  const {preparePoint}=require('../miniprogram/api/task-model')
  const point=preparePoint({id:'201',version:1,status:'verified',actions:['fill'],items:[{key:'exit'}]},page)
  page.data.detail.points=[point]
  return point
}

test('读取故障不缓存空白表单，重试后可继续使用原说明和待传照片',async t=>{
  const {page,files,snap,storage}=offline(t)
  await snap()
  page.checks={}
  const read=wx.getStorageSync
  wx.getStorageSync=()=>{throw Error('storage unavailable')}
  const failed=reopen(page)
  assert.match(failed.draftHint,/原稿已保留/)
  assert.equal(failed.editable,false)
  assert.deepEqual(page.checks,{})
  wx.getStorageSync=read
  page.editCheck({currentTarget:{dataset:{idx:0,verdict:'normal'}}})
  page.retryDraft()
  const point=page.data.detail.points[0]
  assert.equal(point.editable,true)
  assert.equal(point.items[0].note,'有杂物')
  assert.equal(point.items[0].photos.length,1)
  assert.equal(drafts.save(page,point),true)
  assert.equal(storage.get('mock:1:201').items[0].note,'有杂物')
  assert.equal(files.size,1)
})

test('本机写满后同版刷新保留修改和警告，再次保存成功方可显示已保存',t=>{
  const {page,p,storage}=offline(t)
  assert.ok(drafts.save(page,p))
  const write=wx.setStorageSync
  wx.setStorageSync=()=>{throw Error('quota')}
  page.editCheck({currentTarget:{dataset:{idx:0}},detail:{value:'补充说明'}})
  page.flushNote()
  const point=reopen(page)
  assert.match(point.draftHint,/仅在当前页面/)
  assert.equal(point.items[0].note,'补充说明')
  assert.equal(storage.get('mock:1:201').items[0].note,'有杂物')
  wx.setStorageSync=write
  assert.ok(drafts.save(page,point))
  assert.match(point.draftHint,/已存到本机/)
  assert.equal(storage.get('mock:1:201').items[0].note,'补充说明')
})
function offline(t){
  const state=fixture(t)
  const {page,p,storage}=state
  const files=new Set()
  const fs={
    copyFile(o){files.add(o.destPath);o.success()},
    accessSync(path){if(!files.has(path))throw Error('missing file')},
    unlink(o){files.delete(o.filePath)}
  }
  wx.env={USER_DATA_PATH:'wxfile://usr'}
  wx.getFileSystemManager=()=>fs
  wx.getStorageInfoSync=()=>({keys:[...storage.keys()]})
  wx.chooseMedia=o=>o.success({tempFiles:[{tempFilePath:'private-camera.jpg',size:35}]})
  wx.uploadFile=o=>o.fail()
  page.data.inspector=true
  p.editable=true
  p.status='verified'
  p.name='楼梯口'
  Object.assign(p.items[0],{editable:true,verdict:'abnormal',note:'有杂物'})
  page.checks['201:1']=p.items
  const snap=()=>page.evidence({currentTarget:{dataset:{idx:0}}})
  return {...state,files,fs,snap}
}
test('照片重试只更新当前检查项，班次扩大后页面更新量保持不变',async t=>{
  const {preparePoint}=require('../miniprogram/api/task-model')
  async function measure(count,itemCount){
    const {page}=fixture(t)
    const points=Array.from({length:count},(_,i)=>preparePoint({
      id:String(i+1),status:i?'pending':'verified',name:'演示点位'+i,version:1,actions:i?['verify']:['fill'],
      items:Array.from({length:itemCount},(_,k)=>({key:'item'+k,name:'检查项'+k,standard:'记录现场情况',minAbnormalPhotos:1}))
    },page))
    page.data={detail:{id:'888',points},expanded:'1'}
    const item=points[0].items[0]
    Object.assign(item,{verdict:'abnormal',note:'测试',photos:[{path:'mock',requestId:'demo',error:'待上传'}]})
    const patches=[]
    page.setData=patch=>patches.push(structuredClone(patch))
    wx.uploadFile=o=>o.success({statusCode:200,data:JSON.stringify({fileId:'9',status:'ready',expiresAt:'2099-01-01T00:00:00Z'})})
    await page.evidence({currentTarget:{dataset:{idx:0,photoid:'demo'}}})
    const bytes=patches.reduce((n,p)=>n+Buffer.byteLength(JSON.stringify(p)),0)
    t.diagnostic(count+' points × '+itemCount+' items: '+bytes+' bytes')
    assert.equal(patches.length,2)
    const path='detail.points[0].items[0]'
    assert.equal(patches[0][path+'.uploading'],true)
    assert.equal(patches[1][path+'.uploading'],false)
    assert.equal(patches[1][path+'.photos'][0].fileId,'9')
    assert.ok(patches.every(p=>Object.keys(p).every(k=>k.startsWith('detail.points[0].'))))
    return bytes
  }
  // The displayed count of missing answers can itself gain a digit.
  for(const items of [2,20])assert.equal(await measure(1,items),await measure(100,items))
})
test('上传期间点位重排时按最新下标回填，切换班次或账号后忽略迟到结果',async t=>{
  for(const mode of ['reorder','task','session']){
    const {page,p,snap}=offline(t)
    const patches=[]
    page.setData=patch=>patches.push(structuredClone(patch))
    const started=new Promise(resolve=>{wx.uploadFile=resolve})
    const pending=snap()
    const upload=await started
    patches.length=0
    if(mode==='session')page.session='other'
    if(mode==='task')page.data.detail={id:'2',points:[]}
    if(mode==='reorder')page.data.detail.points.unshift({id:'other',items:[]})
    if(mode==='session')upload.success({statusCode:403,data:'{}'})
    else upload.success({statusCode:200,data:JSON.stringify({fileId:'9',status:'ready',expiresAt:'2099-01-01T00:00:00Z'})})
    await pending
    if(mode==='reorder'){
      assert.equal(patches.length,1)
      assert.equal(patches[0]['detail.points[1].items[0].photos'][0].fileId,'9')
      assert.equal(p.items[0].uploading,false)
    }else{
      assert.deepEqual(patches,[])
      assert.equal(page.session,mode==='session'?'other':'mock')
    }
  }
})
test('未传照片跨重启恢复，切换账号不可见，续传保持请求号并释放文件',async t=>{
  const {page,p,storage,files,snap}=offline(t)
  await snap()
  assert.equal(files.size,1)
  const requestId=p.items[0].photos[0].requestId
  assert.doesNotMatch(JSON.stringify([...storage.values()]),/private-camera|wxfile:/)
  assert.equal(drafts.list(page).rows[0].label,'1 张待上传')
  page.checks={}
  page.draftOwner='mock:2'
  assert.equal(drafts.list(page).rows.length,0)
  drafts.restore(page,p)
  assert.deepEqual(page.checks,{})
  page.draftOwner='mock:1'
  drafts.restore(page,p)
  p.items=page.checks['201:1']
  const sent=[]
  wx.uploadFile=o=>{
    sent.push([o.formData.requestId,files.has(o.filePath)])
    o.success({statusCode:200,data:JSON.stringify({status:'ready',fileId:'77',expiresAt:'2099-01-01T00:00:00Z'})})
  }
  await page.resumeConnection()
  assert.deepEqual(sent,[[requestId,true]])
  assert.equal(files.size,0)
  assert.equal(p.items[0].photos[0].path,undefined)
  assert.equal(p.items[0].photos[0].localId,undefined)
  assert.equal(storage.get('mock:1:201').items[0].photos[0].fileId,'77')
})
test('移除照片仅清理对应文件，换版后的旧稿保留其余照片直到手动删除',async t=>{
  const {page,p,files,snap}=offline(t)
  await snap()
  await snap()
  assert.equal(files.size,2)
  await page.evidence({currentTarget:{dataset:{idx:0,photoid:p.items[0].photos[0].requestId,remove:'yes'}}})
  assert.equal(files.size,1)
  drafts.restore(page,{...p,version:2})
  const [row]=drafts.list(page).rows
  assert.equal(row.archived,true)
  assert.equal(drafts.archive(page,row).urls.length,1)
  drafts.clear(page,{id:row.rowKey})
  assert.equal(files.size,0)
})
test('空间不足或本地文件损坏不伪报照片可恢复',async t=>{
  const {page,p,fs,files,snap}=offline(t)
  await snap()
  files.clear()
  page.checks={}
  drafts.restore(page,p)
  assert.equal(page.checks['201:1'][0].photos.length,0)
  assert.match(page.checks['201:1'][0].error,/重新拍摄/)
  fs.copyFile=o=>o.fail()
  await snap()
  assert.match(p.draftHint,/退出前重试/)
  assert.equal(drafts.list(page).rows[0].label,'检查照片')
})
test('拷贝期间切换账号，迟到回调不写新账号且不上传',async t=>{
  const {page,fs,files,snap,storage}=offline(t)
  let copying,uploads=0
  const started=new Promise(resolve=>{copying=resolve})
  wx.uploadFile=o=>{uploads++;o.fail()}
  fs.copyFile=o=>{files.add(o.destPath);copying(o.success)}
  const pending=snap()
  const finish=await started
  page.session='second'
  page.draftOwner='mock:2'
  finish()
  await pending
  assert.equal(files.size,0)
  assert.equal(storage.size,0)
  assert.equal(uploads,0)
})

test('确认提交正常结果时丢弃旧异常副本，保留其他点位草稿',async t=>{
  const {page,p,files,storage,snap}=offline(t)
  await snap()
  p.items[0].verdict='normal'
  storage.set('mock:1:202',{items:[]})
  const sent=[]
  wx.request=o=>{
    sent.push(o.data.items)
    o.success({statusCode:200,data:{submittedAt:'2026-12-22T00:00:00Z',inspectionId:'78',taskPointId:p.id,reports:[],remaining:1}})
  }
  page.loadLive=async()=>{}
  await page.submitPoint()
  assert.deepEqual(sent,[[{key:'exit',verdict:'normal'}]])
  assert.deepEqual([...storage.keys()],['mock:1:202'])
  assert.equal(files.size,0)
})

test('损坏或错点回执保留说明、照片和请求号，定位变化也不改变重试参数',async t=>{
  const {page,p,storage,snap,files}=offline(t)
  await snap()
  p.items[0].verdict='normal'
  const receipt={inspectionId:'78',taskPointId:p.id,reports:[],remaining:1,submittedAt:'2026-12-22T00:00:00Z'}
  const sent=[]
  page.loadLive=async()=>{}
  for(const data of ['text',{}, {...receipt,taskPointId:'202'}, {...receipt,reports:[null]}, {...receipt,remaining:-1}]){
    wx.request=o=>{sent.push(o.data);o.success({statusCode:200,data})}
    await page.submitPoint()
    assert.equal(p.status,'verified')
    assert.equal(p.pendingSync,false)
    assert.match(p.submitError,/回执/)
    assert.equal(files.size,1)
    const saved=storage.get('mock:1:201')
    assert.equal(saved.items[0].note,'有杂物')
    assert.equal(saved.attempt.requestId,sent[0].requestId)
    page.fix={seq:page.seq,id:p.id,version:1,at:Date.now(),accuracy:5,meters:10}
  }
  wx.request=o=>{sent.push(o.data);o.success({statusCode:200,data:receipt})}
  await page.submitPoint()
  assert.equal(sent.length,6)
  for(const body of sent)assert.deepEqual(body,sent[0])
  assert.equal(p.status,'inspected')
  assert.equal(files.size,0)
  assert.equal(storage.size,0)
})

test('检查结果超时后修改内容，列表不沿用旧提交状态',async t=>{
  const {page,p,storage}=fixture(t)
  page.data.inspector=true
  Object.assign(p,{editable:true,items:[{key:'exit',verdict:'normal',photos:[],note:'',editable:true}]})
  wx.getStorageInfoSync=()=>({keys:[...storage.keys()]})
  wx.request=o=>o.fail()
  await page.submitPoint()
  assert.equal(drafts.list(page).rows[0].awaiting,true)
  page.editCheck({currentTarget:{dataset:{idx:0,verdict:'abnormal'}}})
  assert.equal(drafts.list(page).rows[0].awaiting,false)
  assert.equal(p.pendingSync,false)
})
test('批量核对按班次只读一次，区分已查、无法进入、换版、未查到和请求失败',async t=>{
  const {page,storage}=fixture(t)
  const rows=['201','202','203','204','205','206'].map((stop,i)=>({
    stop,id:i===4?'2':'1',version:1,awaiting:i!==5,label:'继续填写'
  }))
  page.data.inspector=true
  page.data.personal={tab:'drafts',rows}
  const requests=[]
  wx.request=o=>{
    requests.push([o.method,o.url.split('/').pop()])
    if(o.url.endsWith('/2'))return o.fail()
    o.success({statusCode:200,data:{id:'1',points:[
      {id:'201',status:'inspected'},{id:'202',status:'blocked'},
      {id:'203',status:'pending',version:2},{id:'204',status:'verified',version:1}
    ]}})
  }
  await page.checkSubmissions()
  assert.deepEqual(requests,[['GET','1'],['GET','2']])
  assert.deepEqual(page.data.personal.rows.map(r=>r.label),['已实查','已登记无法进入','点位已变化','暂未查到','无法核对','继续填写'])
  assert.equal(storage.size,0)
})
test('账号切换后不接收上个账号的核对结果',async t=>{
  const {page}=fixture(t)
  page.data.inspector=true
  page.data.personal={tab:'drafts',rows:[{stop:'201',id:'1',awaiting:true}]}
  let respond
  wx.request=o=>{respond=o.success}
  const checking=page.checkSubmissions()
  page.draftOwner='mock:2'
  page.data.personal={tab:'drafts',rows:[]}
  respond({statusCode:200,data:{id:'1',points:[{id:'201',status:'inspected'}]}})
  await checking
  assert.deepEqual(page.data.personal.rows,[])
})

test('扫码后补定位仅发送精度与距离，超时重试沿用原值且不上传坐标',async t=>{
  const {page,p,storage}=offline(t)
  p.canScan=false
  p.items[0].verdict='normal'
  wx.getLocation=o=>o.success({latitude:32.01,longitude:119,accuracy:12.1})
  const sent=[]
  wx.request=o=>{sent.push(o.data);o.fail()}
  page.locateExpanded()
  await page.submitPoint()
  assert.equal(sent[0].accuracy,13)
  assert.equal(sent[0].distance,1112)
  assert.doesNotMatch(JSON.stringify([...storage.values()]),/latitude|longitude|32\.01/)
  page.fix=null
  await page.resumeConnection()
  assert.deepEqual(sent[1],sent[0])
  assert.doesNotMatch(JSON.stringify(sent),/latitude|longitude/)
  page.onUnload()
})
test('扫码已有定位不再采集，补定位失败不影响提交',async t=>{
  const {page,p}=offline(t)
  p.canScan=false
  p.items[0].verdict='normal'
  let calls=0
  wx.getLocation=o=>{calls++;o.fail()}
  p.accuracy=20
  page.locateExpanded()
  assert.equal(calls,0)
  delete p.accuracy
  page.locateExpanded()
  assert.equal(calls,1)
  assert.equal(page.data.fixHint,'')
  let sent
  wx.request=o=>{sent=o.data;o.fail()}
  await page.submitPoint()
  assert.ok(sent)
  assert.equal('accuracy' in sent,false)
})

test('仅展开本人可操作且已标定的点位才单次定位，零米也展示',async t=>{
  const {page,p}=fixture(t)
  let count=0
  wx.getLocation=o=>{count++;o.success({latitude:32,longitude:119,accuracy:5})}
  page.data.expanded=null
  await page.toggleStop(event)
  assert.equal(page.data.fixHint,'距点位约 0 米')
  assert.equal(count,1)
  await page.toggleStop(event)
  assert.equal(page.fix,null)
  page.data.managed=true
  await page.toggleStop(event)
  page.data.managed=false
  p.canScan=false
  page.locateExpanded()
  p.canScan=true
  delete p.latitude
  page.locateExpanded()
  assert.equal(count,1)
})
test('扫码中返回的距离可随本次核验附带，切换点位后不接收迟到定位',async t=>{
  const {page,p}=fixture(t)
  let success,scan,body
  wx.getLocation=o=>{success=o.success}
  wx.scanCode=o=>{scan=o.success}
  wx.request=o=>{
    body=o.data
    o.success({statusCode:200,data:{...p,actions:['fill'],status:'verified',version:2,accuracy:4,distance:0}})
  }
  page.locateExpanded()
  const pending=page.scanLive(event)
  success({latitude:32,longitude:119,accuracy:4})
  scan({result:'demo-code'})
  await pending
  assert.equal(body.distance,0)
  assert.equal(body.accuracy,4)
  assert.equal(page.fix,null)
  page.data.detail.points=[p]
  page.locateExpanded()
  await page.toggleStop(event)
  success({latitude:32,longitude:119,accuracy:4})
  assert.equal(page.fix,null)
})

test('接管后仍可恢复同版草稿，点位变化则保留本人只读副本和本机待传照片',async t=>{
  const {page,p,storage,files,snap}=offline(t)
  await snap()
  storage.set('mock:1:interruptedAt',Date.now())
  page.checks={}
  drafts.restore(page,p)
  assert.equal(page.checks['201:1'][0].note,'有杂物')
  drafts.restore(page,{...p,version:2,status:'inspected'})
  assert.equal(storage.has('mock:1:201'),false)
  const row=drafts.list(page).rows[0]
  assert.equal(row.label,'只读副本')
  assert.equal(row.awaiting,false)
  const copy=drafts.archive(page,row)
  assert.match(copy.notes,/有杂物/)
  assert.equal(copy.urls.length,1)
  assert.equal(drafts.archive({...page,draftOwner:'mock:2'},row),undefined)
  assert.equal(files.size,1)
  drafts.clear(page,{id:row.rowKey})
  assert.equal(files.size,0)
})

test('接管时无法写入中断标记，重启后已实查点位仍能找回本人原稿',async t=>{
  const {page,p,storage,files,snap}=offline(t)
  await snap()
  const write=wx.setStorageSync
  wx.setStorageSync=(key,value)=>{
    if(key.endsWith(':interruptedAt'))throw Error('quota')
    write(key,value)
  }
  wx.showModal=()=>{}
  page.sessionReplaced(page.session,'异地登录')
  assert.equal(page.session,null)
  assert.equal(storage.has('mock:1:interruptedAt'),false)
  const reopened={draftOwner:'mock:1',data:{inspector:true},checks:{},attempts:{}}
  drafts.restore(reopened,{...p,version:2,status:'inspected',editable:false})
  const [row]=drafts.list(reopened).rows
  assert.ok(row?.archived)
  assert.equal(row.awaiting,false)
  const copy=drafts.archive(reopened,row)
  assert.match(copy.notes,/有杂物/)
  assert.deepEqual(copy.urls,[...files])
  assert.equal(copy.urls.length,1)
  assert.deepEqual(reopened.checks,{})
  assert.deepEqual(reopened.attempts,{})
  assert.deepEqual(drafts.list({...reopened,draftOwner:'mock:2'}).rows,[])
})

test('归档写入失败时原稿只读，新版保存及提交清理均不能覆盖原稿，恢复空间后可重试',async t=>{
  const {page,p,storage,files,snap}=offline(t)
  await snap()
  const key='mock:1:201',original=structuredClone(storage.get(key)),write=wx.setStorageSync
  wx.setStorageSync=(k,v)=>{
    if(k.startsWith('mock:1:archive:'))throw Error('quota')
    write(k,v)
  }
  const next={...p,version:2,items:[{key:'exit',verdict:'normal',photos:[],note:''}]}
  drafts.restore(page,next)
  assert.match(next.draftHint,/归档/)
  assert.equal(page.checks['201:2'],undefined)
  assert.equal(page.checks['201:1'],undefined)
  const [row]=drafts.list(page).rows
  assert.equal(row.archived,true)
  assert.match(drafts.archive(page,row).notes,/有杂物/)
  assert.equal(drafts.archive({...page,draftOwner:'mock:2'},row),undefined)
  assert.ok(!drafts.save(page,next))
  assert.match(next.draftHint,/归档/)
  drafts.clear(page,next)
  assert.deepEqual(storage.get(key),original)
  assert.equal(files.size,1)
  wx.setStorageSync=write
  assert.equal(drafts.save(page,next),true)
  assert.equal(storage.get(key).version,2)
  assert.equal(drafts.list(page).rows.length,2)
  assert.equal(drafts.clear(page,next),true)
  const [saved]=drafts.list(page).rows
  assert.equal(saved.archived,true)
  assert.deepEqual(drafts.archive(page,saved).urls,[...files])
  assert.equal(files.size,1)
})

test('归档写入后删除原稿中断，重启只列一次，手动删除不会遗留失去照片的原稿',async t=>{
  const {page,p,storage,files,snap}=offline(t)
  await snap()
  const remove=wx.removeStorageSync
  wx.removeStorageSync=()=>{throw Error('unavailable')}
  drafts.restore(page,{...p,version:2})
  assert.equal(storage.size,2)
  wx.removeStorageSync=remove
  const restarted={draftOwner:page.draftOwner,data:{inspector:true}}
  const rows=drafts.list(restarted).rows
  assert.equal(rows.length,1)
  assert.equal(rows[0].archived,true)
  assert.equal(drafts.archive(restarted,rows[0]).urls.length,1)
  assert.equal(drafts.clear(restarted,{id:rows[0].rowKey}),true)
  assert.equal(storage.size,0)
  assert.equal(files.size,0)
})

test('别处核验的下一版本不会带入旧的待核验内容或自动上传本机照片',async t=>{
  const {page,p,snap,files}=offline(t)
  p.provisional=true
  await snap()
  const {preparePoint}=require('../miniprogram/api/task-model')
  const next=preparePoint({id:p.id,version:2,status:'verified',actions:['fill'],items:[{key:'exit'}]},page)
  assert.equal(next.items[0].note,'')
  assert.deepEqual(next.items[0].photos,[])
  page.data.detail.points=[next]
  let requests=0
  wx.uploadFile=wx.request=o=>{requests++;o.fail()}
  await page.resumeConnection()
  assert.equal(requests,0)
  const [row]=drafts.list(page).rows
  assert.ok(row.archived)
  assert.deepEqual(drafts.archive(page,row).urls,[...files])
  assert.equal(files.size,1)
})

test('每项异常必须分别收到对应上报，漏项、串项和重复上报均未确认',()=>{
  const {valid}=require('../miniprogram/api/receipts')
  const input={items:[{key:'exit',verdict:'abnormal'},{key:'light',verdict:'abnormal'}]}
  const check=reports=>valid('/task-points/201/submit',input,{
    inspectionId:'78',taskPointId:'201',remaining:0,submittedAt:'2026-12-22T00:00:00Z',reports
  })
  const exit={itemKey:'exit',reportId:'1'}
  const light={itemKey:'light',reportId:'2',orderId:'5'}
  assert.equal(check([light,exit]),true)
  assert.equal(check([exit]),false)
  assert.equal(check([exit,{...light,itemKey:'exit'}]),false)
  assert.equal(check([exit,{...light,reportId:'1'}]),false)
  assert.equal(check([exit,{...light,orderId:''}]),false)
})
