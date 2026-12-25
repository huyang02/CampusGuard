const {chromium}=require('../.vendor/browser/node_modules/playwright-core')
const assert=require('node:assert/strict')
const path=require('node:path')
const {pathToFileURL}=require('node:url')

function simulate(){
  const grants=['admin','inspector','worker','student'].map(role=>({
    role,areaId:role==='inspector'?'3':'2',areaName:role==='inspector'?'教学楼 B 栋':'教学楼 A 栋'
  }))
  const profile={name:'周宁',id:'5',binding:'approved',grants,unreadCount:101,
    overview:{admin:{unassigned:1,assigned:2,review:2,closed:1},worker:{assigned:2},student:{pending:1,resolved:2}}}
  window.counts={login:0,logout:0}
  wx.login=o=>o.success({code:'test'})
  wx.request=o=>{
    const route=new URL(o.url).pathname.split('/api/v1')[1]
    const ok=data=>o.success({statusCode:200,data})
    if(route==='/sessions/wechat'){
      counts.login++
      return ok({sessionToken:'test',expiresAt:new Date(Date.now()+3600000).toISOString(),profile})
    }
    if(route==='/sessions/student'||route==='/me/password'){
      return ok({sessionToken:'student',expiresAt:new Date(Date.now()+3600000).toISOString(),
        passwordChangeRecommended:route==='/sessions/student',
        profile:{id:'90',name:'测试同学',binding:'approved',grants:[{role:'student',areaName:'演示校区'}]}})
    }
    if(route==='/me')return ok(profile)
    if(route==='/tasks')return ok({items:[],total:0})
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
      assert.equal(await p.evaluate(()=>counts.login),0)
      await tap('[data-tap=signIn]')
      await visible('本人巡检')
      assert.deepEqual(await p.locator('.unread:visible').allTextContents(),['99+','99+'])
      assert.equal(await p.locator('.dashboard .percent:visible').innerText(),'—')
      assert.ok(await p.locator('.glyph:visible').evaluateAll(els=>els.length>0&&els.every(el=>getComputedStyle(el).backgroundImage.includes('data:image/svg+xml'))))
      await profile()
      await visible('综合楼 C')
      await capture('account')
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
      await tap('[data-tap=toggleLogin]')
      await capture('student-login')
      const fill=(name,value)=>p.locator('input[name='+name+']:visible').fill(value)
      const submit='form button[type=submit]'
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
      assert.deepEqual(errors,[])
      console.log('PASS role views, logout, reopen, sign in '+width+' CSS px')
      await p.close()
    }
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
