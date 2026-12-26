const {chromium}=require('../.vendor/browser/node_modules/playwright-core')
const assert=require('node:assert/strict')
const path=require('node:path')
const {pathToFileURL}=require('node:url')

function simulate(){
  const asOf='2026-12-24T03:10:00Z'
  const data={dueTasks:2,completedTasks:2,onTimeTasks:1,missedPoints:1,outstandingPoints:0,
    validOrders:2,closedOrders:1,overdueOrders:1,unassignedOrders:0}
  wx.setStorageSync('campus:wechat:remembered',true)
  wx.login=o=>o.success({code:'mock'})
  let failed=false
  wx.request=o=>{
    const url=new URL(o.url),route=url.pathname.split('/api/v1')[1],q=url.searchParams
    const ok=data=>o.success({statusCode:200,data})
    const list=items=>ok({items,total:items.length,page:1})
    if(route==='/sessions/wechat')return ok({sessionToken:'test'})
    if(route==='/me')return ok({id:'5',binding:'approved',name:'周宁',grants:[{role:'admin',areaId:'2'}]})
    if(route==='/tasks')return list([])
    if(route==='/areas')return list([{id:'2',name:'教学楼 A 栋'}])
    if(route==='/statistics/overview'){
      if(!failed){failed=true;return o.fail()}
      const empty=q.get('from')===q.get('to')
      return ok({asOf,...Object.fromEntries(Object.entries(data).map(([k,v])=>[k,empty?0:v]))})
    }
    if(route==='/statistics/details'){
      if(q.get('asOf')!==asOf)throw Error('snapshot lost')
      if(q.get('metric')==='missedPoints')return list([{id:'3003',taskId:'300',label:'晚班 · 二楼东侧楼梯口',entity:'taskPoint'}])
      if(q.get('metric')==='overdueOrders')return list([{id:'621',label:'A202 · 一楼大厅',entity:'order'}])
      return list([])
    }
    if(route==='/tasks/300'&&q.get('scope')==='managed')return ok({id:'300',areaName:'教学楼 A 栋',shiftKey:'PM',
      startAt:'2026-12-21T11:00:00Z',dueAt:'2026-12-21T12:00:00Z',status:'completed',checked:1,total:1,
      points:[{id:'3003',name:'二楼东侧楼梯口',status:'inspected',items:[],actions:[]}]})
    if(route==='/orders/621')return ok({id:'621',code:'A202',category:'light',pointName:'一楼大厅',status:'review',
      rounds:[],events:[],sources:[],actions:[],version:3})
    throw Error(route)
  }
  show('/pages/home/index?mode=live')
}
async function run(){
  const browser=await chromium.launch({channel:'chrome'})
  try{
    for(const width of [320,375,430]){
      const p=await browser.newPage({viewport:{width,height:850}})
      p.setDefaultTimeout(6000)
      const errors=[]
      p.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
      const tap=(action,attr='')=>p.locator('[data-tap='+action+']'+attr+':visible').first().click()
      const wait=text=>p.getByText(text,{exact:true}).first().waitFor()
      const snapshot=async stage=>{
        await p.evaluate(()=>Promise.all(document.getAnimations().filter(a=>a.effect.getTiming().iterations!==Infinity).map(a=>a.finished)))
        assert.deepEqual(await p.locator('main').evaluate(m=>[m.clientWidth,m.scrollWidth]),[width,width])
        await p.screenshot({path:'.vendor/'+stage+'-'+width+'.png'})
      }
      await p.goto(pathToFileURL(path.resolve('design/玻璃导航预览.html')).href)
      await p.evaluate(simulate)
      const swipe=async(from,to)=>p.locator('.live-shell').evaluate((el,[x1,x2])=>{
        const event=(type,x)=>{const e=new Event(type,{bubbles:true});Object.defineProperty(e,'touches',{value:type==='touchstart'?[{clientX:x,clientY:300}]:[]});Object.defineProperty(e,'changedTouches',{value:[{clientX:x,clientY:300}]});el.dispatchEvent(e)}
        event('touchstart',x1);event('touchend',x2)
      },[from,to])
      assert.equal(await p.locator('.live-shell .dock:visible').count(),1)
      await p.locator('[data-tap=liveNavigate][data-tab="3"]:visible').click()
      await wait('我的身份')
      assert.equal(await p.locator('.page-back:visible').count(),0)
      assert.equal(await p.locator('.dock .active[data-tab="3"]:visible').count(),1)
      await swipe(280,170)
      await wait('辖区班次')
      await tap('openStats')
      await wait('无法连接服务器，请检查网络后重试')
      await p.locator('[data-tap=closeStats]:visible').first().waitFor()
      assert.equal(await p.locator('.app').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(243, 244, 246)')
      assert.equal(await p.locator('.app').evaluate(el=>getComputedStyle(el).backgroundImage),'none')
      await p.evaluate(()=>current.p.onPullDownRefresh())
      await wait('暂无数据')
      await tap('statsRange','[data-days="7"]')
      await wait('100.0%')
      assert.equal(await p.getByText('50.0%',{exact:true}).count(),2)
      await snapshot('stats')
      await tap('statsMetric','[data-key=missedPoints]')
      await p.locator('[data-tap=statsBack]:visible').first().waitFor()
      await wait('晚班 · 二楼东侧楼梯口')
      await swipe(280,170)
      await wait('辖区统计')
      await tap('statsMetric','[data-key=missedPoints]')
      await wait('晚班 · 二楼东侧楼梯口')
      await snapshot('missed')
      await tap('statsRecord')
      await wait('班次详情')
      assert.equal(await p.evaluate(()=>current.p.data.expanded),'3003')
      await tap('backToTasks')
      await wait('晚班 · 二楼东侧楼梯口')
      await tap('statsBack')
      await tap('statsMetric','[data-key=overdueOrders]')
      await tap('statsRecord')
      await wait('工单详情')
      assert.equal(await p.evaluate(()=>stack.length),0)
      await p.locator('.page-back:visible').click()
      await tap('statsBack')
      await tap('statsRange','[data-days="1"]')
      await wait('暂无数据')
      await swipe(170,280)
      await wait('辖区班次')
      assert.deepEqual(errors,[])
      console.log('PASS statistics, retry, empty day, point and order drilldown '+width+' CSS px')
      await p.close()
    }
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
