const test=require('node:test')
const assert=require('node:assert/strict')
const subscriptions=require('../miniprogram/api/subscriptions')
const tick=()=>new Promise(resolve=>setImmediate(resolve))
const event={currentTarget:{dataset:{scene:'assign'}}}
const item={scene:'assign',label:'派单与转派',templateId:'demo-assign',active:false,version:0}
function page(request){
  return {...subscriptions(request),session:'one',data:{liveTab:3,activeRole:'worker',roleOptions:[{id:'worker'},{id:'student'}]},
    setData(next){Object.assign(this.data,next)}}
}

test('订阅只接受本人主动授权，拒绝、系统限制、组件不可用均不写入',async t=>{
  t.after(()=>delete global.wx)
  global.wx={}
  const calls=[]
  const p=page(async(route,token,body)=>{
    calls.push({route,token,body})
    return {items:[{...item,active:body?.active||false}]}
  })
  p.data.studentSession=true
  await p.openReminders()
  assert.equal(calls.length,0)
  p.data.studentSession=false
  await p.openReminders()
  for(const status of ['reject','ban','filter','acceptWithAlert',null]){
    global.wx=status?{requestSubscribeMessage:o=>o.success({[item.templateId]:status})}:{}
    p.changeReminder(event)
    assert.equal(calls.length,1)
    assert.ok(p.data.reminders.hint)
  }
  let answer
  global.wx={requestSubscribeMessage:o=>{
    assert.deepEqual(o.tmplIds,[item.templateId])
    answer=()=>o.success({[item.templateId]:'accept'})
  }}
  p.changeReminder(event)
  p.changeReminder(event)
  answer()
  await tick()
  assert.deepEqual(calls[1].body,{scene:'assign',templateId:item.templateId,active:true,version:0})
  assert.equal(p.data.reminders.items[0].active,true)
  await p.changeReminder(event)
  assert.equal(calls[2].body.active,false)
  assert.ok(calls.every(call=>call.route==='/subscriptions?role=worker'))
})

test('多岗位切换后读取和提交回执都按当前岗位过滤，单岗不请求全部岗位',async t=>{
  t.after(()=>delete global.wx)
  global.wx={requestSubscribeMessage:o=>o.success({[o.tmplIds[0]]:'accept'})}
  const all=['report','review','assign','returned','security']
  for(const [role,expected] of Object.entries({student:['security'],inspector:['security'],
    admin:['report','review','security'],worker:['assign','returned','security'],all})){
    const calls=[]
    const p=page(async(route,token,body)=>{
      calls.push({route,body})
      return {items:all.map(scene=>({...item,scene,templateId:'test-'+scene,active:scene===body?.scene}))}
    })
    p.data.roleOptions=['admin','worker','student','inspector'].map(id=>({id}))
    p.data.activeRole=role==='all'?'':role
    await p.openReminders()
    assert.deepEqual(p.data.reminders.items.map(i=>i.scene),expected)
    if(!expected.includes('assign'))p.changeReminder(event)
    assert.equal(calls.length,1)
    p.changeReminder({currentTarget:{dataset:{scene:'security'}}})
    await tick()
    assert.equal(calls.length,2)
    assert.ok(calls.every(c=>c.route==='/subscriptions?role='+role))
    assert.deepEqual(p.data.reminders.items.map(i=>i.scene),expected)
    p.closeReminders()
    p.data.roleOptions=[{id:'student'}]
    p.data.activeRole=''
    await p.openReminders()
    assert.equal(calls.at(-1).route,'/subscriptions?role=student')
    assert.deepEqual(p.data.reminders.items.map(i=>i.scene),['security'])
  }
})

test('退出提醒页后旧读取和授权回调不能覆盖新岗位或写入',async t=>{
  t.after(()=>delete global.wx)
  let late,accept,writes=0
  global.wx={requestSubscribeMessage:o=>{accept=()=>o.success({[item.templateId]:'accept'})}}
  const p=page(async(route,token,body)=>{
    if(body)writes++
    if(!late)return new Promise(resolve=>{late=resolve})
    return {items:[item]}
  })
  const first=p.openReminders()
  p.closeReminders()
  await p.openReminders()
  p.changeReminder(event)
  p.closeReminders()
  p.data.activeRole='student'
  await p.openReminders()
  late({items:[item]})
  await first
  await accept()
  assert.deepEqual(p.data.reminders.items,[])
  assert.equal(writes,0)
})

test('授权弹窗切换账号、网络失败和过期响应不会显示成功',async t=>{
  t.after(()=>delete global.wx)
  let agree,writes=0
  global.wx={requestSubscribeMessage:o=>{agree=()=>o.success({[item.templateId]:'accept'})}}
  const p=page(async(route,token,body)=>{
    if(body){writes++;throw Error('网络断开')}
    return {items:[item]}
  })
  await p.openReminders()
  p.changeReminder(event)
  p.session='two'
  await agree()
  assert.equal(writes,0)
  p.closeReminders()
  await p.openReminders()
  p.changeReminder(event)
  await agree()
  assert.equal(writes,1)
  assert.match(p.data.reminders.error,/网络断开/)
  assert.equal(p.data.reminders.items[0].active,false)
})

test('提醒回跳经本人授权后打开对应详情，登出及越权均不跳转',async t=>{
  t.after(()=>delete global.wx)
  let warning
  global.wx={showToast:o=>{warning=o.title}}
  for(const [scene,dest] of Object.entries({report:['intake','inbox','7'],review:['dispatch','managed','7'],
    assign:['dispatch','mine','7'],returned:['dispatch','mine','7'],security:['security']})){
    let actual
    const p=page(async(path,token)=>{
      assert.equal(path,'/subscriptions/82')
      assert.equal(token,'one')
      return {scene,targetId:'7'}
    })
    Object.assign(p,{reminderId:'82',openInbox(){},switchLiveTab(tab){assert.equal(tab,3)},
      openWorkDetail(...args){actual=args},openSecurity(){actual=['security']}})
    await p.followReminder()
    assert.deepEqual(actual,dest)
    assert.equal(p.reminderId,null)
  }
  const p=page(async()=>{throw Object.assign(Error('提醒已失效'),{statusCode:403})})
  p.reminderId='42'
  await p.followReminder()
  assert.equal(warning,'提醒已失效')
  assert.equal(p.reminderId,null)
  const old=page(async()=>{old.session=null;return {scene:'report',targetId:'1'}})
  old.reminderId='12'
  old.openInbox=()=>assert.fail('过期回跳')
  await old.followReminder()
  assert.equal(warning,'提醒已失效')
})

test('旧提醒只提供本人消息入口，取消、换号、进入编辑或后到的旧回调均不跳转',async t=>{
  t.after(()=>delete global.wx)
  const dialogs=[]
  global.wx={showModal:o=>dialogs.push(o)}
  let opens=0
  const p=page(async()=>{throw Object.assign(Error('内部信息'),{statusCode:403,code:'OUT_OF_SCOPE'})})
  p.openInbox=()=>opens++
  p.openWorkDetail=()=>assert.fail('不能从失效提醒直接打开详情')
  const attempt=async()=>{
    p.reminderId='42'
    await p.followReminder()
    assert.equal(p.reminderId,null)
    const modal=dialogs.shift()
    assert.equal(modal.confirmText,'查看消息')
    assert.doesNotMatch(modal.content,/内部信息/)
    return modal.success
  }
  const cancel=await attempt()
  cancel({confirm:false})
  const switched=await attempt()
  p.session='two'
  switched({confirm:true})
  const editing=await attempt()
  p.data.workNested=true
  editing({confirm:true})
  p.data.workNested=false
  const old=await attempt(),latest=await attempt()
  old({confirm:true})
  assert.equal(opens,0)
  latest({confirm:true})
  assert.equal(opens,1)
})

test('编辑中暂缓提醒，迟到的旧响应和错误目标都不能打开工单',async t=>{
  t.after(()=>delete global.wx)
  const warnings=[],opened=[],reads=[]
  global.wx={showToast:o=>warnings.push(o.title)}
  let finish
  const p=page(path=>{
    reads.push(path)
    if(path==='/subscriptions/1')return new Promise(resolve=>{finish=resolve})
    return {scene:'other',targetId:'3'}
  })
  p.openInbox=()=>opened.push('inbox')
  p.openWorkDetail=(...args)=>opened.push(args)
  p.reminderId='1'
  const first=p.followReminder()
  p.data.workNested=true
  p.reminderId='2'
  await p.followReminder()
  assert.deepEqual(reads,['/subscriptions/1'])
  p.data.workNested=false
  finish({scene:'assign',targetId:'1'})
  await first
  assert.equal(p.reminderId,'2')
  await p.followReminder()
  assert.deepEqual(opened,[])
  assert.equal(p.reminderId,'2')
  assert.match(warnings[0],/未能核对提醒/)
})

test('失效提醒弹窗失败有可见提示，断网保留重试编号',async t=>{
  t.after(()=>delete global.wx)
  const messages=[]
  global.wx={showModal:o=>o.fail({errMsg:'fail'}),showToast:o=>messages.push(o.title)}
  const p=page(async path=>{
    if(path==='/subscriptions/1')throw Object.assign(Error(),{statusCode:403,code:'OUT_OF_SCOPE'})
    throw Error('网络断开')
  })
  p.reminderId='1'
  await p.followReminder()
  assert.match(messages[0],/消息中心/)
  p.reminderId='2'
  await p.followReminder()
  assert.equal(messages[1],'网络断开')
  assert.equal(p.reminderId,'2')
})
