const {chromium}=require('../.vendor/browser/node_modules/playwright-core')
const assert=require('node:assert/strict')
const path=require('node:path')
const {pathToFileURL}=require('node:url')

function simulate(){
  const messages=['收到整改工单，请查看期限','上报已受理，请查看进度','工单已转派给其他人'].map((title,i)=>({
    id:String(i+1),title,createdAt:'2026-12-24T0'+(6-i)+':12:00.000000Z',
    targetId:String(41+i),targetType:i===1?'report':'order',scope:'mine',read:i===2
  }))
  window.addTaskNotice=()=>messages.push({id:'4',title:'新班次已发布',targetId:'44',targetType:'task',scope:'managed',read:true,createdAt:messages[0].createdAt})
  window.attempts=[]
  const items=['派单与转派','整改退回','登录接管'].map((label,i)=>({label,scene:['assign','returned','security'][i],templateId:'demo-'+i,active:false,version:0}))
  wx.requestSubscribeMessage=o=>o.success({[o.tmplIds[0]]:window.rejectReminder?'reject':'accept'})
  wx.setStorageSync('campus:wechat:remembered',true)
  wx.login=o=>o.success({code:'test'})
  wx.request=o=>{
    const route=o.url.split('/api/v1')[1].split('?')[0]
    const ok=data=>o.success({statusCode:200,data:JSON.parse(JSON.stringify(data))})
    const unreadCount=messages.filter(n=>!n.read).length
    if(route==='/sessions/wechat')return ok({sessionToken:'test'})
    if(route==='/subscriptions/81')return ok({scene:'assign',targetId:'41'})
    if(route==='/subscriptions/84'){
      window.reminderReads=(window.reminderReads||0)+1
      if(window.reminderReads===1)return o.fail({errMsg:'request:fail timeout'})
      return ok({scene:'assign',targetId:'41'})
    }
    if(route==='/subscriptions/82'||route==='/subscriptions/83'){
      window.submitted=true
      return o.success({statusCode:403,data:{code:'OUT_OF_SCOPE',message:'提醒已失效或当前账号无权查看'}})
    }
    if(route==='/me')return ok({id:'5',name:'周宁',binding:'approved',unreadCount,grants:[{role:'worker'},{role:'student'},...(window.taskMode?[{role:'admin'}]:[])]})
    if(route==='/subscriptions'){
      if(o.method==='POST'){
        const row=items.find(item=>item.scene===o.data.scene)
        row.active=o.data.active
        row.version++
      }
      return ok({items})
    }
    if(route==='/notices'){
      if(window.failList){window.failList=false;return o.fail()}
      const q=new URL(o.url).searchParams
      const items=messages.filter(n=>(!q.has('unread')||n.read===(q.get('unread')==='false'))&&
        (!q.get('keyword')||n.title.includes(q.get('keyword')))&&(!q.get('type')||n.targetType===q.get('type')))
      if(window.holdUnread && o.url.includes('unread=true')){
        window.releaseUnread=()=>ok({items,page:1,total:items.length,unreadCount})
        window.holdUnread=false
        return
      }
      return ok({items,page:1,total:items.length,unreadCount})
    }
    if(route==='/notices/read'){
      attempts.push(o.data)
      if(attempts.length===1)return o.fail()
      const {ids,through}=o.data.selection
      for(const item of messages)if(ids?.includes(item.id)||item.createdAt<=through)item.read=true
      return ok({changed:1})
    }
    if(route==='/tasks/44'){
      if(window.revoked)return o.success({statusCode:403,data:{message:'无权访问该记录'}})
      window.taskScope=new URL(o.url).searchParams.get('scope')
      return ok({id:'44',shiftKey:'AM',status:'pending',routeName:'巡检通知测试',buildingNames:['教学楼 B 栋'],startAt:'2026-12-24T00:00:00Z',dueAt:'2026-12-24T04:00:00Z',total:4,checked:0,points:[]})
    }
    if(route==='/orders/41')return ok({id:'41',code:'CG-41',category:'light',status:window.submitted?'review':'assigned',pointName:'一楼大厅',
      actions:window.submitted?[]:['submit'],sources:[],rounds:[],events:[],version:window.submitted?2:1})
    if(route==='/reports/42')return ok({id:'42',createdAt:messages[1].createdAt,category:'passage',
      pointName:'二楼楼梯口',status:'linked',progress:'handling',note:'通道堆放纸箱',fileIds:[],actions:[]})
    if(route==='/orders/43')return o.success({statusCode:403,data:{message:'无权访问该记录'}})
    throw new Error(route)
  }
  show('/pages/home/index?mode=live')
}

async function run(){
  const browser=await chromium.launch({channel:'chrome'})
  try{
    for(const width of [320,375,430]){
      const p=await browser.newPage({viewport:{width,height:850}})
      const errors=[]
      p.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
      p.setDefaultTimeout(5000)
      const tap=(action,attr='')=>p.locator('[data-tap='+action+']'+attr+':visible').first().click()
      const wait=text=>p.getByText(text,{exact:true}).filter({visible:true}).first().waitFor()
      const back=async()=>{
        assert.equal(await p.locator('.dock:visible').count(),0)
        assert.equal(await p.evaluate(()=>stack.length),0)
        await p.locator('.page-back:visible').click()
      }
      await p.goto(pathToFileURL(path.resolve('design/玻璃导航预览.html')).href)
      await p.evaluate(simulate)
      await p.locator('.home-heading .unread:visible').waitFor()
      assert.deepEqual(await p.locator('.unread:visible').allTextContents(),['2','2'])
      await tap('liveNavigate','[data-tab="3"]')
      await tap('openReminders')
      await wait('登录接管')
      await tap('changeReminder')
      await wait('取消提醒')
      assert.equal(await p.getByText('当前暂无可订阅事项').count(),0)
      await p.evaluate(()=>Promise.all(document.getAnimations().filter(a=>a.effect.getTiming().iterations!==Infinity).map(a=>a.finished)))
      assert.deepEqual(await p.locator('main').evaluate(m=>[m.clientWidth,m.scrollWidth]),[width,width])
      await p.screenshot({path:'.vendor/reminders-'+width+'.png'})
      await tap('changeReminder')
      await wait('已取消本次提醒')
      await p.evaluate(()=>window.rejectReminder=true)
      await tap('changeReminder')
      await wait('未订阅，站内消息照常接收。')
      await back()
      await tap('switchRole','[data-role="student"]')
      await tap('liveNavigate','[data-tab="3"]')
      await tap('openReminders')
      await wait('登录接管')
      assert.equal(await p.locator('[data-tap=changeReminder]:visible').count(),1)
      await p.evaluate(()=>current.p.onPullDownRefresh())
      assert.equal(await p.locator('[data-tap=changeReminder]:visible').count(),1)
      await back()
      await tap('switchRole','[data-role=""]')
      await tap('openInbox')
      await wait('未读 2')
      assert.equal(await p.locator('[data-tap=openReminders]:visible,.reminder-panel:visible').count(),0)
      await p.evaluate(()=>current.p.onPullDownRefresh())
      await p.evaluate(()=>Promise.all(document.getAnimations().filter(a=>a.effect.getTiming().iterations!==Infinity).map(a=>a.finished)))
      assert.deepEqual(await p.locator('main').evaluate(m=>[m.clientWidth,m.scrollWidth]),[width,width])
      await p.screenshot({path:'.vendor/inbox-'+width+'.png'})
      assert.equal(await p.locator('.page-back:visible').count(),0)
      const history=p.locator('button.history-search:visible')
      assert.equal(await history.locator('.k-history:visible').count(),1)
      assert.equal(await history.getAttribute('aria-label'),'查询历史消息')
      assert.equal((await history.innerText()).trim(),'')
      await tap('toggleSearch')
      const sheet=p.locator('.inbox .sheet-layer:visible')
      const field=sheet.locator('input:visible')
      await field.fill('取消这次编辑')
      await sheet.locator('.query-mask').click({position:{x:15,y:90}})
      await sheet.waitFor({state:'hidden'})
      await tap('toggleSearch')
      assert.equal(await field.inputValue(),'')
      await field.fill('转派')
      await tap('editSearch','[data-value=order]')
      await tap('editSearch','[data-field=readOnly]')
      await p.waitForTimeout(380)
      assert.ok(await sheet.locator('.sheet-surface').evaluate(el=>el.scrollWidth===el.clientWidth))
      await p.screenshot({path:'.vendor/history-'+width+'.png'})
      await p.evaluate(()=>window.failList=true)
      await tap('searchInbox',':not([data-reset])')
      await wait('无法连接服务器，请检查网络后重试')
      assert.equal(await p.locator('.search-panel input:visible').inputValue(),'转派')
      assert.equal(await p.locator('.message:visible').count(),3)
      await tap('searchInbox',':not([data-reset])')
      await wait('清除筛选 · 查看全部消息')
      assert.equal(await history.getAttribute('aria-label'),'查询历史消息，已筛选')
      await p.waitForFunction(()=>!current.p.data.messageBusy)
      assert.equal(await p.locator('.message:visible').count(),1)
      assert.equal(await p.locator('[data-tap=readInbox]:visible').count(),0)
      await tap('searchInbox','.search-reset')
      await wait('全部已读')
      await p.waitForFunction(()=>!current.p.data.messageBusy)
      const results=p.locator('#message-results')
      await results.evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished)))
      await results.evaluate(el=>{
        window.motion=[]
        el.addEventListener('transitionend',e=>{
          if(e.target===el&&e.propertyName==='opacity')
            motion.push([getComputedStyle(el).opacity,el.querySelectorAll('.message').length,el.querySelectorAll('.list').length])
        },true)
      })
      await tap('filterInbox','[data-filter=unread]')
      await p.waitForFunction(()=>motion.length>=2)
      assert.deepEqual(await p.evaluate(()=>motion.slice(0,2)),[['0',3,1],['1',2,1]])
      await tap('filterInbox','[data-filter=all]')
      await p.waitForFunction(()=>motion.length>=4)
      await p.evaluate(()=>{window.holdUnread=true})
      await tap('filterInbox','[data-filter=unread]')
      await p.waitForFunction(()=>motion.length>=5 && !!window.releaseUnread)
      await tap('filterInbox','[data-filter=all]')
      await p.waitForFunction(()=>motion.length>=6)
      await p.evaluate(()=>window.releaseUnread())
      assert.equal(await results.locator('.message:visible').count(),3)
      await tap('visitMessage','[data-id="1"]')
      await wait('无法连接服务器，请检查网络后重试')
      await tap('visitMessage','[data-id="1"]')
      await wait('查看隐患工单 ›')
      await wait('CG-41 · 照明故障 · 待整改')
      assert.equal(await results.locator('.unread-pin:visible').count(),1)
      assert.equal(await p.locator('.dispatch:visible').count(),0)
      await tap('followMessage','[data-id="1"]')
      await wait('工单详情')
      await back()
      await wait('未读 1')
      assert.deepEqual(await p.locator('.unread:visible').allTextContents(),['1'])
      await tap('visitMessage','[data-id="3"]')
      await tap('followMessage','[data-id="3"]')
      await wait('无权访问该记录')
      await back()
      await tap('filterInbox','[data-filter=unread]')
      await tap('readInbox')
      await wait('没有未读消息')
      assert.equal(await p.locator('.unread:visible').count(),0)
      const attempts=await p.evaluate(()=>window.attempts)
      assert.deepEqual(attempts[0],attempts[1])
      assert.equal(attempts[2].selection.through,'2026-12-24T05:12:00.000000Z')
      await tap('filterInbox','[data-filter=all]')
      await tap('visitMessage','[data-id="2"]')
      await wait('通道占用 · 处理中')
      await tap('followMessage','[data-id="2"]')
      await wait('通道堆放纸箱')
      await back()
      await p.emulateMedia({reducedMotion:'reduce'})
      await tap('filterInbox','[data-filter=unread]')
      await wait('没有未读消息')
      assert.equal(await results.evaluate(el=>getComputedStyle(el).transitionDuration),'0s')
      await p.evaluate(()=>{window.holdUnread=true;window.releaseUnread=null})
      await tap('filterInbox','[data-filter=all]')
      await wait('工单已转派给其他人')
      await tap('filterInbox','[data-filter=unread]')
      await p.waitForFunction(()=>!!window.releaseUnread)
      await tap('liveNavigate','[data-tab="0"]')
      await p.evaluate(()=>window.releaseUnread())
      assert.equal(await p.locator('.inbox:visible').count(),0)
      await wait('校园安全')
      await p.evaluate(()=>{
        window.taskMode=true
        window.addTaskNotice()
        current.p.setData({activeRole:'worker',roleLabel:'整改员'})
      })
      await tap('liveNavigate','[data-tab="2"]')
      await tap('visitMessage','[data-id="4"]')
      await wait('查看巡检班次 ›')
      await wait('待执行 · 已查 0 / 4 站')
      assert.equal(await p.locator('.notice-summary:visible').count(),1)
      assert.equal(await p.evaluate(()=>current.p.data.detail),null)
      await p.screenshot({path:'.vendor/notice-task-'+width+'.png'})
      await tap('followMessage','[data-id="4"]')
      await wait('巡检通知测试')
      assert.equal(await p.evaluate(()=>window.taskScope),'managed')
      await back()
      await wait('消息中心')
      await wait('查看巡检班次 ›')
      assert.equal(await p.evaluate(()=>current.p.data.activeRole),'worker')
      await p.evaluate(()=>window.revoked=true)
      await tap('followMessage','[data-id="4"]')
      await wait('该班次已变更或已无查看权限')
      assert.equal(await p.locator('.notice-summary:visible').getByText('待执行 · 已查 0 / 4 站').isVisible(),false)
      assert.equal(await p.evaluate(()=>current.p.data.noticeSummary.title),undefined)
      await wait('消息中心')
      await p.evaluate(()=>{window.taskMode=false;show('/pages/home/index?mode=live&reminder=81')})
      await wait('整改说明')
      await back()
      await p.evaluate(()=>{
        wx.getEnterOptionsSync=()=>({query:{reminder:'84'}})
        return current.p.onShow()
      })
      assert.equal(await p.evaluate(()=>current.p.reminderId),'84')
      await p.evaluate(()=>current.p.onShow())
      await wait('整改说明')
      await back()
      await p.evaluate(()=>current.p.onShow())
      assert.equal(await p.evaluate(()=>window.reminderReads),2)
      assert.equal(await p.locator('.dispatch:visible').count(),0)
      await p.evaluate(()=>{delete wx.getEnterOptionsSync})
      const prompt=p.waitForEvent('dialog')
      const launch=p.evaluate(()=>show('/pages/home/index?mode=live&reminder=82'))
      const dialog=await prompt
      assert.match(dialog.message(),/消息中心/)
      await dialog.accept()
      await launch
      await wait('消息中心')
      assert.equal(await p.locator('.dispatch:visible').count(),0)
      await tap('visitMessage','[data-id="1"]')
      await wait('CG-41 · 照明故障 · 待复查')
      await tap('followMessage','[data-id="1"]')
      await wait('工单详情')
      assert.equal(await p.locator('[data-tap=finishRound]:visible').count(),0)
      await back()
      await tap('filterInbox','[data-filter=unread]')
      await wait('没有未读消息')
      const again=p.waitForEvent('dialog')
      const returning=p.evaluate(()=>{
        wx.getEnterOptionsSync=()=>({query:{reminder:'83'}})
        return current.p.onShow()
      })
      await (await again).accept()
      await returning
      await wait('收到整改工单，请查看期限')
      assert.equal(await p.evaluate(()=>current.p.data.unreadOnly),false)
      assert.deepEqual(errors,[])
      console.log('PASS inbox, retry, order, revoked access, cutoff and report '+width+' CSS px')
      await p.close()
    }
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
