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
  page.locateOnce(event)
  assert.deepEqual(geo.evidence(page,p),{accuracy:400,distance:1112})
  assert.deepEqual(geo.evidence(page,{...p,id:'202'}),{})
  page.fix.at-=61000
  assert.deepEqual(geo.evidence(page,p),{})
  wx.getLocation=o=>o.fail()
  page.locateOnce(event)
  assert.deepEqual(geo.evidence(page,p),{})
  let late
  wx.getLocation=o=>{late=o.success}
  page.locateOnce(event)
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
    o.success({statusCode:200,data:JSON.stringify({fileId:'77',expiresAt:'2099-01-01T00:00:00Z'})})
  }
  await page.resumeConnection()
  assert.deepEqual(sent,[[requestId,true]])
  assert.equal(files.size,0)
  assert.equal(storage.get('mock:1:201').items[0].photos[0].fileId,'77')
})
test('照片移除、草稿失效只清理对应副本',async t=>{
  const {page,p,files,snap}=offline(t)
  await snap()
  await snap()
  assert.equal(files.size,2)
  await page.evidence({currentTarget:{dataset:{idx:0,photoid:p.items[0].photos[0].requestId,remove:'yes'}}})
  assert.equal(files.size,1)
  drafts.restore(page,{...p,version:2})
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
  let finish,uploads=0
  wx.uploadFile=o=>{uploads++;o.fail()}
  fs.copyFile=o=>{files.add(o.destPath);finish=o.success}
  const pending=snap()
  await Promise.resolve()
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
    o.success({statusCode:200,data:{inspectionId:'78',taskPointId:p.id,reports:[],remaining:1}})
  }
  page.loadLive=async()=>{}
  await page.submitPoint()
  assert.deepEqual(sent,[[{key:'exit',verdict:'normal'}]])
  assert.deepEqual([...storage.keys()],['mock:1:202'])
  assert.equal(files.size,0)
})
