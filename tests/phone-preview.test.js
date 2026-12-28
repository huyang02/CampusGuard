const test=require('node:test')
const assert=require('node:assert/strict')
const http=require('node:http')
const fs=require('node:fs')
const vm=require('node:vm')
const gateway=require('../tools/phone-gateway.cjs')
const preview={origin:'https://fixture.run.pinggy-free.link',access:'a'.repeat(64),until:Date.now()+60000}
const ticket='23ace089-92f1-4a56-903b-9f1f3517c977'

test('开发版仅使用本机生成的隧道，上传下载同步带校验，切回模拟器后清除',async()=>{
  const wx={getDeviceInfo:()=>({platform:'ios'}),getAccountInfoSync:()=>({miniProgram:{envVersion:'develop'}})}
  const ctx={wx,module:{},require:id=>{
    if(id==='./receipts')return require('../miniprogram/api/receipts')
    if(id==='./diagnostics')return require('../miniprogram/api/diagnostics')
    if(id==='./session-cache')return require('../miniprogram/api/session-cache')
    assert.equal(id,'./phone-local');return preview
  }}
  vm.runInNewContext(fs.readFileSync(require.resolve('../miniprogram/api/transport'),'utf8'),ctx)
  const transport=ctx.module.exports
  assert.throws(()=>transport.configurePreview('https://other.run.pinggy-free.link'))
  transport.configurePreview(undefined,'tunnel')
  const seen=[]
  wx.request=wx.uploadFile=wx.downloadFile=opts=>{
    seen.push(opts)
    const url=preview.origin+'/api/v1/attachments/7/image/'+ticket
    opts.success({statusCode:200,tempFilePath:'ok',data:opts.filePath?'{"fileId":"7","status":"ready","expiresAt":"2099-01-01T00:00:00Z"}':{url}})
  }
  wx.previewImage=()=>{}
  await transport.upload('session',{path:'fixture',requestId:'test'})
  await transport.previewPhoto('7','session',()=>true)
  assert.equal(seen.length,3)
  for(const req of seen){
    assert.ok(req.url.startsWith(preview.origin+'/api/v1/'))
    assert.equal(req.header['X-Campus-Preview'],preview.access)
    assert.equal(req.header['X-Pinggy-No-Screen'],'1')
    assert.equal(req.header.Authorization,'Bearer session')
  }
  wx.getDeviceInfo=()=>({platform:'devtools'})
  transport.configurePreview(undefined,'tunnel')
  await transport.request('/me')
  assert.equal(seen.at(-1).header['X-Campus-Preview'],undefined)
  assert.equal(seen.at(-1).url,'http://127.0.0.1:8080/api/v1/me')
  wx.getAccountInfoSync=()=>({miniProgram:{envVersion:'release'}})
  assert.throws(()=>transport.configurePreview('tunnel'))
})

function listen(t,server){
  return new Promise((resolve,reject)=>{
    server.on('error',reject).listen(0,'127.0.0.1',()=>{
      t.after(()=>server.close())
      resolve(server.address().port)
    })
  })
}
test('网关只转发获准操作，照片只改写同源票据，管理接口与过期入口不可达',async t=>{
  const calls=[]
  const upstream=await listen(t,http.createServer((req,res)=>{
    calls.push(req)
    res.setHeader('X-Trace-Id',req.url.endsWith('/me')?'invalid-trace':'a'.repeat(32))
    const host=req.url.endsWith('/8')?'http://elsewhere':'http://127.0.0.1:'+upstream
    res.end(JSON.stringify({url:host+req.url+'/image/'+ticket}))
  }))
  const cfg={...preview}
  const port=await listen(t,gateway(cfg,upstream))
  const check=(path,overrides={},method='GET')=>new Promise((resolve,reject)=>{
    const headers={'x-forwarded-proto':'https',host:'fixture.run.pinggy-free.link','x-campus-preview':preview.access,authorization:'Bearer test',...overrides}
    const request=http.request({host:'127.0.0.1',path,port,method,headers},res=>{
      let text=''
      res.on('data',chunk=>{text+=chunk})
      res.on('end',()=>resolve({status:res.statusCode,text,trace:res.headers['x-trace-id']}))
    })
    request.on('error',reject)
    request.end(method==='POST'?'{}':undefined)
  })
  assert.equal((await check('/api/v1/me',{'x-campus-preview':'wrong'})).status,403)
  assert.equal((await check('/api/v1/me',{'x-forwarded-proto':'http'})).status,403)
  assert.equal((await check('/api/v1/me',{host:'example.org'})).status,403)
  assert.equal((await check('/api/v1/plans')).status,404)
  assert.equal((await check('/api/v1/points',{},'POST')).status,404)
  assert.equal((await check('/api/v1/tasks/../plans')).status,404)
  assert.equal(calls.length,0)
  assert.equal((await check('/api/v1/sessions/wechat',{},'POST')).status,200)
  assert.equal(calls[0].headers['x-campus-preview'],undefined)
  assert.equal(calls[0].headers.authorization,'Bearer test')
  assert.equal((await check('/api/v1/me',{'X-Trace-Id':'b'.repeat(32)})).trace,undefined)
  assert.equal(calls.at(-1).headers['x-trace-id'],undefined)
  assert.equal((await check('/api/v1/sessions/resume',{},'POST')).status,200)
  assert.equal((await check('/api/v1/sessions/resume')).status,404)
  for(const endpoint of ['sessions/recover','accounts/reset-code']){
    assert.equal((await check('/api/v1/'+endpoint,{},'POST')).status,200)
    assert.equal((await check('/api/v1/'+endpoint)).status,404)
  }
  const result=await check('/api/v1/attachments/7')
  assert.equal(result.trace,'a'.repeat(32))
  assert.equal(JSON.parse(result.text).url,preview.origin+'/api/v1/attachments/7/image/'+ticket)
  assert.equal((await check('/api/v1/attachments/8')).status,502)
  cfg.until=0
  assert.equal((await check('/api/v1/me')).status,403)
})
