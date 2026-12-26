// WeChat controls dispatch the same value shape into the preview. No production profile or session.
const {chromium}=require('../.vendor/browser/node_modules/playwright-core')
const assert=require('node:assert/strict')
const {pathToFileURL}=require('node:url')
const path=require('node:path')
function fixture(){
  window.binding='unbound'
  window.payloads=[]
  window.calls=[]
  wx.login=o=>o.success({code:'fixture'})
  wx.request=o=>{
    const route=new URL(o.url).pathname.slice(7)
    window.calls.push(route)
    const ok=data=>o.success({statusCode:200,data})
    const profile={id:'10',name:'测试账号',binding,grants:binding==='approved'?[{role:'admin',areaId:'2',areaName:'教学楼 A 栋'}]:[]}
    if(route==='/sessions/wechat')return ok({profile,sessionToken:'fixture',expiresAt:new Date(Date.now()+3600000).toISOString()})
    if(route==='/me')return ok(profile)
    if(route==='/bindings/organizations')return ok([{id:'2',name:'教学楼 A 栋'}])
    if(route==='/bindings'){
      payloads.push(o.data)
      if(payloads.length===1)return o.fail()
      window.binding='pending'
      return ok({})
    }
    if(route==='/tasks'||route==='/reports'||route==='/orders')return ok({items:[],total:0})
    if(route==='/orders/map')return ok({modelVersion:'mengxi-light-v1',items:[]})
    throw Error('Unexpected route '+route)
  }
  show('/pages/home/index?mode=live')
}
async function run(){
  const browser=await chromium.launch({channel:'chrome'})
  try{
    for(const width of [320,375,430]){
      const p=await browser.newPage({viewport:{width,height:700}})
      const errors=[]
      p.on('pageerror',err=>{errors.push(err.message);console.error(err.message)})
      p.setDefaultTimeout(5000)
      const click=name=>p.locator('[data-tap='+name+']:visible').first().click()
      const visible=text=>p.getByText(text,{exact:false}).filter({visible:true}).first().waitFor()
      const pick=(name,value)=>p.locator('picker[bindchange="'+name+'"]:visible').first()
        .evaluate((el,value)=>el.dispatchEvent(new CustomEvent('change',{detail:{value}})),value)
      await p.goto(pathToFileURL(path.resolve('design/玻璃导航预览.html')).href)
      await p.evaluate(fixture)
      await click('signIn')
      await visible('绑定校园身份')
      await click('submitBinding')
      await visible('请选择所属区域并填写学号或工号')
      const form=async()=>{
        await pick('pickOrganization','0')
        await visible('综合楼 B')
        await p.locator('input.person-no:visible').fill('fixture')
        await click('submitBinding')
      }
      await form()
      await visible('无法连接服务器')
      await click('submitBinding')
      await visible('下拉刷新查看审核结果')
      const requests=await p.evaluate(()=>payloads)
      assert.deepEqual(requests[0],requests[1])
      await p.evaluate(()=>{window.binding='rejected'})
      await p.evaluate(()=>current.p.onPullDownRefresh())
      await visible('申请未通过')
      await form()
      await visible('下拉刷新查看审核结果')
      await p.evaluate(()=>{window.binding='approved'})
      await p.evaluate(()=>current.p.onPullDownRefresh())
      await visible('辖区班次')
      await pick('changeDate','2026-12-25')
      await visible('当天暂无排班')
      for(const entry of ['dispatch/index?scope=managed','intake/index?scope=inbox']){
        await p.evaluate(entry=>wx.navigateTo({url:'/pages/'+entry}),entry)
        await visible(entry.startsWith('dispatch')?'暂无符合条件的工单':'暂时没有待受理的上报')
        if(entry.startsWith('dispatch')){
          await click('switchOrderView')
          await visible('当前没有未结工单')
          await click('backPage')
          await visible('辖区工单')
        }
        await click('backPage')
        await visible('辖区班次')
      }
      assert.deepEqual(errors,[])
      assert.equal(await p.locator('main').evaluate(m=>m.clientWidth===m.scrollWidth),true)
      console.log('PASS binding, retry, rejection, date, standalone dispatch and intake',width)
      await p.close()
    }
  }finally{await browser.close()}
}
run().catch(err=>{console.error(err);process.exitCode=1})
