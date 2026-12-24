const labels={task:'巡检班次',order:'隐患工单',report:'现场上报'}
const time=value=>new Date(Date.parse(value.replace(/(\.\d{3})\d+Z$/,'$1Z'))+28800000).toISOString().slice(0,16).replace('T',' ')
const empty={messages:[],messagePage:0,messageMore:false,messageError:'',messageBusy:false}

module.exports=request=>({
  openInbox(){
    if(this.data.busy||!this.session||this.data.detail)return
    this.setData({...empty,inboxOpen:true,unreadOnly:false})
    return this.loadInbox()
  },
  closeInbox(){
    if(this.data.messageBusy)return
    this.setData({...empty,inboxOpen:false})
    this.readAttempt=null
    if(!this.session)return this.loadLive()
  },
  filterInbox(e){
    if(this.data.messageBusy)return
    this.setData({...empty,unreadOnly:e.currentTarget.dataset.filter==='unread'})
    return this.loadInbox()
  },
  moreInbox(){return this.loadInbox(true)},
  refreshInbox(){return this.loadInbox()},
  inboxFailure(err){
    if([401,403].includes(err.statusCode)){
      this.session=null
      this.readAttempt=null
      this.setData({...empty,liveName:'',tasks:[],detail:null,unreadCount:0,messageError:'登录或权限已变化，请返回首页重新登录'})
    }else this.setData({messageError:err.message,messageBusy:false})
  },
  async loadInbox(append=false){
    if(this.data.messageBusy||!this.session||!this.data.inboxOpen)return
    const {unreadOnly,messagePage,messages}=this.data
    const page=append?messagePage+1:1
    const token=this.session
    this.setData({messageBusy:true,messageError:''})
    try{
      const result=await request('/notices?size=20&page='+page+(unreadOnly?'&unread=true':''),token)
      if(token!==this.session||!this.data.inboxOpen)return
      const rows=append?messages.slice():[]
      const ids=new Set(rows.map(n=>n.id))
      for(const n of result.items){
        if(!ids.has(n.id))rows.push({...n,label:labels[n.targetType]||'站内消息',time:time(n.createdAt)})
      }
      this.setData({messages:rows,messagePage:page,unreadCount:result.unreadCount,
        messageBusy:false,messageMore:result.items.length>0&&page*20<result.total})
    }catch(err){if(token===this.session)this.inboxFailure(err)}
  },
  async markMessages(selection){
    const token=this.session
    const payload=JSON.stringify(selection)
    if(this.readAttempt?.payload!==payload)this.readAttempt={payload,requestId:'notice-'+Date.now()+'-'+Math.random()}
    this.setData({messageBusy:true,messageError:''})
    try{
      await request('/notices/read',token,{requestId:this.readAttempt.requestId,selection})
      if(token!==this.session)return false
      this.readAttempt=null
      this.setData({messageBusy:false})
      return true
    }catch(err){
      if(token===this.session)this.inboxFailure(err)
      return false
    }
  },
  async readInbox(){
    const {messages,messageBusy,unreadCount}=this.data
    if(messageBusy||!unreadCount||!messages.length||!this.session)return
    if(await this.markMessages({through:messages[0].createdAt}))return this.loadInbox()
  },
  async visitMessage(e){
    if(this.data.messageBusy||!this.session)return
    const item=this.data.messages.find(n=>n.id===e.currentTarget.dataset.id)
    if(!item)return
    if(!item.read){
      if(!await this.markMessages({ids:[item.id]}))return
      const messages=this.data.messages.map(n=>n.id===item.id?{...n,read:true}:n)
      this.setData({messages:messages.filter(n=>!this.data.unreadOnly||!n.read),
        unreadCount:Math.max(0,this.data.unreadCount-1)})
    }
    const managed=item.scope==='managed'
    if(item.targetType==='task'){
      this.setData({...empty,inboxOpen:false,managed,tasks:[]})
      return this.loadLive(item.targetId)
    }
    const page=item.targetType==='report'?'intake':item.targetType==='order'?'dispatch':''
    if(!page)return this.setData({messageError:'该消息暂无可打开的详情'})
    const scope=managed?(page==='intake'?'inbox':'managed'):'mine'
    wx.navigateTo({url:'/pages/'+page+'/index?scope='+scope+'&noticeId='+item.targetId,
      fail:()=>this.setData({messageError:'无法打开详情，请稍后重试'})})
  }
})
