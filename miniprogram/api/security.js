const transport=require('./transport')
const warn=require('./diagnostics')
function modal(options){
  try{wx.showModal(options)}catch(err){options.fail(err)}
}
const platforms={devtools:'微信开发者工具',ios:'iOS',android:'Android',ohos:'鸿蒙',mac:'Mac',windows:'Windows'}
const states={active:'当前登录',replaced:'已被替换',expired:'已到期',password:'已改密',logout:'已退出'}
const local=value=>new Date(Date.parse(value)+28800000).toISOString().slice(5,16).replace('T',' ')
function describe(item){
  return {...item,title:platforms[item.platform]||'微信小程序',label:states[item.state],
    methodName:item.method==='wechat'?'微信登录':'学号登录',time:local(item.startedAt),until:local(item.expiresAt)}
}
module.exports=(clearAccount,initialData)=>({
  toggleRecovery(){
    if(!this.data.signedOut||!this.data.studentForm||this.data.busy)return
    this.setData({recovering:!this.data.recovering,authIssue:'',liveError:'',logoutHint:''})
    wx.pageScrollTo?.({scrollTop:0,duration:0})
  },
  async recoverPassword(e){
    if(!this.data.signedOut||!this.data.recovering||this.data.busy)return
    const {personNo,code,newPassword,repeat}=e.detail.value
    const invalid=(authIssue,liveError)=>this.setData({authIssue,liveError})
    if(!/^[0-9]{4,32}$/.test(personNo))return invalid('personNo','请输入完整的数字学号')
    if(!/^[0-9]{10}$/.test(code))return invalid('code','请输入 10 位数字重置码')
    if(!newPassword?.trim()||newPassword.length<15)return invalid('newPassword','新密码至少 15 位')
    if(newPassword!==repeat)return invalid('repeat','两次输入的新密码不一致')
    this.setData({busy:true,authIssue:'',liveError:''})
    try{
      await transport.request('/sessions/recover',null,{personNo,code,newPassword})
      if(this.unloaded)return
      this.setData({busy:false,recovering:false})
      wx.showToast({title:'密码已重置，请登录',icon:'none'})
    }catch(err){
      if(!this.unloaded)this.setData({busy:false,liveError:err.message})
    }
  },
  issueResetCode(e){
    const token=this.session,attempt=this.securityRequest
    if(!token||!this.data.campusAdmin||!this.data.security?.current||this.data.security.issuing)return
    const personNo=e.detail.value.personNo
    if(!/^[0-9]{4,32}$/.test(personNo))return this.setData({'security.issueError':'请输入正确的学号'})
    const active=()=>!this.unloaded&&this.session===token&&this.securityRequest===attempt&&this.data.security?.current
    this.setData({'security.issuing':true,'security.issueError':''})
    modal({
      title:'已核对本人证件？',content:'请确认申请人证件上的学号为 '+personNo+'。发码会替换之前的重置码。',confirmText:'确认发码',
      success:async r=>{
        if(!active())return
        try{
          if(!r.confirm)return
          const result=await transport.request('/accounts/reset-code',token,{personNo})
          if(active())modal({
            title:'重置码仅展示一次',content:result.code+'\n请当面交给学号尾号 '+personNo.slice(-4)+' 的本人，10 分钟内使用。',
            showCancel:false,
            fail:err=>{
              warn('reset.display',err)
              if(active())this.setData({'security.issueError':'重置码已生成，但未能显示。请重新核对身份后发码，旧码会失效。'})
            }
          })
        }catch(err){
          if(active())this.setData({'security.issueError':err.statusCode>=400&&err.statusCode<500?
            err.message:'发码结果尚未确认。请核对身份后重新发码，旧码会失效。'})
        }finally{
          if(active())this.setData({'security.issuing':false})
        }
      },
      fail:err=>{
        warn('reset.confirm',err)
        if(active())this.setData({'security.issuing':false,'security.issueError':'确认窗口未能打开，尚未发码，请重试。'})
      }
    })
  },
  watchSession(){
    this.stopSessionWatch()
    this.checkSession()
    this.sessionWatch=setInterval(()=>this.checkSession(),15000)
  },
  stopSessionWatch(){
    clearInterval(this.sessionWatch)
    this.sessionWatch=null
  },
  async checkSession(){
    const token=this.session
    if(!token||this.unloaded||this.data.signedOut||this.checkingToken===token||this.revoking===token)return
    const revision=this.revokeRevision
    this.checkingToken=token
    try{
      const state=await transport.request('/sessions/status',token)
      if(this.session!==token||this.unloaded||this.revokeRevision!==revision)return
      if(this.data.security?.current&&this.data.security.pending!==state.pending)
        this.setData({'security.pending':state.pending})
      if(!state.pending){this.loginWarning=null;return}
      if(this.loginWarning?.token===token)return
      const warning=this.loginWarning={token}
      const active=()=>this.loginWarning===warning&&this.session===token&&!this.unloaded
      modal({
        title:'有新的登录请求',content:'另一会话已通过身份验证，正在等待确认。如非本人操作，请阻止本次登录并检查账号安全。',
        confirmText:'阻止登录',cancelText:'知道了',
        success:r=>{if(r.confirm&&active())this.revokeOthers()},
        fail:err=>{
          warn('session.warning',err)
          if(active())this.loginWarning=null
        }
      })
    }catch(err){
      if(this.session!==token||this.unloaded)return
      if(err.statusCode!==401){
        warn('session.status',err)
        return
      }
      if(err.code==='SESSION_REPLACED')return this.sessionReplaced(token,err.message)
      if(this.data.studentSession)return this.expireStudent()
      transport.markSignedOut()
      clearAccount(this)
      this.setData({...initialData(),signedOut:true,liveError:'登录已过期，请重新登录'})
    }finally{if(this.checkingToken===token)this.checkingToken=null}
  },
  sessionReplaced(token,message){
    if(!token||token!==this.session||this.unloaded)return
    const student=this.data.studentSession,owner=this.draftOwner
    const advice=student?'如非本人操作，请重新登录后立即修改密码。':'如非本人操作，请检查微信账号安全。'
    transport.markSignedOut()
    clearAccount(this)
    this.setData({...initialData(),signedOut:true,studentForm:student,logoutHint:message+advice})
    const pages=typeof getCurrentPages==='function'?getCurrentPages():[]
    const pos=pages.indexOf(this)
    if(pos>=0&&pos<pages.length-1)wx.navigateBack?.({delta:pages.length-1-pos})
    modal({title:'账号已在别处登录',content:message+advice,showCancel:student,
      fail:err=>warn('session.replaced',err),
      confirmText:student?'修改密码':'重新登录',cancelText:'重新登录',
      success:r=>{
        if(!student||!r.confirm||this.unloaded||this.session||!this.data.signedOut)return
        this.passwordAfterLogin=owner
        this.setData({logoutHint:'请重新验证原学号，登录后将打开修改密码页面。'})
      }})
  },
  async openSecurity(){
    if(!this.session||this.data.liveTab!==3||this.data.security?.loading)return
    const token=this.session,attempt=this.securityRequest={}
    if(!this.data.security)this.securityScroll=this.scrollTop||0
    this.setData({security:{loading:true}})
    wx.pageScrollTo?.({scrollTop:0,duration:0})
    const active=()=>!this.unloaded&&this.session===token&&this.securityRequest===attempt
    try{
      const result=await transport.request('/me/security',token)
      if(!active())return
      const records=result.items.map(describe)
      this.setData({security:{current:records.find(r=>r.current),rows:records.filter(r=>!r.current),pending:result.pending}})
    }catch(error){
      if(active())this.setData({security:{error:error.message}})
    }
  },
  closeSecurity(){
    this.securityRequest=null
    this.setData({security:null},()=>wx.pageScrollTo?.({scrollTop:this.securityScroll||0,duration:0}))
  },
  securityPassword(){
    this.closeSecurity()
    this.togglePassword()
    wx.pageScrollTo?.({scrollTop:0,duration:0})
  },
  async revokeOthers(){
    const token=this.session
    if(!token||this.revoking===token)return
    this.revokeRevision=(this.revokeRevision||0)+1
    this.revoking=token
    try{
      await transport.request('/sessions/revoke-others',token,{})
      if(this.session!==token||this.unloaded)return
      this.loginWarning=null
      if(this.data.security)this.setData({'security.pending':false})
      wx.showToast({title:'已保留当前登录',icon:'success'})
    }catch(error){
      if(this.session===token&&!this.unloaded){
        this.loginWarning=null
        wx.showToast({title:error.message,icon:'none'})
      }
    }finally{if(this.revoking===token)this.revoking=null}
  }
})
