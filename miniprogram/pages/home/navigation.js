const top=()=>wx.pageScrollTo({scrollTop:0,duration:0})

module.exports={
  openDispatch(e){this.switchLiveTab(1,'dispatch',e.currentTarget.dataset.scope)},
  openReports(e){this.switchLiveTab(1,'intake',e.currentTarget.dataset.scope)},
  onPageScroll(e){this.scrollTop=e.scrollTop},
  openWorkDetail(workKind,workScope,workTarget){
    this.originScroll=this.scrollTop||0
    this.setData({workKind,workScope,workTarget:String(workTarget),workNested:true})
    top()
  },
  workChanged(){this.workDirty=true},
  refreshCurrentView(){
    const d=this.data
    if(!d.live||this.unloaded||d.signedOut||d.signingOut||d.busy||d.submitting||d.scanning||
      d.detail||d.changeForm||d.changingPassword||d.recovering||d.workTarget||d.mapOpen)return
    if(d.workKind)return this.selectComponent('.work-panel')?.refreshWorkList()
    if(d.inboxOpen){
      if(!d.messageBusy&&!d.messageWriting&&!d.searchOpen)return this.refreshInbox()
      return
    }
    if(d.reminders)return this.loadReminders()
    if(d.stats)return d.stats.metric?this.loadStatsRows(d.stats.metric,1):this.loadStats()
    if(d.personal){
      if(!d.personal.loading&&!d.personal.editing)return this.loadPersonal()
      return
    }
    if(d.security||d.help||d.binding==='unbound'||d.binding==='rejected'||!this.session)return
    if(d.binding==='pending')return this.refreshBinding()
    return this.loadLive()
  },
  refreshDashboard(){
    if(this.workDirty&&!this.data.liveTab){
      this.workDirty=false
      return this.loadLive()
    }
  },
  workDepth(e){
    if(this.data.workKind&&!this.data.workTarget)this.setData({workNested:e.detail.nested})
  },
  workHome(){
    if(!this.data.workTarget)return this.switchLiveTab(0)
    this.setData({workKind:'',workScope:'',workTarget:'',workNested:false},()=>{
      wx.pageScrollTo({scrollTop:this.originScroll,duration:0})
    })
  },
  backPage(){
    const {live,tab,stats,detail,inboxOpen,liveTab,submitting,scanning,changeForm}=this.data
    if(!live){
      if(tab)this.setData({tab:0})
      return
    }
    if(submitting||scanning||changeForm?.uploading)return
    if(this.data.recovering)return this.toggleRecovery()
    if(this.data.reminders)return this.closeReminders()
    if(this.data.security)return this.closeSecurity()
    if(this.data.help)return this.closeHelp()
    if(this.data.changingPassword)return this.togglePassword()
    if(this.data.workNested)return this.selectComponent('.work-panel')?.backPage()
    if(stats)return stats.metric?this.statsBack():this.closeStats()
    if(changeForm)return this.cancelChange()
    if(detail)return this.backToTasks()
    if(this.data.personal)return this.closePersonal()
    if(inboxOpen)return this.closeInbox()
    if(liveTab)return this.switchLiveTab(0)
    top()
  },
  liveNavigate(e){
    return this.switchLiveTab(Number(e.currentTarget.dataset.tab))
  },
  switchLiveTab(tab,kind='',scope=''){
    const {busy,messageWriting,submitting,managed,worker,student,liveTab,inboxOpen}=this.data
    if(busy||messageWriting||submitting||!this.session)return
    if(tab===liveTab)return top()
    this.flushNote()
    if(tab===1&&!kind){
      if(managed||worker)kind='dispatch'
      else if(student)kind='intake'
      scope=managed?'managed':'mine'
    }
    if(this.data.changingPassword)this.setData({changingPassword:false,passwordHint:''})
    if(tab===2)return this.openInbox()
    top()
    const next={liveTab:tab,workKind:kind,workScope:scope,workNested:false}
    if(inboxOpen)return this.closeInbox(next)
    this.setData(next)
    return this.refreshDashboard()
  }
}
