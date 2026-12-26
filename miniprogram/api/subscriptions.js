const tips={
  report:'师生提交新隐患时',review:'整改提交待复查时',assign:'收到新工单或转派时',
  returned:'复查要求补充整改时',security:'另一会话确认接管后'
}
const sceneRole={report:'admin',review:'admin',assign:'worker',returned:'worker'}
function selectedRole(data){
  const options=data.roleOptions||[]
  if(data.activeRole)return options.some(row=>row.id===data.activeRole)?data.activeRole:null
  return options.length>1?'all':options[0]?.id
}
function rows(items,panel){
  return items.filter(item=>item.scene==='security'||panel.roles.includes(sceneRole[item.scene]))
    .map(item=>({...item,tip:tips[item.scene]}))
}
const visible=(page,panel)=>page.data.liveTab===3&&!page.data.studentSession&&page.data.reminders&&
  page.session===panel.token&&page.subscriptionPanel===panel&&selectedRole(page.data)===panel.role&&!page.unloaded

module.exports=request=>({
  openReminders(){
    if(this.data.reminders||this.data.security||this.data.help||this.data.personal||this.data.changingPassword)return
    this.reminderScroll=this.scrollTop||0
    return this.loadReminders()
  },
  async loadReminders(){
    const d=this.data,role=selectedRole(d)
    if(!role||!this.session||d.liveTab!==3||d.studentSession||d.reminders?.busy||d.signedOut||this.unloaded)return
    const panel=this.subscriptionPanel={token:this.session,role,route:'/subscriptions?role='+encodeURIComponent(role),
      roles:role==='all'?d.roleOptions.map(r=>r.id):[role]}
    if(!d.reminders)wx.pageScrollTo?.({scrollTop:0,duration:0})
    this.setData({reminders:{busy:true,items:[]}})
    try{
      const result=await request(panel.route,panel.token)
      if(visible(this,panel))this.setData({reminders:{items:rows(result.items,panel)}})
    }catch(err){
      if(visible(this,panel))this.setData({reminders:{error:err.message,items:[]}})
    }
  },
  closeReminders(){
    this.subscriptionPanel=null
    this.setData({reminders:null},()=>wx.pageScrollTo?.({scrollTop:this.reminderScroll||0,duration:0}))
  },
  changeReminder(e){
    const panel=this.subscriptionPanel,state=this.data.reminders
    if(!panel||!visible(this,panel)||!state||state.busy||state.error)return
    const item=state.items.find(i=>i.scene===e.currentTarget.dataset.scene)
    if(!item)return
    const {scene,templateId,active,version}=item
    const done=update=>{
      if(visible(this,panel))this.setData({reminders:{items:state.items,...update}})
    }
    const save=async()=>{
      if(!visible(this,panel))return
      try{
        const result=await request(panel.route,panel.token,{scene,templateId,active:!active,version})
        done({items:rows(result.items,panel),hint:active?'已取消本次提醒':'已订阅，下次发生时提醒你'})
      }catch(err){
        done({error:'未确认订阅状态，请下拉刷新核对。'+err.message})
      }
    }
    done({busy:true,scene})
    if(active)return save()
    const fail=()=>done({hint:'未能打开授权，请在微信中检查订阅消息设置。'})
    if(typeof wx.requestSubscribeMessage!=='function')return fail()
    // WeChat requires the native prompt to run in the tap handler, before any network await.
    try{
      wx.requestSubscribeMessage({tmplIds:[templateId],fail,success:result=>{
        if(result[templateId]==='accept')return save()
        done({hint:result[templateId]==='reject'?'未订阅，站内消息照常接收。':'微信未授权，请检查订阅消息设置。'})
      }})
    }catch{fail()}
  },
  async followReminder(){
    const id=this.reminderId,token=this.session
    if(!id||!token||this.data.busy||this.data.signedOut)return
    this.reminderId=null
    const current=()=>!this.unloaded&&token===this.session&&this.reminderAttempt===id
    this.reminderAttempt=id
    try{
      const target=await request('/subscriptions/'+id,token)
      if(!current())return
      if(this.data.reminders)this.closeReminders()
      if(target.scene==='security'){
        this.switchLiveTab(3)
        return this.openSecurity()
      }
      this.openInbox()
      const report=target.scene==='report'
      this.openWorkDetail(report?'intake':'dispatch',report?'inbox':target.scene==='review'?'managed':'mine',target.targetId)
    }catch(err){
      if(!current())return
      if(![401,403,404].includes(err.statusCode))this.reminderId=id
      wx.showToast({title:err.message,icon:'none'})
    }
  }
})
