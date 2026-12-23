const {chromium}=require('../.vendor/browser/node_modules/playwright-core')
const assert=require('node:assert/strict')
const path=require('node:path')
const {pathToFileURL}=require('node:url')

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
          items:[{name:'消防通道',standard:'通道保持畅通，疏散标识清晰可见。',minAbnormalPhotos:1}]
        }))
        wx.login=opts=>opts.success({code:'test'})
        wx.scanCode=opts=>opts.success({result:'test-qr'})
        wx.request=opts=>{
          const route=opts.url.split('/api/v1')[1].split('?')[0]
          if(route==='/task-points/2/verify'){
            if(opts.data.qrContent!=='test-qr'||opts.data.version!==0)throw Error('Bad verification input')
            Object.assign(points[1],{status:'verified',actions:[],version:1})
            return opts.success({statusCode:200,data:points[1]})
          }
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
      assert.ok(await p.evaluate(()=>document.querySelector('main').scrollWidth<=document.querySelector('main').clientWidth))
      await p.screenshot({path:'.vendor/route-'+width+'.png'})
      await p.locator('[data-tap=scanLive]:visible').click()
      await p.getByText('点位已核验，尚未提交检查结果').filter({visible:true}).waitFor()
      assert.equal(await p.locator('[data-tap=scanLive]:visible').count(),0)
      await row.click()
      assert.equal(await check.count(),0)
      await p.locator('[data-tap=backToTasks]:visible').click()
      await p.locator('[data-tap=openTask]:visible').waitFor()
      assert.deepEqual(errors,[])
    }
    console.log('PASS live route: small, standard and large screens, overnight, expand/collapse, back')
  } finally {await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
