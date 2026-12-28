const {chromium}=require('../.vendor/browser/node_modules/playwright-core')
const assert=require('node:assert/strict')
const checkDraftInput=require('./check-draft-input.cjs')
const path=require('node:path')
const {pathToFileURL}=require('node:url')

function simulate(){
  const people=[{id:'3',name:'陈航'},{id:'4',name:'方桐'}]
  const order={id:'42',code:'CG-R-42',version:0,category:'passage',areaId:'2',pointId:'7',
    status:'unassigned',priority:'regular',pointName:'教学楼 A 栋 · 三楼 · 东侧楼梯口',actions:['assign','merge','void'],
    sources:[{id:'5',createdAt:'2026-12-24T02:30:00Z',note:'楼梯间纸箱堆积，影响通行。',fileIds:['8']}],
    rounds:[],events:[{id:'1',action:'create',at:'2026-12-24T03:00:00Z',actor:'周宁'}]}
  window.sent=[]
  window.role='admin'
  wx.chooseMedia=o=>o.success({tempFiles:[{tempFilePath:'/assets/after.svg',size:100}]})
  wx.uploadFile=o=>o.success({statusCode:200,data:JSON.stringify({status:'ready',fileId:'11',expiresAt:'2099-01-01T00:00:00Z'})})
  wx.setStorageSync('campus:wechat:remembered',true)
  wx.login=o=>o.success({code:'mock'})
  wx.request=o=>{
    const route=o.url.split('/api/v1')[1].split('?')[0]
    const ok=data=>o.success({statusCode:200,data:JSON.parse(JSON.stringify(data))})
    const page=items=>ok({total:items.length,items,page:1})
    if(route==='/sessions/wechat')return ok({sessionToken:'test',profile:{id:role==='admin'?'5':'4',name:'测试用户',binding:'approved',grants:[{role}]}})
    if(route==='/me')return ok({id:role==='admin'?'5':'4',name:'测试用户',binding:'approved',grants:[{role}]})
    if(route==='/tasks')return page([])
    if(route==='/orders/map'){
      if(window.emptyMap)return ok({modelVersion:'mengxi-light-v1',items:[]})
      return ok({modelVersion:'mengxi-light-v1',items:[
        {pointId:'7',pointName:order.pointName,openCount:2,overdueCount:1},
        {pointId:'8',pointName:'教学楼 A 栋 · 一楼 · 大厅',openCount:1,overdueCount:0},
        {pointId:'9',pointName:'实验楼 · 北门',openCount:1,overdueCount:0},
        {pointId:'10',latitude:32.19,longitude:119.46,pointName:'教学楼 B 栋 · 一楼 · 门厅',openCount:2,overdueCount:0}
      ]})
    }
    if(route==='/orders'&&o.url.includes('openOnly=true'))return page([order,{...order,id:'43',code:'CG-R-43',
      originalTime:'2026-12-24T03:10:00Z',originalNote:'楼梯间同一处纸箱',version:3}])
    if(route==='/orders'){window.lastQuery=o.url;return page([order])}
    if(route==='/orders/42')return ok({...order,actions:role==='admin'?order.actions:order.status==='assigned'?['submit']:[]})
    if(route==='/assignees')return page(people)
    if(o.method==='POST'){
      sent.push({route,...o.data})
      const changed=()=>ok({id:order.id,version:order.version,status:order.status,eventId:String(sent.length)})
      if(route.endsWith('/merge')||route.endsWith('/void')){
        const merge=route.endsWith('/merge')
        order.status='void'
        order.actions=[]
        order.events.unshift({id:'9',at:new Date().toISOString(),actor:'周宁',action:merge?'merge':'void',
          reason:o.data.reason,sourceCode:order.code,targetCode:merge?'CG-R-43':undefined})
        order.version++
        return changed()
      }
      if(sent.length===1)return o.fail()
      if(sent.length===3)return o.success({statusCode:409,data:{message:'工单已变更，请刷新后重新核对'}})
      if(route==='/orders/42/rounds'){
        const roundNo=order.rounds.length+1
        order.rounds.unshift({...o.data,id:String(roundNo),roundNo,workerName:'方桐',submittedAt:new Date().toISOString()})
        order.status='review'
        order.actions=['review']
        order.version++
        return ok({orderId:order.id,version:order.version,roundId:String(roundNo),roundNo})
      }
      if(route==='/rounds/'+order.rounds[0]?.id+'/review'){
        Object.assign(order.rounds[0],o.data.review,{reviewedAt:new Date().toISOString()})
        order.status=o.data.review.decision==='return'?'assigned':'closed'
        order.actions=order.status==='assigned'?['transfer']:[]
        order.version++
        return changed()
      }
      const {assigneeId,reason,dueAt,priority}=o.data
      const assigneeName=people.find(p=>p.id===assigneeId).name
      order.events.unshift({id:String(sent.length),at:new Date().toISOString(),action:reason?'transfer':'assign',
        reason,actor:'周宁',oldAssigneeName:order.assigneeName,assigneeName})
      Object.assign(order,{assigneeId,assigneeName,status:'assigned',version:order.version+1,actions:['transfer']})
      if(dueAt)Object.assign(order,{dueAt,priority})
      return changed()
    }
    throw new Error(route)
  }
  show('/pages/home/index?mode=live')
}

async function run(){
  const browser=await chromium.launch({channel:'chrome'})
  try{
    const p=await browser.newPage()
    const errors=[]
    p.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
    p.setDefaultTimeout(5000)
    const click=sel=>p.locator(sel+':visible').first().click()
    const tap=action=>click('[data-tap='+action+']')
    const wait=text=>p.getByText(text,{exact:true}).first().waitFor()
    for(const width of [320,375,430]){
      await p.setViewportSize({width,height:850})
      await p.goto(pathToFileURL(path.resolve('design/玻璃导航预览.html')).href)
      const snapshot=async stage=>{
        await p.evaluate(async()=>{root.scrollTop=0;await Promise.all(document.getAnimations().filter(a=>a.effect.getTiming().iterations!==Infinity).map(a=>a.finished))})
        assert.deepEqual(await p.locator('main').evaluate(m=>[m.clientWidth,m.scrollWidth]),[width,width],stage)
        await p.screenshot({path:'.vendor/'+stage+'-'+width+'.png'})
      }
      await p.evaluate(simulate)
      const swipeBack=(from,to)=>p.locator('.dispatch').evaluate((el,[x1,x2])=>{
        const event=(type,x)=>{const e=new Event(type,{bubbles:true});Object.defineProperty(e,'touches',{value:type==='touchstart'?[{clientX:x,clientY:280}]:[]});Object.defineProperty(e,'changedTouches',{value:[{clientX:x,clientY:280}]});el.dispatchEvent(e)}
        event('touchstart',x1);event('touchend',x2)
      },[from,to])
      await click('[data-tap=liveNavigate][data-tab="1"]')
      await wait('辖区工单')
      assert.equal(await p.locator('.page-back:visible').count(),0)
      assert.equal(await p.locator('.dock .active[data-tab="1"]:visible').count(),1)
      await snapshot('orders')
      const search=p.locator('.dispatch input:visible')
      await search.fill('综合')
      await p.waitForFunction(()=>new URL(lastQuery).searchParams.get('keyword')==='教学楼')
      await search.fill('综合楼')
      await p.waitForFunction(()=>new URL(lastQuery).searchParams.get('keyword')==='教学楼')
      await tap('clearKeyword')
      await p.waitForFunction(()=>!lastQuery.includes('keyword'))
      await search.fill('综合楼 B')
      await tap('toggleQuery')
      await click('[data-field=late]')
      await p.waitForFunction(()=>!current.p.selectComponent('.work-panel').data.loading)
      await snapshot('search-orders')
      const drag=async distance=>p.locator('.sheet-grip:visible').evaluate((el,dy)=>{
        for(const [type,y] of [['touchstart',400],['touchmove',400+dy],['touchend',400+dy]]){
          const e=new Event(type,{bubbles:true})
          Object.defineProperty(e,'timeStamp',{value:y===400?0:500})
          Object.defineProperty(e,type==='touchend'?'changedTouches':'touches',{value:[{clientX:160,clientY:y}]})
          el.dispatchEvent(e)
        }
      },distance)
      const sheet=p.locator('.query-sheet:visible')
      assert.ok(await sheet.getByText('查看 1 张工单').isVisible())
      await drag(18)
      assert.equal(await p.evaluate(()=>current.p.selectComponent('.work-panel').data.sheetOffset),0)
      await drag(120)
      await sheet.waitFor({state:'hidden'})
      assert.equal(await p.locator('.dispatch:visible').count(),1)
      await tap('toggleQuery')
      for(const selector of ['.sheet-close','.query-mask','.sheet-actions .primary']){
        if(selector!=='.sheet-close')await tap('toggleQuery')
        await p.locator(selector+':visible').click({position:{x:14,y:15}})
        await sheet.waitFor({state:'hidden'})
        assert.equal(await p.evaluate(()=>current.p.selectComponent('.work-panel').data.criteria.late),true)
      }
      await tap('toggleQuery')
      await p.locator('.sheet-close:visible').evaluate(el=>{
        for(const type of ['touchstart','touchend']){
          const e=new Event(type,{bubbles:true})
          Object.defineProperty(e,type==='touchstart'?'touches':'changedTouches',{value:[{clientX:275,clientY:610}]})
          el.dispatchEvent(e)
        }
      })
      await sheet.waitFor({state:'hidden'})
      await p.waitForFunction(()=>lastQuery.includes('overdue=true'))
      assert.equal(await p.evaluate(()=>new URL(lastQuery).searchParams.get('keyword')),'教学楼A栋')
      await tap('toggleQuery')
      await click('[data-reset=yes]')
      await p.waitForFunction(()=>lastQuery.includes('status=unassigned')&&!lastQuery.includes('keyword'))
      await tap('switchOrderView')
      await wait('隐患地图')
      await p.locator('.campus-map:visible').waitFor()
      const markers=await p.evaluate(()=>current.p.selectComponent('.work-panel').data.orderMap.markers)
      assert.deepEqual(markers.map(m=>m.callout.content),['区域 · 3 单 · 逾期 1','2 单'])
      await snapshot('hazards')
      await p.evaluate(()=>current.p.selectComponent('.work-panel').planFailed())
      await wait('底图未加载，请使用下方列表。')
      assert.equal(await p.locator('.geo-row:visible').count(),4)
      await p.evaluate(()=>current.p.onPullDownRefresh())
      await p.locator('.campus-map:visible').waitFor()
      await p.evaluate(()=>current.p.selectComponent('.work-panel').choosePin({detail:{markerId:1}}))
      assert.equal(await p.locator('.geo-row:visible').count(),2)
      await click('[data-tap=inspectOrders][data-id="7"]')
      await wait('点位工单')
      await tap('open')
      await wait('工单详情')
      await click('.page-back')
      await wait('点位工单')
      await swipeBack(45,217)
      await wait('隐患地图')
      await p.evaluate(()=>{window.emptyMap=true})
      await p.evaluate(()=>current.p.onPullDownRefresh())
      await wait('当前没有未结工单')
      await tap('switchOrderView')
      await wait('辖区工单')
      await p.evaluate(()=>{window.emptyMap=false})
      await click('[data-tap=filterBy][data-id=""]')
      await click('[data-tap=filterBy][data-id=unassigned]')
      await tap('open')
      await tap('begin')
      await tap('submit')
      await wait('请选择整改员')
      await click('[data-id="3"]')
      await tap('submit')
      await wait('请选择将来的整改期限')
      await click('[data-id=priority]')
      await click('[data-id="24"]')
      await snapshot('assign')
      await tap('submit')
      await wait('无法连接服务器，请检查网络后重试')
      await tap('submit')
      await wait('已派单给陈航')
      const due=await p.locator('.dispatch-meta .hint:visible').innerText()
      for(let n=0;n<2;n++){
        await tap('begin')
        assert.equal(await p.locator('[data-field=assigneeId][data-id="3"]:visible').count(),0)
        await click('[data-id="4"]')
        await tap('submit')
        await wait('请填写转派原因')
        await p.locator('textarea:visible').fill('夜班交接，继续清理东侧楼梯。')
        if(n)await snapshot('transfer')
        await tap('submit')
        await wait(n?'已转派给方桐，期限不变':'工单已变更，请刷新后重新核对')
        if(!n)await wait('上次填写的内容未提交，可长按复制')
      }
      await wait('陈航 → 方桐')
      assert.equal(await p.locator('.dispatch-meta .hint:visible').innerText(),due)
      const sent=await p.evaluate(()=>window.sent)
      assert.deepEqual(sent[0],sent[1])
      assert.equal(sent[1].priority,'priority')
      assert.equal(sent[1].route,'/orders/42/assign')
      assert.equal(sent[3].route,'/orders/42/transfer')
      assert.equal(sent[3].version,1)
      assert.equal(sent[3].dueAt,undefined)
      assert.notEqual(sent[2].requestId,sent[3].requestId)
      await click('.page-back')
      await p.evaluate(()=>{window.role='worker';show('/pages/home/index?mode=live')})
      await tap('openDispatch')
      await tap('open')
      await wait('方桐')
      await wait('查看照片 1')
      assert.equal(await p.locator('[data-tap=begin]:visible').count(),0)
      await snapshot('worker')
      const switchRole=async role=>{
        await p.evaluate(r=>{window.role=r;show('/pages/home/index?mode=live')},role)
        await tap('openDispatch')
        await tap('open')
      }
      for(const decision of ['return','approve']){
        await tap('finishRound')
        await wait('请填写整改说明')
        await checkDraftInput(p,'已清理楼道',':repair:42','reason')
        await wait('继续填写时，在本机打开「我的 → 我的工单 → 待整改」，选择这张工单。')
        await tap('photo')
        await wait('已上传')
        await snapshot('repair')
        await p.locator('.form-save:visible').evaluate(el=>el.scrollIntoView({block:'center'}))
        await p.screenshot({path:'.vendor/repair-path-'+width+'.png'})
        await p.evaluate(()=>show('/pages/home/index?mode=live'))
        await click('[data-tap=liveNavigate][data-tab="3"]')
        await tap('openDispatch')
        assert.match(await p.evaluate(()=>window.lastQuery),/status=assigned/)
        await tap('open')
        await wait('已恢复本机草稿')
        await wait('继续填写时，在本机打开「我的 → 我的工单 → 待整改」，选择这张工单。')
        // Editing the label must not control the resume instructions.
        await p.evaluate(()=>{
          const panel=current.p.selectComponent('.work-panel'),tips=panel.data.formTips
          panel.setData({formTips:{...tips,restored:{...tips.restored,text:'资料已恢复'}}})
        })
        await wait('资料已恢复')
        await wait('继续填写时，在本机打开「我的 → 我的工单 → 待整改」，选择这张工单。')
        await wait('已上传')
        assert.equal(await p.locator('.check-photo:visible').count(),1)
        assert.equal(await p.locator('textarea:visible').inputValue(),'已清理楼道')
        await tap('finishRound')
        await wait('整改已提交，等待复查')
        assert.equal(await p.evaluate(()=>Object.keys(localStorage).some(key=>key.endsWith(':repair:42'))),false)
        await switchRole('admin')
        if(decision==='return'){
          await click('[data-id=return]')
          await wait('请填写退回原因')
          await p.locator('textarea:visible').fill('请补拍远景')
          await snapshot('review-round')
        }
        await click('[data-id='+decision+']')
        await wait(decision==='return'?'已退回整改':'复查通过，工单已关闭')
        await switchRole('worker')
      }
      await wait('第 2 轮整改 · 方桐')
      await p.locator('.dispatch .reveal:visible .badge').filter({hasText:/^已关闭$/}).waitFor()
      for(const action of ['merge','void']){
        await p.evaluate(simulate)
        await tap('openDispatch')
        await tap('open')
        await click('[data-tap=prepareRetire][data-id='+action+']')
        if(action==='merge'){
          await tap('retire')
          await wait('请选择要保留的工单')
          await click('[data-field=targetId][data-id="43"]')
        }
        await tap('retire')
        await wait('请填写处理原因')
        await p.locator('textarea:visible').fill('已现场核对')
        await snapshot(action)
        await p.locator('[data-tap=retire]:visible').scrollIntoViewIfNeeded()
        await p.screenshot({path:'.vendor/'+action+'-form-'+width+'.png'})
        p.once('dialog',d=>d.dismiss())
        await tap('retire')
        assert.equal(await p.evaluate(()=>sent.length),0)
        p.once('dialog',d=>d.accept())
        await tap('retire')
        await wait(action==='merge'?'已并入 CG-R-43':'工单已作废')
        const [body]=await p.evaluate(()=>sent)
        assert.equal(body.route,'/orders/42/'+action)
        assert.equal(body.targetVersion,action==='merge'?3:undefined)
        if(action==='merge')await wait('CG-R-42 → CG-R-43')
      }
      assert.deepEqual(errors,[])
      assert.equal(await p.locator('.page-back:visible').count(),1)
      await click('.page-back')
      await wait('辖区工单')
      assert.equal(await p.locator('.page-back:visible').count(),0)
      await click('[data-tap=liveNavigate][data-tab="0"]')
      await wait('辖区班次')
      await tap('openDispatch')
      await swipeBack(280,170)
      await wait('辖区班次')
      await tap('openDispatch')
      await swipeBack(170,280)
      await wait('辖区班次')
      assert.deepEqual(errors,[])
      console.log('PASS map, assign, retry, transfer, conflict, rounds, merge and void '+width+' CSS px')
    }
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
