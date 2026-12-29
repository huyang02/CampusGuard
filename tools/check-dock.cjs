const {chromium}=require('../.vendor/browser/node_modules/playwright-core')
const assert=require('node:assert/strict')
const {pathToFileURL}=require('node:url')
const path=require('node:path')

function inbox(){
  const rows=[
    ['order','综合楼 B · 东侧楼梯口待整改','工单'],
    ['report','二楼走廊照明上报已受理','上报'],
    ['task','综合楼 C · 新巡检班次已发布','巡检'],
    ['order','消防通道堆物已通过复查','工单'],
    ['report','宿舍一楼门厅照明已恢复','上报']
  ]
  const messages=Array.from({length:20},(_,i)=>{
    const [targetType,title,label]=rows[i%rows.length]
    return {id:String(i+1),read:i>=4,targetType,title,label,time:'12 月 '+(29-i)+' 日 09:30'}
  })
  current.p.session='fixture'
  current.p.setData({live:true,liveName:'测试员',worker:true,binding:'noTasks',
    liveTab:2,inboxOpen:true,messages,unreadCount:4})
}

async function check(browser,width,reduce){
  const page=await browser.newPage({viewport:{width,height:760},hasTouch:true,
    reducedMotion:reduce?'reduce':'no-preference'})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.setDefaultTimeout(4000)
  await page.goto(pathToFileURL(path.resolve('design/玻璃导航预览.html')).href)
  await page.evaluate(inbox)
  const dock=page.locator('.live-shell .dock:visible')
  const icon=dock.locator('.dock-expand')
  const scroll=async y=>{
    await page.evaluate(top=>{root.scrollTop=top},y)
    await page.waitForFunction(top=>current.p.scrollTop===top,y)
  }
  const settle=()=>dock.evaluate(el=>Promise.all(el.getAnimations({subtree:true}).map(a=>a.finished)))
  const isFolded=async expected=>{
    await settle()
    assert.equal(await icon.isVisible(),expected)
    assert.equal(await dock.locator('button.nav:visible').count(),expected?0:4)
    if(!expected){
      assert.equal(await dock.locator('.nav.active').getAttribute('data-tab'),'2')
      assert.equal(await dock.locator('.unread').innerText(),'4')
    }
    if(reduce)assert.equal(await dock.evaluate(el=>getComputedStyle(el,'::before').transitionDuration),'0s')
  }
  const snap=stage=>page.screenshot({path:'.vendor/dock-'+stage+'-'+width+'.png'})
  await isFolded(false)
  assert.equal(await page.locator('.live-brand:visible,.brand:visible').count(),0)
  assert.equal(await page.locator('.live-shell .title:visible').first().innerText(),'消息中心')
  assert.match(await dock.evaluate(el=>getComputedStyle(el,'::before').backdropFilter),/blur/)
  await snap('open')
  await scroll(40)
  await isFolded(false)
  await scroll(235)
  await isFolded(true)
  await icon.locator('img').evaluate(img=>img.decode())
  assert.equal(await icon.locator('img').evaluate(el=>getComputedStyle(el).backgroundColor),'rgba(0, 0, 0, 0)')
  await snap('folded')
  const box=await icon.boundingBox()
  assert.ok(box.width>=44&&box.height>=44&&Math.abs(box.x+box.width/2-width/2)<1)
  assert.equal(await page.evaluate(y=>!!document.elementFromPoint(55,y).closest('.dock'),box.y+box.height/2),false)
  await scroll(231)
  await isFolded(true)
  await icon.tap()
  await isFolded(false)
  assert.equal(await page.evaluate(()=>root.scrollTop),231)
  await scroll(240)
  await isFolded(false)
  await scroll(310)
  await scroll(280)
  await isFolded(false)
  await scroll(440)
  await isFolded(true)
  await scroll(0)
  await isFolded(false)
  await dock.locator('[data-tab="3"]').tap()
  assert.equal(await page.evaluate(()=>current.p.data.liveTab),3)
  // Also exercise the normal demo with its own tabs and a short viewport.
  await page.setViewportSize({width,height:535})
  await page.reload()
  await page.locator('[data-tap=choose][data-id=inspect]:visible').tap()
  const demo=page.locator('.dock:visible')
  await demo.locator('.nav.active').waitFor()
  await scroll(78)
  await demo.locator('.dock-expand').tap()
  await demo.locator('.nav[data-tab="2"]').tap()
  await page.waitForFunction(()=>current.p.data.tab===2&&root.scrollTop===0)
  assert.equal(await demo.locator('.nav.active').getAttribute('data-tab'),'2')
  assert.deepEqual(errors,[])
  await page.close()
  console.log('PASS dock collapse, hit areas, tap, reverse, badge, tab',width,reduce?'reduced motion':'')
}

async function run(){
  const browser=await chromium.launch({channel:'chrome'})
  try{
    for(const width of [320,375,430])await check(browser,width,width===320)
  }finally{await browser.close()}
}
run().catch(error=>{console.error(error);process.exitCode=1})
