const test=require('node:test')
const assert=require('node:assert/strict')
const live=require('../miniprogram/api/live')

test('异常说明和照片按检查项隔离，重试、版本和会话边界生效',async t=>{
  let version=1,attempt=0
  const ids=[]
  global.wx={
    request({url,success}){
      const data=url.endsWith('/me')?{binding:'approved',grants:[{role:'inspector'}]}:{
        id:'100',startAt:'2030-01-01T00:00:00Z',dueAt:'2030-01-01T03:00:00Z',
        points:[{id:'200',version,status:'verified',actions:['fill'],items:[{key:'door'},{key:'stairs'}]}]
      }
      success({data,statusCode:200})
    },
    chooseMedia({success}){success({tempFiles:[{tempFilePath:'camera.jpg',size:20}]})},
    uploadFile({formData,success,fail}){
      ids.push(formData.requestId)
      if(!attempt++)return fail()
      success({statusCode:200,data:JSON.stringify({status:'ready',fileId:String(attempt),expiresAt:'2099-01-01T00:00:00Z'})})
    }
  }
  t.after(()=>{delete global.wx})
  const page={...live,session:'inspector',data:{},setData(d){Object.assign(this.data,d)}}
  const load=async()=>{await page.loadLive('100');page.setData({expanded:'200'});return page.data.detail.points[0].items}
  const event=(idx,extra={})=>({currentTarget:{dataset:{idx,...extra}}})
  const [a,b]=await load()
  for(const idx of [0,1]){
    page.editCheck(event(idx,{verdict:'abnormal'}))
    page.editCheck({...event(idx),detail:{value:'位置'+idx}})
    await page.evidence(event(idx))
  }
  assert.ok(a.photos[0].error)
  assert.equal(b.photos[0].fileId,'2')
  await page.evidence(event(0,{photoid:ids[0]}))
  assert.equal(ids[0],ids[2])
  assert.notEqual(ids[0],ids[1])
  assert.equal(a.photos[0].fileId,'3')
  assert.equal((await load())[1].note,'位置1')
  await page.evidence(event(0,{photoid:ids[0],remove:'yes'}))
  assert.equal(a.photos.length,0)
  assert.equal(b.photos.length,1)
  version++
  assert.equal((await load())[1].note,'')
  wx.uploadFile=({success})=>success({statusCode:401,data:'{}'})
  page.editCheck(event(1,{verdict:'abnormal'}))
  await page.evidence(event(1))
  assert.equal(page.session,null)
  assert.equal(page.data.detail,null)
  assert.deepEqual(page.checks,{})
})

test('提交防连点，正常项不带异常材料，刷新失败保留回执和其他点的草稿',async t=>{
  let respond,offline=false
  const attempts=[]
  global.wx={
    request({url,data,success,fail}){
      if(url.endsWith('/submit')){
        attempts.push(data)
        respond=()=>success({statusCode:200,data:{submittedAt:'2026-12-22T00:00:00Z',inspectionId:'78',taskPointId:'200',reports:[],remaining:1}})
      }else if(offline)fail()
      else if(url.endsWith('/me'))success({statusCode:200,data:{binding:'approved',grants:[{role:'inspector'}]}})
      else success({statusCode:200,data:{
        id:'100',startAt:'2030-01-01T00:00:00Z',dueAt:'2030-01-01T03:00:00Z',
        points:['200','201'].map(id=>({id,version:1,status:'verified',actions:['fill'],
          items:[{key:'door',name:'安全出口',minAbnormalPhotos:1}]}))
      }})
    }
  }
  t.after(()=>{delete global.wx})
  const page={...live,session:'inspector',data:{},setData(d){Object.assign(this.data,d)}}
  await page.loadLive('100')
  page.setData({expanded:'200'})
  const [first,other]=page.data.detail.points
  Object.assign(first.items[0],{verdict:'abnormal',note:'纸箱',photos:[{fileId:'10',expiresAt:'2099-01-01T00:00:00Z'}]})
  other.items[0].note='灯不亮'
  page.editCheck({currentTarget:{dataset:{idx:0,verdict:'normal'}}})
  const submitting=page.submitPoint()
  await page.submitPoint()
  assert.equal(attempts.length,1)
  assert.deepEqual(attempts[0].items,[{key:'door',verdict:'normal'}])
  offline=true
  respond()
  await submitting
  assert.ok(page.data.liveError)
  assert.equal(page.data.submitting,false)
  assert.equal(first.record.summary,'全部正常')
  assert.equal(first.inspectionId,'78')
  assert.equal(first.editable,false)
  assert.equal(page.checks['200:1'],undefined)
  assert.equal(page.checks['201:1'][0].note,'灯不亮')
})

test('重新打开页面后按账号和点位版本恢复，保留上传引用和原提交号',async t=>{
  let owner='1',version=1,allow=true,offline=true
  const storage=new Map(),submitted=[]
  global.wx={
    getStorageSync:key=>structuredClone(storage.get(key)),
    setStorageSync:(key,data)=>storage.set(key,structuredClone(data)),
    removeStorageSync:key=>storage.delete(key),
    chooseMedia:({success})=>success({tempFiles:[{tempFilePath:'local-private.jpg',size:82}]}),
    uploadFile:({success})=>success({statusCode:200,data:JSON.stringify({status:'ready',fileId:'99',expiresAt:'2099-01-01T00:00:00Z'})}),
    request({url,data,success,fail}){
      if(url.endsWith('/submit')){
        submitted.push(data)
        if(offline)return fail()
        allow=false
        return success({statusCode:200,data:{submittedAt:'2026-12-22T00:00:00Z',inspectionId:'78',taskPointId:'200',remaining:0,
          reports:[{itemKey:'door',reportId:'75',orderId:'101'}]}})
      }
      if(url.endsWith('/me'))return success({statusCode:200,data:{id:owner,binding:'approved',grants:[{role:'inspector'}]}})
      success({statusCode:200,data:{
        id:'100',startAt:'2030-01-01T00:00:00Z',dueAt:'2030-01-01T03:00:00Z',
        points:[{id:'200',version,status:allow?'verified':'inspected',inspectionId:allow?undefined:'78',
          actions:allow?['fill']:[],items:[{key:'door',minAbnormalPhotos:1}]}]
      }})
    }
  }
  t.after(()=>{delete global.wx})
  async function open(){
    const page={...live,session:'private-token',data:{},setData(d){Object.assign(this.data,d)}}
    await page.loadLive('100')
    page.setData({expanded:'200'})
    return page
  }
  const item=p=>p.data.detail.points[0].items[0]
  const event={currentTarget:{dataset:{idx:0,verdict:'abnormal'}}}
  const first=await open()
  first.editCheck(event)
  first.editCheck({...event,detail:{value:'出口被挡'}})
  await first.evidence(event)
  await first.submitPoint()
  first.onUnload()
  assert.equal(storage.size,1)
  const saved=[...storage.values()][0]
  assert.doesNotMatch(JSON.stringify(saved),/private-token|local-private/)
  owner='2'
  const second=await open()
  assert.equal(item(second).note,'')
  assert.deepEqual(item(second).photos,[])
  owner='1'
  const resumed=await open()
  assert.equal(item(resumed).note,'出口被挡')
  assert.equal(item(resumed).photos[0].fileId,'99')
  offline=false
  await resumed.submitPoint()
  assert.equal(submitted.length,2)
  assert.deepEqual(submitted[1],submitted[0])
  assert.equal(storage.size,0)
  allow=true
  const key=resumed.draftOwner+':200'
  saved.items[0].photos[0].expiresAt='2000-01-01T00:00:00Z'
  storage.set(key,saved)
  const expired=await open()
  assert.equal(item(expired).note,'出口被挡')
  assert.equal(item(expired).photos.length,0)
  assert.match(item(expired).error,/重新拍摄/)
  version++
  assert.equal(item(await open()).note,'')
  assert.equal(storage.has(key),false)
  assert.deepEqual([...storage.keys()],[resumed.draftOwner+':archive:200:'+saved.summary.saved])
  assert.equal([...storage.values()][0].items[0].note,'出口被挡')
  assert.equal(submitted.length,2)
  wx.setStorageSync=()=>{throw Error('quota')}
  const full=await open()
  full.editCheck(event)
  assert.match(full.data.detail.points[0].draftHint,/当前页面/)
})

test('预览只向当前服务发送会话，切换点位后丢弃迟到的照片',async t=>{
  const page={...live,session:'session',seq:1,data:{expanded:'200'},setData(d){Object.assign(this.data,d)}}
  const event={currentTarget:{dataset:{file:'90'}}}
  let downloads=0,previews=0,redirect=true
  global.wx={
    request({url,success}){
      const path=redirect?'https://invalid.example':url
      success({statusCode:200,data:{url:path+'/image/'+'a'.repeat(36)}})
    },
    showToast(){},
    downloadFile({header,success}){
      assert.equal(header.Authorization,'Bearer session')
      downloads++
      page.setData({expanded:'201'})
      success({statusCode:200,tempFilePath:'preview'})
    },
    previewImage(){previews++}
  }
  t.after(()=>{delete global.wx})
  await page.previewPhoto(event)
  assert.equal(downloads,0)
  redirect=false
  await page.previewPhoto(event)
  assert.equal(downloads,1)
  assert.equal(previews,0)
  assert.equal(page.data.previewing,'')
})
