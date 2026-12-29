const assert=require('node:assert/strict')
const test=require('node:test')
const transport=require('../miniprogram/api/transport')
const live=require('../miniprogram/api/live')
function fixture(kind){
  const template=kind==='stats'?live:require('../miniprogram/pages/'+kind+'/controller')()
  const patches=[],urls=[]
  const page={...template,seq:0,statsSeq:0,session:'test',scope:'managed',
    data:{...template.data,loading:false,stats:{area:{id:'2'},areas:[{id:'2',title:'教学楼'}],
      from:'2026-12-01',to:'2026-12-28',rows:[],report:{asOf:'2026-12-28T00:00:00Z',tasks:[{key:'dueTasks',count:200}],orders:[]}}},
    setData(patch){
      patches.push(structuredClone(patch))
      for(const [key,value] of Object.entries(patch)){
        const path=key.replace(/\[(\d+)\]/g,'.$1').split('.')
        const last=path.pop()
        path.reduce((target,part)=>target[part],this.data)[last]=value
      }
    }}
  function respond(o){
    const n=Number(new URL(o.url).searchParams.get('page'))
    const items=Array.from({length:20},(_,i)=>{
      const id=String((n-1)*20+i+1)
      if(kind==='stats')return {id,entity:'task',label:'教学楼 A 栋 · 早班 '+id}
      const shared={id,version:1,pointId:'2',pointName:'教学楼 A 栋 · 二楼 · 楼梯口',category:'light',actions:[]}
      if(kind==='dispatch')return {...shared,code:'CG-R-'+id,originalNote:'楼梯口照明故障'.repeat(20),status:'assigned',
        priority:'regular',overdue:false,assigneeName:'测试员',dueAt:'2026-12-29T08:00:00Z'}
      return {...shared,note:'楼梯口照明故障'.repeat(20),status:'pending',source:'student',progress:'received',
        fileIds:['7','8','9'],createdAt:'2026-12-28T00:00:00Z'}
    })
    o.success({statusCode:200,data:{page:n,total:200,items}})
  }
  global.wx={pageScrollTo(){},request(o){urls.push(o.url);respond(o)}}
  const load=n=>kind==='stats'?page.loadStatsRows('dueTasks',n):page.list(n>1)
  const rows=()=>kind==='stats'?page.data.stats.rows:page.data.rows
  return {page,patches,urls,load,rows,respond}
}
async function measure(kind){
  const {patches,load,rows,urls}=fixture(kind)
  const bytes=[]
  for(let n=1;n<=10;n++){
    await load(n)
    bytes.push(patches.splice(0).reduce((sum,p)=>sum+Buffer.byteLength(JSON.stringify(p)),0))
  }
  return {kind,requests:urls.length,count:rows().length,total:bytes.reduce((a,b)=>a+b),second:bytes[1],last:bytes[9]}
}
test('工单、上报和统计连续加载十页，增量更新只含新行，末页开销不随已有行数增长',async t=>{
  t.after(()=>delete global.wx)
  for(const kind of ['dispatch','intake','stats']){
    const result=await measure(kind)
    t.diagnostic(JSON.stringify(result))
    assert.equal(result.count,200)
    assert.equal(result.requests,10)
    assert.ok(result.last<result.second*1.1)
    const {page,patches,rows,load}=fixture(kind)
    await load(1)
    const first=rows()[0]
    patches.length=0
    await load(2)
    const key=kind==='stats'?'stats.rows':'rows'
    assert.equal(rows()[0],first)
    assert.equal(rows()[39].id,'40')
    assert.ok(patches.every(p=>!('rows' in p)&&!('stats' in p)))
    assert.equal(patches.at(-1)[key+'[20]'].id,'21')
    assert.equal(patches.at(-1)[key+'[19]'],undefined)
    if(kind==='dispatch')assert.equal(first.originalNote,undefined)
    if(kind==='intake')assert.equal(first.photoCount,3)
    await load(1)
    assert.equal(rows().length,20)
    assert.equal(kind==='stats'?page.data.stats.page:page.data.page,1)
  }
})

test('进行中的相同列表读取只发一次，换会话、切筛选或完成后刷新必须重查',async t=>{
  t.after(()=>delete global.wx)
  for(const kind of ['dispatch','intake']){
    const {page,respond,rows}=fixture(kind)
    if(kind==='intake'){page.scope='inbox';page.data.inbox=true}
    const calls=[]
    wx.request=o=>calls.push(o)
    const first=page.list(),same=page.list()
    assert.equal(calls.length,1)
    respond(calls[0])
    await Promise.all([first,same])
    assert.equal(page.listRead,null)
    const refresh=page.list()
    assert.equal(calls.length,2)
    page.session='new'
    const current=page.list()
    assert.equal(calls.length,3)
    calls[1].success({statusCode:403,data:{message:'旧会话'}})
    await refresh
    assert.equal(page.session,'new')
    assert.equal(page.data.error,'')
    const filter=page.list(false,kind==='dispatch'?{filter:'review'}:{waiting:false})
    page.finishListFade()
    assert.equal(calls.length,4)
    calls[3].success({statusCode:200,data:{items:[],total:0,page:1}})
    await filter
    respond(calls[2])
    await current
    assert.equal(rows().length,0)
    assert.equal(page.listRead,null)
  }
})

test('分页失败或重叠保留第一屏，允许重试。撤权时清空旧内容',async t=>{
  t.after(()=>delete global.wx)
  for(const kind of ['dispatch','intake','stats']){
    const {page,load,rows,respond}=fixture(kind)
    await load(1)
    const first=rows()[0]
    wx.request=o=>o.fail()
    await load(2)
    assert.equal(rows().length,20)
    assert.equal(rows()[0],first)
    wx.request=o=>respond({...o,url:o.url.replace('page=2','page=1')})
    await load(2)
    assert.equal(rows().length,20)
    assert.match(kind==='stats'?page.data.stats.error:page.data.error,/变化/)
    wx.request=respond
    await load(2)
    assert.equal(rows().length,40)
    wx.request=o=>o.success({statusCode:403,data:{message:'权限变化'}})
    await load(3)
    assert.equal(page.session,null)
    if(kind==='stats')assert.equal(page.data.stats,null)
    else{
      assert.deepEqual(rows(),[])
      assert.equal(page.data.total,0)
      assert.equal(page.data.page,0)
    }
  }
})

function photoFixture(t){
  const downloads=[],removed=[],shown=[],tickets=[]
  global.wx={
    request:o=>{
      tickets.push(o.url)
      o.success({statusCode:200,data:{url:o.url+'/image/'+'a'.repeat(36)}})
    },
    getFileSystemManager:()=>({unlink:o=>removed.push(o.filePath)}),
    downloadFile:o=>{
      downloads.push(o)
      return {abort(){o.aborted=true;o.fail()}}
    },
    previewImage:o=>shown.push(o.current)
  }
  t.after(()=>delete global.wx)
  return {downloads,removed,shown,tickets}
}

test('查看原图每次重新鉴权，只保留当前临时文件，原生大图引起的隐藏不会误删',async t=>{
  const {downloads,removed,shown,tickets}=photoFixture(t)
  const owner={}
  for(const n of [1,2]){
    const result=transport.previewPhoto('7','session',()=>true,owner)
    await Promise.resolve()
    downloads.at(-1).success({statusCode:200,tempFilePath:'tmp-'+n})
    await result
    transport.releasePreview(owner,true)
    assert.equal(removed.length,n-1)
  }
  assert.deepEqual(shown,['tmp-1','tmp-2'])
  assert.equal(tickets.length,2)
  assert.equal(downloads.length,2)
  transport.releasePreview(owner)
  transport.releasePreview(owner)
  assert.deepEqual(removed,shown)
})

test('离开点位中止下载，延迟完成的临时文件被释放且不打开',async t=>{
  const {downloads,removed,shown}=photoFixture(t)
  const page={...live,session:'test',data:{expanded:'1',detail:{id:'2',points:[]}},setData(p){Object.assign(this.data,p)}}
  const pending=page.previewPhoto({currentTarget:{dataset:{file:'7'}}})
  await Promise.resolve()
  page.onUnload()
  await pending
  assert.equal(downloads[0].aborted,true)
  downloads[0].success({statusCode:200,tempFilePath:'late'})
  assert.deepEqual(removed,['late'])
  assert.deepEqual(shown,[])
})

test('离开后收到预览地址不会发起下载，预览失败不残留文件',async t=>{
  const {downloads,removed}=photoFixture(t)
  const page={}
  const result=transport.previewPhoto('8','session',()=>true,page)
  transport.releasePreview(page)
  await result
  assert.equal(downloads.length,0)
  wx.showToast=()=>{}
  wx.previewImage=o=>o.fail({errMsg:'private'})
  const again=transport.previewPhoto('8','session',()=>true,page)
  await Promise.resolve()
  downloads[0].success({statusCode:200,tempFilePath:'broken'})
  await again
  assert.deepEqual(removed,['broken'])
})

test('微信同步抛错时提示不含路径，预览失败清理文件，清理失败仅记录分类',async t=>{
  const {downloads}=photoFixture(t)
  const warnings=[],toasts=[],removed=[]
  const warn=console.warn
  t.after(()=>{console.warn=warn})
  console.warn=(...args)=>warnings.push(args)
  const owner={}
  const download=wx.downloadFile
  const failure=()=>{throw new Error('permission denied /private/test.jpg')}
  wx.downloadFile=failure
  await assert.rejects(transport.previewPhoto('7','session',()=>true,owner),{message:'下载失败，请重试'})
  wx.downloadFile=download
  wx.showToast=o=>toasts.push(o.title)
  wx.previewImage=failure
  wx.getFileSystemManager=()=>({unlink(o){removed.push(o.filePath);failure()}})
  const pending=transport.previewPhoto('7','session',()=>true,owner)
  await Promise.resolve()
  downloads[0].success({statusCode:200,tempFilePath:'/private/test.jpg'})
  await pending
  transport.releasePreview(owner)
  assert.deepEqual(removed,['/private/test.jpg'])
  assert.deepEqual(toasts,['无法打开照片'])
  assert.deepEqual(warnings.map(args=>args.slice(1)),[
    ['photo.preview.download','permission'],['photo.preview.open','permission'],['photo.preview.remove','permission']])
})

test('长按按工单编号取当前可见行，复制摘要不读详情、不带人员与原始材料',async t=>{
  t.after(()=>delete global.wx)
  const {page,urls,load,rows}=fixture('dispatch')
  await load(1)
  const copies=[]
  wx.setClipboardData=({data})=>copies.push(data)
  const copy=id=>page.copyOrder({currentTarget:{dataset:{id}}})
  copy('2')
  assert.deepEqual(copies,['校安巡检 · 工单 CG-R-2\n综合楼 B · 二楼 · 楼梯口\n照明故障 · 待整改\n整改期限 2026-12-29 16:00'])
  page.data.detail={...rows()[1],overdue:true,urgent:true,reason:'内部备注',evidence:[{note:'原始描述',fileIds:['123']}]}
  copy('2')
  assert.equal(copies[1],copies[0].replace('待整改','待整改 · 优先 · 已逾期'))
  copy('1')
  page.session=null
  copy('2')
  assert.equal(copies.length,2)
  assert.equal(urls.length,1)
})

test('剪贴板拒绝写入提示重试，保留原工单列表',async t=>{
  t.after(()=>delete global.wx)
  const {page,load,rows,patches}=fixture('dispatch')
  await load(1)
  patches.length=0
  const original=rows()
  let toast
  wx.showToast=options=>{toast=options}
  wx.setClipboardData=options=>options.fail({errMsg:'clipboard denied'})
  page.copyOrder({currentTarget:{dataset:{id:'1'}}})
  assert.deepEqual(toast,{title:'复制失败，请重试',icon:'none'})
  assert.equal(rows(),original)
  assert.equal(patches.length,0)
})

test('复制成功只切换当前工单图标，迟到回调不能覆盖新反馈或更新已离开的页面',async t=>{
  t.after(()=>delete global.wx)
  const {page,load,patches}=fixture('dispatch')
  await load(1)
  patches.length=0
  const attempts=[]
  let hidden=0
  wx.setClipboardData=options=>attempts.push(options)
  wx.hideToast=()=>hidden++
  for(const id of ['1','2'])page.copyOrder({currentTarget:{dataset:{id}}})
  attempts[1].success()
  attempts[0].success()
  assert.equal(hidden,1)
  assert.deepEqual(patches,[{copiedOrderId:'2'}])
  page.copyOrder({currentTarget:{dataset:{id:'3'}}})
  page.onUnload()
  attempts[2].success()
  assert.equal(page.copyTimer,null)
  assert.equal(hidden,1)
  assert.equal(page.data.copiedOrderId,'2')
})

test('自定整改时长跨年回填，确认派单和重试均提交显示的同一时刻',async t=>{
  t.after(()=>delete global.wx)
  const {page}=fixture('dispatch')
  let now=Date.parse('2026-12-31T23:15:32+08:00')
  t.mock.method(Date,'now',()=>now)
  page.setData({detail:{id:'4',version:2},operation:'assign',editing:true,people:[{id:'7'}],assigneeId:'7'})
  const sent=[]
  page.send=(path,data)=>sent.push({path,data})
  page.data.presets=[{hours:'1.5',pinned:true}]
  page.choose({currentTarget:{dataset:{field:'hours',id:'1.5'}}})
  assert.equal(page.data.date,'2027-01-01')
  assert.equal(page.data.clock,'00:45')
  await page.submit()
  now+=5*60000
  await page.submit()
  assert.deepEqual(sent[0],{path:'/orders/4/assign',data:{version:2,assigneeId:'7',priority:'regular',dueAt:'2026-12-31T16:45:00.000Z'}})
  assert.deepEqual(sent[0],sent[1])
  now+=90*60000
  await page.submit()
  assert.equal(sent.length,2)
  assert.match(page.data.error,/将来/)
})

test('快捷时长按账号持久保存，取消固定与删除不改变在填期限，失败保留原值',t=>{
  t.after(()=>delete global.wx)
  const {page}=fixture('dispatch')
  const saved=new Map()
  wx.getStorageSync=k=>saved.get(k)
  wx.setStorageSync=(k,v)=>saved.set(k,v)
  wx.showModal=o=>o.success({confirm:true})
  const entry=hours=>({currentTarget:{dataset:{hours}}})
  const save=value=>{page.inputPreset({detail:{value}});page.savePreset()}
  page.draftOwner='a'
  page.setData({operation:'assign',editing:true,clock:'13:55',quickHours:'2'})
  page.openPresets()
  page.addPreset()
  assert.equal(page.data.presetForm,true)
  page.cancelPreset()
  assert.equal(page.data.presetForm,false)
  page.addPreset()
  for(const value of ['0','-1','1.2.3','2.0','Infinity']){
    save(value)
    assert.ok(page.data.presetError)
    assert.equal(saved.size,0)
  }
  save('3.5')
  assert.equal(page.data.presetForm,false)
  page.editPreset(entry(3.5))
  assert.equal(page.data.draftHours,'3.5')
  save('1.5')
  page.pinPreset(entry(2))
  assert.equal(page.data.quickHours,'')
  assert.equal(page.data.clock,'13:55')
  page.closePresets()
  page.draftOwner='b'
  page.openPresets()
  assert.equal(page.data.presets.length,2)
  page.closePresets()
  page.draftOwner='a'
  page.openPresets()
  assert.equal(page.data.presets.length,3)
  assert.equal(page.data.presets[0].pinned,false)
  for(const hours of ['1.5','2','24'])page.deletePreset(entry(hours))
  page.closePresets()
  page.openPresets()
  assert.deepEqual(page.data.presets,[])
  page.addPreset()
  wx.setStorageSync=()=>{throw Error('full')}
  save('5')
  assert.match(page.data.presetError,/保存失败/)
  assert.equal(page.data.draftHours,'5')
  assert.equal(page.data.presets.length,0)
})
