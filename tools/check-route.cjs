const {chromium}=require('../.vendor/browser/node_modules/playwright-core')
const assert=require('node:assert/strict')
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
      await p.evaluate(()=>{
        const task={id:'1000',areaName:'教学楼 A 栋',shiftKey:'NIGHT',checked:1,total:3,
          startAt:'2030-01-07T15:30:00Z',dueAt:'2030-01-07T16:30:00Z',status:'in_progress'}
        const points=['一楼大厅','三楼走廊','二楼东侧楼梯口'].map((name,index)=>({
          id:String(index+1),name,status:index?'pending':'inspected',version:0,actions:index?['verify']:[],
          items:[{key:'passage',name:'消防通道',standard:'通道保持畅通，疏散标识清晰可见。',minAbnormalPhotos:1}]
        }))
        wx.login=opts=>opts.success({code:'test'})
        wx.scanCode=opts=>opts.success({result:'test-qr'})
        wx.chooseMedia=opts=>opts.success({tempFiles:[{tempFilePath:'/assets/before.svg',size:100}]})
        let retry
        wx.uploadFile=opts=>{
          if(!retry){retry=opts.formData.requestId;return opts.fail()}
          if(retry!==opts.formData.requestId||opts.header.Authorization!=='Bearer test')throw Error('Bad retry')
          opts.success({statusCode:200,data:JSON.stringify({fileId:'22',expiresAt:'2030-01-08T00:00:00Z'})})
        }
        let submitted
        wx.request=opts=>{
          const route=opts.url.split('/api/v1')[1].split('?')[0]
          if(route==='/task-points/2/verify'){
            if(opts.data.qrContent!=='test-qr'||opts.data.version!==0)throw Error('Bad verification input')
            Object.assign(points[1],{status:'verified',actions:['fill'],version:1})
            return opts.success({statusCode:200,data:points[1]})
          }
          if(route==='/task-points/2/submit'){
            const {version,items}=opts.data
            if(version!==1||items[0].note!=='楼梯口堆放纸箱'||items[0].fileIds[0]!=='22')throw Error('Wrong submission')
            if(!submitted){submitted=JSON.stringify(opts.data);return opts.fail()}
            if(JSON.stringify(opts.data)!==submitted)throw Error('Changed retry')
            Object.assign(points[1],{status:'inspected',inspectionId:'731',actions:[],version:2})
            task.checked=2
            return opts.success({statusCode:200,data:{inspectionId:'731',taskPointId:'2',remaining:1,
              reports:[{reportId:'12',itemKey:'passage'}]}})
          }
          if(route==='/inspections/731')return opts.success({statusCode:200,data:{
            receipt:{inspectionId:'731',taskPointId:'2',remaining:1,reports:[{reportId:'12',itemKey:'passage'}]},
            items:[{key:'passage',verdict:'abnormal',note:'楼梯口堆放纸箱',fileIds:['22']}]}})
          const data={
            '/sessions/wechat':{sessionToken:'test'},
            '/me':{name:'林澈',grants:[{role:'inspector'}],binding:'approved'},
            '/tasks':{items:[task],total:1},
            '/tasks/1000':{...task,points}
          }[route]
          opts.success({statusCode:200,data})
        }
        show('/pages/home/index?mode=live')
        current.p.setData({liveDate:'2030-01-07'})
      })
      await p.getByText('23:30 – 次日 00:30').first().waitFor()
      await p.locator('[data-tap=openTask]:visible').click()
      const row=p.locator('[data-tap=toggleStop]:visible').nth(1)
      await row.click()
      const check=p.getByText('通道保持畅通',{exact:false}).filter({visible:true})
      await check.waitFor()
      await p.waitForTimeout(410)
      await checkWidth(p,width,'route')
      await p.screenshot({path:'.vendor/route-'+width+'.png'})
      await p.locator('[data-tap=scanLive]:visible').click()
      await p.getByText('点位已核验，尚未提交检查结果').filter({visible:true}).waitFor()
      assert.equal(await p.locator('[data-tap=scanLive]:visible').count(),0)
      const submit=p.locator('[data-tap=submitPoint]:visible')
      await submit.click()
      await p.getByText('请选择正常或异常').filter({visible:true}).waitFor()
      await p.locator('[data-verdict=normal]:visible').click()
      await p.locator('[data-verdict=abnormal]:visible').click()
      await p.locator('textarea:visible').fill('楼梯口堆放纸箱')
      await p.getByText('拍摄现场照片').filter({visible:true}).click()
      await p.locator('[data-tap=evidence]:visible').filter({hasText:'重试'}).click()
      await p.getByText('已暂存',{exact:true}).filter({visible:true}).waitFor()
      await p.waitForTimeout(420)
      await p.screenshot({path:'.vendor/checks-'+width+'.png'})
      await checkWidth(p,width,'checklist')
      await p.locator('[data-remove=yes]:visible').click()
      await submit.click()
      await p.getByText('请至少拍摄 1 张照片').filter({visible:true}).waitFor()
      await row.click()
      await row.click()
      assert.equal(await p.locator('textarea:visible').inputValue(),'楼梯口堆放纸箱')
      await p.evaluate(()=>{wx.uploadFile=o=>o.success({statusCode:200,data:JSON.stringify({fileId:'22',expiresAt:'2099-01-01T00:00:00Z'})})})
      await p.getByText('拍摄现场照片').filter({visible:true}).click()
      await submit.click()
      await p.getByText('重试提交').filter({visible:true}).waitFor()
      await submit.click()
      await p.getByText('实查记录 #731').filter({visible:true}).waitFor()
      await p.getByText('上报已收到，待核实',{exact:false}).filter({visible:true}).waitFor()
      await p.getByText('本人已查 2 / 3').filter({visible:true}).waitFor()
      assert.equal(await submit.count(),0)
      await p.waitForTimeout(410)
      await checkWidth(p,width,'receipt')
      await p.screenshot({path:'.vendor/receipt-'+width+'.png'})
      await row.click()
      assert.equal(await check.count(),0)
      await p.locator('[data-tap=backToTasks]:visible').click()
      await p.locator('[data-tap=openTask]:visible').click()
      await row.click()
      await p.getByText('上报 #12 · 1 张照片').filter({visible:true}).waitFor()
      await p.getByText('楼梯口堆放纸箱',{exact:true}).filter({visible:true}).waitFor()
      assert.equal(await check.count(),0)
      assert.deepEqual(errors,[])
    }
    console.log('PASS live route: small, standard and large screens, overnight, expand/collapse, back')
  } finally {await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
