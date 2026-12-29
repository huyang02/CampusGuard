const {chromium}=require('../.vendor/browser/node_modules/playwright-core')
const assert=require('node:assert/strict')
const checkDraftInput=require('./check-draft-input.cjs')
const path=require('node:path')
const {pathToFileURL}=require('node:url')

function simulate(){
  const location={id:'9',name:'教学楼 A 栋 · 三楼 · 东侧楼梯口'}
  const row={id:'17',pointName:location.name,pointId:location.id,source:'student',version:2,
    createdAt:'2030-01-07T08:00:00Z',progress:'received',status:'pending'}
  window.sent=[]
  window.role='student'
  wx.setStorageSync('campus:wechat:remembered',true)
  wx.login=o=>o.success({code:'test'})
  wx.chooseMedia=o=>o.success({tempFiles:[{tempFilePath:'/assets/before.svg',size:100}]})
  wx.uploadFile=o=>o.success({statusCode:200,data:JSON.stringify({status:'ready',fileId:'11',expiresAt:new Date(Date.now()+600000).toISOString()})})
  wx.request=o=>{
    const route=o.url.split('/api/v1')[1].split('?')[0]
    const ok=data=>o.success({statusCode:200,data})
    const page=items=>ok({total:items.length,items,page:1})
    if(route==='/sessions/wechat')return ok({sessionToken:'test'})
    if(route==='/me')return ok({id:role==='admin'?'1':'2',name:'测试用户',binding:'approved',grants:[{role}]})
    if(route==='/tasks')return page([])
    if(route==='/points')return page([location])
    if(route==='/attachments/11')return ok({url:o.url+'/image/'+'a'.repeat(36)})
    if(route==='/orders')return page([{id:'7',code:'CG-R-7',pointName:location.name,originalTime:row.createdAt,originalNote:'东侧消防通道被杂物堵塞',status:'unassigned',version:3}])
    if(o.method==='POST'){
      sent.push({route,...o.data})
      if(sent.length===1)return o.fail()
      if(route==='/reports')Object.assign(row,o.data)
      if(route==='/reports')return ok({...row})
      const action=route.split('/').pop()
      if(action==='accept')return ok({id:'17',code:'CG-R-17',category:row.category,pointId:row.pointId,status:'unassigned'})
      return ok({id:row.id,version:o.data.version+1,eventId:'7',status:{link:'linked',withdraw:'withdrawn',reject:'invalid'}[action]})
    }
    const report={...row,actions:role==='admin'?['accept','link','reject']:['withdraw']}
    if(route==='/reports'&&window.paging){
      const n=Number(new URL(o.url).searchParams.get('page'))
      const items=Array.from({length:n===1?20:1},(_,i)=>{
        const id=String((n-1)*20+i+1)
        return {...report,id,note:'分页上报'+id,fileIds:['4','5']}
      })
      return ok({page:n,total:21,items})
    }
    if(route==='/reports')return page([report])
    if(route==='/reports/17')return ok(report)
    throw new Error(route)
  }
  show('/pages/home/index?mode=live')
}

// Replace the JS context mid-upload. Only the simulated private file and draft survive reload.
function privateFiles(){
  wx.env={USER_DATA_PATH:'/fixture'}
  wx.getFileSystemManager=()=>({
    copyFile:o=>{localStorage.setItem(o.destPath,o.srcPath);o.success()},
    accessSync:path=>{if(!localStorage.getItem(path))throw Error('missing fixture')},
    unlink:o=>localStorage.removeItem(o.filePath)
  })
}

async function resumeUpload(page,click,wait){
  const id=await page.evaluate(()=>window.interruptedUpload)
  assert.match(id,/^photo-/)
  await page.reload()
  await page.evaluate(privateFiles)
  await page.evaluate(simulate)
  await page.evaluate(()=>{
    const complete=wx.uploadFile
    wx.uploadFile=o=>{
      window.retried=[o.formData.requestId,localStorage.getItem(o.filePath)]
      complete(o)
    }
    wx.downloadFile=o=>{
      if(!o.url.includes('/attachments/11/image/'))return o.fail()
      o.success({statusCode:200,tempFilePath:'/assets/before.svg'})
    }
  })
  await click('[data-scope=new]')
  await wait('已恢复本机草稿')
  await click('.check-photo [data-tap=photo]:not([data-remove])')
  await wait('已上传')
  assert.deepEqual(await page.evaluate(()=>window.retried),[id,'/assets/before.svg'])
  assert.equal(await page.evaluate(()=>Object.keys(localStorage).some(k=>k.startsWith('/fixture/'))),false)
  assert.equal(await page.locator('.check-photo [data-tap=previewLocal]:visible').count(),0)
  await click('.check-photo [data-tap=preview]')
  await page.locator('dialog[open] img').evaluate(image=>image.decode())
  await click('dialog button')
}

async function run(){
  const browser=await chromium.launch({channel:'chrome'})
  try{
    const p=await browser.newPage()
    const errors=[]
    p.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
    p.setDefaultTimeout(4500)
    const click=sel=>p.locator(sel+':visible').first().click()
    const wait=text=>p.getByText(text,{exact:true}).first().waitFor()
    for(const width of [320,375,430]){
      await p.setViewportSize({width,height:810})
      await p.goto(pathToFileURL(path.resolve('design/玻璃导航预览.html')).href)
      const snapshot=async stage=>{
        await p.evaluate(async()=>{root.scrollTop=0;await Promise.all(document.getAnimations().filter(a=>a.effect.getTiming().iterations!==Infinity).map(a=>a.finished))})
        assert.deepEqual(await p.locator('main').evaluate(m=>[m.clientWidth,m.scrollWidth]),[width,width],stage)
        await p.screenshot({path:'.vendor/'+stage+'-'+width+'.png'})
      }
      await p.evaluate(simulate)
      await click('[data-scope=new]')
      await click('[data-field=pointId]')
      await click('[data-field=category][data-id=passage]')
      await checkDraftInput(p,'楼梯口堆放纸箱，影响疏散。',':report','note')
      if(width===375){
        await p.evaluate(privateFiles)
        await p.evaluate(()=>{wx.uploadFile=o=>{window.interruptedUpload=o.formData.requestId}})
      }
      await click('[data-tap=photo].intake-soft')
      if(width===375){
        await p.waitForFunction(()=>!!window.interruptedUpload)
        await resumeUpload(p,click,wait)
      }
      await wait('已上传')
      await snapshot('report')
      assert.ok(await p.locator('.form-save > :first-child').first().evaluate(el=>el.clientWidth>70||el.getBoundingClientRect().width>70))
      await click('[data-tap=submit]')
      await wait('无法连接服务器，请检查网络后重试')
      await p.evaluate(()=>show('/pages/home/index?mode=live'))
      await click('[data-scope=new]')
      await wait('已恢复本机草稿')
      await click('[data-tap=submit]')
      await wait('已收到上报 #17')
      assert.equal(await p.evaluate(()=>Object.keys(localStorage).some(key=>key.endsWith(':report'))),false)
      const sent=await p.evaluate(()=>window.sent)
      assert.deepEqual(sent[0],sent[1])
      assert.deepEqual(sent[0].fileIds,['11'])
      await click('[data-tap=open]')
      await click('[data-action=withdraw]')
      await p.locator('textarea:visible').fill('现场已清理')
      await click('[data-tap=submit]')
      await wait('已撤回上报')
      await p.evaluate(()=>{window.role='admin';show('/pages/home/index?mode=live')})
      await p.evaluate(()=>{window.paging=true})
      await click('[data-scope=inbox]')
      await wait('分页上报20')
      await click('[data-tap=more]')
      await wait('分页上报21')
      const cards=p.locator('.intake-card:visible')
      assert.equal(await cards.count(),21)
      await p.evaluate(()=>{root.scrollTop=0})
      await p.waitForFunction(()=>!current.p.data.dockFolded)
      await snapshot('reports-layout')
      assert.ok(await cards.evaluateAll(rows=>rows.every(row=>row.clientWidth===row.scrollWidth)))
      assert.equal(await p.locator('[data-tap=more]:visible').count(),0)
      await p.evaluate(()=>{window.paging=false})
      await click('[data-mode=all]')
      await click('[data-mode=pending]')
      for(const action of ['link','accept','reject']){
        await click('[data-tap=open]')
        await click('[data-action='+action+']')
        if(action==='link'){
          await click('[data-field=orderId]')
          await snapshot('intake')
        }
        if(action!=='accept'){
          await click('[data-tap=submit]')
          await wait('请填写原因')
          await p.locator('textarea:visible').fill('已核实现场情况')
        }
        await click('[data-tap=submit]')
        await wait({link:'已关联工单',accept:'已创建工单 CG-R-17',reject:'已标记为未受理'}[action])
      }
      const decisions=await p.evaluate(()=>window.sent.slice(2))
      assert.deepEqual(decisions.map(d=>d.route),['withdraw','link','accept','reject'].map(a=>'/reports/17/'+a))
      assert.equal(decisions[1].orderVersion,3)
      assert.equal(decisions[1].orderId,'7')
      assert.ok(decisions.every(d=>d.version===2))
      assert.equal(await p.locator('.page-back:visible').count(),0)
      assert.equal(await p.locator('.dock .active[data-tab="1"]:visible').count(),1)
      await click('[data-tap=liveNavigate][data-tab="0"]')
      await wait('辖区班次')
      assert.deepEqual(errors,[])
      console.log('PASS report, intake and dock '+width+' CSS px')
    }
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
