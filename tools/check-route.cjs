const {chromium}=require('../.vendor/browser/node_modules/playwright-core')
const assert=require('node:assert/strict')
const checkDraftInput=require('./check-draft-input.cjs')
const path=require('node:path')
const {pathToFileURL}=require('node:url')

async function checkWidth(page,width,stage) {
  const layout=await page.locator('main').evaluate(el=>({
    width:el.clientWidth,content:el.scrollWidth
  }))
  assert.equal(layout.width,width,stage+' 页面实际宽度')
  assert.equal(layout.content,width,stage+' 内容横向溢出')
  console.log('PASS '+stage+' '+layout.width+' CSS px')
}

async function testBuildings(p,width){
  await p.reload()
  await p.evaluate(()=>{
    const task={id:'81',areaName:'演示校区',routeName:'消防通道巡检',buildingNames:['教学楼 A 栋','教学楼 B 栋'],
      shiftKey:'AM',checked:2,total:5,startAt:'2030-01-07T00:00:00Z',dueAt:'2030-01-07T04:00:00Z',status:'in_progress'}
    const points=['出口','北门','走廊','西侧楼梯','大厅'].map((name,i)=>({
      id:String(i+1),name,seq:i+1,buildingId:i===1||i===3?'3':'2',floorName:['一楼','三楼','二楼','一楼','十楼'][i],
      buildingName:task.buildingNames[i===1||i===3?1:0],latitude:32,longitude:[119,119.01,119.02,119.01,119.03][i],
      version:1,status:i===0||i===4?'inspected':'pending',abnormal:i===0,actions:i===0||i===4?[]:['verify'],
      items:[{key:'passage',name:'消防通道',standard:'保持畅通',minAbnormalPhotos:1}]
    }))
    wx.setStorageSync('campus:wechat:remembered',true)
    wx.login=o=>o.success({code:'test'})
    wx.getLocation=o=>o.fail()
    wx.request=o=>{
      const route=o.url.split('/api/v1')[1].split('?')[0]
      const data={
        '/sessions/wechat':{sessionToken:'test'},
        '/me':{id:'1',name:'林澈',grants:[{role:'inspector'}],binding:'approved'},
        '/tasks':{items:[task,{...task,id:'82',routeName:'照明巡检'}],total:2},
        '/tasks/81':{...task,points},'/tasks/82':{...task,id:'82',routeName:'照明巡检',points:[points[2]]}
      }[route]
      o.success({statusCode:200,data})
    }
    show('/pages/home/index?mode=live')
  })
  const tap=(name,id='')=>p.locator('[data-tap='+name+']'+(id?'[data-id="'+id+'"]':'')+':visible').click()
  await p.getByText('早班 · 消防通道巡检',{exact:true}).first().waitFor()
  assert.equal(await p.locator('[data-tap=openTask]:visible').count(),2)
  await tap('openTask','82')
  assert.equal(await p.evaluate(()=>current.p.data.detail.markers.length),1)
  await tap('backToTasks')
  await tap('openTask','81')
  const floors=()=>p.locator('.floor-label:visible').allTextContents()
  assert.deepEqual(await floors(),['一楼','三楼'])
  await p.waitForTimeout(450)
  await checkWidth(p,width,'buildings')
  await p.screenshot({path:'.vendor/buildings-'+width+'.png'})
  const inset=await p.locator('.building-head.building-active:visible').evaluate(el=>{
    const bounds=el.closest('.building-tabs').nextElementSibling.getBoundingClientRect()
    const rect=el.getBoundingClientRect()
    const tabs=el.closest('.building-tabs').getBoundingClientRect()
    return {left:rect.left-bounds.left,right:bounds.right-rect.right,overflow:Math.max(tabs.left-rect.left,rect.right-tabs.right)}
  })
  assert.ok(inset.left>=10&&inset.right>=10&&inset.overflow<0.1,JSON.stringify(inset))
  await tap('goNext')
  assert.equal(await p.evaluate(()=>current.p.data.expanded),'2')
  assert.match(await p.locator('#route-2:visible').innerText(),/1 项检查/)
  assert.match(await p.locator('#route-2:visible').innerText(),/保持畅通/)
  await p.locator('[data-key=b3]:visible').click()
  assert.equal(await p.evaluate(()=>current.p.data.expanded),null)
  await p.locator('[data-key=b2]:visible').click()
  assert.deepEqual(await floors(),['一楼','二楼','十楼'])
  await tap('toggleMap')
  await p.evaluate(()=>current.p.selectStop({detail:{markerId:2}}))
  assert.equal(await p.locator('[data-tap=chooseMapStop]:visible').count(),2)
  await tap('chooseMapStop','4')
  assert.equal(await p.evaluate(()=>current.p.data.expanded),'4')
  assert.equal(await p.locator('#route-4:visible').count(),1)
  assert.match(await p.locator('#route-4:visible').innerText(),/保持畅通/)
  await p.evaluate(()=>current.p.selectStop({detail:{markerId:3}}))
  assert.equal(await p.evaluate(()=>current.p.data.expanded),'3')
  await tap('backToTasks')
}

async function testChanges(page,width){
  await page.reload()
  await page.evaluate(()=>{
    const task={id:'41',areaName:'教学楼 A 栋',shiftKey:'AM',checked:0,total:1,
      startAt:'2030-01-07T00:00:00Z',dueAt:'2030-01-07T01:00:00Z',status:'in_progress'}
    const point={id:'72',name:'一楼防火门',pointAreaId:'11',version:0,status:'pending',
      items:[{key:'exit',name:'通道',standard:'保持通畅',minAbnormalPhotos:1}]}
    wx.setStorageSync('campus:wechat:remembered',true)
    wx.login=opts=>opts.success({code:'test'})
    wx.chooseMedia=opts=>opts.success({tempFiles:[{tempFilePath:'/assets/before.svg',size:100}]})
    wx.onNetworkStatusChange=fn=>{window.reconnectBlock=fn}
    let uploadId
    wx.uploadFile=opts=>{
      if(!uploadId){uploadId=opts.formData.requestId;return opts.fail()}
      if(uploadId!==opts.formData.requestId)throw Error('Wrong upload retry')
      opts.success({statusCode:200,data:JSON.stringify({status:'ready',fileId:'91',expiresAt:'2099-01-01T00:00:00Z'})})
    }
    let retry
    wx.request=opts=>{
      const managed=opts.url.includes('scope=managed')
      const route=opts.url.split('/api/v1')[1].split('?')[0]
      const ok=data=>opts.success({statusCode:200,data})
      if(route==='/sessions/wechat')return ok({sessionToken:'test'})
      if(route==='/me')return ok({id:'7',binding:'approved',name:'林澈',grants:[{role:'inspector'},{role:'admin'}]})
      if(route==='/tasks')return ok({items:[task],total:1})
      if(route==='/tasks/41'){
        const actions=managed?[point.status==='blocked'?'makeup':'transfer']:point.status==='blocked'?[]:['verify','block']
        const owner=point.version===2?'2':'7'
        return ok({...task,points:[{...point,actions,...(managed?{assigneeId:owner,assigneeName:owner==='7'?'林澈':'贺明'}:{})}]})
      }
      if(route==='/assignees'){
        if(!opts.url.includes('areaId=11'))throw Error('Wrong area')
        return ok({items:[{id:'7',name:'林澈'},{id:'2',name:'贺明'}],total:2})
      }
      const body=opts.data
      if(body.version!==point.version||!body.reason)throw Error('Bad change request')
      if(route==='/task-points/72/block'){
        if(body.fileIds[0]!=='91')throw Error('Missing evidence')
        if(!retry){retry=body.requestId;return opts.fail()}
        if(retry!==body.requestId)throw Error('Wrong retry')
        point.status='blocked'
        point.blockFileIds=body.fileIds
      }else{
        if(body.assigneeId!==(point.version===1?'2':'7'))throw Error('Wrong inspector')
        if(!route.endsWith(point.version===1?'/makeup':'/transfer'))throw Error('Wrong action')
        point.status='makeup'
        delete point.blockFileIds
      }
      point.changeReason=body.reason
      point.version++
      return ok({id:'72',version:point.version,status:point.status,eventId:String(point.version)})
    }
    show('/pages/home/index?mode=live')
  })
  const button=name=>page.locator('[data-tap='+name+']:visible')
  const click=name=>button(name).click()
  const visible=text=>page.getByText(text,{exact:true}).filter({visible:true}).waitFor()
  await click('openTask')
  await click('toggleStop')
  await click('beginChange')
  await click('confirmChange')
  await visible('请填写现场情况或调度原因')
  await checkDraftInput(page,'防火门上锁，无法进入',':block:72','reason')
  await click('changePhoto')
  await visible('待上传')
  await page.evaluate(()=>window.reconnectBlock({isConnected:true}))
  await visible('已暂存')
  await page.waitForTimeout(410)
  await checkWidth(page,width,'block')
  await page.screenshot({path:'.vendor/block-'+width+'.png'})
  await click('confirmChange')
  await visible('无法连接服务器，请检查网络后重试')
  await page.evaluate(()=>show('/pages/home/index?mode=live'))
  await click('openTask')
  await click('toggleStop')
  await click('beginChange')
  await visible('已恢复本机草稿')
  await visible('已暂存')
  assert.equal(await page.locator('textarea:visible').inputValue(),'防火门上锁，无法进入')
  await click('confirmChange')
  await visible('无法进入 · 等待调度')
  assert.equal(await page.evaluate(()=>Object.keys(localStorage).some(k=>k.endsWith(':block:72'))),false)
  await click('backToTasks')
  await page.locator('[data-scope=managed]:visible').click()
  await visible('辖区班次')
  await click('openTask')
  await click('toggleStop')
  await visible('安排补巡')
  await click('beginChange')
  await page.locator('[data-tap=pickInspector][data-id="2"]:visible').click()
  await page.locator('textarea:visible').fill('现场已开放')
  await page.waitForTimeout(450)
  await checkWidth(page,width,'makeup')
  await page.screenshot({path:'.vendor/makeup-'+width+'.png'})
  await click('confirmChange')
  await visible('巡检员 · 贺明')
  await click('beginChange')
  assert.equal(await button('pickInspector').count(),1)
  await click('pickInspector')
  await page.locator('textarea:visible').fill('交接晚班')
  await click('confirmChange')
  await visible('巡检员 · 林澈')
}

async function run() {
  const browser=await chromium.launch({channel:'chrome'})
  try {
    const p=await browser.newPage()
    const errors=[]
    p.on('pageerror',e=>errors.push(e.message))
    p.setDefaultTimeout(4500)
    for(const width of [320,375,430]){
      await p.setViewportSize({width,height:810})
      await p.goto(pathToFileURL(path.resolve('design/玻璃导航预览.html')).href)
      const simulate=restoring=>{
        const task={id:'1000',areaName:'教学楼 A 栋',shiftKey:'NIGHT',checked:1,total:3,
          startAt:'2030-01-07T15:30:00Z',dueAt:'2030-01-07T16:30:00Z',status:'in_progress'}
        const points=['一楼大厅','三楼走廊','二楼东侧楼梯口'].map((name,index)=>({
          id:String(index+1),name,status:index?'pending':'inspected',version:0,actions:index?['verify']:[],
          items:[{key:'passage',name:'消防通道',standard:'通道保持畅通，疏散标识清晰可见。',minAbnormalPhotos:1}]
        }))
        if(restoring)Object.assign(points[1],{latitude:32,longitude:119,status:'verified',actions:['fill'],version:1})
        wx.setStorageSync('campus:wechat:remembered',true)
        wx.login=opts=>opts.success({code:'test'})
        wx.scanCode=opts=>opts.success({result:'test-qr'})
        window.locationCalls=0
        wx.getLocation=o=>{
          window.locationCalls++
          if(!restoring)return o.fail({errMsg:'cancelled'})
          o.success({latitude:32,longitude:119,accuracy:17})
        }
        wx.onNetworkStatusChange=fn=>{window.networkChanged=fn}
        wx.chooseMedia=opts=>opts.success({tempFiles:[{tempFilePath:'/assets/before.svg',size:100}]})
        wx.env={USER_DATA_PATH:'wxfile://usr'}
        wx.getFileSystemManager=()=>({
          copyFile:o=>{localStorage.setItem(o.destPath,o.srcPath);o.success()},
          accessSync:path=>{
            const source=localStorage.getItem(path)
            if(!source)throw Error('missing')
            assets[path]=assets[source]
          },
          unlink:o=>localStorage.removeItem(o.filePath)
        })
        let retry=sessionStorage.getItem('retry')
        wx.uploadFile=opts=>{
          if(!retry){retry=opts.formData.requestId;sessionStorage.setItem('retry',retry);return opts.fail()}
          if(!localStorage.getItem(opts.filePath))throw Error('Missing durable copy')
          sessionStorage.removeItem('retry')
          if(retry!==opts.formData.requestId||opts.header.Authorization!=='Bearer test')throw Error('Bad retry')
          opts.success({statusCode:200,data:JSON.stringify({status:'ready',fileId:'22',expiresAt:'2030-01-08T00:00:00Z'})})
        }
        let submitted
        wx.downloadFile=opts=>{
          if(opts.header.Authorization!=='Bearer test')throw Error('Missing authorization')
          opts.success({statusCode:200,tempFilePath:'/assets/before.svg'})
        }
        wx.request=opts=>{
          const route=opts.url.split('/api/v1')[1].split('?')[0]
          if(route==='/task-points/2/verify'){
            if(opts.data.qrContent!=='test-qr'||opts.data.version!==0)throw Error('Bad verification input')
            Object.assign(points[1],{status:'verified',actions:['fill'],version:1})
            return opts.success({statusCode:200,data:points[1]})
          }
          if(route==='/task-points/2/submit'){
            const {version,items}=opts.data
            if(opts.data.accuracy!==17||'latitude' in opts.data||'longitude' in opts.data)throw Error('Missing optional fix')
            if(version!==1||items[0].note!=='楼梯口堆放纸箱'||items[0].fileIds[0]!=='22')throw Error('Wrong submission')
            if(!submitted){submitted=JSON.stringify(opts.data);return opts.fail()}
            if(JSON.stringify(opts.data)!==submitted)throw Error('Changed retry')
            Object.assign(points[1],{status:'inspected',inspectionId:'731',actions:[],version:2})
            task.checked=2
            return opts.success({statusCode:200,data:{submittedAt:'2026-12-22T00:00:00Z',inspectionId:'731',taskPointId:'2',remaining:1,
              reports:[{reportId:'12',itemKey:'passage'}]}})
          }
          if(route==='/attachments/22')return opts.success({statusCode:200,data:{url:opts.url+'/image/'+'a'.repeat(36)}})
          if(route==='/inspections/731')return opts.success({statusCode:200,data:{
            receipt:{inspectionId:'731',taskPointId:'2',remaining:1,reports:[{reportId:'12',itemKey:'passage'}]},
            items:[{key:'passage',verdict:'abnormal',note:'楼梯口堆放纸箱',fileIds:['22']}]}})
          const data={
            '/sessions/wechat':{sessionToken:'test'},
            '/me':{id:'1',name:'林澈',grants:[{role:'inspector'}],binding:'approved'},
            '/tasks':{items:[task],total:1},
            '/tasks/1000':{...task,points}
          }[route]
          opts.success({statusCode:200,data})
        }
        show('/pages/home/index?mode=live')
        current.p.setData({liveDate:'2030-01-07'})
      }
      await p.evaluate(simulate,false)
      await p.getByText('23:30 – 次日 00:30').first().waitFor()
      await p.locator('[data-tap=openTask]:visible').click()
      const toggleMap=p.locator('[data-tap=toggleMap]:visible')
      await toggleMap.click()
      await p.locator('.campus-map:visible').waitFor()
      assert.equal(await p.evaluate(()=>current.p.data.detail.markers[0].callout.content),'综合楼区域 · 参考')
      await p.locator('.campus-map:visible').evaluate(el=>{
        for(const [type,x] of [['touchstart',50],['touchend',245]]){
          const e=new Event(type,{bubbles:true})
          Object.defineProperty(e,type==='touchstart'?'touches':'changedTouches',{value:[{clientX:x,clientY:240}]})
          el.dispatchEvent(e)
        }
      })
      assert.equal(await p.locator('.campus-map:visible').count(),1)
      await p.evaluate(()=>{wx.openLocation=options=>{window.opened=options}})
      await p.locator('[data-tap=openLocation]:visible').click()
      assert.equal(await p.evaluate(()=>opened.name.includes('综合楼')),true)
      await toggleMap.click()
      assert.equal(await p.evaluate(()=>window.locationCalls),0)
      await p.evaluate(()=>Object.assign(current.p.data.detail.points[1],{latitude:32,longitude:119}))
      const row=p.locator('[data-tap=toggleStop]:visible').nth(1)
      await row.click()
      const check=p.getByText('通道保持畅通',{exact:false}).filter({visible:true})
      await check.waitFor()
      await p.waitForTimeout(410)
      await checkWidth(p,width,'route')
      await p.screenshot({path:'.vendor/route-'+width+'.png'})
      assert.equal(await p.evaluate(()=>window.locationCalls),1)
      assert.equal(await p.locator('.stop-distance:visible').count(),0)
      assert.equal(await p.locator('[data-tap=locateOnce]:visible').count(),0)
      await p.locator('[data-tap=scanLive]:visible').click()
      await p.getByText('点位已核验，尚未提交检查结果').filter({visible:true}).waitFor()
      assert.equal(await p.locator('[data-tap=scanLive]:visible').count(),0)
      const cue=p.locator('.cue:visible')
      assert.equal(await cue.innerText(),'点位核验通过')
      await cue.evaluate(el=>{
        for(const [type,y] of [['touchstart',110],['touchmove',78],['touchend',50]]){
          const e=new Event(type,{bubbles:true})
          Object.defineProperty(e,type==='touchend'?'changedTouches':'touches',{value:[{clientX:160,clientY:y}]})
          el.dispatchEvent(e)
        }
      })
      await cue.waitFor({state:'hidden',timeout:1100})
      const submit=p.locator('[data-tap=submitPoint]:visible')
      await submit.click()
      await p.getByText('请选择正常或异常').filter({visible:true}).waitFor()
      await p.locator('[data-verdict=normal]:visible').click()
      await p.locator('[data-verdict=abnormal]:visible').click()
      const note=p.locator('textarea:visible')
      await note.fill('楼梯口')
      await p.keyboard.insertText('堆放纸箱')
      await p.waitForFunction(()=>!current.p.pendingNote)
      assert.equal(await note.evaluate(el=>el===document.activeElement&&el.selectionStart===el.value.length),true)
      assert.equal(await note.inputValue(),'楼梯口堆放纸箱')
      await p.keyboard.insertText('。')
      await p.keyboard.press('Backspace')
      await note.blur()
      assert.equal(await p.evaluate(()=>wx.getStorageSync(current.p.draftOwner+':2').items[0].note),'楼梯口堆放纸箱')
      await p.getByText('拍摄现场照片').filter({visible:true}).click()
      await p.locator('[data-tap=evidence]:visible').filter({hasText:'重试'}).waitFor()
      await p.getByText('待上传',{exact:true}).filter({visible:true}).waitFor()
      await p.reload()
      await p.evaluate(simulate,true)
      await p.evaluate(()=>{
        const read=wx.getStorageSync
        wx.getStorageSync=key=>{
          if(key.startsWith('campus:live:')&&key.endsWith(':2')){
            wx.getStorageSync=read
            throw Error('temporary read failure')
          }
          return read(key)
        }
      })
      await p.locator('[data-tap=openTask]:visible').click()
      await row.click()
      const retryDraft=p.locator('[data-tap=retryDraft]:visible')
      await retryDraft.waitFor()
      assert.equal(await submit.count(),0)
      assert.equal(await p.locator('[data-verdict=normal]:visible').count(),0)
      await retryDraft.scrollIntoViewIfNeeded()
      await p.waitForTimeout(410)
      await checkWidth(p,width,'draft read error')
      await p.screenshot({path:'.vendor/draft-read-'+width+'.png'})
      await retryDraft.click()
      await p.getByText('已恢复本机草稿 · 1 张照片待上传').filter({visible:true}).waitFor()
      await p.locator('[data-tap=previewEvidence]:visible').scrollIntoViewIfNeeded()
      await p.waitForTimeout(400)
      await p.locator('[data-tap=previewEvidence]:visible').evaluate(img=>img.decode())
      await p.screenshot({path:'.vendor/offline-photo-'+width+'.png'})
      await p.locator('[data-tap=previewEvidence]:visible').click()
      await p.locator('dialog[open] img').evaluate(img=>img.decode())
      await p.locator('dialog button').click()
      await p.evaluate(()=>window.networkChanged({isConnected:true}))
      await p.getByText('已暂存',{exact:true}).filter({visible:true}).waitFor()
      await p.waitForTimeout(420)
      await p.screenshot({path:'.vendor/checks-'+width+'.png'})
      await checkWidth(p,width,'checklist')
      assert.equal(await p.evaluate(()=>Object.keys(localStorage).some(k=>k.startsWith('wxfile://usr/cg-pending-'))),false)
      await p.reload()
      await p.evaluate(simulate,true)
      await p.locator('[data-tap=openTask]:visible').click()
      await row.click()
      await p.getByText('已恢复本机草稿').filter({visible:true}).waitFor()
      assert.equal(await p.locator('textarea:visible').inputValue(),'楼梯口堆放纸箱')
      await p.locator('button[data-tap=previewPhoto]:visible').click()
      await p.locator('dialog[open] img').waitFor()
      await p.locator('dialog button').click()
      await checkWidth(p,width,'restored draft')
      await p.locator('[data-remove=yes]:visible').click()
      await submit.click()
      await p.getByText('请至少拍摄 1 张照片').filter({visible:true}).waitFor()
      await row.click()
      await row.click()
      assert.equal(await p.locator('textarea:visible').inputValue(),'楼梯口堆放纸箱')
      await p.evaluate(()=>{wx.uploadFile=o=>o.success({statusCode:200,data:JSON.stringify({status:'ready',fileId:'22',expiresAt:'2099-01-01T00:00:00Z'})})})
      await p.getByText('拍摄现场照片').filter({visible:true}).click()
      await p.getByText('距点位约 0 米',{exact:false}).filter({visible:true}).first().waitFor()
      assert.equal(await p.getByText('定位精度约',{exact:false}).filter({visible:true}).count(),0)
      await submit.click()
      await p.getByText('重试提交').filter({visible:true}).waitFor()
      assert.equal(await cue.count(),0)
      await p.evaluate(()=>window.networkChanged({isConnected:true}))
      await p.getByText('实查记录 #731').filter({visible:true}).waitFor()
      await p.getByText('上报已收到，待核实',{exact:false}).filter({visible:true}).waitFor()
      await p.getByText('本人已查 2 / 3').filter({visible:true}).waitFor()
      assert.equal(await submit.count(),0)
      assert.ok(await p.evaluate(()=>!Object.keys(localStorage).some(k=>k.startsWith('campus:live:'))))
      await p.waitForTimeout(410)
      await checkWidth(p,width,'receipt')
      assert.equal(await cue.innerText(),'检查结果已提交')
      await p.waitForTimeout(470)
      await p.screenshot({path:'.vendor/receipt-'+width+'.png'})
      await p.locator('#route-2 [data-tap=goNext]:visible').click()
      assert.equal(await p.evaluate(()=>current.p.data.expanded),'3')
      await p.locator('[data-tap=toggleStop][data-id="3"]:visible').click()
      assert.equal(await check.count(),0)
      await p.locator('[data-tap=backToTasks]:visible').click()
      await p.locator('[data-tap=openTask]:visible').click()
      await row.click()
      await p.getByText('上报 #12 · 1 张照片').filter({visible:true}).waitFor()
      await p.locator('button[data-tap=previewPhoto]:visible').click()
      await p.locator('dialog[open] img').waitFor()
      await p.locator('dialog button').click()
      await p.getByText('楼梯口堆放纸箱',{exact:true}).filter({visible:true}).waitFor()
      assert.equal(await check.count(),0)
      await testChanges(p,width)
      await testBuildings(p,width)
      assert.deepEqual(errors,[])
    }
    console.log('PASS live route: small, standard and large screens, overnight, expand/collapse, back')
  } finally {await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
