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
    o.success({statusCode:200,data:JSON.stringify({fileId:'11',expiresAt:new Date(Date.now()+300000).toISOString()})})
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
test('保存失败给出提示且不遗留无主文件',async()=>{
  const {files}=setup()
  const page=open(3)
  wx.setStorageSync=()=>{throw Error('full')}
  await evidence.photo.call(page,tap({}))
  assert.match(page.data.formHint,/无法保存/)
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
