const test=require('node:test')
const assert=require('node:assert/strict')
const evidence=require('../miniprogram/api/evidence')
const {storageOwner}=require('../miniprogram/api/transport')

function setup(){
  const storage=new Map(),files=new Set()
  global.wx={
    env:{USER_DATA_PATH:'/private'},
    getStorageSync:key=>structuredClone(storage.get(key)),
    setStorageSync:(key,value)=>storage.set(key,structuredClone(value)),
    removeStorageSync:key=>storage.delete(key),
    getFileSystemManager:()=>({
      copyFile:o=>{files.add(o.destPath);o.success()},
      accessSync:path=>assert.ok(files.has(path)),
      unlink:o=>files.delete(o.filePath)
    }),
    chooseMedia:o=>o.success({tempFiles:[{tempFilePath:'/camera/path',size:120}]}),
    uploadFile:o=>o.fail()
  }
  return {storage,files}
}
function open(id,version){
  const compose=version===undefined
  const page={
    session:'private-session',
    data:{compose,photos:[],note:'',category:'',pointId:'',reason:'',detail:{version}},
    setData(patch){Object.assign(this.data,patch)},
    fail(err){this.error=err.message}
  }
  evidence.restore(page,storageOwner(id)+(compose?':report':':repair:42'),compose?[{id:'7'}]:null)
  return page
}
const tap=dataset=>({currentTarget:{dataset}})

test('上报回执为空或证据不符时不清稿，重新打开仍使用原请求号',async()=>{
  const {storage}=setup()
  const controller=require('../miniprogram/pages/intake/controller')
  const resume=()=>{
    const saved=open(3)
    return {...saved,...controller(),data:saved.data,list:async()=>{}}
  }
  const page=resume()
  const fields={pointId:'7',note:'灯不亮',category:'light'}
  Object.assign(page.data,fields,{photos:[{fileId:'11',expiresAt:'2099-01-01T00:00:00Z'}]})
  const valid={...fields,id:'17',status:'pending',fileIds:['11']}
  const sent=[]
  for(const data of [{},{...valid,fileIds:['22']},{...valid,pointId:'8'}]){
    wx.request=o=>{sent.push(o.data);o.success({statusCode:200,data})}
    await page.submit()
    assert.match(page.data.error,/回执/)
    assert.ok(!page.data.noticeConfirmed)
    assert.equal(storage.get(page.formKey).photos[0].fileId,'11')
    assert.equal(page.data.note,fields.note)
  }
  const next=resume()
  wx.request=o=>{sent.push(o.data);o.success({statusCode:200,data:valid})}
  await next.submit()
  assert.equal(sent.length,4)
  assert.equal(new Set(sent.map(body=>body.requestId)).size,1)
  assert.equal(next.data.notice,'已收到上报 #17')
  assert.equal(storage.size,0)
})
test('上报断网照片仅同账号恢复，复用上传编号并清理副本',async()=>{
  const {storage,files}=setup()
  const page=open(3)
  Object.assign(page.data,{pointId:'7',category:'light',note:'灯不亮'})
  await evidence.photo.call(page,tap({}))
  assert.equal(page.data.photos[0].failed,true)
  assert.equal(files.size,1)
  assert.doesNotMatch(JSON.stringify(storage.get(page.formKey)),/private-session|camera|private/)
  assert.deepEqual(open(4).data.photos,[])
  const resumed=open(3)
  assert.equal(resumed.data.note,'灯不亮')
  const id=page.data.photos[0].requestId
  assert.equal(resumed.data.photos[0].requestId,id)
  wx.uploadFile=o=>{
    assert.equal(o.formData.requestId,id)
    o.success({statusCode:200,data:JSON.stringify({status:'ready',fileId:'11',expiresAt:new Date(Date.now()+300000).toISOString()})})
  }
  await evidence.photo.call(resumed,tap({id}))
  assert.equal(files.size,0)
  assert.equal(open(3).data.photos[0].fileId,'11')
  resumed.pending={requestId:'second'}
  evidence.save(resumed)
  evidence.clear(resumed.formKey,'first')
  assert.equal(open(3).pending.requestId,'second')
  evidence.clear(resumed.formKey,'second')
  assert.equal(storage.size,0)
})
test('整改换版本不复用照片，取消放弃仍保留，确认后释放文件',async()=>{
  const {files,storage}=setup()
  const page=open(3,1)
  page.data.reason='修复灯管'
  await evidence.photo.call(page,tap({}))
  assert.equal(open(3,1).data.reason,'修复灯管')
  assert.equal(open(3,2).data.reason,'')
  assert.equal(files.size,0)
  const next=open(3,2)
  await evidence.photo.call(next,tap({}))
  for(const confirm of [false,true]){
    wx.showModal=o=>o.success({confirm})
    evidence.discardForm.call(next)
    assert.equal(files.size,confirm?0:1)
    assert.equal(storage.size,confirm?0:1)
  }
})

test('上报、整改和无法进入登记共用明确状态，照片缺失时仅恢复可用内容',async()=>{
  const {storage}=setup()
  const valid={fileId:'11',expiresAt:'2099-01-01T00:00:00Z'}
  const first=open(7,1)
  first.data.reason='已检查'
  first.data.photos=[valid,{path:'temporary'}]
  assert.equal(evidence.save(first),true)
  assert.equal(first.data.formState,'temporary')
  assert.equal(storage.get(first.formKey).interrupted,true)
  const restored=open(7,1)
  assert.equal(restored.data.reason,'已检查')
  assert.deepEqual(restored.data.photos.map(p=>p.fileId),['11'])
  assert.equal(restored.data.formState,'missing')
  const report=open(7)
  report.data.photos=[valid,{fileId:'12',expiresAt:'2001-01-01T00:00:00Z'},{fileId:'13',expiresAt:'invalid'}]
  evidence.save(report)
  const next=open(7)
  assert.equal(next.data.formState,'missing')
  assert.equal(next.data.photos.length,1)
  const block=blockPage(7)
  storage.set(block.draftOwner+':block:72',{version:1,reason:'上锁',photos:[],interrupted:true})
  await block.beginChange()
  assert.equal(block.data.changeForm.formState,'missing')
  assert.equal(block.data.changeForm.reason,'上锁')
  assert.deepEqual(Object.keys(evidence.formTips).filter(key=>evidence.formTips[key].resume),['saved','restored'])
})

test('草稿重开一次更新，读取及清理故障保留原稿，清理成功重置状态',()=>{
  const {storage}=setup()
  const page=open(3,1)
  page.data.reason='楼道已清理'
  evidence.save(page)
  assert.equal(page.data.formState,'saved')
  const original=storage.get(page.formKey)
  const read=wx.getStorageSync,remove=wx.removeStorageSync
  wx.getStorageSync=()=>{throw Error('read')}
  const next=open(3,1)
  assert.equal(next.data.formState,'readFailed')
  assert.deepEqual(storage.get(page.formKey),original)
  wx.getStorageSync=read
  const calls=[]
  next.setData=patch=>{calls.push(patch);Object.assign(next.data,patch)}
  evidence.restore(next,page.formKey)
  assert.equal(next.data.formState,'restored')
  assert.equal(calls.length,1)
  wx.showModal=o=>o.success({confirm:true})
  wx.removeStorageSync=()=>{throw Error('remove')}
  evidence.discardForm.call(next)
  assert.equal(next.data.formState,'clearFailed')
  assert.equal(next.data.reason,'楼道已清理')
  assert.deepEqual(storage.get(page.formKey),original)
  wx.removeStorageSync=remove
  evidence.discardForm.call(next)
  assert.equal(next.data.formState,'')
  assert.equal(storage.size,0)
})

test('保存失败给出提示且不遗留无主文件',async()=>{
  const {files}=setup()
  const page=open(3)
  wx.setStorageSync=()=>{throw Error('full')}
  await evidence.photo.call(page,tap({}))
  assert.equal(page.data.formState,'failed')
  assert.match(evidence.formTips[page.data.formState].text,/无法保存/)
  assert.equal(files.size,0)
})

function blockPage(owner,version=1,upload=async()=>{throw Error('断网')}){
  const point={id:'72',version,operation:'block',items:[]}
  return {
    ...require('../miniprogram/api/point-changes')(async()=>{},upload),
    session:'session',draftOwner:storageOwner(owner),changeSequence:0,
    data:{detail:{id:'41',points:[point]},expanded:'72'},
    setData(patch){Object.assign(this.data,patch)}
  }
}
test('无法进入草稿恢复离线照片，账号隔离，原编号重传，保留正常巡检草稿',async()=>{
  const {storage,files}=setup()
  const first=blockPage(7)
  const check=first.draftOwner+':72'
  storage.set(check,{version:1})
  await first.beginChange()
  first.editReason({detail:{value:'防火门上锁'}})
  await first.changePhoto(tap({}))
  const photoid=first.data.changeForm.photos[0].requestId
  assert.equal(files.size,1)
  const other=blockPage(8)
  await other.beginChange()
  assert.equal(other.data.changeForm.reason,'')
  const next=blockPage(7,1,async(token,p)=>{
    assert.equal(p.requestId,photoid)
    return {fileId:'33',expiresAt:'2099-01-01T00:00:00Z'}
  })
  await next.beginChange()
  assert.equal(next.data.changeForm.reason,'防火门上锁')
  assert.equal(next.data.changeForm.photos[0].error,'待上传')
  await next.changePhoto(tap({photoid}))
  assert.equal(next.data.changeForm.photos[0].fileId,'33')
  assert.equal(files.size,0)
  wx.showModal=o=>o.success({confirm:true})
  next.discardBlock()
  assert.equal(next.data.changeForm,null)
  assert.deepEqual([...storage.keys()],[check])
})
test('无法进入点位版本已变化，清除旧说明及本地照片',async()=>{
  const {files,storage}=setup()
  const first=blockPage(7)
  await first.beginChange()
  first.editReason({detail:{value:'门锁'}})
  await first.changePhoto(tap({}))
  const changed=blockPage(7,2)
  await changed.beginChange()
  assert.equal(changed.data.changeForm.reason,'')
  assert.equal(files.size,0)
  assert.equal(storage.size,0)
})

test('大图先缩小再保存，超时重试复用同一文件和请求号',async()=>{
  const {files}=setup()
  const page=open(3)
  const uploads=[]
  const fs=wx.getFileSystemManager()
  let compressed=0
  wx.chooseMedia=o=>o.success({tempFiles:[{size:6*1024*1024,tempFilePath:'large.jpg'}]})
  wx.getImageInfo=o=>o.success({width:3000,height:4000})
  wx.compressImage=o=>{
    assert.equal(o.src,'large.jpg')
    assert.equal(o.compressedWidth,1200)
    assert.equal(o.compressedHeight,1600)
    compressed++
    o.success({tempFilePath:'small.jpg'})
  }
  let source
  wx.getFileSystemManager=()=>({...fs,getFileInfo:o=>o.success({size:390000}),
    copyFile:o=>{source=o.srcPath;fs.copyFile(o)}})
  wx.uploadFile=o=>{
    uploads.push(o)
    if(uploads.length===1)return o.fail({errMsg:'uploadFile:fail timeout'})
    o.success({statusCode:200,data:JSON.stringify({status:'ready',fileId:'55',expiresAt:'2099-01-01T00:00:00Z'})})
  }
  await evidence.photo.call(page,tap({}))
  assert.match(page.error,/超时/)
  assert.equal(uploads[0].timeout,90000)
  assert.equal(source,'small.jpg')
  assert.equal(files.size,1)
  const id=page.data.photos[0].requestId
  const resumed=open(3)
  await evidence.photo.call(resumed,tap({id}))
  assert.equal(compressed,1)
  assert.equal(uploads[1].formData.requestId,id)
  assert.equal(resumed.data.photos[0].fileId,'55')
  assert.equal(files.size,0)
})

test('压缩失败或结果变大用原图，小图跳过，超限文件不上传',async()=>{
  setup()
  const choose=require('../miniprogram/api/choose-photo')
  const file={tempFilePath:'original',size:670000}
  wx.chooseMedia=o=>o.success({tempFiles:[file]})
  let attempts=0
  wx.compressImage=o=>{attempts++;o.fail({})}
  wx.getFileSystemManager=()=>({getFileInfo:o=>o.success({size:800000})})
  assert.equal(await choose(true),file)
  wx.compressImage=o=>{attempts++;o.success({tempFilePath:'larger'})}
  assert.equal(await choose(true),file)
  file.size=512
  assert.equal(await choose(false),file)
  assert.equal(attempts,2)
  delete wx.compressImage
  file.size=6000000
  await assert.rejects(choose(true),/5 MB/)
})

test('选图后会话失效不会把旧照片上传给下一个账号，权限失败释放上传状态',async()=>{
  setup()
  const page=open(3)
  let sent=0
  wx.uploadFile=o=>{sent++;o.success({statusCode:401,data:'{}'})}
  const picking=evidence.photo.call(page,tap({}))
  page.session='next'
  await picking
  assert.equal(sent,0)
  const other=open(4)
  other.fail=()=>{other.session=null;other.setData({photos:[]})}
  await evidence.photo.call(other,tap({}))
  assert.equal(sent,1)
  assert.equal(other.data.uploading,false)
  assert.deepEqual(other.data.photos,[])
})

test('上报请求号无法保存时保留旧稿且不发送，恢复写入后再提交',async()=>{
  const {storage}=setup()
  const page=open(3)
  const intake=require('../miniprogram/pages/intake/controller')()
  Object.assign(page.data,{pointId:'7',note:'灯不亮',category:'light',photos:[{fileId:'11',expiresAt:'2099-01-01T00:00:00Z'}]})
  evidence.save(page)
  let sent=0
  const write=wx.setStorageSync
  wx.setStorageSync=()=>{throw Error('quota')}
  wx.request=o=>{sent++;o.fail()}
  await intake.submit.call(page)
  assert.match(page.data.error,/本次未发送/)
  assert.equal(sent,0)
  assert.equal(storage.get(page.formKey).note,'灯不亮')
  const key=page.pending.requestId
  wx.setStorageSync=write
  await intake.submit.call(page)
  assert.equal(sent,1)
  assert.equal(storage.get(page.formKey).pending.requestId,key)
})
