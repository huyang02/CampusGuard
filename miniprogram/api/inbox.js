const {place}=require('./campus')
const {fadeOut,finishListFade}=require('../utils/list-fade')
const labels={task:'巡检班次',order:'隐患工单',report:'现场上报'}
const time=value=>new Date(Date.parse(value.replace(/(\.\d{3})\d+Z$/,'$1Z'))+28800000).toISOString().slice(0,16).replace('T',' ')
const searchDefaults={keyword:'',type:'',from:'',to:'',readOnly:false}
const empty={searchOpen:false,inboxSearch:searchDefaults,inboxCriteria:searchDefaults,searchActive:false,messages:[],messageThrough:null,messagePage:0,messageMore:false,messageError:'',messageBusy:false,messageWriting:false,fading:false}

module.exports=request=>({
  openInbox(){
    if(this.data.busy||!this.session||this.data.detail||this.data.inboxOpen)return
    wx.pageScrollTo?.({scrollTop:0,duration:0})
    this.setData({...empty,liveTab:2,workKind:'',workNested:false,inboxOpen:true,unreadOnly:false})
    return this.loadInbox()
  },
  finishListFade,
  closeInbox(next={}){
    if(this.data.messageWriting)return
    this.messageSeq++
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
  toggleSearch(){this.setData({searchOpen:!this.data.searchOpen,inboxSearch:{...this.data.inboxCriteria},messageError:''})},
  editSearch(e){
    const key=e.currentTarget.dataset.field
    const value=e.currentTarget.dataset.value??e.detail?.value
    if(!['keyword','type','from','to','readOnly'].includes(key))return
    const next={...this.data.inboxSearch,[key]:key==='readOnly'?!this.data.inboxSearch.readOnly:value}
    this.setData({inboxSearch:next,messageError:''})
  },
  searchInbox(e){
    if(this.data.messageBusy)return
    const value=e.currentTarget.dataset.reset?{...searchDefaults}:{...this.data.inboxSearch}
    if(value.from&&value.to&&value.from>value.to)return this.setData({messageError:'开始日期不能晚于结束日期'})
    value.keyword=value.keyword.trim()
    const searchActive=Object.values(value).some(Boolean)
    this.setData({inboxCriteria:value,inboxSearch:value,searchActive,searchOpen:false})
    return this.loadInbox(false,false)
  },
  moreInbox(){return this.loadInbox(1)},
  previousInbox(){return this.loadInbox(-1)},
  refreshInbox(){return this.loadInbox()},
  inboxFailure(err){
    if([401,403].includes(err.statusCode)){
      if(this.data.studentSession)return this.expireStudent()
      this.session=null
      this.readAttempt=null
      this.setData({...empty,liveTab:0,inboxOpen:false,binding:'',liveName:'',tasks:[],detail:null,unreadCount:0,liveError:'登录或权限已变化，请重新登录'})
    }else this.setData({messageError:err.message,messageBusy:false,messageWriting:false})
  },
  async loadInbox(delta=0,filter){
    const {messageBusy,messagePage,messageThrough}=this.data
    const switching=filter!==undefined
    if((messageBusy&&!switching)||!this.session||!this.data.inboxOpen)return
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
      const result=await request('/notices?size=20&page='+page+readFilter+params,token)
      if(fade)await fade
      if(!visible())return
      const rows=result.items.map(n=>({...n,title:place(n.title),label:labels[n.targetType]||'站内消息',time:time(n.createdAt)}))
      if(delta)wx.pageScrollTo?.({scrollTop:0,duration:0})
      this.setData({messages:rows,messageThrough:page===1?rows[0]?.createdAt||null:messageThrough,shownUnreadOnly:unreadOnly,fading:false,messageError:'',messagePage:page,unreadCount:result.unreadCount,
        messageBusy:false,messageMore:result.items.length>0&&page*20<result.total})
    }catch(err){
      if(fade)await fade
      if(!visible())return
      if(switching)this.setData({messages:[],fading:false,messageMore:false})
      this.inboxFailure(err)
    }
  },
  async markMessages(selection){
    const token=this.session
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
      this.setData({...empty,liveTab:0,inboxOpen:false,managed,activeRole:'',tasks:[]})
      return this.loadLive(item.targetId)
    }
    const page=item.targetType==='report'?'intake':item.targetType==='order'?'dispatch':''
    if(!page)return this.setData({messageError:'该消息暂无可打开的详情'})
    const scope=managed?(page==='intake'?'inbox':'managed'):'mine'
    return this.openWorkDetail(page,scope,item.targetId)
  }
})
