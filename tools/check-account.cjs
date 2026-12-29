const {chromium}=require('../.vendor/browser/node_modules/playwright-core')
const assert=require('node:assert/strict')
const path=require('node:path')
const {pathToFileURL}=require('node:url')

function simulate(){
  const grants=['admin','inspector','worker','student'].map(role=>({
    role,areaId:role==='inspector'?'3':'2',areaName:role==='inspector'?'教学楼 B 栋':'教学楼 A 栋'
  }))
  const profile={name:'周宁',id:'5',maskedPersonNo:'****25',binding:'approved',grants,unreadCount:101,
    overview:{admin:{unassigned:1,assigned:2,review:2,closed:1},worker:{assigned:2},student:{pending:1,resolved:2}}}
  window.counts={login:0,logout:0}
  wx.setClipboardData=({data})=>{window.copied=data}
  wx.login=o=>o.success({code:'test'})
  wx.request=o=>{
    const route=new URL(o.url).pathname.split('/api/v1')[1]
    const ok=data=>o.success({statusCode:200,data})
    if(route==='/accounts/reset-code')return ok({code:'0012345678',expiresIn:600})
    if(route==='/sessions/recover')return ok({changed:true})
    if(route==='/sessions/status')return ok({pending:false})
    if(route==='/sessions/revoke-others')return ok({revoked:true})
    if(route==='/me/security')return ok({pending:true,items:['active','replaced','logout'].map((state,i)=>({
      current:i===0,state,platform:['devtools','ios','android'][i],method:'wechat',
      startedAt:'2026-12-26T0'+(6-i)+':45:00Z',expiresAt:'2026-12-26T0'+(7-i)+':45:00Z'
    }))})
    if(route==='/sessions/wechat'){
      counts.login++
      if(window.campusAdmin)profile.campusAdmin=true
      return ok({sessionToken:'test',expiresAt:new Date(Date.now()+3600000).toISOString(),profile})
    }
    if(route==='/sessions/student'||route==='/me/password'){
      return ok({sessionToken:'student',expiresAt:new Date(Date.now()+3600000).toISOString(),
        passwordChangeRecommended:route==='/sessions/student',
        profile:{id:'90',name:'测试同学',binding:'approved',grants:[{role:window.loginRole||'student',areaName:'演示校区'}]}})
    }
    if(route==='/me'&&new URL(o.url).searchParams.has('includeSupport')){
      if(window.helpFailure)return o.fail()
      if(window.deferGuide){window.replyGuide=()=>ok({...profile,support:{qq:'12345678'}});return}
      return ok({...profile,support:window.hideContact?{}:{
        faq:[{question:'为什么进度还没变？',answer:'看到实查回执后，点位才计入进度。'},
          {question:'怎么找回草稿？',answer:'打开「我的 → 巡检草稿」。'}],
        qq:'12345678',hours:'工作日 09:00 至 17:00'}})
    }
    if(route==='/me')return ok(profile)
    const task={id:'42',shiftKey:'AM',areaName:'教学楼 B 栋',serviceDate:'2026-12-25',startAt:'2026-12-25T00:00:00Z',dueAt:'2026-12-25T04:00:00Z',status:'in_progress',checked:0,total:1}
    if(route==='/tasks'){
      const query=new URL(o.url).searchParams
      if(window.loginRole&&window.loginRole!=='worker'){
        window.taskScope=query.get('scope')||'mine'
        return ok({items:[task],total:1})
      }
      if(query.get('scope')==='mine'&&window.myHistory){
        window.testDay=query.get('to')
        return ok({items:[{...task,serviceDate:window.testDay}],total:1})
      }
      return ok({items:[],total:0})
    }
    if(route==='/task-points/202/submit')return o.fail()
    if(route==='/tasks/42'){
      if(o.url.includes('managed'))throw Error('Wrong personal scope')
      return ok({...task,serviceDate:window.testDay,points:[{id:'202',name:'一楼大厅',status:'verified',version:window.stopVersion||2,actions:['fill','block'],items:[{key:'light',name:'照明',standard:'正常亮灯',minAbnormalPhotos:1}]}]})
    }
    if(route==='/sessions/logout'){
      counts.logout++
      return ok({signedOut:true})
    }
    throw new Error('unexpected '+route)
  }
  show('/pages/home/index?mode=live')
}

async function run(){
  const browser=await chromium.launch({channel:'chrome'})
  try{
    for(const width of [320,375,430]){
      const p=await browser.newPage({viewport:{width,height:width===320?620:850}})
      p.setDefaultTimeout(6000)
      const errors=[]
      p.on('pageerror',e=>errors.push(e.message))
      const tap=selector=>p.locator(selector+':visible').click()
      const profile=()=>tap('[data-tap=liveNavigate][data-tab="3"]')
      const visible=text=>p.getByText(text,{exact:true}).filter({visible:true}).first().waitFor()
      const capture=async name=>{
        await p.evaluate(()=>Promise.all(document.getAnimations().filter(a=>a.effect.getTiming().iterations!==Infinity).map(a=>a.finished)))
        assert.equal(await p.locator('main').evaluate(m=>m.clientWidth===m.scrollWidth),true)
        await p.screenshot({path:'.vendor/'+name+'-'+width+'.png'})
      }
      await p.goto(pathToFileURL(path.resolve('design/玻璃导航预览.html')).href)
      await p.evaluate(simulate)
      await visible('校园身份登录')
      await capture('wechat-login')
      await tap('[data-mode=student]')
      const secret=p.locator('.sign-in input[name=password]:visible')
      await secret.fill('preview-only')
      await tap('[data-mode=student]')
      assert.equal(await secret.inputValue(),'preview-only')
      await tap('[data-mode=wechat]')
      await visible('校园身份登录')
      await tap('[data-mode=student]')
      assert.equal(await secret.inputValue(),'')
      await tap('[data-mode=wechat]')
      assert.equal(await p.evaluate(()=>counts.login),0)
      await tap('[data-tap=signIn]')
      await visible('本人巡检')
      assert.deepEqual(await p.locator('.unread:visible').allTextContents(),['99+','99+'])
      assert.equal(await p.locator('.dashboard .percent:visible').innerText(),'—')
      assert.ok(await p.locator('.glyph:visible').evaluateAll(els=>els.length>0&&els.every(el=>getComputedStyle(el).backgroundImage.includes('data:image/svg+xml'))))
      await profile()
      await visible('综合楼 C')
      await visible('****25')
      await capture('account')
      await tap('[data-tap=openSecurity]')
      await visible('已被替换')
      await capture('security')
      assert.equal(await p.locator('form[bindsubmit=issueResetCode]:visible').count(),0)
      await tap('[data-tap=revokeOthers]')
      await visible('退出其他会话')
      await tap('[data-tap=closeSecurity]')
      const help='[data-tap=openHelp]',close='[data-tap=closeHelp]'
      await tap(help)
      await tap('[data-tap=toggleQuestion][data-index="0"]')
      await visible('看到实查回执后，点位才计入进度。')
      assert.equal(await p.locator('.dock:visible').count(),0)
      await capture('help')
      await tap('[data-kind=qq]')
      assert.equal(await p.evaluate(()=>window.copied),'12345678')
      await tap('[data-kind=template]')
      assert.ok(await p.evaluate(()=>copied.includes('操作步骤')&&!copied.includes('周宁')))
      await tap(close)
      await p.evaluate(()=>{window.hideContact=true;window.helpFailure=true})
      await tap(help)
      await visible('重试')
      await p.evaluate(()=>{window.helpFailure=false})
      await tap(help)
      await visible('微信意见反馈')
      assert.equal(await p.locator('.support-contact:visible').count(),0)
      await tap(close)
      await p.evaluate(()=>{window.deferGuide=true})
      await tap(help)
      await tap(close)
      await p.evaluate(()=>window.replyGuide())
      assert.equal(await p.evaluate(()=>current.p.data.help),null)
      await tap('[data-tap=openPersonal][data-tab=history]')
      await visible('这七天没有本人班次')
      await p.evaluate(()=>{window.myHistory=true})
      await tap('[data-days="-7"]')
      await visible('早班 · 综合楼 C')
      await capture('my-week')
      await tap('[data-tap=continuePersonal]')
      await visible('班次详情')
      await tap('[data-tap=toggleStop]')
      await tap('[data-verdict=normal]')
      await tap('[data-tap=submitPoint]')
      await visible('重试提交')
      await tap('[data-tap=beginChange]')
      await p.locator('textarea:visible').fill('门已锁')
      await tap('[data-tap=backPage]')
      await visible('点位已核验，尚未提交检查结果')
      await tap('[data-tap=backPage]')
      await visible('早班 · 综合楼 C')
      await tap('[data-tap=closePersonal]')
      await tap('[data-tap=openPersonal][data-tab=drafts]')
      await visible('一楼大厅')
      await visible('无法进入 · 0 张照片')
      await visible('待确认')
      await tap('[data-tap=checkSubmissions]')
      await visible('暂未查到')
      await capture('my-drafts')
      const block=p.locator('[data-tap=continuePersonal]:visible').filter({has:p.getByText('无法进入 · 0 张照片',{exact:true}).filter({visible:true})})
      await block.click()
      await visible('已恢复本机草稿')
      assert.equal(await p.locator('textarea:visible').inputValue(),'门已锁')
      await tap('[data-tap=backToTasks]')
      await tap('[data-tap=manageDrafts]')
      p.once('dialog',d=>d.accept())
      await block.click()
      await tap('[data-tap=manageDrafts]')
      await visible('待确认')
      await tap('[data-tap=continuePersonal]')
      await visible('点位已核验，尚未提交检查结果')
      assert.equal(await p.locator('[data-verdict=normal].ok:visible').count(),1)
      await tap('[data-tap=backPage]')
      await p.evaluate(()=>{
        window.stopVersion=3
        const write=wx.setStorageSync
        wx.setStorageSync=(key,data)=>{
          if(key.includes(':archive:'))throw Error('quota')
          write(key,data)
        }
        window.recoverStorage=()=>{wx.setStorageSync=write}
      })
      await tap('[data-tap=continuePersonal]')
      await visible('点位已核验，尚未提交检查结果')
      assert.equal(await p.locator('[data-verdict=normal].ok:visible').count(),0)
      await tap('[data-tap=backPage]')
      await visible('只读副本')
      await visible('重试')
      await tap('[data-tap=continuePersonal]')
      await visible('照明 · 正常')
      await capture('my-drafts-readonly')
      await tap('[data-tap=closeArchive]')
      await p.evaluate(()=>window.recoverStorage())
      await tap('[data-tap=loadPersonal]')
      await visible('只读副本')
      assert.equal(await p.locator('[data-tap=loadPersonal]:visible').count(),0)
      await tap('[data-tap=continuePersonal]')
      await visible('照明 · 正常')
      await tap('[data-tap=closeArchive]')
      await tap('[data-tap=manageDrafts]')
      p.once('dialog',d=>d.dismiss())
      await tap('[data-tap=continuePersonal]')
      await visible('一楼大厅')
      p.once('dialog',d=>d.accept())
      await tap('[data-tap=continuePersonal]')
      await visible('当前没有巡检草稿')
      await tap('[data-tap=closePersonal]')
      for(const [role,title,tab] of [['admin','辖区班次','工单'],['inspector','我的班次','记录'],
        ['worker','整改任务','工单'],['student','发现隐患','上报'],['','本人巡检','工单']]){
        await tap('[data-tap=switchRole][data-role="'+role+'"]')
        await visible(title)
        assert.equal(await p.locator('[data-tap=liveNavigate][data-tab="1"]:visible').innerText(),tab)
        if(role)assert.equal(await p.locator('[data-tap=switchScope]:visible').count(),0)
        if(role){
          await capture('home-'+role)
          const meter=p.locator('.dashboard:visible')
          assert.equal(await meter.locator('.percent').innerText(),({admin:'17%',inspector:'—',worker:'0%',student:'67%'})[role])
          assert.equal(await meter.locator('.tick').count(),48)
          assert.equal(await meter.locator('.ink').count(),({admin:8,inspector:0,worker:0,student:32})[role])
        }
        await profile()
      }
      const exit='.live-profile [data-tap=confirmLogout]'
      await p.locator('main').evaluate(m=>m.scrollTop=m.scrollHeight)
      assert.ok((await p.locator(exit).boundingBox()).y+(await p.locator(exit).boundingBox()).height <= (await p.locator('.dock:visible').boundingBox()).y)
      p.once('dialog',d=>d.dismiss())
      await tap(exit)
      assert.equal(await p.evaluate(()=>counts.logout),0)
      p.once('dialog',d=>d.accept())
      await tap(exit)
      await visible('校园身份登录')
      await p.evaluate(()=>show('/pages/home/index?mode=live'))
      assert.deepEqual(await p.evaluate(()=>counts),{login:1,logout:1})
      assert.equal(await p.locator('.dock:visible,.live-profile:visible').count(),0)
      await capture('signed-out')
      await tap('[data-tap=signIn]')
      await visible('本人巡检')
      assert.deepEqual(await p.evaluate(()=>counts),{login:2,logout:1})
      await profile()
      p.once('dialog',d=>d.accept())
      await tap(exit)
      await tap('[data-tap=toggleLogin][data-mode=student]')
      await capture('student-login')
      const fill=(name,value)=>p.locator('input[name='+name+']:visible').fill(value)
      const submit='form button[type=submit]'
      await tap(submit)
      await visible('请输入完整的数字学号')
      await fill('personNo','900090')
      await tap(submit)
      await visible('请输入密码')
      await tap('[data-tap=toggleRecovery]')
      await visible('找回密码')
      await capture('recover')
      await fill('personNo','900090')
      await fill('code','0012345678')
      await fill('newPassword','student-reset-demo')
      await fill('repeat','mismatch')
      await tap(submit)
      await visible('两次输入的新密码不一致')
      await fill('repeat','student-reset-demo')
      await tap(submit)
      await visible('学号登录')
      await fill('personNo','900090')
      await fill('password','mock-password')
      p.once('dialog',d=>d.accept())
      await tap(submit)
      await visible('修改密码')
      await capture('password')
      await fill('currentPassword','mock-password')
      await fill('newPassword','student-change-demo')
      await fill('repeat','different-password')
      await tap(submit)
      await visible('两次输入的新密码不一致')
      await fill('repeat','student-change-demo')
      await tap(submit)
      await visible('测试同学')
      assert.equal(await p.locator('[data-tap=switchRole]:visible').count(),1)
      assert.equal(await p.evaluate(()=>counts.login),2)
      await tap('[data-tap=liveNavigate][data-tab="0"]')
      await visible('发现隐患')
      for(const [role,heading,scope] of [['inspector','我的班次','mine'],['admin','管理工作台','managed'],['worker','整改任务','']]){
        await profile()
        p.once('dialog',d=>d.accept())
        await tap(exit)
        await p.evaluate(r=>{window.loginRole=r;window.taskScope=''},role)
        await tap('[data-tap=toggleLogin][data-mode=student]')
        await fill('personNo','900090')
        await fill('password','mock-password')
        p.once('dialog',d=>d.dismiss())
        await tap(submit)
        await visible(heading)
        if(scope)await p.locator('.shift-card:visible').waitFor()
        assert.equal(await p.evaluate(()=>window.taskScope),scope)
        assert.equal(await p.evaluate(()=>counts.login),2)
      }
      await profile()
      p.once('dialog',d=>d.accept())
      await tap(exit)
      await p.evaluate(()=>{window.campusAdmin=true;window.loginRole=''})
      await tap('[data-tap=signIn]')
      await visible('管理工作台')
      assert.equal(await p.evaluate(()=>current.p.data.roleLabel),'超级管理员')
      await profile()
      await visible('超级管理员')
      await tap('[data-tap=openSecurity]')
      await visible('协助找回密码')
      await capture('reset-admin')
      await fill('personNo','900090')
      const dialogs=[]
      const accept=async d=>{dialogs.push(d.message());await d.accept()}
      p.on('dialog',accept)
      await tap(submit)
      await p.waitForFunction(()=>!current.p.data.security.issuing)
      p.off('dialog',accept)
      assert.equal(dialogs.length,2)
      assert.match(dialogs[1],/0012345678/)
      assert.equal(await p.evaluate(()=>JSON.stringify(current.p.data).includes('0012345678')),false)
      await tap('[data-tap=closeSecurity]')
      await tap('[data-tap=switchRole][data-role="inspector"]')
      await visible('我的班次')
      assert.deepEqual(errors,[])
      console.log('PASS role views, logout, reopen, sign in '+width+' CSS px')
      await p.close()
    }
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
