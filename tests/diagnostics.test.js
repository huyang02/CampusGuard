const test=require('node:test')
const assert=require('node:assert/strict')
const transport=require('../miniprogram/api/transport')
const cache=require('../miniprogram/api/session-cache')
const choose=require('../miniprogram/api/choose-photo')

function capture(t){
  const logs=[]
  t.mock.method(console,'warn',(...args)=>logs.push(args))
  global.wx={}
  t.after(()=>delete global.wx)
  return logs
}

test('普通请求、上传和预览错误可与接口日志关联，忽略非法追踪头',async t=>{
  capture(t)
  const logs=[],traceId='ab12'.repeat(8)
  t.mock.method(console,'info',(...args)=>logs.push(args))
  const bad={statusCode:403,header:{'X-TRACE-Id':traceId},data:{message:'private message'}}
  wx.request=o=>o.success(bad)
  await assert.rejects(transport.request('/me','private'),{traceId})
  wx.uploadFile=o=>o.success({...bad,data:JSON.stringify(bad.data)})
  await assert.rejects(transport.upload('private',{path:'private'}),{traceId})
  wx.request=o=>o.success({statusCode:200,data:{url:o.url+'/image/'+'1'.repeat(36)}})
  wx.downloadFile=o=>o.success(bad)
  await assert.rejects(transport.previewPhoto('7','private',()=>true),{traceId})
  wx.request=o=>o.success({...bad,header:{'x-trace-id':traceId+'\nprivate'}})
  await assert.rejects(transport.request('/me','private'),e=>!e.traceId)
  assert.deepEqual(logs,Array(3).fill(['[CampusGuard] HTTP',403,'traceId='+traceId]))
})

test('缓存故障仅记录操作和类别，重复写入限频，不输出恢复凭据与本机路径',async t=>{
  const logs=capture(t)
  const secret='wxfile://private/demo-ticket'
  wx.getStorageSync=()=>({slot:'campus:resume:v1:'+secret})
  wx.setStorageSync=()=>{throw Error('quota '+secret)}
  wx.removeStorageSync=()=>{throw Error('permission denied '+secret)}
  wx.canIUse=()=>true
  wx.getStorage=o=>o.fail({errMsg:'timeout '+secret})
  assert.equal(cache.reset(),false)
  assert.equal(cache.reset(),false)
  assert.equal(await cache.read({base:transport.base,slot:secret},transport.base),null)
  assert.deepEqual(logs,[
    ['[CampusGuard]','session.marker.save','storage-full'],
    ['[CampusGuard]','session.ticket.remove','permission'],
    ['[CampusGuard]','session.ticket.read','timeout']
  ])
})

test('主动取消选图保持安静，压缩失败使用合规原图，上传响应损坏不能当成功',async t=>{
  const logs=capture(t)
  wx.chooseMedia=o=>o.fail({errMsg:'chooseMedia:fail cancel'})
  assert.equal(await choose(true),null)
  assert.deepEqual(logs,[])
  const file={size:800000,tempFilePath:'wxfile://private/camera'}
  wx.chooseMedia=o=>o.success({tempFiles:[file]})
  wx.getFileSystemManager=()=>({getFileInfo(){}})
  wx.compressImage=o=>o.fail({errMsg:file.tempFilePath})
  assert.equal(await choose(true),file)
  wx.uploadFile=o=>o.success({statusCode:200,data:'<html>private session</html>'})
  await assert.rejects(transport.upload('secret',{path:file.tempFilePath,requestId:'mock'}),/上传失败/)
  assert.deepEqual(logs,[
    ['[CampusGuard]','photo.compress','failed'],
    ['[CampusGuard]','photo.upload.parse','invalid-format']
  ])
})

test('取消接管通知服务端失败时仍停留在原会话，不泄露确认凭据',async t=>{
  const logs=capture(t),calls=[]
  wx.showModal=o=>o.success({confirm:false})
  wx.request=o=>{
    const action=o.url.split('/').pop()
    calls.push(action)
    if(action==='cancel')return o.success({statusCode:503,data:{message:'private challenge'}})
    o.success({statusCode:409,data:{code:'SESSION_ACTIVE',challenge:'private challenge'}})
  }
  await assert.rejects(transport.authenticate('/sessions/wechat',{}),{code:'LOGIN_CANCELLED'})
  assert.deepEqual(calls,['wechat','cancel'])
  assert.deepEqual(logs,[['[CampusGuard]','session.cancel','HTTP 503']])
})
