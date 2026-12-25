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
