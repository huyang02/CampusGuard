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
      success({statusCode:200,data:JSON.stringify({fileId:String(attempt),expiresAt:'2099-01-01T00:00:00Z'})})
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
        respond=()=>success({statusCode:200,data:{inspectionId:'78',taskPointId:'200',reports:[],remaining:1}})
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
