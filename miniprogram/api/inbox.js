const sheet=require('../utils/filter-sheet')
const {place}=require('./campus')
const {fadeOut,finishListFade}=require('../utils/list-fade')
const labels={task:'巡检班次',order:'隐患工单',report:'现场上报'}
const time=value=>new Date(Date.parse(value.replace(/(\.\d{3})\d+Z$/,'$1Z'))+28800000).toISOString().slice(0,16).replace('T',' ')
const {decorate}=require('./task-model')
const orderStates={unassigned:'待派单',assigned:'待整改',review:'待复查',closed:'已关闭',void:'已作废'}
const reportStates={received:'已收到',accepted:'已受理',handling:'处理中',resolved:'已处理',rejected:'未受理',withdrawn:'已撤回'}
const types={light:'照明故障',passage:'通道占用',other:'其他隐患'}
function summarize(type,row){
  if(type==='task'){
    const task=decorate(row)
    return {title:[task.routeName,task.coverage||task.place].filter(Boolean).join(' · '),
      when:time(task.startAt).slice(5,10)+' '+task.shift+' · '+task.hours,
      progress:task.label+' · 已查 '+task.checked+' / '+task.total+' 站'}
  }
  const order=type==='order'
  const status=order?orderStates[row.status]:reportStates[row.progress]
  return {title:place(row.pointName),when:[row.code,types[row.category],status].filter(Boolean).join(' · '),
    progress:order?(row.assigneeName?'负责人 '+row.assigneeName:''):'上报时间 '+time(row.createdAt),
    due:order&&row.dueAt?time(row.dueAt):'',overdue:order&&row.overdue===true}
}
const searchDefaults={keyword:'',type:'',from:'',to:'',readOnly:false}
const empty={...sheet.initial,noticeSummary:null,noticeId:'',noticeTask:null,searchOpen:false,inboxSearch:searchDefaults,inboxCriteria:searchDefaults,searchActive:false,messages:[],messageThrough:null,messagePage:0,messageMore:false,messageError:'',messageBusy:false,messageWriting:false,fading:false,shownUnreadOnly:false}

// Share only outstanding GETs in the current inbox. Never reuse a response after a write or refresh.
function read(page,request,path){
  const token=page.session
  if(page.inboxReads?.token!==token)page.inboxReads={token,pending:new Map()}
  const {pending}=page.inboxReads
  if(pending.has(path))return pending.get(path)
  const result=Promise.resolve(request(path,token)).finally(()=>{
    pending.delete(path)
    if(!pending.size&&page.inboxReads?.pending===pending)page.inboxReads=null
  })
  pending.set(path,result)
  return result
}

module.exports=request=>({
  ...sheet.methods('searchOpen',{messageError:''}),
  openInbox({reset=false}={}){
    if(this.data.busy||!this.session||this.data.detail||this.data.messageWriting)return
    if(this.data.inboxOpen){
      if(!reset)return
      this.finishListFade()
    }
    sheet.dispose(this)
    this.inboxReads=this.previousSearch=null
    wx.pageScrollTo?.({scrollTop:0,duration:0})
    this.setData({...empty,liveTab:2,workKind:'',workNested:false,inboxOpen:true,unreadOnly:false})
    return this.loadInbox()
  },
  finishListFade,
  closeInbox(next={}){
    if(this.data.messageWriting)return
    this.messageSeq++
    sheet.dispose(this)
    this.inboxReads=this.previousSearch=null
    this.finishListFade()
    this.setData({...empty,liveTab:0,inboxOpen:false,...next})
    this.readAttempt=null
    if(!this.session)return this.loadLive()
    return this.refreshDashboard?.()
  },
  filterInbox(e){
    const unreadOnly=e.currentTarget.dataset.filter==='unread'
    if(this.data.messageWriting||this.data.unreadOnly===unreadOnly)return
    return this.loadInbox(false,unreadOnly)
  },
  toggleSearch(){
    if(this.data.searchOpen)return this.closeSheet()
    if(!this.data.messageBusy)this.openSheet({inboxSearch:{...this.data.inboxCriteria},messageError:''})
  },
  editSearch(e){
    if(this.data.messageBusy||this.data.sheetClosing)return
    const key=e.currentTarget.dataset.field
    const value=e.currentTarget.dataset.value??e.detail?.value
    if(!['keyword','type','from','to','readOnly'].includes(key))return
    const next={...this.data.inboxSearch,[key]:key==='readOnly'?!this.data.inboxSearch.readOnly:value}
    this.setData({inboxSearch:next,messageError:''})
  },
  searchInbox(e){
    if(this.data.messageBusy||this.data.sheetClosing||this.data.messageWriting)return
    const value=e.currentTarget.dataset.reset?{...searchDefaults}:{...this.data.inboxSearch}
    if(value.from&&value.to&&value.from>value.to)return this.setData({messageError:'开始日期不能晚于结束日期'})
    value.keyword=value.keyword.trim()
    const searchActive=Object.values(value).some(Boolean)
    this.previousSearch={inboxCriteria:this.data.inboxCriteria,searchActive:this.data.searchActive}
    this.setData({inboxCriteria:value,inboxSearch:value,searchActive,messageError:''})
    return this.loadInbox(false,false)
  },
  moreInbox(){return this.loadInbox(1)},
  previousInbox(){return this.loadInbox(-1)},
  refreshInbox(){if(!this.data.searchOpen)return this.loadInbox()},
  inboxFailure(err,restore={}){
    if([401,403].includes(err.statusCode)){
      if(this.data.studentSession)return this.expireStudent()
      this.session=null
      sheet.dispose(this)
      this.inboxReads=this.previousSearch=null
      this.readAttempt=null
      this.setData({...empty,liveTab:0,inboxOpen:false,binding:'',liveName:'',tasks:[],detail:null,unreadCount:0,liveError:'登录或权限已变化，请重新登录'})
    }else this.setData({...restore,messageError:err.message,messageBusy:false,messageWriting:false})
  },
  async loadInbox(delta=0,filter){
    const {messageBusy,messagePage,messageThrough}=this.data
    const switching=filter!==undefined
    if((messageBusy&&!switching)||this.data.messageWriting||!this.session||!this.data.inboxOpen)return
    if(!switching)this.inboxReads=null
    const unreadOnly=switching?filter:this.data.unreadOnly
    const page=delta?Math.max(1,messagePage+delta):1
    const criteria=this.data.inboxCriteria||searchDefaults
    const params=['keyword','from','to','type'].filter(k=>criteria[k]).map(k=>'&'+k+'='+encodeURIComponent(criteria[k])).join('')
    const readFilter=unreadOnly?'&unread=true':criteria.readOnly?'&unread=false':''
    const token=this.session
    const seq=this.messageSeq=(this.messageSeq||0)+1
    const visible=()=>seq===this.messageSeq&&token===this.session&&this.data.inboxOpen
    const fade=switching?fadeOut(this):null
    this.setData({messageBusy:true,unreadOnly,...(switching?{fading:true}:{messageError:''})})
    try{
      const result=await read(this,request,'/notices?size=20&page='+page+readFilter+params)
      if(fade)await fade
      if(!visible())return
      const rows=result.items.map(n=>({...n,title:place(n.title),label:labels[n.targetType]||'站内消息',time:time(n.createdAt)}))
      if(this.previousSearch&&this.data.searchOpen)this.closeSheet()
      this.previousSearch=this.inboxReads=null
      if(delta)wx.pageScrollTo?.({scrollTop:0,duration:0})
      this.setData({noticeId:'',noticeSummary:null,messages:rows,messageThrough:page===1?rows[0]?.createdAt||null:messageThrough,shownUnreadOnly:unreadOnly,fading:false,messageError:'',messagePage:page,unreadCount:result.unreadCount,
        messageBusy:false,messageMore:result.items.length>0&&page*20<result.total})
    }catch(err){
      if(fade)await fade
      if(!visible())return
      const restore={fading:false,unreadOnly:this.data.shownUnreadOnly}
      if(this.previousSearch)Object.assign(restore,this.previousSearch)
      this.previousSearch=this.inboxReads=null
      // A failed refresh invalidates the outstanding summary but keeps the old rows.
      if(this.data.noticeId&&!this.data.noticeSummary)restore.noticeId=''
      this.inboxFailure(err,restore)
    }
  },
  async markMessages(selection){
    const token=this.session
    this.inboxReads=null
    const payload=JSON.stringify(selection)
    if(this.readAttempt?.payload!==payload)this.readAttempt={payload,requestId:'notice-'+Date.now()+'-'+Math.random()}
    this.setData({messageBusy:true,messageWriting:true,messageError:''})
    try{
      await request('/notices/read',token,{requestId:this.readAttempt.requestId,selection})
      if(token!==this.session)return false
      this.readAttempt=null
      this.setData({messageBusy:false,messageWriting:false})
      return true
    }catch(err){
      if(token===this.session)this.inboxFailure(err)
      return false
    }
  },
  async readInbox(){
    const {messages,messageBusy,unreadCount}=this.data
    if(messageBusy||this.data.searchOpen||this.data.searchActive||!unreadCount||!messages.length||!this.session)return
    if(await this.markMessages({through:this.data.messageThrough||messages[0].createdAt}))return this.loadInbox()
  },
  async visitMessage(e){
    if(this.data.messageBusy||!this.session)return
    const {messages,noticeId,unreadOnly}=this.data
    const index=messages.findIndex(n=>n.id===e.currentTarget.dataset.id)
    if(index<0)return
    const item=messages[index]
    const closing=noticeId===item.id
    if(!item.read&&!await this.markMessages({ids:[item.id]}))return
    const patch={noticeSummary:null,noticeId:closing?'':item.id}
    if(!item.read)patch.unreadCount=Math.max(0,this.data.unreadCount-1)
    if(unreadOnly&&messages.some(n=>n.read)){
      // The previous expanded, now read, row must leave the unread list.
      patch.messages=messages.filter(n=>!n.read).map(n=>n===item?{...n,read:true}:n)
    }else if(!item.read)patch['messages['+index+'].read']=true
    this.setData(patch)
    if(closing)return this.data.unreadOnly?this.loadInbox():undefined
    const path={task:'/tasks/',report:'/reports/',order:'/orders/'}[item.targetType]
    if(!path)return this.setData({noticeSummary:{error:'暂无关联记录'}})
    const token=this.session,seq=this.messageSeq
    const attempt=this.summaryAttempt={}
    const current=()=>this.summaryAttempt===attempt&&this.session===token&&seq===this.messageSeq&&this.data.noticeId===item.id
    try{
      const scope=item.targetType==='task'&&item.scope==='managed'?'?scope=managed':''
      const row=await read(this,request,path+item.targetId+scope)
      if(current())this.setData({noticeSummary:summarize(item.targetType,row)})
    }catch(err){
      if(!current())return
      if(err.statusCode===401)return this.inboxFailure(err)
      const denied=[403,404].includes(err.statusCode)
      this.setData({noticeSummary:{error:denied?'记录已变更或无权查看':'暂时无法读取进度，可收起后重试'}})
    }
  },
  returnToInbox(messageError=''){
    const {scroll,...previous}=this.data.noticeTask
    if(messageError)this.summaryAttempt=null
    this.liveTaskId=null
    this.workDirty=true
    this.setData({...previous,...(messageError?{noticeSummary:{error:messageError}}:{}),noticeTask:null,detail:null,expanded:null,mapOpen:false,liveError:'',messageError,
      liveTab:2,inboxOpen:true},()=>wx.pageScrollTo?.({scrollTop:scroll,duration:0}))
  },
  async followMessage(e){
    if(this.data.messageBusy||!this.session)return
    const item=this.data.messages.find(n=>n.id===this.data.noticeId&&n.id===e.currentTarget.dataset.id)
    if(!item)return
    const managed=item.scope==='managed'
    if(item.targetType==='task'){
      const {activeRole,managed:previous,roleLabel,student,worker,inspector,dualRole,binding}=this.data
      const noticeTask={activeRole,managed:previous,roleLabel,student,worker,inspector,dualRole,binding,scroll:this.scrollTop||0}
      this.setData({noticeTask,liveTab:0,inboxOpen:false,managed,activeRole:''})
      wx.pageScrollTo?.({scrollTop:0,duration:0})
      await this.loadLive(item.targetId)
      if(this.data.noticeTask&&!this.data.detail)this.returnToInbox(this.data.liveError||'该班次已不可查看')
      return
    }
    const page=item.targetType==='report'?'intake':item.targetType==='order'?'dispatch':''
    if(!page)return this.setData({messageError:'该消息暂无可打开的详情'})
    const scope=managed?(page==='intake'?'inbox':'managed'):'mine'
    return this.openWorkDetail(page,scope,item.targetId)
  }
})
